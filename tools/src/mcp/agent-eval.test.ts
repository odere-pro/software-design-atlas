/**
 * The agent eval (tools/src/mcp/agent-eval.ts) with a stub in the model's
 * place: which oracle cases become questions, what a session's stream is read
 * as, how an answer is scored, and the program's report, its summary line, a
 * session that fails and misuse. No test starts a model.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { OracleCase } from '../gates/check-search-oracle.js';
import { SRC } from '../gates/check-search-oracle.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { DEFAULT_OUT, pooled, promptOf, questionsOf, rowOf, setModelCommand, spec, totalsOf, transcriptOf, type Row } from './agent-eval.js';
import { Atlas } from './server.js';

const LONG = 'threads hang whenever the one slow dependency stalls';
const CASES = [
  { q: LONG, top: ['breaker'], set: 'core' },
  { q: 'breaker', top: ['breaker'], set: 'core' },
  { q: 'a second question worded as a whole sentence', within: { breaker: 3 }, via: 'hybrid', set: 'paraphrase' },
  { q: 'a blind question that is never asked by anyone here', within: { breaker: 3 }, via: 'hybrid', set: 'blind-1' },
];

let sb: Sandbox;
let stub: string;

/**
 * The model's stand-in: it saves what it was started with to `argv.json` and
 * prints a session that makes two calls, one refused, and cites a real and a
 * made-up element; `--silent` prints nothing but stderr, and `--unanswered`
 * a session that ends in an error.
 */
const STUB = `
import fs from 'node:fs';
import path from 'node:path';
const [mode, ...args] = process.argv.slice(2);
fs.writeFileSync(path.join(import.meta.dirname, 'argv.json'), JSON.stringify({ args, cwd: process.cwd(), nested: process.env.CLAUDECODE ?? null }));
if (mode === '--silent') { console.error('not signed in'); process.exit(1); }
if (mode === '--mute') process.exit(1);
const line = (e) => console.log(JSON.stringify(e));
line({ type: 'system', subtype: 'init' });
line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'mcp__atlas__atlas_brief', input: { q: 'x' } }] } });
line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: [{ type: 'text', text: '12345' }] }] } });
line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b', name: 'mcp__atlas__atlas_get', input: { id: 'gone' } }] } });
line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b', is_error: true, content: 'unknown id: gone' }] } });
const usage = { input_tokens: 1, cache_creation_input_tokens: 20, cache_read_input_tokens: 300, output_tokens: 40 };
line(mode === '--unanswered' ? { type: 'result', is_error: true, result: 'over budget', usage } : { type: 'result', is_error: false, result: 'A breaker fits (breaker#usage), see breaker#no-such-element.', usage, total_cost_usd: 0.05 });
`;

beforeAll(() => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
  sb.write('stub.mjs', STUB);
  stub = path.join(sb.dir, 'stub.mjs');
  sb.write(SRC, `${JSON.stringify({ version: 1, updated: 'x', note: 'fixture', cases: CASES })}\n`);
});
afterAll(() => {
  sb.cleanup();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** Run the program with the stub in `mode` as its model. */
async function evaluate(mode: string, argv: readonly string[] = []): ReturnType<Sandbox['run']> {
  const restore = setModelCommand({ command: process.execPath, args: [stub, mode] });
  try {
    return await sb.run(spec, argv);
  } finally {
    restore();
  }
}

const row = (over: Partial<Row>): Row => ({ q: 'q', expect: [], uses: [], calls: 0, refused: 0, chars: 0, tokensIn: 0, tokensOut: 0, usd: 0, seconds: 0, found: false, cites: { all: 0, ok: 0 }, answer: null, ...over });

describe('the questions', () => {
  it('keeps the core and paraphrase cases worded as a sentence, never a blind one', () => {
    expect(questionsOf(CASES as unknown as OracleCase[], 10)).toEqual([
      { q: LONG, expect: ['breaker'] },
      { q: 'a second question worded as a whole sentence', expect: ['breaker'] },
    ]);
  });

  it('reads the expected pages off covers, top or within, and leaves out a case that names none', () => {
    const q = 'one two three four five six seven';
    const cases = [
      { q, covers: { ids: ['a', 'b'], n: 5, min: 2 }, set: 'core' },
      { q, kind: 'theme', set: 'core' },
    ] as unknown as OracleCase[];
    expect(questionsOf(cases, 10)).toEqual([{ q, expect: ['a', 'b'] }]);
  });

  it('spreads a smaller number evenly over the list', () => {
    const cases = Array.from({ length: 9 }, (_, i) => ({ q: `${String(i)} two three four five six seven`, top: ['p'], set: 'core' })) as unknown as OracleCase[];
    expect(questionsOf(cases, 3).map((x) => x.q[0])).toEqual(['0', '3', '6']);
  });
});

describe('a session', () => {
  it('reads each call with its answer, the final answer and the tokens, cached ones included', () => {
    const lines = [
      'not json',
      '7',
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'thinking' }, { type: 'tool_use', id: '1', name: 'mcp__atlas__atlas_ls', input: {} }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: '1', content: [{ type: 'text', text: 'abc' }, { type: 'image' }] }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'never asked', content: 'x' }] } }),
      JSON.stringify({ type: 'result', result: 'done', usage: { input_tokens: 1, cache_read_input_tokens: 2, output_tokens: 3 }, total_cost_usd: 0.5 }),
    ];
    expect(transcriptOf(lines.join('\n'))).toEqual({ calls: [{ tool: 'atlas_ls', input: {}, chars: 3, refused: null }], answer: 'done', tokensIn: 3, tokensOut: 3, usd: 0.5 });
  });

  it('has no answer when the stream ends in an error or before its result, and counts an odd result as empty', () => {
    expect(transcriptOf(JSON.stringify({ type: 'result', is_error: true, result: 'over budget' })).answer).toBeNull();
    const cut = [
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: '1', name: 'mcp__atlas__atlas_ls', input: {} }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: '1', content: null }] } },
    ];
    expect(transcriptOf(cut.map((e) => JSON.stringify(e)).join('\n'))).toEqual({ calls: [{ tool: 'atlas_ls', input: {}, chars: 0, refused: null }], answer: null, tokensIn: 0, tokensOut: 0, usd: 0 });
  });

  it('is scored on the pages it names, by id or in words, and on the citations that resolve', async () => {
    const atlas = new Atlas(sb.dir);
    const t = (answer: string | null) => ({ calls: [], answer, tokensIn: 0, tokensOut: 0, usd: 0 });
    const score = async (expect: string[], answer: string | null): Promise<Row> => rowOf({ q: 'q', expect }, t(answer), 1, atlas);
    expect(await score(['breaker'], 'See breaker#usage, breaker#usage and breaker#nope.')).toMatchObject({ found: true, cites: { all: 2, ok: 1 } });
    expect(await score(['cache-aside'], 'Cache asides fit.')).toMatchObject({ found: true, cites: { all: 0, ok: 0 } });
    expect(await score(['aside'], 'cache-aside fits.')).toMatchObject({ found: false });
    expect(await score(['breaker'], null)).toMatchObject({ found: false, answer: null });
  });
});

describe('the run', () => {
  it('never runs more than `jobs` at once, and keeps the order', async () => {
    let live = 0;
    let most = 0;
    const out = await pooled([3, 1, 2, 5], 2, async (n) => {
      most = Math.max(most, ++live);
      await new Promise((r) => setTimeout(r, n));
      live -= 1;
      return n * 2;
    });
    expect(out).toEqual([6, 2, 4, 10]);
    expect(most).toBe(2);
  });

  it('adds up the totals and averages the per-question numbers', () => {
    const rows = [row({ calls: 2, refused: 1, chars: 10, found: true, cites: { all: 3, ok: 2 }, usd: 0.051 }), row({ calls: 3, chars: 21, cites: { all: 1, ok: 1 }, usd: 0.05 })];
    expect(totalsOf(rows)).toEqual({ questions: 2, calls: 2.5, refused: 1, chars: 16, tokensIn: 0, tokensOut: 0, found: 1, cites: 4, citesOk: 3, usd: 0.1 });
  });

  it('asks each question in a session of its own, with the Atlas alone, and writes the report', async () => {
    vi.stubEnv('CLAUDECODE', '1');
    vi.stubEnv('ATLAS_RAG_STORE', 'sqlite:tmp/none.sqlite');
    const r = await evaluate('--answer', ['--n', '1', '--model', 'opus']);
    expectPass(r);
    expect(r.out.trim()).toBe('[mcp-eval] opus, 1 questions: 2 calls and 21 tool characters each, 1 refused in all · 321 tokens in, 40 out · expected page named 1/1 · citations ok 1/2 · $0.05');
    const report = JSON.parse(sb.read(DEFAULT_OUT)) as { model: string; store: string; rows: Row[] };
    expect(report).toMatchObject({ model: 'opus', store: 'sqlite:tmp/none.sqlite' });
    expect(report.rows[0]).toMatchObject({ q: LONG, uses: [{ tool: 'atlas_brief', input: { q: 'x' }, refused: null }, { tool: 'atlas_get', input: { id: 'gone' }, refused: 'unknown id: gone' }] });
    const started = JSON.parse(sb.read('argv.json')) as { args: string[]; cwd: string; nested: string | null };
    expect(started.nested).toBeNull();
    expect(started.cwd).not.toContain(sb.dir);
    expect(fs.existsSync(started.cwd)).toBe(false);
    expect(started.args.slice(0, 2)).toEqual(['-p', promptOf(LONG)]);
    expect(started.args).toContain('--strict-mcp-config');
    const config = JSON.parse(started.args[started.args.indexOf('--mcp-config') + 1] as string) as { mcpServers: { atlas: { args: string[]; env: unknown } } };
    expect(config.mcpServers.atlas).toMatchObject({ args: [path.join(sb.dir, 'tools/src/mcp/server.ts'), '--root', sb.dir], env: { ATLAS_RAG_STORE: 'sqlite:tmp/none.sqlite' } });
  });

  it('fails a question that got no answer, and still reports the session', async () => {
    vi.stubEnv('ATLAS_RAG_STORE', undefined);
    const r = await evaluate('--unanswered', ['--out', 'tmp/unanswered.json']);
    expectFail(r);
    expect(r.err).toContain(`no answer to "${LONG}"`);
    expect((JSON.parse(sb.read('tmp/unanswered.json')) as { rows: Row[]; store: null }).rows).toHaveLength(2);
  });

  it('fails with the program\'s own words when it prints nothing, or cannot start', async () => {
    const silent = await evaluate('--silent', ['--out', 'tmp/none.json']);
    expectFail(silent);
    expect(silent.err).toContain(`no answer to "${LONG}": not signed in`);
    expect(sb.exists('tmp/none.json')).toBe(false);
    expect((await evaluate('--mute')).err).toContain(`no answer to "${LONG}": it printed nothing`);
    const restore = setModelCommand({ command: path.join(sb.dir, 'no-such-program'), args: [] });
    try {
      expect((await sb.run(spec)).err).toContain('ENOENT');
    } finally {
      restore();
    }
  });

  it('exits 2 on a count that is not one, and on an oracle with no question; 1 on an oracle that is broken', async () => {
    const r = await sb.run(spec, ['--n', '0']);
    expectMisuse(r);
    expect(r.err).toContain('--n is a whole number from 1, not 0');
    const oracle = sb.read(SRC);
    sb.write(SRC, `${JSON.stringify({ version: 1, updated: 'x', note: 'fixture', cases: [CASES[1]] })}\n`);
    expectMisuse(await sb.run(spec));
    sb.write(SRC, '{');
    expectFail(await sb.run(spec));
    sb.write(SRC, oracle);
  });
});
