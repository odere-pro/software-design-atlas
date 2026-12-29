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

export const DEFAULT_OUT = 'tmp/mcp-eval.json';

export const DEFAULTS = { n: 10, model: 'sonnet', jobs: 5 } as const;

export const MIN_WORDS = 7;

const SESSION_TIMEOUT_MS = 180_000;

const SESSION_BUDGET_USD = '0.50';

const SERVER = 'atlas';

export const promptOf = (q: string): string =>
  `${q}\n\nUse the Software Design Atlas tools to answer: which design pattern or practice fits, why, and what it costs. Answer in under 120 words and cite each Atlas element you relied on as <page id>#<element id>@<fp>.`;

const CITE = /\b[a-z0-9][a-z0-9-]*#[a-z0-9][a-z0-9-]*(?:@[0-9a-f]{8}\b)?/g;

export interface Question {
  readonly q: string;
  readonly expect: readonly string[];
}

function questionOf(c: OracleCase): Question | null {
  const expect = c.covers?.ids ?? c.top ?? Object.keys(c.within ?? {});
  return expect.length === 0 ? null : { q: c.q, expect };
}

export function questionsOf(cases: readonly OracleCase[], n: number): Question[] {
  const fit = cases
    .filter((c) => (c.set === 'core' || c.set === 'paraphrase') && c.q.split(/\s+/).length >= MIN_WORDS)
    .map(questionOf)
    .filter((q) => q !== null);
  if (fit.length <= n) return fit;
  return Array.from({ length: n }, (_, i) => fit[Math.floor((i * fit.length) / n)] as Question);
}

export interface ToolUse {
  readonly tool: string;
  readonly input: unknown;
  readonly chars: number;
  readonly refused: string | null;
}

export interface Transcript {
  readonly calls: readonly ToolUse[];
  readonly answer: string | null;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly usd: number;
}

const num = (v: unknown): number => (typeof v === 'number' ? v : 0);

const resultText = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((c: unknown) => (isObject(c) && typeof c['text'] === 'string' ? c['text'] : '')).join('') : '';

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

export interface ModelCommand {
  readonly command: string;
  readonly args: readonly string[];
}

let modelCommand: ModelCommand = { command: 'claude', args: [] };

export function setModelCommand(command: ModelCommand): () => void {
  const before = modelCommand;
  modelCommand = command;
  return () => {
    modelCommand = before;
  };
}

const PARENT_SESSION = ['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION'];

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

const mean = (rows: readonly Row[], of: (r: Row) => number): number => Math.round((rows.reduce((sum, r) => sum + of(r), 0) / rows.length) * 10) / 10;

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
