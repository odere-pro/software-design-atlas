import { isLookup, queryTerms } from '../lib/search-score.js';
import { cosineWithNorms, normOf } from './embed.js';
import type { StoredVector } from './store.js';

export const DEFAULT_K = 30;

export const AGGREGATIONS = ['best', 'top3'] as const;

export type Aggregation = (typeof AGGREGATIONS)[number];

export const DEFAULT_AGGREGATION: Aggregation = 'best';

export const STRATEGIES = ['rrf', 'weighted', 'keyword-first', 'confidence-gated'] as const;

export type Strategy = (typeof STRATEGIES)[number];

export const DEFAULT_STRATEGY: Strategy = 'confidence-gated';

export const KNOBS = ['k', 'weight', 'threshold', 'slot'] as const;

export type Knob = (typeof KNOBS)[number];

export interface Settings {
  readonly strategy: Strategy;
  readonly k?: number;
  readonly weight?: number;
  readonly threshold?: number;
  readonly slot?: number;
  readonly slotWhenFused?: boolean;
  readonly lift?: boolean;
}

export const STRATEGY_DEFAULTS: Readonly<Record<Strategy, Readonly<Partial<Record<Knob, number>>>>> = {
  rrf: { k: DEFAULT_K },
  weighted: { k: 10, weight: 1.5 },
  'keyword-first': {},
  'confidence-gated': { k: 10, weight: 0.95, threshold: 1.1, slot: 2 },
};

export const EMBEDDER_KNOBS: ReadonlyMap<string, Readonly<Partial<Record<Knob, number>>>> = new Map([
  ['ollama:qwen3-embedding:8b', { weight: 0.35, threshold: 1.2 }],
  ['ollama:nomic-embed-text', { weight: 2 }],
]);

export const SHORT_MAX_TERMS = 6;

export const SHORT_GATE = { weight: 0.85, threshold: 1.025 } as const;

export const CASE_STUDY_KIND = 'design';

export const AGREE_DEPTH = 3;

export const SLOT_KEYWORD_DEPTH = 10;

export const LIFT_RANK = 2;

export interface RankedPage {
  readonly id: string;
  readonly kind: string;
  readonly band: string;
}

const TOP3 = 3;

export function queryText(q: string): { embed: string; score: string } {
  const embed = q.trim();
  return { embed, score: embed.toLowerCase() };
}

export interface BestDoc {
  readonly doc: string;
  readonly path: string;
  readonly score: number;
}

export interface RankedPageDoc extends RankedPage {
  readonly best: BestDoc;
}

export class VectorWidthError extends Error {
  constructor(
    readonly expected: number,
    readonly found: number,
    readonly id: string,
  ) {
    super(`stored vector ${id} is ${String(found)} wide; the query vector is ${String(expected)} wide`);
    this.name = 'VectorWidthError';
  }
}

export function vectorPages(query: readonly number[], stored: readonly StoredVector[], aggregation: Aggregation = DEFAULT_AGGREGATION): RankedPageDoc[] {
  const pages = new Map<string, { page: RankedPage; best: BestDoc; scores: number[] }>();
  const queryNorm = normOf(query);
  for (const s of stored) {
    if (s.vector.length !== query.length) throw new VectorWidthError(query.length, s.vector.length, s.id);
    const score = cosineWithNorms(query, queryNorm, s.vector, s.norm ?? normOf(s.vector));
    const entry = pages.get(s.row.page);
    if (entry === undefined) {
      pages.set(s.row.page, { page: { id: s.row.page, kind: s.row.kind, band: s.row.band }, best: { doc: s.row.doc, path: s.row.path, score }, scores: [score] });
      continue;
    }
    entry.scores.push(score);
    if (score > entry.best.score) entry.best = { doc: s.row.doc, path: s.row.path, score };
  }
  const width = aggregation === 'best' ? 1 : TOP3;
  const scored = [...pages.values()].map(({ page, best, scores }) => ({
    page: { ...page, best },
    score: scores
      .sort((a, b) => b - a)
      .slice(0, width)
      .reduce((sum, x) => sum + x, 0),
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.page);
}

export function vectorRanking(query: readonly number[], stored: readonly StoredVector[], aggregation: Aggregation = DEFAULT_AGGREGATION): RankedPage[] {
  return vectorPages(query, stored, aggregation).map(({ id, kind, band }) => ({ id, kind, band }));
}

export function fuse<T extends { readonly id: string }>(rankings: readonly (readonly T[])[], k: number = DEFAULT_K, weights: readonly number[] = []): T[] {
  if (!(k >= 0)) throw new RangeError(`k is ${String(k)}; reciprocal rank fusion needs a k of 0 or more`);
  for (const w of weights) if (!(w >= 0 && Number.isFinite(w))) throw new RangeError(`a weight is ${String(w)}; reciprocal rank fusion needs weights of 0 or more`);
  const fused = new Map<string, { item: T; score: number }>();
  rankings.forEach((ranking, j) => {
    const weight = weights[j] ?? 1;
    const seen = new Set<string>();
    ranking.forEach((item, i) => {
      if (seen.has(item.id)) return;
      seen.add(item.id);
      const entry = fused.get(item.id);
      const share = weight / (k + i + 1);
      if (entry === undefined) fused.set(item.id, { item, score: share });
      else entry.score += share;
    });
  });
  return [...fused.values()].sort((a, b) => b.score - a.score).map((e) => e.item);
}

export function keywordFirst<T extends { readonly id: string }>(keyword: readonly T[], vector: readonly T[]): T[] {
  const held = new Set(keyword.map((p) => p.id));
  return [...keyword, ...vector.filter((p) => !held.has(p.id))];
}

export function keywordMargin(scores: readonly number[]): number {
  const [first, second] = scores;
  if (first === undefined) return 0;
  if (second === undefined || second <= 0) return Number.POSITIVE_INFINITY;
  return first / second;
}

export function confident(q: string, scores: readonly number[], threshold: number): boolean {
  return scores.length > 0 && (isLookup(q) || keywordMargin(scores) >= threshold);
}

export function settingsOf(strategy: Strategy = DEFAULT_STRATEGY, given: Readonly<Partial<Record<Knob, number | undefined>>> = {}, embedder?: string): Settings {
  const own = strategy === 'confidence-gated' && embedder !== undefined ? EMBEDDER_KNOBS.get(embedder) : undefined;
  const defaults = { ...STRATEGY_DEFAULTS[strategy], ...own };
  const reads = KNOBS.filter((knob) => defaults[knob] !== undefined);
  const set: Partial<Record<Knob, number>> = { ...defaults };
  for (const knob of KNOBS) {
    const value = given[knob];
    if (value === undefined) continue;
    if (!reads.includes(knob)) throw new RangeError(`${strategy} reads no ${knob}; it reads ${reads.length === 0 ? 'none' : reads.join(', ')}`);
    const floor = knob === 'threshold' ? 1 : 0;
    if (!(value >= floor && Number.isFinite(value))) throw new RangeError(`${knob} is ${String(value)}; it is a number from ${String(floor)}`);
    if (knob === 'slot' && !Number.isInteger(value)) throw new RangeError(`slot is ${String(value)}; it is a whole rank, 0 for none`);
    set[knob] = value;
  }
  return { strategy, ...set };
}

export function gateFor(q: string, settings: Settings): Settings {
  if (settings.strategy !== 'confidence-gated' || queryTerms(q).length > SHORT_MAX_TERMS) return settings;
  const { weight = 1, threshold = 1 } = settings;
  return { ...settings, weight: Math.max(weight, SHORT_GATE.weight), threshold: Math.min(threshold, SHORT_GATE.threshold) };
}

export function describe(settings: Settings): string {
  return [settings.strategy, ...KNOBS.flatMap((knob) => (settings[knob] === undefined ? [] : [`${knob}=${String(settings[knob])}`]))].join(', ');
}

export interface Hybrid<T> {
  readonly pages: T[];
  readonly kept: boolean;
  readonly fused: boolean;
  readonly slotted: string | null;
  readonly lifted: readonly string[];
}

export interface KindedPage {
  readonly id: string;
  readonly kind?: string;
}

export interface KeywordEvidence {
  readonly scores: readonly number[];
  readonly threshold: number;
}

export function slotCandidate<T extends KindedPage>(q: string, keyword: readonly T[], vector: readonly T[], fused = false, evidence?: KeywordEvidence): T | null {
  const [first] = keyword;
  const [study] = vector;
  if (isLookup(q) || first === undefined || study === undefined) return null;
  if (first.kind === CASE_STUDY_KIND || study.kind !== CASE_STUDY_KIND) return null;
  const peers = keyword.filter((p) => p.kind === CASE_STUDY_KIND);
  if (peers[0]?.id === study.id) return study;
  const agreed = vector.slice(0, AGREE_DEPTH).some((p) => p.id === first.id);
  if (agreed && !fused) return null;
  const high = new Set(keyword.slice(0, SLOT_KEYWORD_DEPTH).map((p) => p.id));
  const studies = vector.filter((p) => p.kind === CASE_STUDY_KIND).slice(0, AGREE_DEPTH);
  const near = studies.find((p) => high.has(p.id));
  if (near !== undefined) return near;
  const second = studies[1];
  if (evidence === undefined || second === undefined || !peers.slice(0, AGREE_DEPTH).some((p) => p.id === second.id)) return study;
  const scoreOf = (id: string): number => evidence.scores[keyword.findIndex((p) => p.id === id)] ?? 0;
  return scoreOf(second.id) >= evidence.threshold * scoreOf(study.id) ? second : study;
}

export function caseStudySlot<T extends KindedPage>(q: string, keyword: readonly T[], vector: readonly T[], ranking: readonly T[], slot: number, fused = false, evidence?: KeywordEvidence): T[] | null {
  if (slot === 0) return null;
  const study = slotCandidate(q, keyword, vector, fused, evidence);
  return study === null ? null : placeAt(ranking, study, slot);
}

function placeAt<T extends KindedPage>(ranking: readonly T[], study: T, slot: number): T[] {
  const rest = ranking.filter((p) => p.id !== study.id);
  return [...rest.slice(0, slot - 1), study, ...rest.slice(slot - 1)];
}

export function agreementLift<T extends KindedPage>(q: string, keyword: readonly T[], vector: readonly T[], ranking: readonly T[], at: number = LIFT_RANK): { pages: T[]; lifted: string[] } {
  if (isLookup(q)) return { pages: [...ranking], lifted: [] };
  const high = new Set(keyword.slice(0, SLOT_KEYWORD_DEPTH).map((p) => p.id));
  const above = new Set(ranking.slice(0, at).map((p) => p.id));
  const ups = vector.slice(0, AGREE_DEPTH).filter((p) => high.has(p.id) && !above.has(p.id));
  if (ups.length === 0) return { pages: [...ranking], lifted: [] };
  const moved = new Set(ups.map((p) => p.id));
  const rest = ranking.filter((p) => !moved.has(p.id));
  return { pages: [...rest.slice(0, at - 1), ...ups, ...rest.slice(at - 1)], lifted: ups.map((p) => p.id) };
}

export function hybridRanking<T extends KindedPage>(q: string, keyword: readonly T[], scores: readonly number[], vector: readonly T[], settings: Settings): Hybrid<T> {
  const { k = DEFAULT_K, weight = 1, threshold = 1, slot = 0 } = gateFor(q, settings);
  switch (settings.strategy) {
    case 'rrf':
      return { pages: fuse([keyword, vector], k), kept: false, fused: true, slotted: null, lifted: [] };
    case 'weighted':
      return { pages: fuse([keyword, vector], k, [weight, 1]), kept: false, fused: true, slotted: null, lifted: [] };
    case 'keyword-first':
      return { pages: keywordFirst(keyword, vector), kept: true, fused: false, slotted: null, lifted: [] };
    case 'confidence-gated': {
      const sure = confident(q, scores, threshold);
      const gated = sure ? [...keyword] : fuse([keyword, vector], k, [weight, 1]);
      const open = !sure && settings.slotWhenFused !== false;
      const study = slot === 0 ? null : slotCandidate(q, keyword, vector, open, { scores, threshold });
      const placed = study === null ? gated : placeAt(gated, study, slot);
      const { pages, lifted } = settings.lift === false ? { pages: placed, lifted: [] } : agreementLift(q, keyword, vector, placed);
      return { pages, kept: sure && study === null && lifted.length === 0, fused: !sure, slotted: study?.id ?? null, lifted };
    }
  }
}
