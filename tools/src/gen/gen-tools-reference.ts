/**
 * Render docs/reference/tools.md whole from the operation table
 * (tools/src/kb/ops.ts), and make it the test oracle of its own examples.
 *
 * One section per operation: its description, its arguments as a table (type,
 * required, the rule in words, the default, what it means), then one example
 * call written for each surface, the kb.mjs command line, a `curl` to the HTTP
 * server and the JSON-RPC line for `make mcp`, and what that call answers.
 *
 * The answer is not written by hand. Each run makes every example on all
 * three surfaces: kb.mjs in-process, `tools/call` on an MCP `Atlas`, and a
 * POST to an HTTP server on a free loopback port. Every operation but reindex
 * runs over the knowledge base at the gate's root, the Atlas itself, on the
 * keyword lane with no vector store, so a reader who copies a command gets
 * the answer the page shows. Reindex runs over the record fixture
 * (`writeRecordFixture`) in a temporary folder with a `file:` store synced
 * with the `hash` embedder, since the real store is the operator's and a
 * reindex reports what the store holds. The three answers must be the same bytes,
 * a reindex's `seconds` aside, which the clock writes and the page shows as
 * 0; a surface that answers otherwise is a finding and nothing is written.
 * The page then shows the answer, pretty-printed and cut to its first lines,
 * with the sha256 of the whole, so `--check` fails on any byte of any surface
 * that moved, past the cut too. One gate, `tools-reference-fresh`, therefore
 * holds both the page and the examples: a second gate that ran the examples
 * again would prove nothing this one does not.
 *
 * The examples are each operation's own `example` from the table, the one
 * `kb.mjs <op> --help` prints, with the arguments that make every surface
 * answer JSON and keep a list short. What they answer therefore moves with
 * the pages too: an edit to a page an example reads leaves this page stale
 * until `make gen` runs.
 *
 * Usage: gen-tools-reference            (rewrites docs/reference/tools.md)
 *        gen-tools-reference --check    (exit 1 if the page is stale or a surface disagrees)
 */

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
/** The repair a stale page names. */
export const FIX = 'make tools-reference';

/** How many lines of an answer the page shows. */
export const SHOWN_LINES = 40;

/**
 * The environment over the Atlas: no store, so find answers on the keyword
 * lane whatever the shell that runs the gate has set.
 */
const KB_ENV = {} as const;

/** The store and embedder the reindex example reads over the fixture. */
const FIXTURE_ENV = { ATLAS_RAG_STORE: 'file:tmp/rag.json', ATLAS_RAG_EMBED: 'hash' } as const;

/** The token the HTTP server is started with, so the tool that writes answers there too. */
const TOKEN = 'tools-reference';

/**
 * What the page adds to an operation's own example: JSON from every operation
 * that can answer text, so all three surfaces answer the same bytes, and a
 * limit that keeps a list short.
 */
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

/**
 * The reindex example: a dry run, which embeds and writes nothing, naming a
 * fixture page, since it runs over the fixture store.
 */
const REINDEX_EXAMPLE: OpArgs = { ids: ['breaker'], dry: true };

/** One example call per operation: its own example over the Atlas, and reindex's over the fixture. */
export const EXAMPLES: Readonly<Record<OpName, OpArgs>> = Object.fromEntries(
  OPS.map((op) => [op.name, op.name === 'reindex' ? REINDEX_EXAMPLE : { ...op.example, ...SHAPE[op.name] }]),
) as Record<OpName, OpArgs>;

/** What each surface answered one example: the CLI's stdout, the MCP result's text and the HTTP body's text. */
export interface Answered {
  readonly cli: string;
  readonly mcp: string;
  readonly http: string;
}

/** An answer with the clock's one value written as 0: a reindex's `seconds`. */
export const normalized = (text: string): string => text.replace(/("seconds":\s*)[0-9.]+/g, '$10');

/**
 * The one answer the three surfaces agree on, or why they do not: a surface
 * that failed, or whose bytes differ from the CLI's once the clock is set
 * aside.
 */
export function agreed(op: OpName, a: Answered): { readonly text: string } | { readonly problem: string } {
  const cli = normalized(a.cli);
  for (const [surface, text] of [['MCP', a.mcp], ['HTTP', a.http]] as const) {
    if (normalized(text) !== cli) return { problem: `${op}: the ${surface} answer differs from kb.mjs's for ${JSON.stringify(EXAMPLES[op])}` };
  }
  return { text: cli };
}

/** One POST of `args` to the tool `name` on the server at `port`: the result's text, or a line naming the status. */
async function post(port: number, name: string, args: OpArgs): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${String(port)}/tools/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(args),
  });
  const body = (await res.json()) as ToolResult;
  return res.status === 200 ? textOf(body) : `HTTP ${String(res.status)}: ${JSON.stringify(body)}`;
}

/**
 * The examples of `ops` on all three surfaces, over the knowledge base at
 * `root` with `env`. The three surfaces share one corpus, so a root with no
 * disk cache parses every page once.
 */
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

/**
 * Every example on all three surfaces, in the table's order: every operation
 * but reindex over the Atlas at `root`, and reindex over the record fixture
 * written into `scratch` with a store synced beside it.
 */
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

/**
 * Words from the table as markdown prose: a `<` written as its entity, since
 * a description such as `<page id>#<element id>` would otherwise open an HTML
 * tag, and in a table cell the column divider escaped too.
 */
const prose = (s: string): string => s.replace(/</g, '&lt;');

/** An argument's type as the table shows it: a list names its items' type. */
const typeOf = (op: Op, key: string): string => {
  const arg = op.args[key] as NonNullable<Op['args'][string]>;
  return arg.type === 'array' ? `list of ${arg.items?.type ?? 'string'}` : arg.type;
};

/** An answer as the page shows it: pretty-printed, cut to SHOWN_LINES, then how many more lines and the hash of the whole. */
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

/** The one sentence the reindex section carries, since its answer is not the Atlas's. */
export const REINDEX_NOTE =
  'This answer comes from a dry run over a fixture store, the record fixture (`writeRecordFixture` in `tools/src/lib/fixtures.ts`), whose pages are named `breaker` and the like, synced with the `hash` embedder, since the real store is the operator\'s: against yours, name a page of the Atlas, such as `circuit-breaker`.';

/** One operation's section: description, arguments, the call on three surfaces, and its answer. */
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

/** The whole page, from each operation's agreed answer. */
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
