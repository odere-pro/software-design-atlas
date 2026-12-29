/**
 * What an agent pays to answer a design question through the MCP server, and
 * whether its answer holds: a model run headless, `claude -p`, with the
 * Atlas's tools and nothing else, one session per question.
 *
 *     node_modules/.bin/tsx tools/src/mcp/agent-eval.ts [--n 10] [--model sonnet] [--jobs 5] [--out tmp/mcp-eval.json]
 *
 * The questions are cases of docs/data/search-oracle.json: those of the `core`
 * and `paraphrase` sets worded as a sentence, MIN_WORDS or more, spread evenly
 * over the list. The blind sets are left out, since a question read here would
 * no longer be blind.
 *
 * Each question reports:
 *
 *   calls      the tool calls the model made
 *   refused    how many came back as errors, a refusal or a JSON-RPC error
 *   chars      the characters of every tool answer added up
 *   tokensIn   the tokens the model read over the session, cached ones included
 *   tokensOut  the tokens it wrote
 *   found      whether the answer names a page the case expects
 *   cites      the citations in the answer, and how many `atlas_resolve` finds ok
 *
 * The run costs tokens and no two runs are the same, so it is a measurement
 * run by hand and never a gate: it exits 0 whatever it measures, and 1 only
 * when a question got no answer. The deterministic half, what fixed ways
 * through the tools cost, is `paths` in docs/data/tool-budgets.json.
 *
 * The model runs in an empty temporary folder with no settings, no built-in
 * tool and no other MCP server, so nothing on the machine but the Atlas shapes
 * an answer. The server it starts is this checkout's, over the store
 * ATLAS_RAG_STORE names when it is set.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { OracleCase } from '../gates/check-search-oracle.js';
import { parseArgs } from '../kb/args.js';
import { Session } from '../kb/cli.js';
import { Corpus } from '../kb/corpus.js';
import { isObject } from '../lib/data-json.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { oracleCases } from '../rag/eval.js';

import { messageOf } from './errors.js';
import { Atlas } from './server.js';

/** Where the report goes when `--out` is not given. */
export const DEFAULT_OUT = 'tmp/mcp-eval.json';

/** How many questions a run asks, the model it asks, and how many sessions run at once, when the flags name none. */
export const DEFAULTS = { n: 10, model: 'sonnet', jobs: 5 } as const;

/** The fewest words a case has to be a question an agent would be asked rather than a search term. */
export const MIN_WORDS = 7;

/** How long one session may take before it is stopped. */
const SESSION_TIMEOUT_MS = 180_000;

/** The most one session may spend, in US dollars. */
const SESSION_BUDGET_USD = '0.50';

/** The name the server has in the session's MCP config, which prefixes its tools: `mcp__atlas__atlas_find`. */
const SERVER = 'atlas';

/** What the model is asked, around the case's own words. */
export const promptOf = (q: string): string =>
  `${q}\n\nUse the Software Design Atlas tools to answer: which design pattern or practice fits, why, and what it costs. Answer in under 120 words and cite each Atlas element you relied on as <page id>#<element id>@<fp>.`;

/** A citation of the Atlas in an answer's text. */
const CITE = /\b[a-z0-9][a-z0-9-]*#[a-z0-9][a-z0-9-]*(?:@[0-9a-f]{8}\b)?/g;

/** A question: the case's words, and the pages of which an answer should name one. */
export interface Question {
  readonly q: string;
  readonly expect: readonly string[];
}

/** A case as a question, by whichever key says what it expects; null for one that names no page. */
function questionOf(c: OracleCase): Question | null {
  const expect = c.covers?.ids ?? c.top ?? Object.keys(c.within ?? {});
  return expect.length === 0 ? null : { q: c.q, expect };
}

/** `n` of the cases an agent could be asked, spread evenly over the list; all of them when there are fewer. */
export function questionsOf(cases: readonly OracleCase[], n: number): Question[] {
  const fit = cases
    .filter((c) => (c.set === 'core' || c.set === 'paraphrase') && c.q.split(/\s+/).length >= MIN_WORDS)
    .map(questionOf)
    .filter((q) => q !== null);
  if (fit.length <= n) return fit;
  return Array.from({ length: n }, (_, i) => fit[Math.floor((i * fit.length) / n)] as Question);
}

/** One tool call of a session: what was asked, how long the answer was, and the answer itself when it was an error. */
export interface ToolUse {
  readonly tool: string;
  readonly input: unknown;
  readonly chars: number;
  readonly refused: string | null;
}

/** One session as its stream tells it. */
export interface Transcript {
  readonly calls: readonly ToolUse[];
  /** The final answer; null when the session ended without one. */
  readonly answer: string | null;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly usd: number;
}

const num = (v: unknown): number => (typeof v === 'number' ? v : 0);

/** The text of a tool result's content: its text items joined, or the bare string an error comes as. */
const resultText = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((c: unknown) => (isObject(c) && typeof c['text'] === 'string' ? c['text'] : '')).join('') : '';

/** The session in `stream`, the lines `claude -p --output-format stream-json` prints; a line that is not JSON is skipped. */
export function transcriptOf(stream: string): Transcript {
  const asked = new Map<unknown, { readonly tool: string; readonly input: unknown }>();
  const calls: ToolUse[] = [];
  let answer: string | null = null;
  let usage: Record<string, unknown> = {};
  let usd = 0;
  for (const line of stream.split('\n')) {
    let e: unknown;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObject(e)) continue;
    const content = isObject(e['message']) && Array.isArray(e['message']['content']) ? (e['message']['content'] as unknown[]).filter(isObject) : [];
    for (const c of content) {
      if (c['type'] === 'tool_use') asked.set(c['id'], { tool: String(c['name']).replace(`mcp__${SERVER}__`, ''), input: c['input'] });
      const use = asked.get(c['tool_use_id']);
      if (c['type'] !== 'tool_result' || use === undefined) continue;
      const text = resultText(c['content']);
      calls.push({ ...use, chars: text.length, refused: c['is_error'] === true ? text : null });
    }
    if (e['type'] === 'result') {
      if (e['is_error'] !== true && typeof e['result'] === 'string') answer = e['result'];
      if (isObject(e['usage'])) usage = e['usage'];
      usd = num(e['total_cost_usd']);
    }
  }
  return {
    calls,
    answer,
    tokensIn: num(usage['input_tokens']) + num(usage['cache_creation_input_tokens']) + num(usage['cache_read_input_tokens']),
    tokensOut: num(usage['output_tokens']),
    usd,
  };
}

/** One question's result, as the report holds it. */
export interface Row {
  readonly q: string;
  readonly expect: readonly string[];
  readonly uses: readonly ToolUse[];
  readonly calls: number;
  readonly refused: number;
  readonly chars: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly usd: number;
  readonly seconds: number;
  readonly found: boolean;
  readonly cites: { readonly all: number; readonly ok: number };
  readonly answer: string | null;
}

/** `t` scored against `question`, each citation checked through `atlas`. */
export async function rowOf(question: Question, t: Transcript, seconds: number, atlas: Atlas): Promise<Row> {
  const answer = t.answer ?? '';
  const cites = [...new Set(answer.match(CITE) ?? [])];
  let ok = 0;
  for (const cite of cites) {
    const r = await atlas.call({ name: 'atlas_resolve', arguments: { cite } });
    if (r.isError !== true) ok += 1;
  }
  const found = question.expect.some((id) => new RegExp(`(?<![a-z0-9-])${id.replace(/-/g, '[ -]')}s?(?![a-z0-9-])`, 'i').test(answer));
  return {
    q: question.q,
    expect: question.expect,
    uses: t.calls,
    calls: t.calls.length,
    refused: t.calls.filter((c) => c.refused !== null).length,
    chars: t.calls.reduce((sum, c) => sum + c.chars, 0),
    tokensIn: t.tokensIn,
    tokensOut: t.tokensOut,
    usd: t.usd,
    seconds,
    found,
    cites: { all: cites.length, ok },
    answer: t.answer,
  };
}

/** The program a session runs, for a test's stub: its command, and the arguments before the session's own. */
export interface ModelCommand {
  readonly command: string;
  readonly args: readonly string[];
}

let modelCommand: ModelCommand = { command: 'claude', args: [] };

/** Replace the program each session runs; the returned function puts it back. */
export function setModelCommand(command: ModelCommand): () => void {
  const before = modelCommand;
  modelCommand = command;
  return () => {
    modelCommand = before;
  };
}

/** The variables that tie a child to the Claude Code session it was started from, left out so each question is a session of its own. */
const PARENT_SESSION = ['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION'];

/** One question asked in a session of its own, in the folder `cwd`: the stream it printed. A program that cannot start, or prints nothing, throws with its stderr. */
function ask(q: string, model: string, config: string, cwd: string): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !PARENT_SESSION.includes(k)));
  const args = [
    ...modelCommand.args,
    ...['-p', promptOf(q), '--model', model, '--mcp-config', config, '--strict-mcp-config', '--setting-sources', '', '--tools', ''],
    ...['--allowedTools', `mcp__${SERVER}`, '--disable-slash-commands', '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--max-budget-usd', SESSION_BUDGET_USD],
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(modelCommand.command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: SESSION_TIMEOUT_MS });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => err.push(d));
    child.on('error', reject);
    child.on('close', () => {
      if (out.length > 0) resolve(Buffer.concat(out).toString('utf8'));
      else reject(new Error(Buffer.concat(err).toString('utf8').trim() || 'it printed nothing'));
    });
  });
}

/** `run` over `items`, at most `jobs` at once; the results in the items' order. */
export async function pooled<T, R>(items: readonly T[], jobs: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await run(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, worker));
  return results;
}

/** The mean of one number over the rows, to one decimal place. */
const mean = (rows: readonly Row[], of: (r: Row) => number): number => Math.round((rows.reduce((sum, r) => sum + of(r), 0) / rows.length) * 10) / 10;

/** The run's totals, as the report and the summary line give them. */
export function totalsOf(rows: readonly Row[]): Record<string, number> {
  const sum = (of: (r: Row) => number): number => rows.reduce((s, r) => s + of(r), 0);
  return {
    questions: rows.length,
    calls: mean(rows, (r) => r.calls),
    refused: sum((r) => r.refused),
    chars: Math.round(mean(rows, (r) => r.chars)),
    tokensIn: Math.round(mean(rows, (r) => r.tokensIn)),
    tokensOut: Math.round(mean(rows, (r) => r.tokensOut)),
    found: sum((r) => (r.found ? 1 : 0)),
    cites: sum((r) => r.cites.all),
    citesOk: sum((r) => r.cites.ok),
    usd: Math.round(sum((r) => r.usd) * 100) / 100,
  };
}

/** A flag's whole number from 1, or `fallback` when it was not given. */
function countOf(ctx: GateContext, flag: string, fallback: number): number {
  const v = ctx.options.get(flag);
  if (v === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(v)) throw new UsageError(`${flag} is a whole number from 1, not ${v}`);
  return Number(v);
}

export const spec: GateSpec = {
  name: 'mcp-eval',
  usage: `usage: mcp-eval [--n ${String(DEFAULTS.n)}] [--model ${DEFAULTS.model}] [--jobs ${String(DEFAULTS.jobs)}] [--out ${DEFAULT_OUT}]`,
  options: ['--n', '--model', '--jobs', '--out'],
  async run(ctx: GateContext): Promise<string> {
    const n = countOf(ctx, '--n', DEFAULTS.n);
    const jobs = countOf(ctx, '--jobs', DEFAULTS.jobs);
    const model = ctx.options.get('--model') ?? DEFAULTS.model;
    const out = path.resolve(ctx.root, ctx.options.get('--out') ?? DEFAULT_OUT);
    const corpus = new Corpus(ctx.root);
    const cases = oracleCases(ctx, new Session(corpus, parseArgs([])));
    if (cases === null) return '';
    const questions = questionsOf(cases, n);
    if (questions.length === 0) throw new UsageError(`the search oracle holds no core or paraphrase question of ${String(MIN_WORDS)} words or more`);

    const atlas = new Atlas(ctx.root, {}, ctx.note, undefined, corpus);
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-eval-'));
    const store = process.env['ATLAS_RAG_STORE'];
    const config = JSON.stringify({
      mcpServers: {
        [SERVER]: {
          command: path.join(ctx.root, 'node_modules/.bin/tsx'),
          args: [path.join(ctx.root, 'tools/src/mcp/server.ts'), '--root', ctx.root],
          ...(store === undefined ? {} : { env: { ATLAS_RAG_STORE: store } }),
        },
      },
    });
    try {
      const rows = await pooled(questions, jobs, async (question): Promise<Row | null> => {
        const t0 = performance.now();
        try {
          const t = transcriptOf(await ask(question.q, model, config, cwd));
          if (t.answer === null) ctx.failLine(`no answer to "${question.q}"`);
          return await rowOf(question, t, Math.round((performance.now() - t0) / 1000), atlas);
        } catch (e) {
          ctx.failLine(`no answer to "${question.q}": ${messageOf(e)}`);
          return null;
        }
      });
      const done = rows.filter((r) => r !== null);
      if (done.length === 0) return '';
      const totals = totalsOf(done);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, `${JSON.stringify({ version: 1, measured: new Date().toISOString(), model, store: store ?? null, totals, rows: done }, null, 2)}\n`);
      const t = (key: string): string => (totals[key] as number).toLocaleString('en-US');
      return `[mcp-eval] ${model}, ${t('questions')} questions: ${t('calls')} calls and ${t('chars')} tool characters each, ${t('refused')} refused in all · ${t('tokensIn')} tokens in, ${t('tokensOut')} out · expected page named ${t('found')}/${t('questions')} · citations ok ${t('citesOk')}/${t('cites')} · $${t('usd')}`;
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  },
};

main(spec, import.meta.url);
