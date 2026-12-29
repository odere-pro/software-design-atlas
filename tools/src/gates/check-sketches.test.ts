/**
 * The sketch gate: a sketch that keeps its promise passes with a count, one
 * that breaks it is a finding on the fence's own line, and every way a case or
 * a sketch can go wrong — an import that throws, a case that checks nothing, a
 * promise nobody handles, a late throw, an exit, a stall — is one finding and
 * exit 1, with the process left as it was found.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { CASE_LIMIT_MS, fences, misshapen, spec, why } from './check-sketches.js';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
});
afterEach(() => {
  vi.useRealTimers();
  sb.cleanup();
});

const PAGE = 'docs/patterns/adder.md';
const CASES = 'tests/sketches/adder.mjs';

/** A page whose one sketch starts on line 5. */
const page = (code: string, lang = 'typescript'): string => `# Adder\n\nProse.\n\n\`\`\`${lang} summary="adder"\n${code}\n\`\`\`\n`;
const ADD = 'export function add(a: number, b: number): number { return a + b; }';

/** One case over the sketch, its `run` given as source. */
const kase = (run: string, more = ''): string =>
  `{ has: 'function add', proves: 'the sum is right', get: ['add'], ${more} run: ${run} }`;

/** The page and its case file, run through the gate. */
async function hold(run: string, code = ADD, more = ''): Promise<Awaited<ReturnType<Sandbox['run']>>> {
  sb.write(PAGE, page(code));
  sb.write(CASES, `export default [${kase(run, more)}]\n`);
  return sb.run(spec);
}

const SUM = '({ add }, { assert }) => assert.equal(add(1, 2), 3)';
const BROKEN = `[sketches] FAIL ${PAGE}:5: the sketch does not hold "the sum is right": `;

describe('check-sketches', () => {
  it('passes a sketch that keeps its promise, and counts the cases, the pages and the sketches only read', async () => {
    sb.write(PAGE, `${page(ADD)}\n\`\`\`sql\nSELECT 1;\n\`\`\`\n`);
    sb.write(CASES, `export default [${kase(SUM)}, { has: 'SELECT 1', notRun: 'one row proves nothing' }]\n`);
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toBe('[sketches] 1 sketch cases hold on 1 pages; 1 sketches are marked as read, not run');
    expect(r.err).toBe('');
  });

  it('gives a sketch its stand-ins and its replaced modules, and Node’s own for the rest', async () => {
    const code = [
      'import { sep } from "node:path";',
      'import { rate } from "./rates";',
      'export async function add(a: number, b: number) { log.push(sep); return (a + b) * rate; }',
    ].join('\n');
    const r = await hold(
      'async ({ add }, { assert, stubs }) => { assert.equal(await add(1, 2), 30); assert.equal(stubs.log.length, 1) }',
      code,
      "stubs: () => ({ log: [] }), modules: { './rates': { rate: 10 } },",
    );
    expectPass(r);
  });

  it('runs a case that asks for no name', async () => {
    sb.write(PAGE, page(ADD));
    sb.write(CASES, "export default [{ has: 'function add', proves: 'it loads', run() {} }]\n");
    expectPass(await sb.run(spec));
  });

  it('fails a sketch that breaks its promise, on the line of its fence, with both values', async () => {
    const r = await hold(SUM, ADD.replace('a + b', 'a - b'));
    expectFail(r);
    expect(r.err).toBe(`${BROKEN}Expected values to be strictly equal: -1 !== 3`);
    expect(r.out).toBe('');
  });

  it('fails a sketch that does not compile', async () => {
    expectFail(await hold(SUM, 'function add( {'), BROKEN);
  });

  it('fails stand-ins that throw', async () => {
    expectFail(await hold(SUM, ADD, "stubs() { throw new Error('no stand-in') },"), `${BROKEN}no stand-in`);
  });

  it('fails a rejection nobody handles, though the case itself is satisfied', async () => {
    const r = await hold(SUM, ADD.replace('return', "void Promise.reject(new Error('lost')); return"));
    expectFail(r);
    expect(r.err).toBe(`${BROKEN}lost`);
  });

  it('fails a throw from a timer while the case waits', async () => {
    const r = await hold(
      'async ({ add }) => { add(1, 2); await new Promise(() => {}) }',
      ADD.replace('return', "setTimeout(() => { throw new Error('late') }, 1); return"),
    );
    expectFail(r);
    expect(r.err).toBe(`${BROKEN}late`);
  });

  it('puts a failure that comes after its case on the case file, not on the next page', async () => {
    sb.write('docs/patterns/next.md', page(ADD));
    sb.write('tests/sketches/next.mjs', `export default [${kase(SUM)}]\n`);
    const r = await hold(SUM, ADD.replace('return', "setTimeout(() => { throw new Error('later') }, 40); return"));
    expectFail(r);
    expect(r.err).toBe(`[sketches] FAIL ${CASES}: something failed outside any running case: later`);
  });

  it('does not wait for ever on a timer a case leaves behind', async () => {
    expectPass(await hold('() => { globalThis.leftover = setInterval(() => {}, 1000) }'));
    clearInterval((globalThis as { leftover?: NodeJS.Timeout }).leftover);
  });

  it('fails a sketch that ends the process, and silences what it prints', async () => {
    const said = vi.spyOn(process.stdout, 'write');
    const r = await hold(SUM, ADD.replace('return', "console.log('noise'); process.exit(0); return"));
    expectFail(r, `${BROKEN}it called process.exit`);
    expect(said.mock.calls.flat().join('')).not.toContain('noise');
    said.mockRestore();
  });

  it('fails a case that stalls, at the limit', async () => {
    sb.write(PAGE, page(ADD));
    sb.write(CASES, `export default [${kase('() => new Promise(() => {})')}]\n`);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const running = sb.run(spec);
    while (vi.getTimerCount() === 0) await new Promise((r) => setImmediate(r));
    vi.advanceTimersByTime(CASE_LIMIT_MS);
    const r = await running;
    expectFail(r);
    expect(r.err).toBe(`${BROKEN}took longer than ${String(CASE_LIMIT_MS)} ms`);
  });

  it('leaves the process as it found it', async () => {
    const mine = (): void => {};
    process.on('unhandledRejection', mine);
    const state = (): unknown[] => [
      process.exit,
      console.log,
      process.rawListeners('unhandledRejection'),
      process.rawListeners('uncaughtException'),
    ];
    const before = state();
    await hold(SUM);
    expect(state()).toEqual(before);
    process.off('unhandledRejection', mine);
  });

  it('fails a case file that throws on import, and still runs the next one', async () => {
    sb.write('docs/patterns/bad.md', page(ADD));
    sb.write('tests/sketches/bad.mjs', "throw new Error('no such fixture')\n");
    sb.write('docs/patterns/worse.md', page(ADD));
    sb.write('tests/sketches/worse.mjs', 'export default [\n');
    const r = await hold(SUM, ADD.replace('a + b', '0'));
    expectFail(r, '[sketches] FAIL tests/sketches/bad.mjs: cannot be loaded: no such fixture');
    expectFail(r, '[sketches] FAIL tests/sketches/worse.mjs: cannot be loaded: ');
    expectFail(r, BROKEN);
  });

  it('fails a case file with no list of cases, and a case that checks nothing', async () => {
    // One file each: a second import of one path is served from the module cache.
    const texts = { none: 'export const cases = []\n', empty: 'export default []\n', single: 'export default {}\n' };
    for (const [id, text] of Object.entries(texts)) {
      sb.write(`docs/patterns/${id}.md`, page(ADD));
      sb.write(`tests/sketches/${id}.mjs`, text);
      expectFail(await sb.run(spec, ['--page', id]), `[sketches] FAIL tests/sketches/${id}.mjs: does not default-export a list of cases`);
    }
    sb.write(PAGE, page(ADD));
    sb.write(CASES, "export default [{ has: 'function add', proves: 'nothing' }]\n");
    const r = await sb.run(spec, ['--page', 'adder']);
    expectFail(r);
    expect(r.err).toBe(`[sketches] FAIL ${CASES}: case 1 has neither a \`run\` function nor a \`notRun\` reason`);
  });

  it('fails a case whose sketch is gone, or is in two fences', async () => {
    sb.write(CASES, `export default [${kase(SUM)}]\n`);
    sb.write(PAGE, page('const other = 1;'));
    expectFail(await sb.run(spec), `FAIL ${CASES}: "function add" is in 0 code fences of ${PAGE}, not one`);
    sb.write(PAGE, page(ADD) + page(ADD));
    expectFail(await sb.run(spec), `FAIL ${CASES}: "function add" is in 2 code fences of ${PAGE}, not one`);
  });

  it('fails a case file whose page is gone, even while git still lists the page', async () => {
    sb.write(PAGE, page(ADD));
    sb.write(CASES, `export default [${kase(SUM)}]\n`);
    sb.commit('both');
    sb.rm(PAGE);
    expectFail(await sb.run(spec), `[sketches] FAIL ${CASES}: no page under docs/ has this id`);
  });

  it('fails a tree with no case file, a deleted one included', async () => {
    sb.write(CASES, 'export default []\n');
    sb.commit('a case file');
    sb.rm(CASES);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err).toBe('[sketches] FAIL: no case file under tests/sketches/, so no sketch is held');
  });

  it('runs only the pages named, and refuses an id with no case file or a bare id', async () => {
    sb.write('docs/patterns/bad.md', page(ADD));
    sb.write('tests/sketches/bad.mjs', 'export default 1\n');
    sb.write(PAGE, page(ADD));
    sb.write(CASES, `export default [${kase(SUM)}]\n`);
    expectPass(await sb.run(spec, ['--page', 'adder']));
    const r = await sb.run(spec, ['--page', 'ghost']);
    expectMisuse(r);
    expect(r.err).toContain('no case file tests/sketches/ghost.mjs');
    expectMisuse(await sb.run(spec, ['adder']));
  });
});

describe('fences', () => {
  it('reads every fence but a diagram, with its line and without a list item’s indent', () => {
    const text = '- item\n\n  ```sql summary="x"\n  SELECT 1;\n\n    -- deep\n  ```\n\n```mermaid\nflowchart\n```\n\n~~~go\nx := `a`\n~~~\n';
    expect(fences(text)).toEqual([
      { line: 3, lang: 'sql', code: 'SELECT 1;\n\n  -- deep\n' },
      { line: 13, lang: 'go', code: 'x := `a`\n' },
    ]);
  });
});

describe('why', () => {
  it('says any thrown value in one line, cut when it is long', () => {
    expect(why(new Error('\u001b[31mone\u001b[39m\n\n  two'))).toBe('one two');
    expect(why(new TypeError())).toBe('TypeError');
    expect(why('plain')).toBe('plain');
    expect(why('x'.repeat(400))).toBe(`${'x'.repeat(300)}…`);
  });
});

describe('misshapen', () => {
  it('names the key a case lacks', () => {
    expect(misshapen(null)).toContain('no `has`');
    expect(misshapen({ has: ' ' })).toContain('no `has`');
    expect(misshapen({ has: 'x', notRun: '' })).toContain('empty `notRun`');
    expect(misshapen({ has: 'x' })).toContain('no `proves`');
    expect(misshapen({ has: 'x', notRun: 'why' })).toBeNull();
    expect(misshapen({ has: 'x', proves: 'y', run: () => {} })).toBeNull();
  });
});
