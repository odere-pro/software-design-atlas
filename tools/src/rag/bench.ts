/**
 * The RAG benchmark: how fast each retrieval lane answers the search oracle's
 * questions, how large the store is, with `--cold`, how long one `kb.mjs find`
 * takes from the command line, and, with `--mcp`, how much memory the MCP
 * server holds once it has answered. A measurement, not a check gate: timing
 * on a shared runner is noisy, so `make validate` never runs it. It keeps the
 * gate contract (tools/src/lib/gate.ts) all the same, so a `--budgets` run can
 * fail a nightly on a ceiling.
 *
 *     node_modules/.bin/tsx tools/src/rag/bench.ts --store sqlite:tmp/rag.sqlite [--embed hash|ollama:<model>|openai-compatible:<model>] [--rag site/dist/rag] [--out tmp/rag-bench.json] [--budgets docs/data/rag-budgets.json] [--cold] [--mcp] [--sync-seconds <s> --sync-docs <docs/s>]
 *
 * Every question of docs/data/search-oracle.json is asked twice: a warm-up
 * pass whose times are dropped, then the measured pass. Each question is
 * timed apart on four steps, with `performance.now()`:
 *
 *   keyword  the scorer kb.mjs `find` runs
 *   embed    the embedder's call alone, one question a call
 *   vector   the stored documents ranked against the embedded question
 *   hybrid   the keyword and vector rankings and their fusion, the embedding
 *            not counted
 *
 * The rankings are rankCase's in eval.ts, the code the recall eval judges,
 * at the hybrid lane's default settings. Each step reports p50, p95 and max
 * in milliseconds, nearest rank.
 *
 * The report, written to `--out` as JSON whatever the budgets say:
 *
 *     { version: 1, measured, corpus: { fingerprint, docs }, embedder,
 *       store: { path, bytes, vectors, dims }, sync: { seconds, docsPerSecond } | null,
 *       latencyMs: { keyword, embed, vector, hybrid: { p50, p95, max } },
 *       cold: { keyword, hybrid: { p50, p95, max } } | null,
 *       mcp: { rssMb } | null }
 *
 * `corpus` is read from `--rag`'s rag.json. `store.bytes` is the size of a
 * `sqlite:` store's file and 0 for a `file:` store, whose JSON text says
 * nothing about what a served store costs. `sync` records `--sync-seconds`
 * and `--sync-docs`, the two numbers sync.ts's summary line ends with, as
 * given; this program never runs a sync.
 *
 * `--cold` times `kb.mjs find <question>` from spawn to exit, a fresh process
 * a question, on the keyword lane (`--lane keyword`) and then the hybrid lane
 * (`--store` and `--embed`, this run's own). The questions are the oracle's
 * first COLD_QUESTIONS of COLD_WORDS words or more. Each lane first answers
 * one of them untimed, which fills the OS file cache, keeps the corpus's cut
 * on disk (cut.ts) and loads the embedding model, so `cold` is a cold process
 * on a warm machine. No find reads or keeps a question's embedding
 * (ATLAS_QUERY_CACHE=off), so each one is timed as a question asked for the
 * first time, however often the benchmark runs. The CLI is this
 * repository's, reading the tree under test through KB_ROOT.
 *
 * `--mcp` starts the server with ATLAS_RAG_STORE and ATLAS_RAG_EMBED set to
 * this run's store and embedder, sends `initialize` and MCP_CALLS `atlas_find`
 * calls, reads the process's resident set with `ps`, and stops it.
 *
 * Summary, on exit 0:
 *
 *     [rag-bench] keyword p95 <ms> ms · embed p95 <ms> · vector p95 <ms> · hybrid p95 <ms> · store <MB> MB · <n> vectors
 *
 * With `--cold` the line goes on:
 *
 *      · cold find keyword p50 <ms> ms · hybrid p50 <ms> ms
 *
 * `--budgets` names a file shaped `{version, updated, note, budgets}`, whose
 * `budgets` mirrors the report: each number in it is the ceiling for the
 * report's number at the same path, as `budgets.latencyMs.hybrid.p95`. A
 * measurement above its ceiling is a finding, exit 1; a ceiling on `cold` in a
 * run without `--cold`, or on `mcp` in one without `--mcp`, is a note.
 *
 * A budgets path that names no file, a store that is empty or of another
 * embedder, a `--rag` with no rag.json, one of `--sync-seconds` and
 * `--sync-docs` without the other, or either not a number from 0 is misuse,
 * exit 2. A budgets file or rag.json
 * that is not its shape, an oracle that is not its shape, or an MCP server
 * that does not answer is a finding. So is a cold find that fails, prints no
 * match or falls back from the hybrid lane, and, with `--cold`, an oracle with
 * no question long enough.
 */

import { spawn, spawnSync, type ChildProcessByStdio } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { parseArgs } from '../kb/args.js';
import { Session } from '../kb/cli.js';
import { Corpus } from '../kb/corpus.js';
import { isObject } from '../lib/data-json.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { embedderOf } from './embed.js';
import { LANES, oracleCases, rankCase, storedVectors, type Lane, type Ranker } from './eval.js';
import { DEFAULT_AGGREGATION, queryText, settingsOf } from './hybrid.js';
import { embedArgOf, messageOf, numberOf, OFFLINE_EMBED, storeArgOf } from './setup.js';
import { storeFileOf } from './store.js';

/** Where the report goes when `--out` is not given. */
export const DEFAULT_OUT = 'tmp/rag-bench.json';

/** The directory whose rag.json names the corpus when `--rag` is not given. */
const DEFAULT_RAG = 'site/dist/rag';

/** The `--store` value a missing one's message shows: the published store's shape. */
const STORE_EXAMPLE = 'sqlite:tmp/rag.sqlite';

/** How many `atlas_find` calls the MCP server answers before its memory is read: enough to load the store and the corpus. */
const MCP_CALLS = 5;

/** How long the MCP server has to answer each request; the first hybrid call loads every stored vector. */
const MCP_TIMEOUT_MS = 120_000;

/** The MCP protocol revision the probe's `initialize` asks for. */
const MCP_PROTOCOL_VERSION = '2025-06-18';

/** The client the probe names itself as in `initialize`. */
const MCP_CLIENT = { name: 'rag-bench', version: '1' } as const;

/** How many oracle questions `--cold` times on each lane: every one is a whole process, seconds long on the hybrid lane. */
const COLD_QUESTIONS = 5;

/** The fewest words a question `--cold` asks has: a symptom typed at a prompt, not a page's name. */
const COLD_WORDS = 3;

/** How long one cold find has to exit; the untimed first one may load the embedding model. */
const COLD_TIMEOUT_MS = 120_000;

/** The percentiles a spread reports, by nearest rank, besides the max. */
const P50 = 0.5;
const P95 = 0.95;

/** Decimal places a latency keeps, in milliseconds, and a resident set, in megabytes. */
const MS_PLACES = 2;
const MB_PLACES = 1;

/** Kibibytes in a mebibyte, and bytes in a kibibyte: `ps` reports kilobytes, the report megabytes. */
const KIB = 1024;

/** The steps the benchmark times, in the order the report and the summary list them. */
export const STEPS = ['keyword', 'embed', 'vector', 'hybrid'] as const;

export type Step = (typeof STEPS)[number];

/** One step's times over the measured pass, in milliseconds. */
export interface Spread {
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
}

/** The lanes `--cold` times, in the order it runs and reports them. */
export const COLD_LANES = ['keyword', 'hybrid'] as const;

export type ColdLane = (typeof COLD_LANES)[number];

/** What `--out` holds. */
export interface BenchReport {
  readonly version: 1;
  readonly measured: string;
  readonly corpus: { readonly fingerprint: string; readonly docs: number };
  readonly embedder: string;
  readonly store: { readonly path: string; readonly bytes: number; readonly vectors: number; readonly dims: number };
  readonly sync: { readonly seconds: number; readonly docsPerSecond: number } | null;
  readonly latencyMs: Readonly<Record<Step, Spread>>;
  readonly cold: Readonly<Record<ColdLane, Spread>> | null;
  readonly mcp: { readonly rssMb: number } | null;
}

/** The process the `--mcp` probe starts, from the repo's top level. */
export interface McpCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/**
 * The MCP server in one Node process. `node_modules/.bin/tsx` would run the
 * server in a child of its own, and `ps` on the launcher's pid would read the
 * launcher's memory, not the server's.
 */
let mcpCommand: McpCommand = { command: process.execPath, args: ['--import', 'tsx', 'tools/src/mcp/server.ts'] };

/** Replace the process `--mcp` starts, for a test's stub server; the returned function puts the server back. */
export function setMcpCommand(command: McpCommand): () => void {
  const before = mcpCommand;
  mcpCommand = command;
  return () => {
    mcpCommand = before;
  };
}

/** The program `--cold` runs: the kb.mjs beside this file, so the tree under test needs no copy of the tools. */
let kbProgram = fileURLToPath(new URL('../../../scripts/kb.mjs', import.meta.url));

/** Replace the program `--cold` runs, for a test's stub; the returned function puts kb.mjs back. */
export function setKbProgram(file: string): () => void {
  const before = kbProgram;
  kbProgram = file;
  return () => {
    kbProgram = before;
  };
}

/** Round to `places` decimals. */
const round = (n: number, places: number): number => Math.round(n * 10 ** places) / 10 ** places;

/** p50, p95 and max of `samples` by nearest rank, to a hundredth of a millisecond; all 0 for no sample. */
export function spread(samples: readonly number[]): Spread {
  if (samples.length === 0) return { p50: 0, p95: 0, max: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number): number => round(sorted[Math.max(Math.ceil(p * sorted.length) - 1, 0)] as number, MS_PLACES);
  return { p50: at(P50), p95: at(P95), max: at(1) };
}

/** The resident set of process `pid` in megabytes, as `ps` reports it on Darwin and Linux; an Error when `ps` names no such process. */
export function rssMbOf(pid: number): number {
  const r = spawnSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' });
  const kb = Number.parseInt(String(r.stdout).trim(), 10);
  if (!Number.isFinite(kb)) throw new Error(`ps reported no resident set for pid ${String(pid)}`);
  return round(kb / KIB, MB_PLACES);
}

/** A request the probe sent and waits on, settled by the answer whose id names it. */
interface Waiter {
  readonly resolve: () => void;
  readonly reject: (e: Error) => void;
}

/** The started MCP server, the requests it has yet to answer, and the last request id used. */
interface McpConn {
  readonly child: ChildProcessByStdio<Writable, Readable, null>;
  readonly waiting: Map<number, Waiter>;
  next: number;
}

/**
 * Start the MCP server from `root` with `env` and hear its answers: each
 * settles the waiter its id names, and the server's exit or a spawn error
 * rejects every request still waiting.
 */
function connect(root: string, env: NodeJS.ProcessEnv): McpConn {
  const child = spawn(mcpCommand.command, [...mcpCommand.args], { cwd: root, env, stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = new Map<number, Waiter>();
  const end = (e: Error): void => {
    for (const w of waiting.values()) w.reject(e);
    waiting.clear();
  };
  child.on('error', end);
  child.on('exit', (code, signal) => end(new Error(`the MCP server exited (code ${String(code)}, signal ${String(signal)}) before it answered`)));
  // A write to a server that has gone is an EPIPE on stdin. The exit that
  // follows carries the reason (its code and signal), so the stream error is
  // heard and dropped: unheard it would crash the run, and ending on it would
  // race the exit and report the pipe instead of the server. A pipe that
  // breaks without an exit is left to the request timeout.
  child.stdin.on('error', () => undefined);
  readline.createInterface({ input: child.stdout }).on('line', (line) => answer(waiting, line));
  return { child, waiting, next: 0 };
}

/** Settle the waiter one line of the server's stdout answers; a line that is not JSON or names no waiting id is skipped. */
function answer(waiting: Map<number, Waiter>, line: string): void {
  let msg: { id?: unknown; error?: { message?: unknown } };
  try {
    msg = JSON.parse(line) as typeof msg;
  } catch {
    return;
  }
  const w = typeof msg.id === 'number' ? waiting.get(msg.id) : undefined;
  if (w === undefined) return;
  waiting.delete(msg.id as number);
  if (msg.error === undefined) w.resolve();
  else w.reject(new Error(`the MCP server answered an error: ${String(msg.error.message)}`));
}

/** Send one JSON-RPC request and wait for its answer; rejects on an error answer, or with no answer past `timeoutMs`. */
function request(conn: McpConn, method: string, params: unknown, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    conn.next += 1;
    const id = conn.next;
    const timer = setTimeout(() => {
      conn.waiting.delete(id);
      reject(new Error(`the MCP server left ${method} unanswered for ${String(timeoutMs)} ms`));
    }, timeoutMs);
    conn.waiting.set(id, {
      resolve: () => {
        clearTimeout(timer);
        resolve();
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    conn.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}

/** The MCP handshake: `initialize`, awaited, then the `initialized` notification. */
async function handshake(conn: McpConn, timeoutMs: number): Promise<void> {
  await request(conn, 'initialize', { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: MCP_CLIENT }, timeoutMs);
  conn.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
}

/** One `atlas_find` call for each of `queries`, each awaited in turn, then the server's resident set. */
async function measure(conn: McpConn, queries: readonly string[], timeoutMs: number): Promise<number> {
  for (const q of queries) await request(conn, 'tools/call', { name: 'atlas_find', arguments: { q } }, timeoutMs);
  return rssMbOf(conn.child.pid as number);
}

/**
 * Start the MCP server from `root` with `env`, send `initialize` and one
 * `atlas_find` call for each of `queries`, each awaited in turn, then read the
 * server's resident set and stop it. Rejects when the server exits, answers
 * a JSON-RPC error, or leaves a request unanswered past `timeoutMs`.
 */
export async function mcpRssMb(root: string, env: NodeJS.ProcessEnv, queries: readonly string[], timeoutMs: number = MCP_TIMEOUT_MS): Promise<number> {
  const conn = connect(root, env);
  try {
    await handshake(conn, timeoutMs);
    return await measure(conn, queries, timeoutMs);
  } finally {
    conn.child.removeAllListeners('exit');
    conn.child.kill();
  }
}

/**
 * One `kb.mjs find` over the tree at `root` in a fresh process, in
 * milliseconds from spawn to exit. An Error naming the lane and the question
 * when it does not start, outlives `timeoutMs`, exits non-zero, prints no
 * match, or answers `hybrid` from another lane: a hybrid find that falls back
 * exits 0 with the keyword ranking, and its time is not the hybrid lane's.
 */
export function coldFindMs(root: string, lane: ColdLane, question: string, laneArgs: readonly string[], timeoutMs: number = COLD_TIMEOUT_MS): number {
  const t0 = performance.now();
  const r = spawnSync(process.execPath, [kbProgram, 'find', question, ...laneArgs], { cwd: root, env: { ...process.env, KB_ROOT: root, ATLAS_QUERY_CACHE: 'off' }, encoding: 'utf8', timeout: timeoutMs });
  const ms = performance.now() - t0;
  const failed = (what: string): Error => new Error(`${lane} lane, "${question}": ${what}`);
  if (r.error !== undefined) throw failed(r.error.message);
  if (r.status !== 0) throw failed(`kb.mjs find exited (code ${String(r.status)}, signal ${String(r.signal)}): ${r.stderr.trim()}`);
  if (!/^\d+ match\(es\)/m.test(r.stdout)) throw failed('kb.mjs find printed no match');
  if (lane === 'hybrid' && !/^lane: hybrid /m.test(r.stdout)) throw failed(`kb.mjs find did not answer on the hybrid lane: ${r.stdout.trim().split('\n').at(-1) as string}`);
  return ms;
}

/** Time the cold finds of `--cold` on each lane, one untimed run and then each question once; an Error at the first that fails. */
function coldOf(root: string, questions: readonly string[], store: string, embed: string): BenchReport['cold'] {
  const asked = questions.filter((q) => q.trim().split(/\s+/).length >= COLD_WORDS).slice(0, COLD_QUESTIONS);
  const first = asked[0];
  if (first === undefined) throw new Error(`the oracle holds no question of ${String(COLD_WORDS)} words or more`);
  const laneArgs: Record<ColdLane, readonly string[]> = { keyword: ['--lane', 'keyword'], hybrid: ['--store', store, '--embed', embed] };
  const timed = (lane: ColdLane): Spread => {
    coldFindMs(root, lane, first, laneArgs[lane]);
    return spread(asked.map((q) => coldFindMs(root, lane, q, laneArgs[lane])));
  };
  return { keyword: timed('keyword'), hybrid: timed('hybrid') };
}

/** A JSON file under `root`, or a finding against it and null when it is not JSON or not an object. */
function jsonObject(ctx: GateContext, abs: string): Record<string, unknown> | null {
  const rel = path.relative(ctx.root, abs);
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch {
    ctx.fail(rel, 'is not valid JSON');
    return null;
  }
  if (!isObject(data)) {
    ctx.fail(rel, 'is not a JSON object');
    return null;
  }
  return data;
}

/** The corpus `--rag`'s rag.json names; misuse when there is no rag.json, a finding when it is not its shape. */
function corpusOf(ctx: GateContext, dir: string): BenchReport['corpus'] | null {
  const abs = path.resolve(ctx.root, dir, 'rag.json');
  if (!fs.existsSync(abs)) throw new UsageError(`--rag ${dir} holds no rag.json; write it with make rag`);
  const data = jsonObject(ctx, abs);
  if (data === null) return null;
  const { fingerprint, documents } = data;
  if (typeof fingerprint !== 'string' || !Number.isInteger(documents)) {
    ctx.fail(path.relative(ctx.root, abs), 'needs a string `fingerprint` and a whole-number `documents`');
    return null;
  }
  return { fingerprint, docs: documents as number };
}

/** `--sync-seconds` and `--sync-docs` as the report records them, null when neither is given; one without the other is misuse. */
function syncOf(options: ReadonlyMap<string, string>): BenchReport['sync'] {
  const seconds = options.get('--sync-seconds');
  const docs = options.get('--sync-docs');
  if (seconds === undefined && docs === undefined) return null;
  if (seconds === undefined || docs === undefined) throw new UsageError('--sync-seconds and --sync-docs go together: the two numbers make rag-sync prints last');
  return { seconds: numberOf('--sync-seconds', seconds, 0), docsPerSecond: numberOf('--sync-docs', docs, 0) };
}

/** Every number in `tree`, by its dotted path, in key order. */
function leaves(tree: Record<string, unknown>, prefix = ''): [string, unknown][] {
  return Object.entries(tree).flatMap(([key, v]): [string, unknown][] => (isObject(v) ? leaves(v, `${prefix}${key}.`) : [[`${prefix}${key}`, v]]));
}

/** The value at a dotted path of `tree`; undefined when the path leaves it. */
function at(tree: unknown, dotted: string): unknown {
  return dotted.split('.').reduce<unknown>((v, key) => (isObject(v) ? v[key] : undefined), tree);
}

/**
 * Judge `report` against the budgets file at `given`: a finding for each
 * measurement above its ceiling, and for a file not its shape or a ceiling
 * that is not a number from 0 or names no measurement. A ceiling on a part
 * the run did not measure, such as `mcp` without `--mcp`, is a note.
 */
function judgeBudgets(ctx: GateContext, given: string, report: BenchReport): void {
  const abs = path.resolve(ctx.root, given);
  const rel = path.relative(ctx.root, abs);
  const data = jsonObject(ctx, abs);
  if (data === null) return;
  for (const key of ['version', 'updated', 'note']) if (data[key] === undefined) ctx.fail(rel, `lacks \`${key}\``);
  const budgets = data['budgets'];
  if (!isObject(budgets)) {
    ctx.fail(rel, '`budgets` is missing or is not an object mirroring the report');
    return;
  }
  for (const [dotted, ceiling] of leaves(budgets)) {
    const where = `budgets.${dotted}`;
    if (typeof ceiling !== 'number' || ceiling < 0) {
      ctx.fail(rel, `\`${where}\` is ${JSON.stringify(ceiling)}, not a number from 0`);
      continue;
    }
    const top = dotted.split('.')[0] as string;
    if ((report as unknown as Record<string, unknown>)[top] === null) {
      ctx.note(`${where} not judged: the run did not measure ${top}${top === 'mcp' || top === 'cold' ? `; pass --${top}` : ''}`);
      continue;
    }
    const measured = at(report, dotted);
    if (typeof measured !== 'number') ctx.fail(rel, `\`${where}\` names no measurement the report holds`);
    else if (measured > ceiling) ctx.fail(rel, `${dotted} measured ${String(measured)}, above its ceiling of ${String(ceiling)}`);
  }
}

export const spec: GateSpec = {
  name: 'rag-bench',
  usage:
    'usage: rag-bench --store file:<path>|sqlite:<path> [--embed hash|ollama:<model>|openai-compatible:<model>] [--rag site/dist/rag] [--out tmp/rag-bench.json] [--budgets docs/data/rag-budgets.json] [--cold] [--mcp] [--sync-seconds <s> --sync-docs <docs/s>]',
  flags: ['--cold', '--mcp'],
  options: ['--store', '--embed', '--rag', '--out', '--budgets', '--sync-seconds', '--sync-docs'],
  async run(ctx: GateContext): Promise<string> {
    const storeArg = storeArgOf(ctx.options, { example: STORE_EXAMPLE });
    const budgets = ctx.options.get('--budgets');
    if (budgets !== undefined && !fs.existsSync(path.resolve(ctx.root, budgets))) throw new UsageError(`--budgets ${budgets} names no file`);
    const sync = syncOf(ctx.options);
    const embedder = embedderOf(embedArgOf(ctx.options, { fallback: OFFLINE_EMBED }));
    const out = path.resolve(ctx.root, ctx.options.get('--out') ?? DEFAULT_OUT);
    const corpus = corpusOf(ctx, ctx.options.get('--rag') ?? DEFAULT_RAG);
    const stored = await storedVectors(storeArg, ctx.root, embedder);
    const session = new Session(new Corpus(ctx.root), parseArgs([]));
    const cases = oracleCases(ctx, session);
    if (corpus === null || cases === null) return '';

    const ranker: Ranker = { session, nodes: session.candidates(), stored, aggregate: DEFAULT_AGGREGATION, settings: settingsOf(undefined, {}, embedder.name) };
    const samples: Record<Step, number[]> = { keyword: [], embed: [], vector: [], hybrid: [] };
    for (const measuring of [false, true]) {
      for (const c of cases) {
        const t0 = performance.now();
        const [query] = await embedder.embed([queryText(c.q).embed], 'query');
        const embedMs = performance.now() - t0;
        await rankCase(ranker, c.q, query as number[], LANES, (lane: Lane, ms) => {
          if (measuring) samples[lane].push(ms);
        });
        if (measuring) samples.embed.push(embedMs);
      }
    }

    let cold: BenchReport['cold'] = null;
    if (ctx.flags.has('--cold')) {
      try {
        cold = coldOf(ctx.root, cases.map((c) => c.q), storeArg, embedder.name);
      } catch (e) {
        ctx.failLine(`--cold: ${messageOf(e)}`);
      }
    }

    let mcp: BenchReport['mcp'] = null;
    if (ctx.flags.has('--mcp')) {
      const env = { ...process.env, ATLAS_RAG_STORE: storeArg, ATLAS_RAG_EMBED: embedder.name };
      try {
        mcp = { rssMb: await mcpRssMb(ctx.root, env, cases.slice(0, MCP_CALLS).map((c) => c.q)) };
      } catch (e) {
        ctx.failLine(`--mcp: ${messageOf(e)}`);
      }
    }

    const report: BenchReport = {
      version: 1,
      measured: new Date().toISOString(),
      corpus,
      embedder: embedder.name,
      store: {
        path: storeArg,
        bytes: storeArg.startsWith('sqlite:') ? fs.statSync(storeFileOf(storeArg, ctx.root)).size : 0,
        vectors: stored.length,
        dims: stored[0]?.vector.length ?? 0,
      },
      sync,
      latencyMs: Object.fromEntries(STEPS.map((s) => [s, spread(samples[s])])) as Record<Step, Spread>,
      cold,
      mcp,
    };
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    if (budgets !== undefined) judgeBudgets(ctx, budgets, report);

    const ms = (s: Step): string => report.latencyMs[s].p95.toFixed(1);
    const mb = (report.store.bytes / KIB / KIB).toFixed(MB_PLACES);
    const coldClause = cold === null ? '' : ` · cold find keyword p50 ${cold.keyword.p50.toFixed(1)} ms · hybrid p50 ${cold.hybrid.p50.toFixed(1)} ms`;
    return `[rag-bench] keyword p95 ${ms('keyword')} ms · embed p95 ${ms('embed')} · vector p95 ${ms('vector')} · hybrid p95 ${ms('hybrid')} · store ${mb} MB · ${String(report.store.vectors)} vectors${coldClause}`;
  },
};

main(spec, import.meta.url);
