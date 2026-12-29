/**
 * The rank metrics and the paired tests, each against values a reader can work
 * out: `firstRelevant`, `hitAt`, `reciprocalRank` and `ndcgAt` over short
 * hand-made rankings; `signTest` against exact binomial tails; `permutationP`
 * and `bootstrapInterval` on inputs whose answer is known, and the same figures
 * from the same seed; and `rng` against the published mulberry32 algorithm's
 * output.
 */

import { describe, expect, it } from 'vitest';

import {
  bootstrapInterval,
  firstRelevant,
  hitAt,
  MAX_GRADE,
  mean,
  ndcgAt,
  permutationP,
  reciprocalRank,
  RELEVANT,
  rng,
  ROUNDS,
  SEED,
  signTest,
} from './metrics.js';

const GRADES = { best: 3, good: 2, near: 1 };

/** Paired outcomes with `gained` cases only the second run holds, `lost` only the first, and two they agree on. */
const outcomes = (gained: number, lost: number): [boolean[], boolean[]] => [
  [...Array<boolean>(gained).fill(false), ...Array<boolean>(lost).fill(true), true, false],
  [...Array<boolean>(gained).fill(true), ...Array<boolean>(lost).fill(false), true, false],
];

/** Ten differences that all favour the second run, from 0.2 to 0.7. */
const SHIFT = [0.5, 0.4, 0.6, 0.3, 0.5, 0.7, 0.4, 0.5, 0.6, 0.2];

describe('firstRelevant', () => {
  it('counts from 1, passes over a page graded below RELEVANT, and is 0 when no page answers', () => {
    expect([RELEVANT, MAX_GRADE]).toEqual([2, 3]);
    expect(firstRelevant(['good', 'best'], GRADES)).toBe(1);
    expect(firstRelevant(['near', 'other', 'good'], GRADES)).toBe(3);
    expect(firstRelevant(['near', 'other'], GRADES)).toBe(0);
  });
});

describe('hitAt', () => {
  it('is a hit from the rank of the first answer on, and not before it', () => {
    const ranking = ['near', 'other', 'good', 'best'];
    expect(hitAt(ranking, GRADES, 2)).toBe(false);
    expect(hitAt(ranking, GRADES, 3)).toBe(true);
    expect(hitAt(ranking, GRADES, 10)).toBe(true);
  });

  it('is no hit for an ungraded ranking, a ranking of lower grades or an empty one', () => {
    expect(hitAt(['x', 'y'], GRADES, 5)).toBe(false);
    expect(hitAt(['near'], GRADES, 5)).toBe(false);
    expect(hitAt([], GRADES, 5)).toBe(false);
  });
});

describe('reciprocalRank', () => {
  it('is one over the rank of the first answer, however often a page is named', () => {
    expect(reciprocalRank(['best'], GRADES)).toBe(1);
    // The first answer is third: 1/3 is not exact, 1/4 is.
    expect(reciprocalRank(['near', 'other', 'good', 'best'], GRADES)).toBeCloseTo(0.333333, 6);
    expect(reciprocalRank(['near', 'near', 'x', 'good', 'good'], GRADES)).toBe(0.25);
  });

  it('is 0 when the ranking holds no answer', () => {
    expect(reciprocalRank(['near', 'x'], GRADES)).toBe(0);
    expect(reciprocalRank([], GRADES)).toBe(0);
  });
});

describe('ndcgAt', () => {
  // The gains are 2^3 − 1 = 7, 2^2 − 1 = 3 and 2^1 − 1 = 1. The discounts of
  // ranks 1, 2 and 3 are 1, 1/log2(3) = 0.6309298 and 1/log2(4) = 0.5, so the
  // best order sums to 7 + 3 × 0.6309298 + 0.5 = 9.3927893.

  it('is 1 for the best order', () => {
    expect(ndcgAt(['best', 'good', 'near'], GRADES, 3)).toBeCloseTo(1, 12);
  });

  it('discounts a late page by the log of its rank, and gives an ungraded page nothing', () => {
    // 3 × 1 + 0 + 7 × 0.5 = 6.5, over 9.3927893.
    expect(ndcgAt(['good', 'x', 'best'], GRADES, 3)).toBeCloseTo(0.6920202, 6);
    // One graded page at rank 2: 7 × 0.6309298 / 7.
    expect(ndcgAt(['x', 'best'], { best: 3 }, 2)).toBeCloseTo(0.6309298, 6);
  });

  it('gives a page named twice its gain once, while its second place still takes a rank', () => {
    // The second `good` holds rank 2 and earns nothing: 6.5 / 9.3927893 again.
    expect(ndcgAt(['good', 'good', 'best'], GRADES, 3)).toBeCloseTo(0.6920202, 6);
    expect(ndcgAt(['best', 'best'], { best: 3 }, 2)).toBe(1);
  });

  it('reads both the ranking and the best order to k', () => {
    // At k = 1 the best order is `best` alone: 3 / 7.
    expect(ndcgAt(['good', 'best', 'near'], GRADES, 1)).toBeCloseTo(0.4285714, 6);
    expect(ndcgAt(['x', 'best'], GRADES, 1)).toBe(0);
  });

  it('earns gain for a page graded below RELEVANT', () => {
    // 1 / 9.3927893.
    expect(ndcgAt(['near'], GRADES, 3)).toBeCloseTo(0.1064647, 6);
  });

  it('is 0 when no page is graded, when the ranking holds no graded page, and when it is empty', () => {
    expect(ndcgAt(['a', 'b'], {}, 3)).toBe(0);
    expect(ndcgAt(['a', 'b'], GRADES, 3)).toBe(0);
    expect(ndcgAt([], GRADES, 3)).toBe(0);
  });
});

describe('mean', () => {
  it('averages, and is 0 for none', () => {
    expect(mean([1, 2, 6])).toBe(3);
    expect(mean([])).toBe(0);
  });
});

describe('rng', () => {
  it('gives the mulberry32 sequence of its seed', () => {
    const next = rng(0);
    expect([next(), next(), next()]).toEqual([0.26642920868471265, 0.0003297457005828619, 0.2232720274478197]);
  });

  it('repeats the sequence for one seed and differs for another', () => {
    const draw = (seed: number): number[] => {
      const next = rng(seed);
      return Array.from({ length: 50 }, () => next());
    };
    expect(draw(SEED)).toEqual(draw(SEED));
    expect(draw(SEED)).not.toEqual(draw(SEED + 1));
  });

  it('stays in [0, 1)', () => {
    const next = rng(SEED);
    const drawn = Array.from({ length: 10_000 }, () => next());
    expect(drawn.every((x) => x >= 0 && x < 1)).toBe(true);
  });
});

describe('signTest', () => {
  it('doubles the exact binomial tail over the cases the runs disagree on', () => {
    // 2 × C(5,0) / 2^5 = 2/32.
    expect(signTest(...outcomes(5, 0))).toEqual({ gained: 5, lost: 0, p: expect.closeTo(0.0625, 12) });
    // 2 × (1 + 5) / 2^5 = 12/32.
    expect(signTest(...outcomes(4, 1))).toEqual({ gained: 4, lost: 1, p: expect.closeTo(0.375, 12) });
    // 2 × (1 + 10 + 45) / 2^10 = 112/1024.
    expect(signTest(...outcomes(8, 2))).toEqual({ gained: 8, lost: 2, p: expect.closeTo(0.109375, 12) });
  });

  it('gives the same p whichever run is ahead', () => {
    expect(signTest(...outcomes(2, 8))).toEqual({ gained: 2, lost: 8, p: expect.closeTo(0.109375, 12) });
  });

  it('caps an even split at 1', () => {
    // 2 × (1 + 2) / 2^2 = 1.5 before the cap.
    expect(signTest(...outcomes(1, 1))).toEqual({ gained: 1, lost: 1, p: 1 });
  });

  it('keeps its value on a sample whose single terms are too small for a double', () => {
    // 2^-1080 and 2^-2800 both round to 0 as doubles, so a tail built up from either would be 0.
    expect(signTest(...outcomes(540, 540))).toEqual({ gained: 540, lost: 540, p: 1 });
    // 2 × the sum of C(2800, i) for i from 0 to 1300, over 2^2800, in whole-number arithmetic.
    expect(signTest(...outcomes(1500, 1300))).toEqual({ gained: 1500, lost: 1300, p: expect.closeTo(0.000168411622644, 12) });
  });

  it('is 1 when the runs disagree on no case, or there are none', () => {
    expect(signTest(...outcomes(0, 0))).toEqual({ gained: 0, lost: 0, p: 1 });
    expect(signTest([], [])).toEqual({ gained: 0, lost: 0, p: 1 });
  });
});

describe('permutationP', () => {
  it('is 1 for all-zero differences and for none', () => {
    expect(permutationP([0, 0, 0])).toBe(1);
    expect(permutationP([])).toBe(1);
  });

  it('gives the same p for the same seed, the defaults being ROUNDS and SEED', () => {
    expect(permutationP(SHIFT)).toBe(permutationP(SHIFT, ROUNDS, SEED));
    expect(permutationP(SHIFT, 500, 7)).toBe(permutationP(SHIFT, 500, 7));
  });

  it('is small for a clear shift in either direction, and never 0', () => {
    // Only the two flips that give all ten one sign are as extreme: 2 / 2^10 = 0.00195.
    expect(permutationP(SHIFT)).toBeCloseTo(0.00195, 2);
    expect(permutationP(SHIFT)).toBeGreaterThan(0);
    expect(permutationP(SHIFT.map((d) => -d))).toBeLessThan(0.01);
    // No flip of 40 equal differences is likely to match them, so the observed order alone counts: 1 / 101.
    expect(permutationP(Array<number>(40).fill(1), 100)).toBe(1 / 101);
  });

  it('approaches the exact share of sign flips', () => {
    // Of the eight flips of three equal differences, two reach a sum of 3 or −3.
    expect(Math.abs(permutationP([1, 1, 1]) - 0.25)).toBeLessThan(0.02);
  });

  it('counts a flip that equals the observed sum but for rounding', () => {
    // Every flip sums to at least 0.1 in size, so p is 1. In floating point the
    // observed 0.1 + 0.2 − 0.2 is 0.10000000000000003 and 0.1 − 0.2 + 0.2 is 0.1.
    expect(permutationP([0.1, 0.2, -0.2])).toBe(1);
  });
});

describe('bootstrapInterval', () => {
  it('is [0, 0] for no cases and for all-zero differences', () => {
    expect(bootstrapInterval([])).toEqual([0, 0]);
    expect(bootstrapInterval([0, 0, 0])).toEqual([0, 0]);
  });

  it('gives the same interval for the same seed, the defaults being 0.95, ROUNDS and SEED', () => {
    expect(bootstrapInterval(SHIFT)).toEqual(bootstrapInterval(SHIFT, 0.95, ROUNDS, SEED));
    expect(bootstrapInterval(SHIFT, 0.9, 500, 7)).toEqual(bootstrapInterval(SHIFT, 0.9, 500, 7));
  });

  it('holds the mean and excludes zero for a clear shift', () => {
    // The differences sum to 4.7, so their mean is 0.47.
    const [low, high] = bootstrapInterval(SHIFT);
    expect(low).toBeGreaterThan(0.2);
    expect(low).toBeLessThan(0.47);
    expect(high).toBeGreaterThan(0.47);
    expect(high).toBeLessThan(0.7);
  });

  it('includes zero when the differences balance', () => {
    const [low, high] = bootstrapInterval([1, -1, 1, -1, 1, -1]);
    expect(low).toBeLessThan(0);
    expect(high).toBeGreaterThan(0);
  });

  it('is the one value when every case has it', () => {
    expect(bootstrapInterval([0.5, 0.5, 0.5, 0.5])).toEqual([0.5, 0.5]);
  });

  it('widens with the level, up to the lowest and highest means drawn', () => {
    // Two cases, 0 and 1, resample to a mean of 0, 0.5 or 1 with chances 1/4, 1/2 and 1/4.
    expect(bootstrapInterval([0, 1], 0.2)).toEqual([0.5, 0.5]);
    expect(bootstrapInterval([0, 1], 0.8)).toEqual([0, 1]);
    expect(bootstrapInterval([0, 1], 1)).toEqual([0, 1]);
  });
});
