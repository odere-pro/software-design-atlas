import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import v8 from 'node:v8';
import vm from 'node:vm';

import { CONTRACTS } from '../contract/contract.js';
import { parseArgs } from '../kb/args.js';
import { quietOnClose, run, Session } from '../kb/cli.js';
import { Corpus, idOf, REPO } from '../kb/corpus.js';
import { argProblem, MAX_ID, OPS, publishedOf, type Annotations, type InputSchema, textOf, type Caller, type JsonSchema, type KbCall, type Op, type OpContext, type ToolResult } from '../kb/ops.js';
import { isObject } from '../lib/data-json.js';
import { pageDocs } from '../rag/docs.js';
import type { Env } from '../rag/embed.js';
import { HybridLane } from '../rag/lane.js';
import type { RagDoc } from '../rag/rag.js';

import { failureOfExit, messageOf, MisfitCall } from './errors.js';
import { ERR, RpcError, serveLines, type Log } from './protocol.js';
import { rootOf } from './root.js';

export type { ToolResult };

export const PROTOCOL_VERSION = '2025-11-25';

export const KNOWN_VERSIONS: ReadonlySet<string> = new Set(['2024-11-05', '2025-03-26', '2025-06-18', PROTOCOL_VERSION]);

export const SERVER_NAME = 'software-design-atlas';

export const SERVER_TITLE = 'Software Design Atlas';

export const INSTRUCTIONS = [
  'A knowledge base of design patterns, hazards, principles, themes and worked system designs, for grounding a design answer in cited pages.',
  'Start from the problem in plain words with atlas_brief, or atlas_find for the matches alone.',
  'Then read only the blocks you need with atlas_get, several in one call: "usage,tradeoffs" of a pattern, "causes,mitigation" of a hazard; a whole page answers as an outline.',
  'Cite with the lines under "## cites", <page id>#<element>@<fp>, and check one you kept with atlas_resolve.',
  'atlas_related gives a page\'s neighbours and atlas_ls what an area holds. atlas_record is a page as data, for programs.',
].join(' ');

export const WARM_DELAY_MS = 100;

export const USAGE = 'usage: node_modules/.bin/tsx tools/src/mcp/server.ts [--root <dir>]';

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: InputSchema;
  readonly annotations: Annotations;
  readonly title: string;
  readonly outputSchema?: JsonSchema;
  readonly op: Op;
}

export const TOOLS: readonly Tool[] = OPS.map((op) => {
  const p = publishedOf(op);
  return { name: p.tool, description: p.description, inputSchema: p.inputSchema, annotations: p.annotations, title: p.title, ...(op.output === undefined ? {} : { outputSchema: op.output }), op };
});

function withObject(params: unknown, r: ToolResult): ToolResult {
  const tool = TOOLS.find((t) => t.name === (params as { name: string }).name) as Tool;
  return tool.outputSchema === undefined || r.isError === true ? r : { ...r, structuredContent: JSON.parse(textOf(r)) as unknown };
}

export function listedTool({ op: _op, ...listed }: Tool): Omit<Tool, 'op'> {
  return listed;
}

const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

export const STAMP_WINDOW_MS = 250;

const stamps = new Map<string, { readonly at: number; readonly value: string }>();

function* filesUnder(dir: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) yield* filesUnder(abs);
    else yield abs;
  }
}

export function stampOf(root: string, now: () => number = Date.now): string {
  const t = now();
  const kept = stamps.get(root);
  if (kept !== undefined && Math.abs(t - kept.at) < STAMP_WINDOW_MS) return kept.value;
  const h = createHash('sha256');
  for (const abs of filesUnder(path.join(root, 'docs'))) {
    const st = fs.statSync(abs);
    h.update(`${abs}\0${st.size}\0${st.mtimeMs}\n`);
  }
  const value = h.digest('hex');
  stamps.set(root, { at: t, value });
  return value;
}

const versions = new Map<string, string>();

export function versionOf(repo: string = REPO): string {
  let v = versions.get(repo);
  if (v === undefined) {
    v = (JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')) as { version: string }).version;
    versions.set(repo, v);
  }
  return v;
}

let collect: ((options: { type: 'major'; execution: 'sync'; flavor: 'last-resort' }) => void) | null = null;

export function compactHeap(): void {
  if (collect === null) {
    v8.setFlagsFromString('--expose-gc');
    collect = vm.runInNewContext('gc') as typeof collect;
  }
  (collect as NonNullable<typeof collect>)({ type: 'major', execution: 'sync', flavor: 'last-resort' });
}

function initializeResult(params: unknown): unknown {
  const asked = isObject(params) ? params['protocolVersion'] : undefined;
  return {
    protocolVersion: typeof asked === 'string' && KNOWN_VERSIONS.has(asked) ? asked : PROTOCOL_VERSION,
    capabilities: { tools: {} },
    serverInfo: { name: SERVER_NAME, version: versionOf(), contract: CONTRACTS.mcp, title: SERVER_TITLE },
    instructions: INSTRUCTIONS,
  };
}

export class Atlas implements OpContext {
  readonly root: string;
  readonly env: Env;
  readonly lane: HybridLane;
  readonly #log: (line: string) => void;
  readonly #stampOf: (root: string) => string;
  readonly #compact: () => void;
  #compacted = 0;
  #closed = false;
  #corpus: Corpus | null = null;
  #stamp = '';
  readonly #call = new AsyncLocalStorage<{ readonly corpus: Corpus; readonly caller: Caller | undefined }>();

  constructor(
    root: string,
    env: Env = {},
    log: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
    stamp: (root: string) => string = stampOf,
    seed: Corpus | null = null,
    compact: () => void = compactHeap,
  ) {
    this.root = root;
    this.env = env;
    this.#log = log;
    this.#stampOf = stamp;
    this.#compact = compact;
    if (seed !== null) {
      this.#corpus = seed;
      this.#stamp = stamp(root);
    }
    this.lane = new HybridLane(root, env, (line) => log(`mcp: ${line}`));
  }

  async kb(call: KbCall): Promise<ToolResult> {
    const dashed = call.values.find((v) => v.startsWith('-'));
    if (dashed !== undefined) throw new MisfitCall(`${JSON.stringify(dashed)} starts with "-", which kb.mjs would read as a flag`);
    const caller = this.#call.getStore()?.caller;
    const out: string[] = [];
    const err: string[] = [];
    const code = await run(call.argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, this.corpus(), { env: this.env as NodeJS.ProcessEnv, lane: this.lane, ...(caller === undefined ? {} : { caller }) });
    if (code === 0) return text(out.join('\n'));
    const message = (code === 2 || err.length > 0 ? err : out).join('\n');
    if (failureOfExit(code, message).kind === 'malformed') throw new MisfitCall(message);
    return text(message, true);
  }

  log(line: string): void {
    this.#log(`mcp: ${line}`);
  }

  citeFooter(id: string, blocks: readonly string[]): string {
    const slug = this.corpus().need(id).slug;
    const docs = this.pageDocs(slug);
    const lines = blocks.flatMap((block) => {
      const cites = docs.filter((d) => d.meta.block === block).flatMap((d) => d.meta.cite.filter((c) => c.includes('@')));
      return cites.length === 0 ? [`${slug}#${block}`] : cites;
    });
    return ['## cites', '', ...new Set(lines)].join('\n');
  }

  corpus(): Corpus {
    return this.#call.getStore()?.corpus ?? this.#fresh();
  }

  #fresh(): Corpus {
    const stamp = this.#stampOf(this.root);
    if (this.#corpus === null || stamp !== this.#stamp) {
      this.#corpus = new Corpus(this.root);
      this.#stamp = stamp;
    }
    return this.#corpus;
  }

  pageDocs(slug: string): readonly RagDoc[] {
    return pageDocs(this.corpus(), slug);
  }

  async handle(method: string, params: unknown, caller?: Caller): Promise<unknown> {
    switch (method) {
      case 'initialize':
        return initializeResult(params);
      case 'notifications/initialized':
        setTimeout(() => void this.warm(), WARM_DELAY_MS).unref();
        return null;
      case 'notifications/cancelled':
        return null;
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: TOOLS.filter((t) => !t.op.writes || this.lane.storeArg() !== null).map(listedTool) };
      case 'tools/call':
        return this.call(params, caller).then((r) => withObject(params, r)).catch((e: unknown) => {
          if (e instanceof MisfitCall) return text(e.message, true);
          throw e;
        });
      default:
        throw new RpcError(ERR.methodNotFound, `method not found: ${method}`);
    }
  }

  async warm(): Promise<void> {
    try {
      const session = new Session(this.#fresh(), parseArgs([]));
      for (const page of session.candidates()) {
        if (this.#closed) return;
        session.body(page);
        await new Promise((resolve) => void setImmediate(resolve));
      }
    } catch (e) {
      this.log(`reading the pages ahead failed: ${messageOf(e)}`);
    }
  }

  close(): void {
    this.#closed = true;
  }

  async call(params: unknown, caller?: Caller): Promise<ToolResult> {
    if (!isObject(params) || typeof params['name'] !== 'string') throw new RpcError(ERR.invalidParams, 'tools/call takes {"name": <tool>, "arguments": {…}}');
    const name = params['name'];
    const tool = TOOLS.find((t) => t.name === name);
    if (tool === undefined) throw new RpcError(ERR.invalidParams, `unknown tool: ${name}. The tools are ${TOOLS.map((t) => t.name).join(', ')}`);
    const args = params['arguments'] ?? {};
    if (!isObject(args)) throw new RpcError(ERR.invalidParams, `${name}: "arguments" is an object`);
    const why = argProblem(tool.op, args);
    if (why !== null) throw new MisfitCall(`${name}: ${why}${Object.hasOwn(tool.op.args, 'id') ? this.#meant(args['id']) : ''}`);
    try {
      return await this.#call.run({ corpus: this.#fresh(), caller }, () => tool.op.call(this, args as Readonly<Record<string, string | number | boolean | readonly string[]>>));
    } finally {
      this.#settle();
    }
  }

  #meant(id: unknown): string {
    const slug = typeof id === 'string' ? idOf(id.slice(0, MAX_ID)) : '';
    if (slug === '' || slug === id) return '';
    const corpus = this.#fresh();
    const near = corpus.page(slug) === undefined ? corpus.near(slug) : [slug];
    return near.length === 0 ? '' : `; did you mean "${near.join('", "')}"`;
  }

  #settle(): void {
    const loads = this.lane.loads;
    if (loads === this.#compacted) return;
    this.#compacted = loads;
    this.#compact();
  }
}

export const ENV_HELP: ReadonlyArray<{ readonly name: string; readonly text: string }> = [
  { name: 'ATLAS_RAG_STORE', text: 'the vector store, as in sqlite:tmp/rag.sqlite (make rag-sync fills it)' },
  { name: 'ATLAS_RAG_EMBED', text: 'its embedder, as in ollama:qwen3-embedding:8b; the one the store records when left out' },
  { name: 'OLLAMA_HOST', text: 'the Ollama server an ollama:<model> embedder calls; http://localhost:11434 when left out' },
  { name: 'ATLAS_EMBED_URL', text: 'the base URL an openai-compatible:<model> embedder calls; http://localhost:11434/v1 when left out' },
  { name: 'ATLAS_EMBED_KEY', text: 'the bearer key it sends; no auth header when left out' },
  { name: 'ATLAS_EMBED_TIMEOUT_MS', text: 'how long one embedding request may take, a whole number of milliseconds from 1000; 30000 when left out or not that' },
  { name: 'ATLAS_RAG_REINDEX', text: 'auto: atlas_find reindexes a few stale pages before it answers' },
  { name: 'ATLAS_RAG_RERANK', text: 'ollama:<model>: a local model picks the first page of the hybrid lane' },
];

export function helpText(): string {
  const first = (d: string): string => (d.match(/^.*?\.(?=\s|$)/) as RegExpMatchArray)[0];
  return [
    'The Software Design Atlas as an MCP server: newline-delimited JSON-RPC 2.0 on stdin and stdout.',
    USAGE,
    '',
    '  --root <dir>  the tree to serve; KB_ROOT, else this repository, when left out',
    '',
    'Environment, for atlas_find with lane "hybrid", its default lane when a store is set, and atlas_reindex:',
    ...ENV_HELP.map((e) => `  ${e.name}  ${e.text}`),
    '',
    'Tools:',
    ...TOOLS.map((t) => `  ${t.name.padEnd(14)} ${first(t.description)}`),
  ].join('\n');
}

export interface Streams {
  readonly stdin: Readable;
  readonly stdout: Writable;
  readonly stderr: Writable;
}

export async function serve(argv: readonly string[], io: Streams, env: NodeJS.ProcessEnv): Promise<number> {
  const found = rootOf(argv, env, { stdout: io.stdout, stderr: io.stderr, tag: 'mcp', usage: USAGE, help: helpText });
  if ('code' in found) return found.code;
  const { root } = found;
  const log: Log = (line) => io.stderr.write(`${line}\n`);
  const atlas = new Atlas(root, env, log);
  io.stderr.write(`mcp: serving ${root}\n`);
  await serveLines(io.stdin, (line) => io.stdout.write(`${line}\n`), (method, params, caller) => atlas.handle(method, params, caller), (line) => log(`mcp: ${line}`));
  atlas.close();
  return 0;
}

export function main(moduleUrl: string, argv: readonly string[] = process.argv, io: Streams = { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr }): void {
  const entry = argv[1];
  if (entry === undefined || pathToFileURL(path.resolve(entry)).href !== moduleUrl) return;
  quietOnClose(io.stdout);
  serve(argv.slice(2), io, process.env).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      io.stderr.write(`mcp: ${String(err)}\n`);
      process.exitCode = 2;
    },
  );
}

main(import.meta.url);
