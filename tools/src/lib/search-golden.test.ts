/**
 * The golden set's two checks. The shape check accepts every case form and
 * names each fault of the file, of a case's keys, of its graded answers and of
 * its `block`, with the block names of a page judged only when the caller can
 * list them. A retired case keeps its shape but is judged on neither its answers
 * nor its block, and leaves its query free for a live case. The frozen check
 * lets the set grow, by a case, an answer or a retirement, and names every
 * committed case that is removed or whose query, split, form, block, grade or
 * committed retirement differs.
 */

import { describe, expect, it } from 'vitest';

import { BEST, FORMS, GOLDEN_SRC, goldenFrozenFindings, goldenShapeFindings, SPLITS } from './search-golden.js';

/** A valid case, with `more` laid over it; a key given as undefined counts as absent. */
const golden = (id: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ id, q: `query ${id}`, split: 'tune', form: 'question', answers: { a: 3 }, ...more });

describe('the golden set constants', () => {
  it('name the file, the splits, the forms and the best grade', () => {
    expect(GOLDEN_SRC).toBe('docs/data/search-golden.json');
    expect(SPLITS).toEqual(['tune', 'holdout']);
    expect(FORMS).toEqual(['question', 'symptom', 'brief', 'lookup', 'versus', 'none']);
    expect(BEST).toBe(3);
  });
});

describe('goldenShapeFindings', () => {
  const known = new Set(['a', 'b', 'c']);
  const blocks: Readonly<Record<string, ReadonlySet<string>>> = { a: new Set(['usage', 'tradeoffs']), b: new Set(['causes']) };
  const blocksOf = (page: string): ReadonlySet<string> => blocks[page] ?? new Set();
  const file = (...cases: unknown[]): Record<string, unknown> => ({ version: 1, updated: 'x', note: 'n', cases });

  it('accepts every form, both splits, every grade and a block, with and without the block names', () => {
    const data = file(
      golden('g001', { answers: { a: 3, b: 2, c: 1 }, block: 'a#usage' }),
      golden('g002', { form: 'symptom', split: 'holdout', answers: { a: 3, b: 3 }, block: 'b#causes' }),
      golden('g003', { form: 'brief' }),
      golden('g004', { form: 'lookup' }),
      golden('g005', { form: 'versus' }),
      golden('g1000', { form: 'none', answers: {} }),
    );
    expect(goldenShapeFindings(data, known)).toEqual([]);
    expect(goldenShapeFindings(data, known, blocksOf)).toEqual([]);
  });

  it('names a file that is not an object', () => {
    expect(goldenShapeFindings([], known)).toEqual(['is not a JSON object']);
    expect(goldenShapeFindings(null, known)).toEqual(['is not a JSON object']);
  });

  it('names each key the file lacks, beside a list of cases that is missing or no list', () => {
    expect(goldenShapeFindings({ cases: [] }, known)).toEqual(['lacks `version`', 'lacks `updated`', 'lacks `note`']);
    expect(goldenShapeFindings({ version: 1, updated: 'x' }, known)).toEqual(['lacks `note`', '`cases` is missing or is not a list']);
    expect(goldenShapeFindings({ version: 1, updated: 'x', note: 'n', cases: {} }, known)).toEqual(['`cases` is missing or is not a list']);
  });

  it('names a case that is not an object, and still judges the ones after it', () => {
    expect(goldenShapeFindings(file('text', null, golden('g001', { split: 'test' })), known)).toEqual([
      'case 1: is not an object',
      'case 2: is not an object',
      'case 3 g001: `split` is not one of tune, holdout',
    ]);
  });

  it('names an id that is missing, no string, malformed or used twice', () => {
    const cases = [golden('g001', { id: undefined }), golden('g001', { id: 1, q: 'two' }), golden('g01'), golden('x001'), golden('g001x'), golden('g001', { q: 'six' }), golden('g001', { q: 'seven' })];
    expect(goldenShapeFindings(file(...cases), known)).toEqual([
      'case 1: `id` is not g and three or more digits, as in g001',
      'case 2: `id` is not g and three or more digits, as in g001',
      'case 3 g01: `id` is not g and three or more digits, as in g001',
      'case 4 x001: `id` is not g and three or more digits, as in g001',
      'case 5 g001x: `id` is not g and three or more digits, as in g001',
      'case 7 g001: `id` is used twice',
    ]);
  });

  it('names a query that is missing, no string, blank or one a live case holds', () => {
    const cases = [golden('g001', { q: undefined }), golden('g002', { q: 3 }), golden('g003', { q: ' ' }), golden('g004', { q: 'same' }), golden('g005', { q: 'same' })];
    expect(goldenShapeFindings(file(...cases), known)).toEqual([
      'case 1 g001: `q` is not a query',
      'case 2 g002: `q` is not a query',
      'case 3 g003: `q` is not a query',
      "case 5 g005: `q` repeats a live case's query",
    ]);
  });

  it('names each unknown key, and a split or a form that is missing or outside its list', () => {
    const cases = [golden('g001', { wat: 1, via: 'cli' }), golden('g002', { split: undefined, form: undefined }), golden('g003', { split: 'train', form: 'riddle' })];
    expect(goldenShapeFindings(file(...cases), known)).toEqual([
      'case 1 g001: unknown key `wat`',
      'case 1 g001: unknown key `via`',
      'case 2 g002: `split` is not one of tune, holdout',
      'case 2 g002: `form` is not one of question, symptom, brief, lookup, versus, none',
      'case 3 g003: `split` is not one of tune, holdout',
      'case 3 g003: `form` is not one of question, symptom, brief, lookup, versus, none',
    ]);
  });

  it('names answers that are no object, and judges nothing else that rests on them', () => {
    const cases = [golden('g001', { answers: undefined, block: 'nonsense' }), golden('g002', { answers: ['a'] }), golden('g003', { form: 'none', answers: null })];
    expect(goldenShapeFindings(file(...cases), known)).toEqual([
      'case 1 g001: `answers` is not an object of page id → grade',
      'case 2 g002: `answers` is not an object of page id → grade',
      'case 3 g003: `answers` is not an object of page id → grade',
    ]);
  });

  it('names an answer that is no page, and a grade that is not 1, 2 or 3', () => {
    const cases = [golden('g001', { answers: { a: 3, z: 2 } }), golden('g002', { answers: { a: 3, b: 0, c: 4 } }), golden('g003', { answers: { a: 3, b: 1.5, c: '3' } }), golden('g004', { answers: { a: 3, z: null } })];
    expect(goldenShapeFindings(file(...cases), known)).toEqual([
      'case 1 g001: `answers` names "z", which is no page',
      'case 2 g002: `answers` gives "b" the grade 0, not 1, 2 or 3',
      'case 2 g002: `answers` gives "c" the grade 4, not 1, 2 or 3',
      'case 3 g003: `answers` gives "b" the grade 1.5, not 1, 2 or 3',
      'case 3 g003: `answers` gives "c" the grade "3", not 1, 2 or 3',
      'case 4 g004: `answers` names "z", which is no page',
      'case 4 g004: `answers` gives "z" the grade null, not 1, 2 or 3',
    ]);
  });

  it('names a case with no answer graded 3, empty answers among them', () => {
    expect(goldenShapeFindings(file(golden('g001', { answers: {} }), golden('g002', { answers: { a: 2, b: 1 } })), known)).toEqual([
      'case 1 g001: no answer is graded 3; name the page that answers the query best',
      'case 2 g002: no answer is graded 3; name the page that answers the query best',
    ]);
  });

  it('names the answers and the block a none case may not have', () => {
    const cases = [golden('g001', { form: 'none' }), golden('g002', { form: 'none', answers: {}, block: 'a#usage' }), golden('g003', { form: 'none', answers: { a: 1 }, block: 3 })];
    expect(goldenShapeFindings(file(...cases), known, blocksOf)).toEqual([
      'case 1 g001: a `none` case is a query no page answers; its `answers` must be empty',
      'case 2 g002: a `none` case has no `block`',
      'case 3 g003: a `none` case is a query no page answers; its `answers` must be empty',
      'case 3 g003: a `none` case has no `block`',
    ]);
  });

  it('names a block that is no string, or not a page and a block name around one hash', () => {
    const cases = [3, 'usage', '#usage', 'a#', 'a#usage#tradeoffs'].map((block, i) => golden(`g00${String(i + 1)}`, { block }));
    expect(goldenShapeFindings(file(...cases), known, blocksOf)).toEqual([
      'case 1 g001: `block` is not <page>#<block>',
      'case 2 g002: `block` is not <page>#<block>',
      'case 3 g003: `block` is not <page>#<block>',
      'case 4 g004: `block` is not <page>#<block>',
      'case 5 g005: `block` is not <page>#<block>',
    ]);
  });

  it('judges a retired case on neither its answers nor its block', () => {
    const cases = [golden('g001', { retired: 'Its page is gone.', answers: { z: 9 }, block: 'nonsense' }), golden('g002', { retired: 'It has an answer.', form: 'none', answers: undefined })];
    expect(goldenShapeFindings(file(...cases), known, blocksOf)).toEqual([]);
  });

  it('still judges the other keys of a retired case', () => {
    const cases = [golden('g001'), golden('g001', { retired: 'Its grade is wrong.', q: '', split: 'train', form: 'riddle', wat: 1 })];
    expect(goldenShapeFindings(file(...cases), known)).toEqual([
      'case 2 g001: `id` is used twice',
      'case 2 g001: `q` is not a query',
      'case 2 g001: unknown key `wat`',
      'case 2 g001: `split` is not one of tune, holdout',
      'case 2 g001: `form` is not one of question, symptom, brief, lookup, versus, none',
    ]);
  });

  it('lets one live case carry the query of retired ones, before or after it, and names a second live one', () => {
    const retired = { q: 'same', retired: 'Its grade is wrong.' };
    const cases = [golden('g001', retired), golden('g002', { q: 'same' }), golden('g003', retired)];
    expect(goldenShapeFindings(file(...cases), known)).toEqual([]);
    expect(goldenShapeFindings(file(...cases, golden('g004', { q: 'same' })), known)).toEqual(["case 4 g004: `q` repeats a live case's query"]);
  });

  it('names a retired that is no string or is blank', () => {
    const cases = [golden('g001', { retired: true }), golden('g002', { retired: '' }), golden('g003', { retired: ' ' }), golden('g004', { retired: null })];
    expect(goldenShapeFindings(file(...cases), known)).toEqual([
      'case 1 g001: `retired` is not a sentence saying why',
      'case 2 g002: `retired` is not a sentence saying why',
      'case 3 g003: `retired` is not a sentence saying why',
      'case 4 g004: `retired` is not a sentence saying why',
    ]);
  });

  it('names a block on a page that is not graded 3, a page the case never answers with among them', () => {
    const cases = [golden('g001', { answers: { a: 3, b: 2 }, block: 'b#causes' }), golden('g002', { block: 'z#usage' })];
    const wanted = ['case 1 g001: `block` names the page "b", which is not an answer graded 3', 'case 2 g002: `block` names the page "z", which is not an answer graded 3'];
    expect(goldenShapeFindings(file(...cases), known)).toEqual(wanted);
    expect(goldenShapeFindings(file(...cases), known, blocksOf)).toEqual(wanted);
  });

  it('names a block its page does not have only when it is given the block names', () => {
    const data = file(golden('g001', { block: 'a#causes' }));
    expect(goldenShapeFindings(data, known)).toEqual([]);
    expect(goldenShapeFindings(data, known, blocksOf)).toEqual(['case 1 g001: `block` names "causes", which is no block of a']);
  });

  it('asks for the blocks of no unknown page, whose one finding is the answer that names it', () => {
    const asked: string[] = [];
    const spy = (page: string): ReadonlySet<string> => {
      asked.push(page);
      return blocksOf(page);
    };
    expect(goldenShapeFindings(file(golden('g001', { answers: { z: 3 }, block: 'z#usage' })), known, spy)).toEqual(['case 1 g001: `answers` names "z", which is no page']);
    expect(asked).toEqual([]);
  });
});

describe('goldenFrozenFindings', () => {
  const one = golden('g001', { answers: { a: 3, b: 2 }, block: 'a#usage' });
  const two = golden('g002');
  const three = golden('g003', { form: 'none', answers: {} });
  const head = [one, two, three];

  it('holds an unchanged set, whatever the order of its cases', () => {
    expect(goldenFrozenFindings(head, head)).toEqual([]);
    expect(goldenFrozenFindings(head, [three, one, two])).toEqual([]);
    expect(goldenFrozenFindings([], head)).toEqual([]);
  });

  it('holds a set that gained a case, and a case that gained an answer', () => {
    expect(goldenFrozenFindings(head, [...head, golden('g004')])).toEqual([]);
    expect(goldenFrozenFindings(head, [{ ...one, answers: { c: 1, a: 3, b: 2 } }, two, three])).toEqual([]);
  });

  it('names a removed case and not the ones after it, a changed id being a removal', () => {
    const removed = 'case g002 is removed since HEAD; the golden set is append-only: restore the case from `git show HEAD:docs/data/search-golden.json`';
    expect(goldenFrozenFindings(head, [one, three])).toEqual([removed]);
    expect(goldenFrozenFindings(head, [one, { ...two, id: 'g009' }, three])).toEqual([removed]);
  });

  it.each([
    ['q', 'other'],
    ['split', 'holdout'],
    ['form', 'symptom'],
    ['block', 'a#tradeoffs'],
    ['block', undefined],
  ])('names an edit of %s to %s', (key, value) => {
    expect(goldenFrozenFindings(head, [{ ...one, [key]: value }, two, three])).toEqual([
      `case g001 is edited since HEAD: \`${key}\` differs; a committed case is frozen: restore it, then retire it and append its successor`,
    ]);
  });

  it('names a block given to a committed case that had none', () => {
    expect(goldenFrozenFindings(head, [one, { ...two, block: 'a#usage' }, three])).toEqual([
      'case g002 is edited since HEAD: `block` differs; a committed case is frozen: restore it, then retire it and append its successor',
    ]);
  });

  it('holds a committed case that is retired, and one whose retirement stays as committed', () => {
    const retired = { ...two, retired: 'Its grade is wrong.' };
    expect(goldenFrozenFindings(head, [one, retired, three, golden('g004', { q: 'query g002' })])).toEqual([]);
    expect(goldenFrozenFindings([retired], [retired])).toEqual([]);
  });

  it('names a committed retirement that is reworded or dropped', () => {
    const wanted = ['case g002 is edited since HEAD: `retired` differs; a committed case is frozen: restore it, then retire it and append its successor'];
    const was = { ...two, retired: 'Its grade is wrong.' };
    expect(goldenFrozenFindings([was], [{ ...two, retired: 'Its page is gone.' }])).toEqual(wanted);
    expect(goldenFrozenFindings([was], [two])).toEqual(wanted);
  });

  it('names an edit made in the change that retires the case', () => {
    expect(goldenFrozenFindings([two], [{ ...two, answers: { a: 2 }, retired: 'Its grade is wrong.' }])).toEqual([
      'case g002 is edited since HEAD: the grade of "a" differs; a committed case is frozen: restore it, then retire it and append its successor',
    ]);
  });

  it('names a grade that changed and a grade that is gone', () => {
    const wanted = ['case g001 is edited since HEAD: the grade of "b" differs; a committed case is frozen: restore it, then retire it and append its successor'];
    expect(goldenFrozenFindings(head, [{ ...one, answers: { a: 3, b: 1 } }, two, three])).toEqual(wanted);
    expect(goldenFrozenFindings(head, [{ ...one, answers: { a: 3 } }, two, three])).toEqual(wanted);
  });

  it('names every difference of one case in one message, and each case in committed order', () => {
    expect(goldenFrozenFindings(head, [{ ...two, split: 'holdout' }, { ...one, q: 'other', answers: 'none' }, three])).toEqual([
      'case g001 is edited since HEAD: `q`, the grade of "a", the grade of "b" differ; a committed case is frozen: restore it, then retire it and append its successor',
      'case g002 is edited since HEAD: `split` differs; a committed case is frozen: restore it, then retire it and append its successor',
    ]);
  });

  it('holds no grade of a committed case whose answers were no object', () => {
    expect(goldenFrozenFindings([{ ...two, answers: null }], [two])).toEqual([]);
  });

  it('passes over an entry that is no object or carries no id, on either side', () => {
    const stray = ['text', null, { q: 'no id' }, { id: 7, q: 'a number' }];
    expect(goldenFrozenFindings([...stray, two], [two])).toEqual([]);
    expect(goldenFrozenFindings([two], [...stray, two])).toEqual([]);
    expect(goldenFrozenFindings([two], stray)).toEqual([
      'case g002 is removed since HEAD; the golden set is append-only: restore the case from `git show HEAD:docs/data/search-golden.json`',
    ]);
  });
});
