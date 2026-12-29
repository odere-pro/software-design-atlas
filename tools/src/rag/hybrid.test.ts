/**
 * The hybrid lane's pure functions: `queryText`, a query as each lane reads
 * it; `vectorRanking` and `vectorPages`, a store's documents read as pages
 * under each aggregation, the second with each page's best document; `fuse`, reciprocal rank fusion over any
 * number of rankings, weighted or not; `keywordFirst`; the keyword lane's
 * margin and confidence; each strategy's settings; and `hybridRanking` under
 * every strategy. Hand-made vectors, rankings and scores, so every result is
 * one a reader can work out.
 */

import { describe, expect, it } from 'vitest';

import {
  AGGREGATIONS,
  AGREE_DEPTH,
  agreementLift,
  CASE_STUDY_KIND,
  caseStudySlot,
  slotCandidate,
  SLOT_KEYWORD_DEPTH,
  confident,
  DEFAULT_AGGREGATION,
  DEFAULT_K,
  DEFAULT_STRATEGY,
  describe as describeSettings,
  EMBEDDER_KNOBS,
  fuse,
  gateFor,
  hybridRanking,
  keywordFirst,
  keywordMargin,
  KNOBS,
  LIFT_RANK,
  settingsOf,
  SHORT_GATE,
  SHORT_MAX_TERMS,
  STRATEGIES,
  STRATEGY_DEFAULTS,
  queryText,
  vectorPages,
  vectorRanking,
  VectorWidthError,
} from './hybrid.js';
import type { RagRow } from './rag.js';
import type { StoredVector } from './store.js';

const row = (doc: string, kind: string): RagRow => ({ doc, path: `${doc}.md`, page: doc.split('/')[0] as string, title: 'T', kind, band: kind, group: kind, block: null, part: null, fact: null, element: null, tags: [], tokens: 1, sha256: 's', page_sha256: 'p' });
const at = (doc: string, kind: string, vector: number[]): StoredVector => ({ id: doc, row: row(doc, kind), vector });
const ids = (pages: readonly { id: string }[]): string[] => pages.map((p) => p.id);

describe('vectorRanking', () => {
  // For the query [1, 0]: a's one document scores 0.9 (cosine of [0.9, 0.436]);
  // b's three score 0.8, 0.8 and 0.8; c's one scores 0.
  const stored = [
    at('a/card', 'pattern', [0.9, Math.sqrt(1 - 0.81)]),
    at('b/card', 'hazard', [0.8, 0.6]),
    at('b/usage', 'hazard', [0.8, 0.6]),
    at('b/tradeoffs', 'hazard', [0.8, 0.6]),
    at('c/card', 'theme', [0, 1]),
  ];

  it('ranks each page once, at its best document, with its kind and band, by default', () => {
    expect(DEFAULT_AGGREGATION).toBe('best');
    expect(vectorRanking([1, 0], stored)).toEqual([
      { id: 'a', kind: 'pattern', band: 'pattern' },
      { id: 'b', kind: 'hazard', band: 'hazard' },
      { id: 'c', kind: 'theme', band: 'theme' },
    ]);
  });

  it('sums the three best documents of a page under top3', () => {
    expect(AGGREGATIONS).toEqual(['best', 'top3']);
    expect(ids(vectorRanking([1, 0], stored, 'top3'))).toEqual(['b', 'a', 'c']);
    expect(ids(vectorRanking([1, 0], [...stored, at('b/wild', 'hazard', [0, 1])], 'top3'))).toEqual(['b', 'a', 'c']);
  });

  it('keeps the order of each page\'s first document among ties, and holds nothing for no documents', () => {
    expect(ids(vectorRanking([0, 0], stored))).toEqual(['a', 'b', 'c']);
    expect(vectorRanking([1, 0], [])).toEqual([]);
  });
});

describe('vectorPages', () => {
  const stored = [
    at('a/card', 'pattern', [0.9, Math.sqrt(1 - 0.81)]),
    at('b/card', 'hazard', [0.6, 0.8]),
    at('b/usage', 'hazard', [0.8, 0.6]),
    at('b/tradeoffs', 'hazard', [0.8, 0.6]),
  ];

  it('ranks as vectorRanking does, each page with its nearest document, the first on a tie', () => {
    const pages = vectorPages([1, 0], stored);
    expect(pages.map(({ id, kind, band }) => ({ id, kind, band }))).toEqual(vectorRanking([1, 0], stored));
    expect(pages[0]?.best).toEqual({ doc: 'a/card', path: 'a/card.md', score: expect.closeTo(0.9, 12) as number });
    expect(pages[1]?.best).toMatchObject({ doc: 'b/usage', path: 'b/usage.md' });
    expect(vectorPages([1, 0], stored, 'top3').map((p) => [p.id, p.best.doc])).toEqual([
      ['b', 'b/usage'],
      ['a', 'a/card'],
    ]);
  });
});

describe('vectorPages widths and norms', () => {
  it('throws a VectorWidthError naming both widths and the document for a stored vector of another width', () => {
    const stored = [at('a/card', 'pattern', [1, 0]), at('b/card', 'pattern', [1, 0, 0])];
    const run = (): unknown => vectorPages([1, 0], stored);
    expect(run).toThrow(VectorWidthError);
    try {
      run();
    } catch (e) {
      expect(e).toMatchObject({ name: 'VectorWidthError', expected: 2, found: 3, id: 'b/card' });
    }
    expect(() => vectorRanking([1, 0], stored)).toThrow(/b\/card is 3 wide/);
  });

  it('ranks the same with a stored norm as without one', () => {
    const plain = [at('a/card', 'pattern', [3, 4]), at('b/card', 'pattern', [0, 2])];
    const normed = plain.map((s, i) => ({ ...s, norm: [5, 2][i] as number }));
    expect(vectorPages([1, 1], normed)).toEqual(vectorPages([1, 1], plain));
  });
});

describe('queryText', () => {
  it('trims the query, keeps its case for the embedder and lower-cases it for the scorer', () => {
    expect(queryText('  Why does CAP matter? ')).toEqual({ embed: 'Why does CAP matter?', score: 'why does cap matter?' });
    expect(queryText('retry')).toEqual({ embed: 'retry', score: 'retry' });
  });
});

describe('fuse', () => {
  const p = (id: string, tag = ''): { id: string; tag: string } => ({ id, tag });

  it('scores a page by the sum of 1 / (k + rank) over the rankings that hold it', () => {
    // With k = 0: x gets 1/1 + 1/3, y 1/2 + 1/1, z 1/3 + 1/2, w 1/4.
    expect(ids(fuse([[p('x'), p('y'), p('z'), p('w')], [p('y'), p('z'), p('x')]], 0))).toEqual(['y', 'x', 'z', 'w']);
  });

  it('lets two middling ranks beat one first place as k grows', () => {
    const one = [p('top'), p('b'), p('mid')];
    const two = [p('a'), p('mid'), p('c'), p('d'), p('e'), p('f'), p('g'), p('h'), p('i'), p('top')];
    expect(ids(fuse([one, two], 0)).slice(0, 2)).toEqual(['top', 'a']);
    expect(ids(fuse([one, two], 60))[0]).toBe('mid');
  });

  it('uses k = 30 when none is given', () => {
    expect(DEFAULT_K).toBe(30);
    // x is first in one ranking and absent from the other; y is second and third.
    // At k = 30, x scores 1/31 and y 1/32 + 1/33; at k = 0, x scores 1 and y 1/2 + 1/3.
    const one = [p('x'), p('y')];
    const two = [p('a'), p('b'), p('y')];
    expect(ids(fuse([one, two]))[0]).toBe('y');
    expect(ids(fuse([one, two], 0))[0]).toBe('x');
  });

  it('breaks ties by the order the rankings, read in turn, first name each page, and keeps that first object', () => {
    expect(fuse([[p('a', 'kw'), p('b', 'kw')], [p('b', 'vec'), p('a', 'vec')]], 10)).toEqual([p('a', 'kw'), p('b', 'kw')]);
    expect(ids(fuse([[], [p('v'), p('w')]]))).toEqual(['v', 'w']);
  });

  it('counts a page twice in one ranking at its first place there', () => {
    expect(ids(fuse([[p('a'), p('b'), p('a')], [p('b')]], 0))).toEqual(['b', 'a']);
  });

  it('answers nothing for no rankings, and refuses a k below 0 or not a number', () => {
    expect(fuse([])).toEqual([]);
    expect(() => fuse([[p('a')]], -1)).toThrow(RangeError);
    expect(() => fuse([[p('a')]], Number.NaN)).toThrow('k is NaN');
  });

  it('weighs each ranking by its weight, 1 where none is given', () => {
    // With k = 0 and weights 2, 1: x gets 2/1, y 2/2 + 1/1, z 1/2. Unweighted, y wins at 1/2 + 1.
    const one = [p('x'), p('y')];
    const two = [p('y'), p('z')];
    expect(ids(fuse([one, two], 0))).toEqual(['y', 'x', 'z']);
    expect(ids(fuse([one, two], 0, [3]))).toEqual(['x', 'y', 'z']);
    expect(ids(fuse([one, two], 0, [0, 1]))).toEqual(['y', 'z', 'x']);
    expect(ids(fuse([one, two], 0, [1, 1]))).toEqual(ids(fuse([one, two], 0)));
  });

  it('refuses a weight below 0 or not finite', () => {
    expect(() => fuse([[p('a')]], 0, [-1])).toThrow('a weight is -1');
    expect(() => fuse([[p('a')]], 0, [Number.POSITIVE_INFINITY])).toThrow(RangeError);
    expect(() => fuse([[p('a')]], 0, [Number.NaN])).toThrow(RangeError);
  });
});

describe('keywordFirst', () => {
  const p = (id: string, tag = ''): { id: string; tag: string } => ({ id, tag });

  it('keeps the keyword ranking whole, then appends the vector pages it lacks in vector order', () => {
    expect(keywordFirst([p('a', 'kw'), p('b', 'kw')], [p('c'), p('b', 'vec'), p('d')])).toEqual([p('a', 'kw'), p('b', 'kw'), p('c'), p('d')]);
    expect(ids(keywordFirst([], [p('v')]))).toEqual(['v']);
    expect(ids(keywordFirst([p('k')], []))).toEqual(['k']);
  });
});

describe('keywordMargin and confident', () => {
  it('measures the first score over the second, Infinity for one page and 0 for none', () => {
    expect(keywordMargin([120, 100, 50])).toBe(1.2);
    expect(keywordMargin([7])).toBe(Number.POSITIVE_INFINITY);
    expect(keywordMargin([7, 0])).toBe(Number.POSITIVE_INFINITY);
    expect(keywordMargin([])).toBe(0);
  });

  it('trusts a lookup that matched a page whatever its margin, and a description whose margin reaches the threshold', () => {
    expect(confident('rate limiter', [100, 100], 1.5)).toBe(true);
    expect(confident('one slow dependency blocks my threads', [103, 100], 1.025)).toBe(true);
    expect(confident('one slow dependency blocks my threads', [102, 100], 1.025)).toBe(false);
    expect(confident('one slow dependency blocks my threads', [], 1.025)).toBe(false);
    expect(confident('zzyzx', [], 1)).toBe(false);
  });
});

describe('settingsOf and describe', () => {
  it('names the strategies, the knobs and the measured default of each', () => {
    expect(STRATEGIES).toEqual(['rrf', 'weighted', 'keyword-first', 'confidence-gated']);
    expect(KNOBS).toEqual(['k', 'weight', 'threshold', 'slot']);
    expect(DEFAULT_STRATEGY).toBe('confidence-gated');
    expect(STRATEGY_DEFAULTS).toEqual({ rrf: { k: 30 }, weighted: { k: 10, weight: 1.5 }, 'keyword-first': {}, 'confidence-gated': { k: 10, weight: 0.95, threshold: 1.1, slot: 2 } });
    expect(settingsOf()).toEqual({ strategy: 'confidence-gated', k: 10, weight: 0.95, threshold: 1.1, slot: 2 });
    expect(settingsOf('keyword-first')).toEqual({ strategy: 'keyword-first' });
  });

  it('moves the knobs an embedder has its own setting for, under confidence-gated alone, and a given knob over both', () => {
    const own = 'ollama:qwen3-embedding:8b';
    expect(EMBEDDER_KNOBS.get(own)).toEqual({ weight: 0.35, threshold: 1.2 });
    expect(settingsOf('confidence-gated', {}, own)).toEqual({ strategy: 'confidence-gated', k: 10, weight: 0.35, threshold: 1.2, slot: 2 });
    expect(settingsOf('confidence-gated', { weight: 2 }, own)).toEqual({ strategy: 'confidence-gated', k: 10, weight: 2, threshold: 1.2, slot: 2 });
    expect(settingsOf('weighted', {}, own)).toEqual(settingsOf('weighted'));
    expect(() => settingsOf('rrf', { weight: 2 }, own)).toThrow('rrf reads no weight; it reads k');
    expect(EMBEDDER_KNOBS.get('ollama:nomic-embed-text')).toEqual({ weight: 2 });
    expect(settingsOf('confidence-gated', {}, 'ollama:nomic-embed-text')).toEqual({ strategy: 'confidence-gated', k: 10, weight: 2, threshold: 1.1, slot: 2 });
    for (const other of ['ollama:qwen3-embedding:4b', 'hash', 'constructor']) expect(settingsOf('confidence-gated', {}, other), other).toEqual(settingsOf());
  });

  it('gates a short question with the setting that trusts the keyword lane more, and a longer one with its own', () => {
    const words = (n: number): string => Array.from({ length: n }, (_, i) => `word${String(i)}`).join(' ');
    const lean = settingsOf('confidence-gated', { weight: 0.35, threshold: 1.2 });
    expect(gateFor(words(SHORT_MAX_TERMS), lean)).toEqual({ ...lean, ...SHORT_GATE });
    expect(gateFor(words(SHORT_MAX_TERMS + 1), lean)).toBe(lean);
    // A stopword is no scored word, so it does not make a question long.
    expect(gateFor(`${words(SHORT_MAX_TERMS)} and the of`, lean)).toEqual({ ...lean, ...SHORT_GATE });
    const trusting = settingsOf('confidence-gated', { weight: 3, threshold: 1 });
    expect(gateFor(words(1), trusting)).toEqual(trusting);
    // Settings built by hand may leave both knobs out; each then stands at 1.
    expect(gateFor(words(1), { strategy: 'confidence-gated' })).toEqual({ strategy: 'confidence-gated', weight: 1, threshold: 1 });
    const fixed = settingsOf('weighted');
    expect(gateFor(words(1), fixed)).toBe(fixed);
  });

  it('moves a knob the strategy reads, and leaves an unset one at its default', () => {
    expect(settingsOf('weighted', { weight: 2, k: undefined })).toEqual({ strategy: 'weighted', k: 10, weight: 2 });
    expect(settingsOf('confidence-gated', { k: 0, weight: 0, threshold: 1, slot: 0 })).toEqual({ strategy: 'confidence-gated', k: 0, weight: 0, threshold: 1, slot: 0 });
  });

  it('refuses a knob the strategy does not read, and a value out of range', () => {
    expect(() => settingsOf('keyword-first', { k: 3 })).toThrow('keyword-first reads no k; it reads none');
    expect(() => settingsOf('rrf', { weight: 2 })).toThrow('rrf reads no weight; it reads k');
    expect(() => settingsOf('weighted', { threshold: 1.1 })).toThrow('weighted reads no threshold; it reads k, weight');
    expect(() => settingsOf('weighted', { weight: -1 })).toThrow('weight is -1; it is a number from 0');
    expect(() => settingsOf('confidence-gated', { threshold: 0.9 })).toThrow('threshold is 0.9; it is a number from 1');
    expect(() => settingsOf('rrf', { k: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(() => settingsOf('confidence-gated', { slot: 1.5 })).toThrow('slot is 1.5; it is a whole rank, 0 for none');
    expect(() => settingsOf('confidence-gated', { slot: -1 })).toThrow('slot is -1; it is a number from 0');
    expect(() => settingsOf('weighted', { slot: 2 })).toThrow('weighted reads no slot');
  });

  it('describes settings as the strategy and each knob it reads', () => {
    expect(describeSettings(settingsOf())).toBe('confidence-gated, k=10, weight=0.95, threshold=1.1, slot=2');
    expect(describeSettings(settingsOf('rrf'))).toBe('rrf, k=30');
    expect(describeSettings(settingsOf('keyword-first'))).toBe('keyword-first');
  });
});

describe('hybridRanking', () => {
  const p = (id: string): { id: string } => ({ id });
  // The keyword lane puts a first by a margin of 1.01 over b; the vector lane puts c first and a third.
  const keyword = [p('a'), p('b'), p('d')];
  const scores = [101, 100, 50];
  const vector = [p('c'), p('b'), p('a')];
  const description = 'callers wait on a dependency that never answers';
  const run = (q: string, s: Parameters<typeof settingsOf>[0], given: Parameters<typeof settingsOf>[1] = {}): { ids: string[]; kept: boolean } => {
    // The lift is off here, so each strategy's own order shows; its own tests are under agreementLift.
    const h = hybridRanking(q, keyword, scores, vector, { ...settingsOf(s, given), lift: false });
    return { ids: ids(h.pages), kept: h.kept };
  };

  it('fuses both lanes at weight 1 under rrf, and the keyword lane at its weight under weighted', () => {
    // k = 0: a 1 + 1/3, b 1/2 + 1/2, c 1, d 1/3.
    expect(run(description, 'rrf', { k: 0 })).toEqual({ ids: ['a', 'b', 'c', 'd'], kept: false });
    // k = 0, keyword weight 0: only the vector order counts, d last at 0.
    expect(run(description, 'weighted', { k: 0, weight: 0 })).toEqual({ ids: ['c', 'b', 'a', 'd'], kept: false });
  });

  it('keeps the keyword order under keyword-first, the vector pages it lacks after it', () => {
    expect(run(description, 'keyword-first')).toEqual({ ids: ['a', 'b', 'd', 'c'], kept: true });
  });

  it('keeps the keyword ranking under confidence-gated when the lane is confident, and fuses it when not', () => {
    expect(run(description, 'confidence-gated', { threshold: 1.005 })).toEqual({ ids: ['a', 'b', 'd'], kept: true });
    expect(run('dependency', 'confidence-gated', { threshold: 2 })).toEqual({ ids: ['a', 'b', 'd'], kept: true });
    // Thirteen words once the stopwords are gone, so the settings' own weight and threshold gate it.
    const long = 'every caller waits on a slow dependency that never answers until each thread in the shared pool is gone';
    expect(run(long, 'confidence-gated', { threshold: 1.02, k: 0, weight: 0 })).toEqual({ ids: ['c', 'b', 'a', 'd'], kept: false });
    // A margin of 1.01 is under SHORT_GATE's threshold too, so a short question also fuses, the keyword lane at its weight: b 0.85/2 + 1/2, c 1, a 0.85 + 1/3.
    expect(run(description, 'confidence-gated', { threshold: 1.2, k: 0, weight: 0 })).toEqual({ ids: ['a', 'c', 'b', 'd'], kept: false });
  });

  it('fills a knob a hand-built setting leaves out with the fusion default and weight 1', () => {
    const h = hybridRanking(description, keyword, scores, vector, { strategy: 'weighted' });
    expect(ids(h.pages)).toEqual(ids(fuse([keyword, vector])));
    expect(hybridRanking(description, keyword, scores, vector, { strategy: 'confidence-gated' }).kept).toBe(true);
  });

  it('says which case study the slot placed, and none where it placed nothing', () => {
    const kw = [{ id: 'lock', kind: 'pattern' }, { id: 'queue', kind: 'pattern' }];
    const vec = [{ id: 'tickets', kind: 'design' }, { id: 'auction', kind: 'design' }, { id: 'retry', kind: 'pattern' }, { id: 'lock', kind: 'pattern' }];
    const sure = hybridRanking(description, kw, [200, 100], vec, settingsOf());
    expect({ ids: ids(sure.pages), kept: sure.kept, fused: sure.fused, slotted: sure.slotted }).toEqual({ ids: ['lock', 'tickets', 'queue'], kept: false, fused: false, slotted: 'tickets' });
    const off = hybridRanking(description, kw, [200, 100], vec, settingsOf('confidence-gated', { slot: 0 }));
    expect({ ids: ids(off.pages), kept: off.kept, fused: off.fused, slotted: off.slotted }).toEqual({ ids: ['lock', 'queue'], kept: true, fused: false, slotted: null });
    // Unsure, the gate fuses first and the slot then places the case study in the fused order.
    const unsure = hybridRanking(description, kw, [101, 100], vec, settingsOf());
    expect({ fused: unsure.fused, slotted: unsure.slotted, second: unsure.pages[1]?.id }).toEqual({ fused: true, slotted: 'tickets', second: 'tickets' });
    const rrf = hybridRanking(description, kw, [200, 100], vec, settingsOf('rrf'));
    expect({ fused: rrf.fused, slotted: rrf.slotted }).toEqual({ fused: true, slotted: null });
    expect(hybridRanking(description, kw, [200, 100], vec, settingsOf('keyword-first')).fused).toBe(false);
  });
});

describe('caseStudySlot', () => {
  const page = (id: string, kind: string): { id: string; kind: string } => ({ id, kind });
  const description = 'sell each concert seat once while thousands of fans click at the same moment';
  const keyword = [page('lock', 'pattern'), page('queue', 'pattern'), page('tickets', 'design')];
  const vector = [page('tickets', 'design'), page('auction', 'design'), page('retry', 'pattern'), page('lock', 'pattern')];

  it('places the vector lane\'s first case study at the slot, out of its old place, when the scorer damped it', () => {
    expect(CASE_STUDY_KIND).toBe('design');
    expect(ids(caseStudySlot(description, keyword, vector, keyword, 2) ?? [])).toEqual(['lock', 'tickets', 'queue']);
    expect(ids(caseStudySlot(description, keyword, vector, keyword, 1) ?? [])).toEqual(['tickets', 'lock', 'queue']);
    expect(ids(caseStudySlot(description, keyword, vector, keyword, 9) ?? [])).toEqual(['lock', 'queue', 'tickets']);
  });

  it('places nothing with slot 0, for a lookup, or for a lane with no page', () => {
    expect(caseStudySlot(description, keyword, vector, keyword, 0)).toBeNull();
    expect(caseStudySlot('tickets', keyword, vector, keyword, 2)).toBeNull();
    expect(caseStudySlot(description, [], vector, [], 2)).toBeNull();
    expect(caseStudySlot(description, keyword, [], keyword, 2)).toBeNull();
  });

  it('places nothing when the scorer put a case study first, or the vector lane did not', () => {
    expect(caseStudySlot(description, [page('tickets', 'design'), page('lock', 'pattern')], vector, keyword, 2)).toBeNull();
    expect(caseStudySlot(description, keyword, [page('retry', 'pattern'), page('tickets', 'design')], keyword, 2)).toBeNull();
  });

  it('places the case study the keyword lane ranks within SLOT_KEYWORD_DEPTH over the vector lane\'s first, among its AGREE_DEPTH best', () => {
    expect(SLOT_KEYWORD_DEPTH).toBe(10);
    const neighbours = [page('auction', 'design'), page('tickets', 'design'), page('retry', 'pattern'), page('lock', 'pattern')];
    // The keyword lane ranks tickets third, auction not at all: tickets takes the slot.
    expect(slotCandidate(description, keyword, neighbours)?.id).toBe('tickets');
    expect(ids(caseStudySlot(description, keyword, neighbours, keyword, 2) ?? [])).toEqual(['lock', 'tickets', 'queue']);
    // Neither case study is ranked high by the keyword lane: the vector lane's first stands.
    expect(slotCandidate(description, [page('lock', 'pattern'), page('queue', 'pattern')], neighbours)?.id).toBe('auction');
    // A case study the keyword lane ranks high but the vector lane ranks below AGREE_DEPTH case studies is not a candidate.
    const deep = [page('auction', 'design'), page('shop', 'design'), page('bank', 'design'), page('tickets', 'design')];
    expect(slotCandidate(description, keyword, deep)?.id).toBe('auction');
    // The keyword lane's depth is SLOT_KEYWORD_DEPTH: tickets at rank 11 does not count.
    const long = [...Array.from({ length: 10 }, (_, i) => page(`p${String(i)}`, 'pattern')), page('tickets', 'design')];
    expect(slotCandidate(description, long, neighbours)?.id).toBe('auction');
    expect(hybridRanking(description, keyword, [200, 100, 50], neighbours, settingsOf()).slotted).toBe('tickets');
  });

  it('places nothing when the vector lane also ranks the scorer\'s first page within AGREE_DEPTH', () => {
    expect(AGREE_DEPTH).toBe(3);
    const agreeing = [page('tickets', 'design'), page('auction', 'design'), page('lock', 'pattern')];
    // The keyword lane's first case study is another one, so the lanes agree on lock and on nothing else.
    const other = [page('lock', 'pattern'), page('queue', 'pattern'), page('bank', 'design'), page('tickets', 'design')];
    expect(caseStudySlot(description, other, agreeing, other, 2)).toBeNull();
    // On a fused ranking the gate trusts no first page, so agreement guards nothing and the slot opens.
    expect(slotCandidate(description, other, agreeing, true)?.id).toBe('tickets');
    expect(caseStudySlot(description, other, agreeing, other, 2, true)?.[1]?.id).toBe('tickets');
  });

  it('opens the slot on a trusted first page when both lanes put the same case study first among case studies', () => {
    const agreeing = [page('tickets', 'design'), page('lock', 'pattern'), page('auction', 'design')];
    // The damp left tickets far down the keyword ranking, yet above every other case study.
    const damped = [page('lock', 'pattern'), ...Array.from({ length: 200 }, (_, i) => page(`p${String(i)}`, 'pattern')), page('tickets', 'design'), page('auction', 'design')];
    expect(slotCandidate(description, damped, agreeing)?.id).toBe('tickets');
    // It also wins over a nearer neighbour that the keyword lane ranks within SLOT_KEYWORD_DEPTH.
    expect(slotCandidate(description, [page('lock', 'pattern'), page('tickets', 'design'), page('auction', 'design')], agreeing)?.id).toBe('tickets');
  });

  it('gives the slot to the vector lane\'s second case study when the keyword lane is sure of it over the first', () => {
    const filler = Array.from({ length: SLOT_KEYWORD_DEPTH }, (_, i) => page(`p${String(i)}`, 'pattern'));
    const neighbours = [page('auction', 'design'), page('tickets', 'design'), page('retry', 'pattern')];
    const kw = [...filler, page('tickets', 'design'), page('auction', 'design')];
    const scores = (tickets: number, auction: number): number[] => [...filler.map(() => 100), tickets, auction];
    const pick = (ranking: typeof kw, s: number[]): string | undefined => slotCandidate(description, ranking, neighbours, false, { scores: s, threshold: 1.025 })?.id;
    expect(pick(kw, scores(20, 10))).toBe('tickets');
    // Under the threshold the two are all but tied, and the vector lane's order stands; so it does with no scores to read.
    expect(pick(kw, scores(10.2, 10))).toBe('auction');
    expect(slotCandidate(description, kw, neighbours)?.id).toBe('auction');
    // Three case studies above tickets put it outside the keyword lane's AGREE_DEPTH best, whatever its score.
    const crowded = [...filler, page('bank', 'design'), page('shop', 'design'), page('taxi', 'design'), page('tickets', 'design'), page('auction', 'design')];
    expect(pick(crowded, [...filler.map(() => 100), 40, 40, 40, 20, 10])).toBe('auction');
    // A first case study the keyword lane never matched scores 0, so a matched second one is sure.
    expect(pick([...filler, page('tickets', 'design')], [...filler.map(() => 100), 20])).toBe('tickets');
    // hybridRanking passes the lane's scores and its own threshold.
    expect(hybridRanking(description, kw, [200, ...scores(20, 10).slice(1)], neighbours, settingsOf()).slotted).toBe('tickets');
    expect(hybridRanking(description, kw, [200, ...scores(20, 10).slice(1)], neighbours, settingsOf('confidence-gated', { threshold: 2.5 })).slotted).toBe('auction');
  });

  it('opens the slot on the fused branch whatever the agreement, unless slotWhenFused is false', () => {
    // Keyword margin 100/99: unsure, so the gate fuses; the vector lane agrees on lock yet names a case study first.
    const kw = [page('lock', 'pattern'), page('queue', 'pattern')];
    const agreeing = [page('tickets', 'design'), page('lock', 'pattern'), page('queue', 'pattern')];
    const open = hybridRanking(description, kw, [100, 99], agreeing, { ...settingsOf(), lift: false });
    expect({ fused: open.fused, slotted: open.slotted, second: open.pages[1]?.id }).toEqual({ fused: true, slotted: 'tickets', second: 'tickets' });
    const guarded = hybridRanking(description, kw, [100, 99], agreeing, { ...settingsOf(), slotWhenFused: false, lift: false });
    expect({ fused: guarded.fused, slotted: guarded.slotted }).toEqual({ fused: true, slotted: null });
  });
});

describe('agreementLift', () => {
  const p = (id: string): { id: string } => ({ id });
  const description = 'callers wait on a dependency that never answers';
  // The keyword lane ranks e fifth; the vector lane ranks it first, and x, which the keyword lane lacks, second.
  const keyword = ['a', 'b', 'c', 'd', 'e'].map(p);
  const vector = ['e', 'x', 'c', 'a'].map(p);

  it('moves the pages both lanes rank high up to LIFT_RANK, in the vector order, and names them', () => {
    expect(LIFT_RANK).toBe(2);
    const lifted = agreementLift(description, keyword, vector, keyword);
    expect({ ids: ids(lifted.pages), lifted: lifted.lifted }).toEqual({ ids: ['a', 'e', 'c', 'b', 'd'], lifted: ['e', 'c'] });
    expect(ids(agreementLift(description, keyword, vector, keyword, 3).pages)).toEqual(['a', 'b', 'e', 'c', 'd']);
  });

  it('leaves a page one lane alone ranks high, and one already at LIFT_RANK or above', () => {
    // x is high in the vector lane only; a is first already; d is high in the keyword lane only.
    const lifted = agreementLift(description, keyword, ['a', 'x', 'b'].map(p), keyword);
    expect({ ids: ids(lifted.pages), lifted: lifted.lifted }).toEqual({ ids: ['a', 'b', 'c', 'd', 'e'], lifted: [] });
  });

  it('reads the vector lane to AGREE_DEPTH and the keyword lane to SLOT_KEYWORD_DEPTH', () => {
    const deep = Array.from({ length: SLOT_KEYWORD_DEPTH + 1 }, (_, i) => p(`k${String(i + 1)}`));
    const last = `k${String(SLOT_KEYWORD_DEPTH)}`;
    const beyond = `k${String(SLOT_KEYWORD_DEPTH + 1)}`;
    expect(agreementLift(description, deep, [p(last)], deep).lifted).toEqual([last]);
    expect(agreementLift(description, deep, [p(beyond)], deep).lifted).toEqual([]);
    const fourth = [...Array.from({ length: AGREE_DEPTH }, (_, i) => p(`v${String(i)}`)), p(last)];
    expect(agreementLift(description, deep, fourth, deep).lifted).toEqual([]);
  });

  it('moves nothing for a lookup', () => {
    expect(agreementLift('dependency', keyword, vector, keyword)).toEqual({ pages: keyword, lifted: [] });
  });

  it('runs after the gate and the slot under confidence-gated, and not when lift is false', () => {
    const sure = hybridRanking(description, keyword, [200, 100, 90, 80, 70], vector, settingsOf());
    expect({ ids: ids(sure.pages), kept: sure.kept, fused: sure.fused, lifted: sure.lifted }).toEqual({ ids: ['a', 'e', 'c', 'b', 'd'], kept: false, fused: false, lifted: ['e', 'c'] });
    const off = hybridRanking(description, keyword, [200, 100, 90, 80, 70], vector, { ...settingsOf(), lift: false });
    expect({ ids: ids(off.pages), kept: off.kept, lifted: off.lifted }).toEqual({ ids: ['a', 'b', 'c', 'd', 'e'], kept: true, lifted: [] });
    expect(hybridRanking(description, keyword, [200, 100, 90, 80, 70], vector, settingsOf('rrf')).lifted).toEqual([]);
    // The slot places the case study at rank 2 first; the lift then sets the agreed page above it.
    const kw = [{ id: 'lock', kind: 'pattern' }, { id: 'queue', kind: 'pattern' }, { id: 'lease', kind: 'pattern' }];
    const vec = [{ id: 'tickets', kind: 'design' }, { id: 'lease', kind: 'pattern' }];
    const both = hybridRanking(description, kw, [200, 100, 90], vec, settingsOf());
    expect({ ids: ids(both.pages), slotted: both.slotted, lifted: both.lifted }).toEqual({ ids: ['lock', 'lease', 'tickets', 'queue'], slotted: 'tickets', lifted: ['lease'] });
  });
});
