/**
 * Rank metrics for a retrieval eval, and the paired tests that say whether two
 * runs over the same cases differ by more than chance. Pure functions: a
 * ranking is a list of page ids, best first, and a case's answers are grades,
 * page id → 1, 2 or 3.
 *
 * A grade of RELEVANT or more is a page that answers the query: it counts for
 * a hit and for the reciprocal rank. A lower grade is a page a reader is glad
 * to get beside the answer: it earns gain in nDCG and nothing else.
 *
 * The paired tests take one number per case from each run, in the same case
 * order. `signTest` is the exact binomial test, to floating-point rounding, for
 * a yes-or-no outcome such as a hit. The
 * permutation test and the bootstrap interval are for a mean such as MRR or
 * nDCG; both draw from `rng`, a seeded generator, so a run prints the same
 * figures every time.
 *
 * usage: import { hitAt, reciprocalRank, ndcgAt, signTest, permutationP, bootstrapInterval } from './metrics.js'
 */

/** A case's answers: page id → grade, 1 to MAX_GRADE. */
export type Grades = Readonly<Record<string, number>>;

/** The grade from which a page answers the query. */
export const RELEVANT = 2;

/** The highest grade: the page that answers the query best. */
export const MAX_GRADE = 3;

/** How many resamples the permutation test and the bootstrap draw. */
export const ROUNDS = 10_000;

/** The seed both resampling tests start from, so a comparison is reproducible. */
export const SEED = 20_261_228;

/** The 1-based rank of the first page graded RELEVANT or more; 0 when the ranking holds none. */
export function firstRelevant(ranking: readonly string[], grades: Grades): number {
  return ranking.findIndex((id) => (grades[id] ?? 0) >= RELEVANT) + 1;
}

/** Whether a page that answers the query is among the first `k`. */
export function hitAt(ranking: readonly string[], grades: Grades, k: number): boolean {
  const at = firstRelevant(ranking, grades);
  return at >= 1 && at <= k;
}

/** One over the rank of the first page that answers the query; 0 when the ranking holds none. */
export function reciprocalRank(ranking: readonly string[], grades: Grades): number {
  const at = firstRelevant(ranking, grades);
  return at === 0 ? 0 : 1 / at;
}

const gain = (grade: number): number => 2 ** grade - 1;
const discount = (rank: number): number => 1 / Math.log2(rank + 1);

/**
 * Normalised discounted cumulative gain over the first `k` pages: each page's
 * gain, 2^grade − 1, discounted by the log of its rank, over the same sum for
 * the best order the grades allow. A page named twice earns its gain once. 0
 * when no page is graded.
 */
export function ndcgAt(ranking: readonly string[], grades: Grades, k: number): number {
  const ideal = Object.values(grades)
    .sort((a, b) => b - a)
    .slice(0, k)
    .reduce((sum, g, i) => sum + gain(g) * discount(i + 1), 0);
  if (ideal === 0) return 0;
  const seen = new Set<string>();
  let dcg = 0;
  ranking.slice(0, k).forEach((id, i) => {
    if (seen.has(id)) return;
    seen.add(id);
    dcg += gain(grades[id] ?? 0) * discount(i + 1);
  });
  return dcg / ideal;
}

/** The mean of `xs`; 0 for none. */
export function mean(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** A seeded generator of numbers in [0, 1): mulberry32, the same sequence for the same seed on every machine. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** What a sign test found: the cases only the second run holds, the cases only the first holds, and the two-sided p-value. */
export interface SignTest {
  readonly gained: number;
  readonly lost: number;
  readonly p: number;
}

/**
 * The sign test over paired yes-or-no outcomes, `was` and `now` in the
 * same case order: the chance of a split at least this uneven among the cases
 * the two runs disagree on, were each as likely to fall either way. A p of 1
 * when they disagree on none.
 */
export function signTest(was: readonly boolean[], now: readonly boolean[]): SignTest {
  let gained = 0;
  let lost = 0;
  was.forEach((w, i) => {
    const n = now[i] === true;
    if (n && !w) gained += 1;
    if (w && !n) lost += 1;
  });
  const n = gained + lost;
  if (n === 0) return { gained, lost, p: 1 };
  // The binomial tail at one half, doubled: C(n, i) / 2^n summed from 0 to the smaller count.
  // Each term is carried as a logarithm, since 2^-n itself underflows to 0 past a thousand cases.
  let logTerm = -n * Math.LN2;
  let tail = 0;
  for (let i = 0; i <= Math.min(gained, lost); i++) {
    tail += Math.exp(logTerm);
    logTerm += Math.log(n - i) - Math.log(i + 1);
  }
  return { gained, lost, p: Math.min(1, 2 * tail) };
}

/**
 * The two-sided p-value of a paired permutation test on per-case differences:
 * the share of `rounds` random sign flips whose mean is at least as far from
 * zero as the observed mean. The observed order counts as one of the rounds,
 * so the value is never 0. A p of 1 when every difference is zero.
 */
export function permutationP(diffs: readonly number[], rounds: number = ROUNDS, seed: number = SEED): number {
  const observed = Math.abs(diffs.reduce((a, b) => a + b, 0));
  if (observed === 0) return 1;
  const next = rng(seed);
  let extreme = 1;
  for (let r = 0; r < rounds; r++) {
    let sum = 0;
    for (const d of diffs) sum += next() < 0.5 ? d : -d;
    // The tolerance keeps a flip that reproduces the observed sum from being lost to rounding.
    if (Math.abs(sum) >= observed - 1e-12) extreme += 1;
  }
  return extreme / (rounds + 1);
}

/**
 * The percentile bootstrap interval of the mean of per-case differences: the
 * cases resampled with replacement `rounds` times, and the means at the two
 * ends of `level` (0.95 for a 95% interval). [0, 0] for no cases.
 */
export function bootstrapInterval(diffs: readonly number[], level = 0.95, rounds: number = ROUNDS, seed: number = SEED): readonly [number, number] {
  const n = diffs.length;
  if (n === 0) return [0, 0];
  const next = rng(seed);
  const means: number[] = [];
  for (let r = 0; r < rounds; r++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += diffs[Math.floor(next() * n)] as number;
    means.push(sum / n);
  }
  means.sort((a, b) => a - b);
  const tail = (1 - level) / 2;
  const at = (q: number): number => means[Math.min(rounds - 1, Math.max(0, Math.floor(q * rounds)))] as number;
  return [at(tail), at(1 - tail)];
}
