/**
 * The Software Design Atlas as an MCP server over stdio: any tool-calling
 * agent reads the knowledge base through the operations of
 * tools/src/kb/ops.ts, one tool each, `atlas_<op>`, the same answers kb.mjs
 * gives (tools/src/kb/cli.ts), called in-process over one warm corpus instead
 * of one process per question.
 *
 *   atlas_find     a symptom or question → ranked pages        kb.mjs find --json
 *   atlas_brief    a design question → a cited brief           kb.mjs brief
 *   atlas_get      one page, or one block of it                kb.mjs get
 *   atlas_record   the page as data, kb-record/1               kb.mjs record
 *   atlas_related  the page's typed neighbours and themes      kb.mjs related
 *   atlas_resolve  checks a citation                           kb.mjs resolve --json
 *   atlas_doc      one retrieval document, kb-rag/1            kb.mjs doc
 *   atlas_ls       the catalog, filtered                       kb.mjs ls
 *   atlas_reindex  the vector store brought level (writes)     kb.mjs reindex --json
 *
 * Each tool's arguments, descriptions, annotations and handler are its
 * operation's, so a tool and a kb.mjs flag cannot drift. The annotations say
 * every tool but atlas_reindex is read-only, none is destructive, every one
 * is idempotent and none reaches past the operator's tree. With `json`, a
 * tool answers the bytes `kb.mjs <op> --json` prints. The errors follow one table
 * (docs/concepts/retrieval-contract.md): a call the knowledge base refuses
 * (kb.mjs exit 1) is `isError: true` with the CLI's own message, and so are
 * arguments that do not fit a tool's schema and a call kb.mjs reads as
 * malformed (exit 2), so the model that made the call reads what to mend; an
 * unknown tool is a JSON-RPC `-32602`, as the protocol asks; a crash is a
 * JSON-RPC `-32603` that says `internal error`, its own message on stderr,
 * and never a result.
 * The wire format is tools/src/mcp/protocol.ts.
 *
 * A tool that answers one JSON object on every call (atlas_find,
 * atlas_reindex) publishes its `outputSchema`, and its result carries the
 * object as `structuredContent` beside the text. `tools/list` leaves out
 * atlas_reindex when no store is set.
 *
 * Every string argument is held to the length and, where it names something
 * in the tree, the pattern its schema publishes, and no value that reaches
 * kb.mjs may start with `-`: kb.mjs reads such a word as a flag, so
 * `atlas_record {id: "--all"}` would answer every record in the tree.
 *
 * `atlas_find` ranks by two lanes. `lane: "keyword"` is kb.mjs `find`;
 * `lane: "hybrid"` combines that ranking with cosine over a vector store
 * through tools/src/rag/lane.ts. A call that names no lane takes the hybrid
 * lane when ATLAS_RAG_STORE is set and the keyword lane when it is not. The
 * store is ATLAS_RAG_STORE (`sqlite:<path>` or `file:<path>`, relative to the
 * root) and the embedder ATLAS_RAG_EMBED, else the one the store records; the
 * server hands kb.mjs its env and its one warm lane, whose vectors are kept
 * until the store's file changes. A hybrid call that falls back answers the
 * keyword envelope with `fallback` saying why, and one stderr line.
 *
 * The corpus is read once and kept, so a second `find` costs a fraction of
 * the first. Once at the start of each call the server stats every file under
 * docs/ and reads the corpus afresh when any changed, so a page edited while
 * the server runs is answered as it now stands; the whole call then answers
 * from that one corpus, however many times it reads it, and two calls in
 * flight at once each keep their own.
 *
 * The handshake's `serverInfo` carries the workspace's version and, beside the
 * name and version the protocol asks for, `contract: "kb-mcp/1"`: the tool
 * list and the `atlas_find` envelope are published as
 * tools/src/contract/schema/kb-mcp-1.json, and a client that knows only that
 * major refuses another.
 *
 * It writes nothing to the tree but kb.mjs's own derived cache, except
 * `atlas_reindex`, which writes site/dist/rag and the operator's store; and
 * nothing to stdout but JSON-RPC; anything else goes to stderr.
 *
 * usage: node_modules/.bin/tsx tools/src/mcp/server.ts [--root <dir>]
 *        ATLAS_RAG_STORE=sqlite:tmp/rag.sqlite node_modules/.bin/tsx tools/src/mcp/server.ts
 */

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

/** The protocol revision answered when the client asks for one this server does not know. */
export const PROTOCOL_VERSION = '2025-11-25';

/** The revisions whose tool calls have the shape this server speaks; a client asking for one gets it back. */
export const KNOWN_VERSIONS: ReadonlySet<string> = new Set(['2024-11-05', '2025-03-26', '2025-06-18', PROTOCOL_VERSION]);

/** The name the server gives in its handshake. */
export const SERVER_NAME = 'software-design-atlas';

/** The server's name for a person, as a client may show it. */
export const SERVER_TITLE = 'Software Design Atlas';

/**
 * What the handshake tells the client's model of the tools together, which no
 * one tool's description can: the order to call them in and how to cite. A
 * client may put it in every session's context, so it stays under 700
 * characters.
 */
export const INSTRUCTIONS = [
  'A knowledge base of design patterns, hazards, principles, themes and worked system designs, for grounding a design answer in cited pages.',
  'Start from the problem in plain words with atlas_brief, or atlas_find for the matches alone.',
  'Then read only the blocks you need with atlas_get, several in one call: "usage,tradeoffs" of a pattern, "causes,mitigation" of a hazard; a whole page answers as an outline.',
  'Cite with the lines under "## cites", <page id>#<element>@<fp>, and check one you kept with atlas_resolve.',
  'atlas_related gives a page\'s neighbours and atlas_ls what an area holds. atlas_record is a page as data, for programs.',
].join(' ');

/** How long after the handshake the pages are read ahead, in milliseconds, so the client's first requests go first. */
export const WARM_DELAY_MS = 100;

/** The usage line misuse prints. */
export const USAGE = 'usage: node_modules/.bin/tsx tools/src/mcp/server.ts [--root <dir>]';

/** One tool: an operation of tools/src/kb/ops.ts under its MCP name, with the input schema and annotations `tools/list` publishes. */
export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: InputSchema;
  /** The hints a client reads before it calls: the title, read-only or not, never destructive, idempotent, closed world. */
  readonly annotations: Annotations;
  /** A few words a person reads in a tool picker; the annotations carry them too, for a client of an older revision. */
  readonly title: string;
  /** The JSON Schema of `structuredContent`, for a tool that answers one JSON object on every call. */
  readonly outputSchema?: JsonSchema;
  /** The operation it answers. */
  readonly op: Op;
}

/** Every tool, in the order `tools/list` shows them: one per operation, `atlas_<op>`, built from what the operation publishes. */
export const TOOLS: readonly Tool[] = OPS.map((op) => {
  const p = publishedOf(op);
  return { name: p.tool, description: p.description, inputSchema: p.inputSchema, annotations: p.annotations, title: p.title, ...(op.output === undefined ? {} : { outputSchema: op.output }), op };
});

/**
 * A result over MCP: where its tool publishes an `outputSchema`, the object
 * its text holds comes beside the text, as a client that knows the schema
 * expects. An error result is its text alone.
 */
function withObject(params: unknown, r: ToolResult): ToolResult {
  const tool = TOOLS.find((t) => t.name === (params as { name: string }).name) as Tool;
  return tool.outputSchema === undefined || r.isError === true ? r : { ...r, structuredContent: JSON.parse(textOf(r)) as unknown };
}

/** A tool as `tools/list` shows it: all of it but the operation behind it. */
export function listedTool({ op: _op, ...listed }: Tool): Omit<Tool, 'op'> {
  return listed;
}

const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

/** How long one walk of docs/ answers every `stampOf` call over the same root, in milliseconds. */
export const STAMP_WINDOW_MS = 250;

/** Each root's last stamp and the clock reading that took it. */
const stamps = new Map<string, { readonly at: number; readonly value: string }>();

/** The files under `dir`, depth first, in the file system's directory order. */
function* filesUnder(dir: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) yield* filesUnder(abs);
    else yield abs;
  }
}

/**
 * Every file under docs/ as path, size and modified time, hashed: it changes
 * when a page or a data file does. Directory order is the file system's, which
 * holds between two reads of an unchanged tree; a reorder costs one rebuild.
 * A walk answers every call over the same root for STAMP_WINDOW_MS by `now`,
 * so a burst of calls stats the tree once; an edit is seen by the first call
 * after the window.
 */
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

/** The program's version, from the workspace's package.json beside the program; read once per process and directory. */
export function versionOf(repo: string = REPO): string {
  let v = versions.get(repo);
  if (v === undefined) {
    v = (JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')) as { version: string }).version;
    versions.set(repo, v);
  }
  return v;
}

/** V8's `gc` with the options it takes, reached from a context of its own so the program's global scope gains nothing. */
let collect: ((options: { type: 'major'; execution: 'sync'; flavor: 'last-resort' }) => void) | null = null;

/**
 * One full, compacting collection that hands the heap's free pages back to the
 * system. Cutting the retrieval set parses every page of docs/ (about 9 GB of
 * short-lived allocations for 9 MB of markdown), which grows V8's heap to
 * about three times what stays alive; V8 keeps those pages, so without this
 * the server's resident set stays near the peak. It frees only what nothing
 * references, so no answer changes. The `--expose-gc` flag set here only
 * installs `gc` in contexts made after it, as jest's leak detector reads it.
 */
export function compactHeap(): void {
  if (collect === null) {
    v8.setFlagsFromString('--expose-gc');
    collect = vm.runInNewContext('gc') as typeof collect;
  }
  (collect as NonNullable<typeof collect>)({ type: 'major', execution: 'sync', flavor: 'last-resort' });
}

/** The `initialize` result: the client's protocol revision when this server knows it, else its own. */
function initializeResult(params: unknown): unknown {
  const asked = isObject(params) ? params['protocolVersion'] : undefined;
  return {
    protocolVersion: typeof asked === 'string' && KNOWN_VERSIONS.has(asked) ? asked : PROTOCOL_VERSION,
    capabilities: { tools: {} },
    // MCP's Implementation object is open: a key beyond name and version
    // reaches the client, and a client that does not know it ignores it.
    serverInfo: { name: SERVER_NAME, version: versionOf(), contract: CONTRACTS.mcp, title: SERVER_TITLE },
    instructions: INSTRUCTIONS,
  };
}

/**
 * The server's state: the root, the corpus over it, kept until a file under
 * docs/ changes, and the hybrid lane (tools/src/rag/lane.ts), whose vectors
 * are kept until the store's file changes and whose retrieval set is kept
 * with the corpus. `log` takes one stderr line. `stamp` reads the docs/
 * stamp, `stampOf` unless a test counts its calls. Each call runs its
 * operation's handler against this state, as the operation's OpContext. A
 * call after which the lane has read the store's vectors or cut a retrieval
 * set afresh ends with `compact`, `compactHeap` unless a test counts its calls.
 */
export class Atlas implements OpContext {
  readonly root: string;
  readonly env: Env;
  /** The hybrid lane over this root and env; its lines reach `log` with the server's `mcp: ` prefix. */
  readonly lane: HybridLane;
  readonly #log: (line: string) => void;
  readonly #stampOf: (root: string) => string;
  readonly #compact: () => void;
  /** The lane's `loads` when the heap was last compacted. */
  #compacted = 0;
  #closed = false;
  #corpus: Corpus | null = null;
  #stamp = '';
  /** The corpus of the call in flight, so one call stamps docs/ once however often it reads the corpus, and who waits for it. */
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
    // A corpus the caller already read over this root serves until the docs/
    // stamp moves, so a program driving several surfaces parses the pages once.
    if (seed !== null) {
      this.#corpus = seed;
      this.#stamp = stamp(root);
    }
    this.lane = new HybridLane(root, env, (line) => log(`mcp: ${line}`));
  }

  /**
   * One kb.mjs run over the call's corpus, with the server's env and lane:
   * exit 0 is its stdout; 1 is an error result, its stderr, or its stdout
   * when only that was printed (`resolve`); 2 is a MisfitCall with its stderr.
   * A value that starts with `-` is a MisfitCall before kb.mjs runs,
   * since kb.mjs would read it as a flag.
   */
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

  /** One stderr line, with the server's `mcp: ` prefix. */
  log(line: string): void {
    this.#log(`mcp: ${line}`);
  }

  /** The `## cites` footer of the blocks an answer holds: each element of each, as rag.ts cites it; a block itself when it pins none. */
  citeFooter(id: string, blocks: readonly string[]): string {
    const slug = this.corpus().need(id).slug;
    const docs = this.pageDocs(slug);
    const lines = blocks.flatMap((block) => {
      const cites = docs.filter((d) => d.meta.block === block).flatMap((d) => d.meta.cite.filter((c) => c.includes('@')));
      return cites.length === 0 ? [`${slug}#${block}`] : cites;
    });
    return ['## cites', '', ...new Set(lines)].join('\n');
  }

  /**
   * The corpus: inside a call, the one the call started with; outside one,
   * read afresh when a file under docs/ changed since it was read.
   */
  corpus(): Corpus {
    return this.#call.getStore()?.corpus ?? this.#fresh();
  }

  /** The corpus, read afresh when the docs/ stamp moved since it was read. */
  #fresh(): Corpus {
    const stamp = this.#stampOf(this.root);
    if (this.#corpus === null || stamp !== this.#stamp) {
      this.#corpus = new Corpus(this.root);
      this.#stamp = stamp;
    }
    return this.#corpus;
  }

  /** One page's retrieval documents, built once per corpus (tools/src/rag/docs.ts); a page the corpus lacks is a KbError. */
  pageDocs(slug: string): readonly RagDoc[] {
    return pageDocs(this.corpus(), slug);
  }

  /** One JSON-RPC method: the result, or an RpcError. Arguments that do not fit their tool are a result, with `isError`, so the model reads why. */
  async handle(method: string, params: unknown, caller?: Caller): Promise<unknown> {
    switch (method) {
      case 'initialize':
        return initializeResult(params);
      case 'notifications/initialized':
        setTimeout(() => void this.warm(), WARM_DELAY_MS).unref();
        return null;
      case 'notifications/cancelled':
        // protocol.ts has ended the request it names; nothing is left to do here.
        return null;
      case 'ping':
        return {};
      case 'tools/list':
        // A server with no store has nothing to reindex, so it does not offer to; a call answers why.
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

  /**
   * Read every page's search text ahead of the first call, which would
   * otherwise wait a second or two for it: a page at a time, so a request that
   * comes meanwhile is answered between two pages. It leaves the store's
   * vectors to the first hybrid search: they hold several hundred megabytes, which
   * a session that never searches should not pay for. A failure is one line on
   * stderr, and the call that needs the pages reports its own.
   */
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

  /** End what runs between calls, so the program can exit. */
  close(): void {
    this.#closed = true;
  }

  /**
   * One `tools/call`: the tool's result, an RpcError for an unknown tool, or a
   * MisfitCall for arguments that do not fit its schema. `caller` is who waits:
   * a call they give up on stops embedding, and a reindex tells them how far it is.
   */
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

  /** What a name written as words stands for, as `; did you mean "circuit-breaker"`; nothing for an id already written as one. */
  #meant(id: unknown): string {
    const slug = typeof id === 'string' ? idOf(id.slice(0, MAX_ID)) : '';
    if (slug === '' || slug === id) return '';
    const corpus = this.#fresh();
    const near = corpus.page(slug) === undefined ? corpus.near(slug) : [slug];
    return near.length === 0 ? '' : `; did you mean "${near.join('", "')}"`;
  }

  /** Compact the heap when the lane walked every document since the last compaction: the garbage that leaves is most of the server's resident set. */
  #settle(): void {
    const loads = this.lane.loads;
    if (loads === this.#compacted) return;
    this.#compacted = loads;
    this.#compact();
  }
}

/** The environment variables the program reads, each with what it does; the help prints them in this order. */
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

/** The help text: the usage line and each tool with the first sentence of its description. */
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

/** The streams a run reads and writes. */
export interface Streams {
  readonly stdin: Readable;
  readonly stdout: Writable;
  readonly stderr: Writable;
}

/**
 * The whole program: 0 after `--help`, or once stdin ends; 2 on misuse, an
 * unknown argument or a root that holds no knowledge base.
 */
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

/**
 * Run as a program when this file is the entry point. A client that goes away
 * mid-answer ends the writes quietly, as kb.mjs does.
 */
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
