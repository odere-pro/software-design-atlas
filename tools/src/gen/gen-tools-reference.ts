import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { run } from '../kb/cli.js';
import { Corpus } from '../kb/corpus.js';
import { CLI_SUPERSET, cliLineOf, kbCallOf, OPS, ruleOf, textOf, type Op, type OpArgs, type OpName } from '../kb/ops.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { emit, fileStamp } from '../lib/generated.js';
import { createHttpServer } from '../mcp/http.js';
import { Atlas, type ToolResult } from '../mcp/server.js';
import { hashEmbedder } from '../rag/embed.js';
import { ragOf } from '../rag/rag.js';
import { fileStore } from '../rag/store.js';
import { sync } from '../rag/sync.js';

import { cell } from './gen-gates.js';

export const OUT = 'docs/reference/tools.md';
export const SRC = 'tools/src/kb/ops.ts';
export const GENERATOR = 'tools/src/gen/gen-tools-reference.ts';
export const FIX = 'make tools-reference';

export const SHOWN_LINES = 40;

const KB_ENV = {} as const;

const FIXTURE_ENV = { ATLAS_RAG_STORE: 'file:tmp/rag.json', ATLAS_RAG_EMBED: 'hash' } as const;

const TOKEN = 'tools-reference';

const SHAPE: Readonly<Record<OpName, OpArgs>> = {
  find: { limit: 3 },
  brief: { limit: 2, json: true },
  get: { json: true },
  record: {},
  related: { json: true },
  resolve: {},
  doc: { json: true },
  ls: { json: true },
  reindex: {},
};

const REINDEX_EXAMPLE: OpArgs = { ids: ['breaker'], dry: true };

export const EXAMPLES: Readonly<Record<OpName, OpArgs>> = Object.fromEntries(
  OPS.map((op) => [op.name, op.name === 'reindex' ? REINDEX_EXAMPLE : { ...op.example, ...SHAPE[op.name] }]),
) as Record<OpName, OpArgs>;

export interface Answered {
  readonly cli: string;
  readonly mcp: string;
  readonly http: string;
}

export const normalized = (text: string): string => text.replace(/("seconds":\s*)[0-9.]+/g, '$10');

export function agreed(op: OpName, a: Answered): { readonly text: string } | { readonly problem: string } {
  const cli = normalized(a.cli);
  for (const [surface, text] of [['MCP', a.mcp], ['HTTP', a.http]] as const) {
    if (normalized(text) !== cli) return { problem: `${op}: the ${surface} answer differs from kb.mjs's for ${JSON.stringify(EXAMPLES[op])}` };
  }
  return { text: cli };
}

async function post(port: number, name: string, args: OpArgs): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${String(port)}/tools/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(args),
  });
  const body = (await res.json()) as ToolResult;
  return res.status === 200 ? textOf(body) : `HTTP ${String(res.status)}: ${JSON.stringify(body)}`;
}

async function answerOver(root: string, env: Readonly<Record<string, string>>, ops: readonly Op[], out: Map<OpName, Answered>): Promise<void> {
  const corpus = new Corpus(root);
  const atlas = new Atlas(root, env, () => undefined, undefined, corpus);
  const server: http.Server = createHttpServer(new Atlas(root, env, () => undefined, undefined, corpus), { host: '127.0.0.1', token: TOKEN, cors: [], logBodies: false, log: () => undefined });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    for (const op of ops) {
      const args = EXAMPLES[op.name];
      const lines: string[] = [];
      const errs: string[] = [];
      const code = await run(kbCallOf(op, args, true).argv, { out: (l) => lines.push(l), err: (l) => errs.push(l) }, corpus, { env: { ...env } });
      const cli = code === 0 ? lines.join('\n') : `exit ${String(code)}: ${errs.join('\n')}`;
      const result = (await atlas.handle('tools/call', { name: `atlas_${op.name}`, arguments: args })) as ToolResult;
      out.set(op.name, { cli, mcp: result.isError === true ? `isError: ${textOf(result)}` : textOf(result), http: await post(port, `atlas_${op.name}`, args) });
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

export async function answersIn(root: string, scratch: string): Promise<Map<OpName, Answered>> {
  writeRecordFixture(scratch);
  const set = ragOf(new Corpus(scratch));
  const docs = set.rows.map((row, i) => ({ row, body: set.docs[i]?.body as string }));
  await sync({ docs, store: fileStore(path.join(scratch, 'tmp/rag.json')), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint: set.header.fingerprint });
  const answered = new Map<OpName, Answered>();
  await answerOver(root, KB_ENV, OPS.filter((op) => op.name !== 'reindex'), answered);
  await answerOver(scratch, FIXTURE_ENV, OPS.filter((op) => op.name === 'reindex'), answered);
  return new Map(OPS.map((op) => [op.name, answered.get(op.name) as Answered]));
}

const prose = (s: string): string => s.replace(/</g, '&lt;');

const typeOf = (op: Op, key: string): string => {
  const arg = op.args[key] as NonNullable<Op['args'][string]>;
  return arg.type === 'array' ? `list of ${arg.items?.type ?? 'string'}` : arg.type;
};

export function shownAnswer(text: string): string[] {
  const pretty = JSON.stringify(JSON.parse(text) as unknown, null, 2).split('\n');
  const hash = createHash('sha256').update(text).digest('hex').slice(0, 16);
  const more = pretty.length - SHOWN_LINES;
  return [
    '```json',
    ...pretty.slice(0, SHOWN_LINES),
    '```',
    '',
    `${more > 0 ? `… ${String(more)} more line${more === 1 ? '' : 's'}. ` : ''}The whole answer, as each surface sends it, has the sha256 \`${hash}…\`.`,
  ];
}

export const REINDEX_NOTE =
  'This answer comes from a dry run over a fixture store, the record fixture (`writeRecordFixture` in `tools/src/lib/fixtures.ts`), whose pages are named `breaker` and the like, synced with the `hash` embedder, since the real store is the operator\'s: against yours, name a page of the Atlas, such as `circuit-breaker`.';

function section(op: Op, answer: string): string[] {
  const args = EXAMPLES[op.name];
  const tool = `atlas_${op.name}`;
  const rpc = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } });
  const auth = op.writes ? ` -H "authorization: Bearer $ATLAS_HTTP_TOKEN"` : '';
  const rows = Object.entries(op.args).map(([key, arg]) => {
    const name = key === op.positional?.arg ? `\`${key}\` (the words after \`${op.name}\`)` : `\`${key}\`${arg.servers === true ? ' (MCP and HTTP only)' : ''}`;
    return `| ${name} | ${typeOf(op, key)} | ${op.required.includes(key) ? 'yes' : 'no'} | ${cell(prose(ruleOf(arg)))} | ${arg.default === undefined ? '—' : String(arg.default)} | ${cell(prose(arg.description))} |`;
  });
  return [
    `## ${op.name}: ${op.title}`,
    '',
    `\`kb.mjs ${op.name}\` · MCP \`${tool}\` · HTTP \`/tools/${tool}\`${op.writes ? ' · writes' : ''}`,
    '',
    prose(op.description),
    '',
    '| Argument | Type | Required | Rule | Default | What it means |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    `### ${op.name} on three surfaces`,
    '',
    '```bash',
    cliLineOf(op, args),
    '```',
    '',
    '```bash',
    `curl -s -H 'content-type: application/json'${auth} localhost:8787/tools/${tool} -d '${JSON.stringify(args)}'`,
    '```',
    '',
    '```bash',
    `echo '${rpc}' | make mcp`,
    '```',
    '',
    `### What ${op.name} answers`,
    '',
    ...(op.name === 'reindex' ? [REINDEX_NOTE, ''] : []),
    ...shownAnswer(answer),
    '',
  ];
}

export function render(answers: ReadonlyMap<OpName, string>): string {
  return [
    '---',
    'title: Tools reference',
    'description: Every operation of the Atlas on the command line, over MCP and over HTTP, with one call each and what it answers.',
    'area: reference',
    'owner: Oleksandr Derechei',
    'tags: [testing, readability]',
    'status: stable',
    `source: ${SRC}`,
    '---',
    '',
    fileStamp(GENERATOR, SRC),
    '',
    '# Tools reference',
    '',
    `The Software Design Atlas answers ${String(OPS.length)} operations on three surfaces: the command line, \`node scripts/kb.mjs <op>\`; the MCP server, \`make mcp\`, as the tool \`atlas_<op>\`; and the HTTP server, \`make http\`, at \`/tools/atlas_<op>\`. One table, \`${SRC}\`, builds all three, so an argument has one name, one rule and one default everywhere. The command line keeps a superset no server serves: ${CLI_SUPERSET.map((c) => `\`${c}\``).join(', ')} and the writers.`,
    '',
    'What each surface promises, and its errors, is the [retrieval contract](../concepts/retrieval-contract.md). The same table answers live on each surface:',
    '',
    '- `node scripts/kb.mjs <op> --help` prints one operation with its flags, rules and an example; `node scripts/kb.mjs spec --json` prints the whole table.',
    '- `GET /openapi.json` on a running `make http` is the OpenAPI 3.1 document, and `GET /docs` shows it in Swagger UI; the built site carries the same document as `openapi.json`.',
    '- `tools/list` on `make mcp` carries each tool\'s schema and annotations; `make mcp-inspect` opens the server in the MCP Inspector.',
    '',
    'Every example below is the one `kb.mjs <op> --help` prints, run against the Atlas itself, so a command copied from here answers from this repository. The answers are the Atlas\'s at the time this page was generated, on the keyword lane with no vector store set, made on all three surfaces by this page\'s generator, which fails when the surfaces disagree. A page edit can change them: `make gen` (or `make tools-reference`) makes them again, and **Tools reference in sync** in `make validate` fails on any byte that moved. Only reindex runs over a fixture store, and its section says so. A reindex\'s `seconds` is the clock\'s and shows as 0.',
    '',
    ...OPS.flatMap((op) => section(op, answers.get(op.name) as string)),
    '## Next steps',
    '',
    'When this page and a surface disagree, the triage page says which surface moved and what to rerun.',
    '',
    '- [Triage a red gate](triage.md#tools-reference-in-sync) — the tools reference and its examples.',
    '',
  ].join('\n');
}

export const spec: GateSpec = {
  name: 'tools-reference-fresh',
  usage: 'usage: gen-tools-reference [--check]   (--check exits 1 if docs/reference/tools.md is stale or a surface disagrees)',
  flags: ['--check'],
  async run(ctx: GateContext): Promise<string> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-reference-'));
    let answered: Map<OpName, Answered>;
    try {
      answered = await answersIn(ctx.root, dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const answers = new Map<OpName, string>();
    for (const [op, a] of answered) {
      const r = agreed(op, a);
      if ('problem' in r) ctx.fail(OUT, `${r.problem} — the three surfaces answer one table; find the surface that moved`);
      else answers.set(op, r.text);
    }
    if (answers.size < OPS.length) return '';
    const result = emit(ctx, { out: OUT, wanted: render(answers), fixCommand: FIX, stamp: fileStamp(GENERATOR, SRC) });
    const count = `${String(OPS.length)} operations on 3 surfaces`;
    if (ctx.flags.has('--check')) return `[tools-reference-fresh] ${OUT} is in sync with ${SRC} (${count})`;
    if (result === 'wrote') return `[tools-reference-fresh] wrote 1 of 1 file: ${OUT} (${count})`;
    if (result === 'skipped') return `[tools-reference-fresh] left ${OUT} alone: it does not carry this generator's stamp`;
    return `[tools-reference-fresh] wrote 0 of 1 file: ${OUT} already matches ${SRC}`;
  },
};

main(spec, import.meta.url);
