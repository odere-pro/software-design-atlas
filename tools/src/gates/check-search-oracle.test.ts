/**
 * The search oracle gate: a file of cases that both rankings answer passes
 * with its count, each way a path can miss is one finding naming the query, the
 * hit, the wish and the path, a case limited to `find` is held to that path
 * alone, and a broken file is named before anything runs, a case with no
 * `set`, one outside the closed list, and a `via: hybrid` case labelled `core`
 * among it. A blind case committed at HEAD and removed or edited since is a
 * finding naming it, read from the root's HEAD or, in a hook's extract with no
 * commit, from the repository KB_HEAD_REPO names.
 *
 * The golden set is optional: a tree without one passes as if the gate knew
 * nothing of it, and a tree with one is held to its shape and to its committed
 * cases, with the count of its cases in the summary. The rules themselves are
 * tested beside tools/src/lib/search-golden.ts; the suite here proves that the
 * gate applies them.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { capture, expectFail, expectMisuse, expectPass, makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';
import { writeKbFixture } from '../lib/fixtures.js';
import { GOLDEN_SRC } from '../lib/search-golden.js';
import { appendOnlyFindings, judge, SETS, shapeFindings, spec, SRC, type OracleCase } from './check-search-oracle.js';

let sb: Sandbox;
// The pre-commit hook sets KB_HEAD_REPO for every gate and suite it runs; each test starts without it.
const hookRepo = process.env['KB_HEAD_REPO'];
beforeEach(() => {
  delete process.env['KB_HEAD_REPO'];
  sb = makeSandbox();
  writeKbFixture(sb.dir);
  // A HEAD with no oracle at it: the append-only check has nothing to hold, and says nothing.
  sb.commit('fixture');
});
afterEach(() => {
  sb.cleanup();
  if (hookRepo === undefined) delete process.env['KB_HEAD_REPO'];
  else process.env['KB_HEAD_REPO'] = hookRepo;
});

/**
 * Write an oracle of `cases`, labelling each case that names no `set` the way
 * the real file does: a `via: hybrid` case `paraphrase`, any other `core`. The
 * shape of `set` itself is tested on `shapeFindings` below.
 */
function oracle(cases: readonly Record<string, unknown>[], extra: Record<string, unknown> = {}): void {
  const labelled = cases.map((c) => ({ ...c, set: c['set'] ?? (c['via'] === 'hybrid' ? 'paraphrase' : 'core') }));
  sb.write(SRC, `${JSON.stringify({ version: 1, updated: '2026-09-30', note: 'n', cases: labelled, ...extra }, null, 2)}\n`);
}

const hit = (id: string, kind = 'pattern', band = 'distributed') => ({ id, kind, band });

describe('check-search-oracle', () => {
  it('passes cases find answers, and says how many', async () => {
    oracle([
      { q: 'breaker', top: ['breaker'] },
      { q: 'cb', top: ['breaker', 'retry'] },
      { q: 'hazard', kind: 'hazard', n: 1 },
      { q: 'resilience', within: { breaker: 3 } },
    ]);
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toBe('[search-oracle] 4 queries hold on kb.mjs find');
  });

  it('fails a first hit that is not the wished page, naming the query and what it got', async () => {
    oracle([{ q: 'breaker', top: ['queue'] }]);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err.split('\n')).toEqual([`[search-oracle] FAIL ${SRC}: breaker → got breaker, wanted queue`]);
  });

  it('fails a kind, a band and a rank the hits miss', async () => {
    oracle([
      { q: 'breaker', kind: 'hazard', n: 1 },
      { q: 'breaker', band: 'messaging', n: 1 },
      { q: 'resilience', within: { queue: 2 } },
    ]);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err).toContain('breaker → got breaker (pattern), wanted the first 1 of kind hazard');
    expect(r.err).toContain('breaker → got breaker (distributed), wanted the first 1 of band messaging');
    expect(r.err).toMatch(/resilience → got queue absent \(.*\), wanted it within the first 2$/m);
  });

  it('passes a covers case, with `via: cli` or without, and says how many hold', async () => {
    oracle([
      { q: 'resilience', covers: { ids: ['breaker', 'retry', 'queue'], n: 3, min: 2 } },
      { q: 'breaker', covers: { ids: ['breaker', 'retry'], n: 5, min: 2 }, via: 'cli' },
      { q: 'breaker', top: ['breaker'] },
    ]);
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toBe('[search-oracle] 3 queries hold on kb.mjs find');
  });

  it('skips the ranking of a hybrid case, which only rag-eval judges, and says how many it left', async () => {
    oracle([
      { q: 'breaker', top: ['breaker'] },
      { q: 'breaker', covers: { ids: ['breaker', 'retry'], n: 5, min: 2 }, via: 'cli' },
      { q: 'breaker', top: ['queue'], via: 'hybrid' },
      { q: 'no word of any page', within: { storm: 1 }, via: 'hybrid' },
    ]);
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toBe('[search-oracle] 2 queries hold on kb.mjs find; 2 via hybrid left to make rag-eval');
    oracle([{ q: 'breaker', top: ['breaker'] }, { q: 'breaker', top: ['queue'], via: 'hybrid' }]);
    expect((await sb.run(spec)).out).toBe('[search-oracle] 1 queries hold on kb.mjs find; 1 via hybrid left to make rag-eval');
  });

  it('still checks the shape of a hybrid case', async () => {
    oracle([{ q: 'breaker', top: ['nowhere'], via: 'hybrid' }]);
    expectFail(await sb.run(spec), '`top` names "nowhere", which is no page');
  });

  it('fails a covers case that gets too few of its ids, naming the ones missing and the hits it got', async () => {
    oracle([{ q: 'resilience', covers: { ids: ['queue', 'storm', 'retry'], n: 2, min: 2 } }]);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err.split('\n')).toEqual([`[search-oracle] FAIL ${SRC}: resilience → got 1 of 3 in the first 2 (retry, breaker), wanted 2; missing queue, storm`]);
  });

  it('judges a `via: cli` case as it judges a case with no `via`', async () => {
    const wish = { ids: ['breaker', 'retry'], n: 5, min: 2 };
    oracle([{ q: 'breaker', covers: wish }]);
    expectPass(await sb.run(spec));
    oracle([{ q: 'breaker', covers: wish, via: 'cli' }]);
    expectPass(await sb.run(spec));
    oracle([{ q: 'resilience', covers: { ids: ['queue'], n: 2, min: 1 }, via: 'cli' }]);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err.split('\n')).toEqual([`[search-oracle] FAIL ${SRC}: resilience → got 0 of 1 in the first 2 (retry, breaker), wanted 1; missing queue`]);
  });

  it('fails a file that is missing, is not JSON, or has the wrong shape, before running anything', async () => {
    expectFail(await sb.run(spec), `${SRC}: is missing`);
    sb.write(SRC, '{');
    expectFail(await sb.run(spec), `${SRC}: is not valid JSON`);
    oracle([{ q: 'breaker', top: ['nowhere'] }]);
    expectFail(await sb.run(spec), '`top` names "nowhere", which is no page');
    oracle([{ q: 'breaker', covers: { ids: ['breaker', 'nowhere'], n: 5, min: 1 } }]);
    expectFail(await sb.run(spec), '`covers.ids` names "nowhere", which is no page');
  });

  it('takes no arguments', async () => {
    oracle([{ q: 'breaker', top: ['breaker'] }]);
    expectMisuse(await sb.run(spec, ['--nope']));
  });

  it('holds the real oracle (real tree)', async () => {
    const r = await capture(spec, [], REPO_ROOT);
    expectPass(r);
    expect(r.out.trim()).toMatch(/^\[search-oracle\] \d+ queries hold on kb\.mjs find(; \d+ via hybrid left to make rag-eval)?(; \d+ golden cases hold their shape)?$/);
  }, 60_000);

  it('keeps the case-study cases the real oracle was given (real tree)', () => {
    const { cases } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, SRC), 'utf8')) as { cases: OracleCase[] };
    expect(cases.filter((c) => c.covers !== undefined).length).toBeGreaterThanOrEqual(12);
  });
});

describe('shapeFindings', () => {
  const known = new Set(['a', 'b']);

  it('accepts every case form', () => {
    const cases = [
      { q: 'a', top: ['a'], set: 'core' },
      { q: 'b', kind: 'x', band: 'y', n: 2, set: 'core' },
      { q: 'c', within: { a: 2 }, set: 'core' },
      { q: 'd', covers: { ids: ['a', 'b'], n: 5, min: 2 }, set: 'core' },
      { q: 'e', covers: { ids: ['a', 'b'], n: 1, min: 1 }, via: 'cli', set: 'core' },
      { q: 'f', within: { b: 3 }, via: 'hybrid', set: 'paraphrase' },
    ];
    expect(shapeFindings({ version: 1, updated: 'x', note: 'n', cases }, known)).toEqual([]);
  });

  it('names each fault of the file and of a case', () => {
    expect(shapeFindings([], known)).toEqual(['is not a JSON object']);
    expect(shapeFindings({ cases: [] }, known)).toEqual(['lacks `version`', 'lacks `updated`', 'lacks `note`']);
    expect(shapeFindings({ version: 1, updated: 'x', note: 'n', cases: 'no' }, known)).toEqual(['`cases` is missing or is not a list']);
    const cases = [
      'text',
      { q: ' ', top: ['a'], set: 'core' },
      { q: 'one', wat: 1, top: 'a', set: 'core' },
      { q: 'two', top: [], set: 'core' },
      { q: 'three', within: {}, set: 'core' },
      { q: 'four', within: { a: 0, z: 2 }, set: 'core' },
      { q: 'five', kind: '', n: 0, set: 'core' },
      { q: 'six', n: 2, top: ['a'], set: 'core' },
      { q: 'seven', set: 'core' },
      { q: 'eight', band: 3, n: 1.5, set: 'core' },
      { top: ['a'], set: 'core' },
    ];
    expect(shapeFindings({ version: 1, updated: 'x', note: 'n', cases }, known)).toEqual([
      'case 1: is not an object',
      'case 2 " ": `q` is not a query',
      'case 3 "one": unknown key `wat`',
      'case 3 "one": `top` is not a list of ids',
      'case 4 "two": `top` is not a list of ids',
      'case 5 "three": `within` is not an object of id → rank',
      'case 6 "four": `within` names "z", which is no page',
      'case 6 "four": `within` gives "a" the rank 0, not a whole number from 1',
      'case 7 "five": `kind` is not a word',
      'case 7 "five": `n` is not a whole number from 1',
      'case 8 "six": `n` means something only beside `kind` or `band`',
      'case 9 "seven": expects nothing — give `top`, `kind`, `band`, `within` or `covers`',
      'case 10 "eight": `band` is not a word',
      'case 10 "eight": `n` is not a whole number from 1',
      'case 11: `q` is not a query',
    ]);
  });

  it('names each fault of a covers', () => {
    const cases = [
      { q: 'one', covers: 'a', set: 'core' },
      { q: 'two', covers: { ids: [], n: 0, min: 0, extra: 1 }, set: 'core' },
      { q: 'three', covers: { ids: ['a', 'a', 'z'], n: 2, min: 4 }, set: 'core' },
      { q: 'four', covers: { ids: ['a'], n: 'x', min: 1.5 }, set: 'core' },
      { q: 'five', covers: { ids: [], n: 3, min: 2 }, set: 'core' },
      { q: 'six', covers: { ids: ['a'], n: 'x', min: 1 }, set: 'core' },
      { q: 'seven', covers: { ids: ['a', 2], n: 1, min: 1 }, set: 'core' },
      { q: 'eight', covers: {}, set: 'core' },
    ];
    expect(shapeFindings({ version: 1, updated: 'x', note: 'n', cases }, known)).toEqual([
      'case 1 "one": `covers` is not an object of ids, n and min',
      'case 2 "two": `covers` has an unknown key `extra`',
      'case 2 "two": `covers.ids` is not a list of ids',
      'case 2 "two": `covers.n` is not a whole number from 1',
      'case 2 "two": `covers.min` is not a whole number from 1',
      'case 3 "three": `covers.ids` names "a" twice',
      'case 3 "three": `covers.ids` names "z", which is no page',
      'case 3 "three": `covers.min` is 4, more than its 2 ids',
      'case 3 "three": `covers.min` is 4, more than the 2 hits `covers.n` looks at',
      'case 4 "four": `covers.n` is not a whole number from 1',
      'case 4 "four": `covers.min` is not a whole number from 1',
      'case 5 "five": `covers.ids` is not a list of ids',
      'case 6 "six": `covers.n` is not a whole number from 1',
      'case 7 "seven": `covers.ids` is not a list of ids',
      'case 8 "eight": `covers.ids` is not a list of ids',
      'case 8 "eight": `covers.n` is not a whole number from 1',
      'case 8 "eight": `covers.min` is not a whole number from 1',
    ]);
  });

  it('names a via that is not a path a case may be limited to', () => {
    const cases = [{ q: 'one', top: ['a'], via: 'site', set: 'core' }, { q: 'two', top: ['a'], via: 3, set: 'core' }, { q: 'three', via: 'cli', set: 'core' }];
    expect(shapeFindings({ version: 1, updated: 'x', note: 'n', cases }, known)).toEqual([
      'case 1 "one": `via` is not one of cli, hybrid',
      'case 2 "two": `via` is not one of cli, hybrid',
      'case 3 "three": expects nothing — give `top`, `kind`, `band`, `within` or `covers`',
    ]);
  });
});

describe('shapeFindings on set', () => {
  const known = new Set(['a']);

  it('lists the sets in the order rag-eval prints them', () => {
    expect(SETS).toEqual(['core', 'paraphrase', 'blind-1', 'blind-2', 'blind-3', 'blind-4', 'blind-5']);
  });

  it('accepts each set, a hybrid case in any but core', () => {
    const cases = SETS.map((set) => ({ q: set, top: ['a'], set, ...(set === 'core' ? {} : { via: 'hybrid' }) }));
    expect(shapeFindings({ version: 1, updated: 'x', note: 'n', cases }, known)).toEqual([]);
  });

  it('names a set that is missing, outside the list, or core on a hybrid case', () => {
    const cases = [{ q: 'one', top: ['a'] }, { q: 'two', top: ['a'], set: 'blind-9' }, { q: 'three', top: ['a'], set: 3 }, { q: 'four', top: ['a'], via: 'hybrid', set: 'core' }];
    expect(shapeFindings({ version: 1, updated: 'x', note: 'n', cases }, known)).toEqual([
      'case 1 "one": `set` is not one of core, paraphrase, blind-1, blind-2, blind-3, blind-4, blind-5',
      'case 2 "two": `set` is not one of core, paraphrase, blind-1, blind-2, blind-3, blind-4, blind-5',
      'case 3 "three": `set` is not one of core, paraphrase, blind-1, blind-2, blind-3, blind-4, blind-5',
      'case 4 "four": a `via: hybrid` case is not `core`; give it the set it was written in',
    ]);
  });

  it('fails the gate on a case with no set', async () => {
    sb.write(SRC, `${JSON.stringify({ version: 1, updated: 'x', note: 'n', cases: [{ q: 'breaker', top: ['breaker'] }] })}\n`);
    expectFail(await sb.run(spec), 'case 1 "breaker": `set` is not one of');
  });
});

describe('append-only blind sets', () => {
  const core = { q: 'breaker', top: ['breaker'], set: 'core' };
  const blind = { q: 'cb', top: ['breaker', 'retry'], set: 'blind-1' };

  beforeEach(() => {
    oracle([core, blind]);
    sb.commit('oracle');
  });

  it('fails a committed blind case whose query is edited, naming it and the field', async () => {
    oracle([core, { ...blind, q: 'breaker' }]);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err.split('\n')).toEqual([
      `[search-oracle] FAIL ${SRC}: case 2 "cb" (blind-1) is edited since HEAD (case 2 now): \`q\` differs; a blind set is append-only: restore the case and append the change as a new one`,
    ]);
  });

  it('fails a committed blind case that is removed, naming it', async () => {
    oracle([core]);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err.split('\n')).toEqual([`[search-oracle] FAIL ${SRC}: case 2 "cb" (blind-1) is removed since HEAD; a blind set is append-only: restore the case from \`git show HEAD:${SRC}\``]);
  });

  it('passes a new blind case appended', async () => {
    oracle([core, blind, { q: 'resilience', within: { breaker: 3 }, set: 'blind-2' }]);
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.err).toBe('');
  });

  it('passes an edit to a case that is not blind', async () => {
    oracle([{ q: 'resilience', within: { breaker: 3 }, set: 'core' }, blind]);
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.err).toBe('');
  });

  it('reads HEAD from the repository KB_HEAD_REPO names, in an extract with no commit, as the pre-commit hook makes', async () => {
    const extract = makeSandbox();
    try {
      writeKbFixture(extract.dir);
      extract.write(SRC, sb.read(SRC).replace('"cb"', '"breaker"'));
      process.env['KB_HEAD_REPO'] = sb.dir;
      expectFail(await extract.run(spec), 'case 2 "cb" (blind-1) is edited since HEAD');
    } finally {
      extract.cleanup();
    }
  });

  it('skips the check when KB_HEAD_REPO names no repository with a commit', async () => {
    const extract = makeSandbox();
    try {
      writeKbFixture(extract.dir);
      extract.write(SRC, sb.read(SRC).replace('"cb"', '"breaker"'));
      process.env['KB_HEAD_REPO'] = path.join(sb.dir, 'docs');
      const r = await extract.run(spec);
      expectPass(r);
      expect(r.err).toContain('KB_HEAD_REPO names none');
    } finally {
      extract.cleanup();
    }
  });

  it('skips the check with a note when there is no HEAD to read', async () => {
    const bare = makeSandbox();
    try {
      writeKbFixture(bare.dir);
      bare.write(SRC, sb.read(SRC));
      const r = await bare.run(spec);
      expectPass(r);
      expect(r.err).toBe('[search-oracle] no git HEAD here and KB_HEAD_REPO names none: the append-only check of the blind sets is skipped');
    } finally {
      bare.cleanup();
    }
  });

  it('leaves an oracle with no list of cases to the shape check', async () => {
    for (const [text, what] of [['[]', 'is not a JSON object'], ['{"version": 1, "updated": "x", "note": "n"}', '`cases` is missing or is not a list']] as const) {
      sb.write(SRC, text);
      const r = await sb.run(spec);
      expectFail(r);
      expect(r.output).toBe(`[search-oracle] FAIL ${SRC}: ${what}`);
    }
  });
});

describe('the golden set', () => {
  const HOLDS = '[search-oracle] 1 queries hold on kb.mjs find';
  const first = { id: 'g001', q: 'calls hang', split: 'tune', form: 'symptom', answers: { breaker: 3, retry: 2 }, block: 'breaker#description' };
  const second = { id: 'g002', q: 'bake bread', split: 'holdout', form: 'none', answers: {} };
  const golden = (cases: readonly Record<string, unknown>[]): string => `${JSON.stringify({ version: 1, updated: 'x', note: 'n', cases }, null, 2)}\n`;

  beforeEach(() => {
    oracle([{ q: 'breaker', top: ['breaker'] }]);
  });

  it('asks nothing of a tree that holds no golden set, here or at HEAD', async () => {
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.output).toBe(HOLDS);
  });

  it('adds the count of golden cases to both forms of the summary line', async () => {
    sb.write(GOLDEN_SRC, golden([first, second]));
    const both = await sb.run(spec);
    expectPass(both);
    expect(both.output).toBe(`${HOLDS}; 2 golden cases hold their shape`);
    oracle([{ q: 'breaker', top: ['breaker'] }, { q: 'breaker', top: ['breaker'], via: 'cli' }, { q: 'breaker', top: ['queue'], via: 'hybrid' }]);
    const cliToo = await sb.run(spec);
    expectPass(cliToo);
    expect(cliToo.output).toBe('[search-oracle] 2 queries hold on kb.mjs find; 1 via hybrid left to make rag-eval; 2 golden cases hold their shape');
  });

  it('fails a golden file that is not JSON', async () => {
    sb.write(GOLDEN_SRC, '{');
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.output).toBe(`[search-oracle] FAIL ${GOLDEN_SRC}: is not valid JSON`);
  });

  it('fails each shape fault, an answer that is no page and a block its page does not hold among them', async () => {
    sb.write(GOLDEN_SRC, golden([{ ...first, block: 'breaker#nowhere' }, { ...second, form: 'lookup', answers: { breaker: 3, ghost: 1 } }]));
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.output.split('\n')).toEqual([
      `[search-oracle] FAIL ${GOLDEN_SRC}: case 1 g001: \`block\` names "nowhere", which is no block of breaker`,
      `[search-oracle] FAIL ${GOLDEN_SRC}: case 2 g002: \`answers\` names "ghost", which is no page`,
    ]);
  });

  describe('committed at HEAD', () => {
    beforeEach(() => {
      sb.write(GOLDEN_SRC, golden([first, second]));
      sb.commit('golden');
    });

    it('fails a committed case that is edited, naming it and the field', async () => {
      sb.write(GOLDEN_SRC, golden([{ ...first, q: 'calls stall' }, second]));
      const r = await sb.run(spec);
      expectFail(r);
      expect(r.output).toBe(`[search-oracle] FAIL ${GOLDEN_SRC}: case g001 is edited since HEAD: \`q\` differs; a committed case is frozen: restore it, then retire it and append its successor`);
    });

    it('fails a committed case that is removed, naming it', async () => {
      sb.write(GOLDEN_SRC, golden([first]));
      const r = await sb.run(spec);
      expectFail(r);
      expect(r.output).toBe(`[search-oracle] FAIL ${GOLDEN_SRC}: case g002 is removed since HEAD; the golden set is append-only: restore the case from \`git show HEAD:${GOLDEN_SRC}\``);
    });

    it('passes a case appended and an answer gained', async () => {
      const third = { id: 'g003', q: 'breaker', split: 'tune', form: 'lookup', answers: { breaker: 3 } };
      sb.write(GOLDEN_SRC, golden([{ ...first, answers: { ...first.answers, queue: 1 } }, second, third]));
      const r = await sb.run(spec);
      expectPass(r);
      expect(r.output).toBe(`${HOLDS}; 3 golden cases hold their shape`);
    });

    it('fails a golden file that is deleted', async () => {
      sb.rm(GOLDEN_SRC);
      const r = await sb.run(spec);
      expectFail(r);
      expect(r.output).toBe(`[search-oracle] FAIL ${GOLDEN_SRC}: is removed since HEAD; the golden set is append-only: restore it from \`git show HEAD:${GOLDEN_SRC}\``);
    });

    it('reads the committed cases from the repository KB_HEAD_REPO names, in an extract with no commit', async () => {
      const extract = makeSandbox();
      try {
        writeKbFixture(extract.dir);
        extract.write(SRC, sb.read(SRC));
        extract.write(GOLDEN_SRC, golden([first]));
        process.env['KB_HEAD_REPO'] = sb.dir;
        expectFail(await extract.run(spec), 'case g002 is removed since HEAD');
      } finally {
        extract.cleanup();
      }
    });
  });

  it('notes that the append-only check is skipped with no HEAD to read, only when a golden file is present', async () => {
    const note = (what: string): string => `[search-oracle] no git HEAD here and KB_HEAD_REPO names none: the append-only check of ${what} is skipped`;
    const bare = makeSandbox();
    try {
      writeKbFixture(bare.dir);
      bare.write(SRC, sb.read(SRC));
      const without = await bare.run(spec);
      expectPass(without);
      expect(without.err).toBe(note('the blind sets'));
      bare.write(GOLDEN_SRC, golden([first, second]));
      const present = await bare.run(spec);
      expectPass(present);
      expect(present.err.split('\n')).toEqual([note('the blind sets'), note('the golden set')]);
      expect(present.out).toBe(`${HOLDS}; 2 golden cases hold their shape`);
    } finally {
      bare.cleanup();
    }
  });

  it('notes a HEAD whose golden file is not valid JSON', async () => {
    sb.write(GOLDEN_SRC, '{');
    sb.commit('broken golden');
    sb.write(GOLDEN_SRC, golden([first]));
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.err).toBe(`[search-oracle] HEAD:${GOLDEN_SRC} is not valid JSON: the append-only check of the golden set is skipped`);
  });

  it('holds nothing to a HEAD whose golden file has no list of cases', async () => {
    for (const committed of ['[]', '{"cases": 3}']) {
      sb.write(GOLDEN_SRC, committed);
      sb.commit('golden with no cases');
      sb.write(GOLDEN_SRC, golden([first]));
      const r = await sb.run(spec);
      expectPass(r);
      expect(r.output).toBe(`${HOLDS}; 1 golden cases hold their shape`);
    }
  });

  it('fails a deleted golden file whatever HEAD holds in it, not JSON or no list of cases', async () => {
    for (const committed of ['{', '[]', '{"cases": 3}']) {
      sb.write(GOLDEN_SRC, committed);
      sb.commit('golden that holds no cases');
      sb.rm(GOLDEN_SRC);
      const r = await sb.run(spec);
      expectFail(r);
      expect(r.output).toBe(`[search-oracle] FAIL ${GOLDEN_SRC}: is removed since HEAD; the golden set is append-only: restore it from \`git show HEAD:${GOLDEN_SRC}\``);
    }
  });
});

describe('appendOnlyFindings', () => {
  const b = (q: string, set = 'blind-1', more: Record<string, unknown> = {}) => ({ q, top: ['a'], set, ...more });
  const head = [b('core one', 'core'), b('one'), b('two'), b('three', 'blind-2')];

  it('holds a file whose blind cases only grew, around any change to the rest', () => {
    expect(appendOnlyFindings(head, [b('core edited', 'core'), b('one'), b('new between'), b('two'), b('three', 'blind-2'), b('four', 'blind-5')])).toEqual([]);
  });

  it('names the one removed case and not the ones after it', () => {
    expect(appendOnlyFindings(head, [head[0], b('one'), b('three', 'blind-2'), b('four')])).toEqual([
      `case 3 "two" (blind-1) is removed since HEAD; a blind set is append-only: restore the case from \`git show HEAD:${SRC}\``,
    ]);
  });

  it('names each field an edit changed, a set moved out of the blind sets, and keys in another order', () => {
    expect(appendOnlyFindings(head, [head[0], b('one', 'blind-1', { top: ['b'], n: 2 }), b('two', 'core'), { set: 'blind-2', q: 'three', top: ['a'] }])).toEqual([
      'case 2 "one" (blind-1) is edited since HEAD (case 2 now): `top`, `n` differ; a blind set is append-only: restore the case and append the change as a new one',
      'case 3 "two" (blind-1) is edited since HEAD (case 3 now): `set` differs; a blind set is append-only: restore the case and append the change as a new one',
      'case 4 "three" (blind-2) is edited since HEAD (case 4 now): its keys are in another order; a blind set is append-only: restore the case and append the change as a new one',
    ]);
  });
});

describe('appendOnlyFindings on a blind case with no query', () => {
  const nameless = { top: ['a'], set: 'blind-1' };

  it('names a removed one by its place and set alone', () => {
    expect(appendOnlyFindings([nameless], [])).toEqual([`case 1 (blind-1) is removed since HEAD; a blind set is append-only: restore the case from \`git show HEAD:${SRC}\``]);
  });

  it('pairs an edited one with the next blind case, never with another case that has no query', () => {
    expect(appendOnlyFindings([nameless], [{ top: ['a'], set: 'core' }, { q: 'one', top: ['a'], set: 'blind-1' }])).toEqual([
      'case 1 (blind-1) is edited since HEAD (case 2 now): `q` differs; a blind set is append-only: restore the case and append the change as a new one',
    ]);
  });
});

describe('judge', () => {
  const c = (over: Partial<OracleCase>): OracleCase => ({ q: 'x', set: 'core', ...over });

  it('holds a case whose expectations are all met', () => {
    const hits = [hit('a'), hit('b'), hit('c')];
    expect(judge(c({ top: ['z', 'a'], kind: 'pattern', band: 'distributed', n: 3, within: { c: 3 }, covers: { ids: ['c', 'x'], n: 3, min: 1 } }), hits)).toEqual([]);
  });

  it('says what it got beside what it wanted, for each expectation', () => {
    const hits = [hit('a'), hit('b', 'design', 'design')];
    expect(judge(c({ top: ['b'] }), hits)).toEqual(['got a, wanted b']);
    expect(judge(c({ top: ['b'] }), [])).toEqual(['got nothing, wanted b']);
    expect(judge(c({ kind: 'pattern', n: 2 }), hits)).toEqual(['got a (pattern), b (design), wanted the first 2 of kind pattern']);
    expect(judge(c({ band: 'distributed', n: 5 }), hits)).toEqual(['got 2 hits (a, b), wanted 5 of band distributed']);
    expect(judge(c({ within: { b: 1, z: 5 } }), hits)).toEqual(['got b at 2 (a), wanted it within the first 1', 'got z absent (a, b), wanted it within the first 5']);
  });

  it('counts the wished ids among the first n hits and names the ones missing beside the hits it got', () => {
    const hits = [hit('a'), hit('b'), hit('c'), hit('d')];
    expect(judge(c({ covers: { ids: ['a', 'c', 'x'], n: 3, min: 2 } }), hits)).toEqual([]);
    expect(judge(c({ covers: { ids: ['a', 'd', 'x'], n: 3, min: 2 } }), hits)).toEqual(['got 1 of 3 in the first 3 (a, b, c), wanted 2; missing d, x']);
    expect(judge(c({ covers: { ids: ['a', 'b'], n: 2, min: 1 } }), [])).toEqual(['got 0 of 2 in the first 2 (nothing), wanted 1; missing a, b']);
  });

  it('looks at fewer hits than a covers asks for, when a path lists fewer', () => {
    expect(judge(c({ covers: { ids: ['a', 'z'], n: 8, min: 2 } }), [hit('a')])).toEqual(['got 1 of 2 in the first 8 (a), wanted 2; missing z']);
  });
});
