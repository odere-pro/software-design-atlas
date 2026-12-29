export type Grades = Readonly<Record<string, number>>;

export const RELEVANT = 2;

export const MAX_GRADE = 3;

export const ROUNDS = 10_000;

export const SEED = 20_261_228;

export function firstRelevant(ranking: readonly string[], grades: Grades): number {
  return ranking.findIndex((id) => (grades[id] ?? 0) >= RELEVANT) + 1;
}

export function hitAt(ranking: readonly string[], grades: Grades, k: number): boolean {
  const at = firstRelevant(ranking, grades);
  return at >= 1 && at <= k;
}

export function reciprocalRank(ranking: readonly string[], grades: Grades): number {
  const at = firstRelevant(ranking, grades);
  return at === 0 ? 0 : 1 / at;
}

const gain = (grade: number): number => 2 ** grade - 1;
const discount = (rank: number): number => 1 / Math.log2(rank + 1);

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

export function mean(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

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

export interface SignTest {
  readonly gained: number;
  readonly lost: number;
  readonly p: number;
}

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
  let logTerm = -n * Math.LN2;
  let tail = 0;
  for (let i = 0; i <= Math.min(gained, lost); i++) {
    tail += Math.exp(logTerm);
    logTerm += Math.log(n - i) - Math.log(i + 1);
  }
  return { gained, lost, p: Math.min(1, 2 * tail) };
}

export function permutationP(diffs: readonly number[], rounds: number = ROUNDS, seed: number = SEED): number {
  const observed = Math.abs(diffs.reduce((a, b) => a + b, 0));
  if (observed === 0) return 1;
  const next = rng(seed);
  let extreme = 1;
  for (let r = 0; r < rounds; r++) {
    let sum = 0;
    for (const d of diffs) sum += next() < 0.5 ? d : -d;
    if (Math.abs(sum) >= observed - 1e-12) extreme += 1;
  }
  return extreme / (rounds + 1);
}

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
