/**
 * The hybrid retrieval lane: the keyword scorer's page ranking and a vector
 * store's page ranking, combined into one by a named strategy. Pure functions
 * over rankings already in memory; reading the store, embedding the query and
 * running the scorer are the caller's (tools/src/rag/eval.ts, the MCP
 * server's `atlas_find`).
 *
 *   queryText      a query as each lane reads it: trimmed for the embedder,
 *                  trimmed and lower-cased for the scorer
 *   vectorRanking  every page the stored documents hold, best first, for one
 *                  query vector: a page scores its best document's cosine
 *                  (`best`) or the sum of its three best (`top3`)
 *   vectorPages    the same ranking, each page with its best document, the
 *                  one a hit cites
 *   fuse           several rankings as one: a page scores the sum, over the
 *                  rankings that hold it, of weight / (k + its rank there)
 *   keywordFirst   the keyword ranking whole, then the vector pages it lacks
 *   confident      whether the keyword lane is sure of its first page
 *   caseStudySlot  the vector lane's first case study placed into a ranking
 *                  where the scorer damped every case study
 *   agreementLift  the pages both lanes rank high, moved up to rank LIFT_RANK
 *   hybridRanking  the two lanes combined by one of STRATEGIES
 *
 * The strategies, each with the setting `make rag-eval` measured best for it
 * (STRATEGY_DEFAULTS):
 *
 *   rrf               reciprocal rank fusion, both lanes at weight 1
 *   weighted          reciprocal rank fusion, the keyword lane at `weight`
 *   keyword-first     keywordFirst: the keyword order is never changed
 *   confidence-gated  the keyword ranking as it stands when the keyword lane
 *                     is confident, weighted fusion when it is not; then the
 *                     case-study slot and the agreement lift
 *
 * Fusion reads ranks, never scores, so the scorer's points and a cosine never
 * meet on one scale. A page one lane lacks takes nothing from that lane, and
 * `k` sets how far the first place outweighs the tenth: the larger `k`, the
 * flatter the curve and the more two middling ranks beat one first place.
 * Ties keep the order in which the rankings, read in turn, first name each
 * page, so the first ranking passed breaks every tie and a run is repeatable.
 *
 * Only the confidence gate reads the scorer's points, and only as a ratio
 * within one query: the first page's score over the second's. Fusion loses
 * the oracle's own cases where the vector lane lifts a near page above one the
 * scorer put first by a clear margin; it wins paraphrases where the scorer's
 * first two pages are all but tied, because none of the query's words is
 * distinctive. A lookup (one or two words, `isLookup` in search-score.ts) is a
 * name, a shelf or a tag, which the scorer answers by design, so a lookup that
 * matched any page is confident.
 *
 * How far to trust the margin depends on the question's length and on the
 * embedder. A question of a few words ("one slow dependency blocks my
 * threads") is close to a lookup: its words are the page's words, and an
 * embedder has little to read. A question of a sentence or more spreads the
 * scorer over its common words, and a clear margin there is often luck. So a
 * long question must pass the settings' own `threshold` and fuses at their
 * `weight`, and a question of SHORT_MAX_TERMS words or fewer is held to
 * SHORT_GATE where that trusts the keyword lane more (gateFor). The long
 * question's settings are per embedder (EMBEDDER_KNOBS), since a stronger
 * embedder earns more of the ranking.
 *
 * The margin says nothing about case studies, because the scorer damps them.
 * On a description whose best page is not a case study, every case study's
 * score is multiplied by CASE_STUDY_DAMP (and by DESIGN_DAMP again unless the
 * query covers most of one of its `solves` phrases), so a question that
 * describes a whole system without quoting its case study leaves that case
 * study hundreds of places down, however sure the margin looks. The vector
 * lane has no such damp. So when the scorer's first page is not a case study,
 * the vector lane's first page is one, and the vector lane does not also rank
 * the scorer's first page among its first AGREE_DEPTH, a case study is placed
 * at rank `slot` (caseStudySlot). Inserting one page, rather than fusing,
 * keeps the scorer's order for the patterns the question also needs.
 *
 * The agreement test guards a first page the gate trusts. When the gate
 * fuses, it has already judged the scorer's first page no surer than its
 * second, and the damp still holds every case study down, so agreement on
 * that first page says nothing about the case study the vector lane names
 * first: under fusion the slot opens whatever the agreement, the fused first
 * page keeps rank 1, and `Settings.slotWhenFused` false restores the guard.
 *
 * The damp moves every case study down by about the same factor, so it hides
 * where a case study stands among all pages and leaves the order of the case
 * studies among themselves. That order is the keyword lane's evidence about
 * case studies, and two rules read it. The slot opens on a trusted first page
 * too when the keyword lane's first case study is the vector lane's first
 * page: both lanes name one system, and only the damp kept the scorer from
 * saying so.
 *
 * The second rule is part of which case study takes the slot (slotCandidate).
 * Two neighbouring systems embed close together (an auction and a payment
 * backend both take money from buyers), so the vector lane's first case study
 * is often the wanted one's neighbour. The first that applies decides:
 *
 *   1. both lanes put the same case study first: that one;
 *   2. the keyword lane ranks one of the vector lane's AGREE_DEPTH best case
 *      studies within its first SLOT_KEYWORD_DEPTH pages, damp and all: the
 *      first such;
 *   3. the vector lane's second case study is among the keyword lane's
 *      AGREE_DEPTH best case studies and outscores the first by the confidence
 *      threshold, the margin the gate asks of a first page: the second;
 *   4. the vector lane's first.
 *
 * The gate asks one question of the keyword lane, how far its first page
 * stands above its second, and answers it for the whole ranking. A wanted page
 * the scorer puts fifth or seventh, a few points under pages that share the
 * question's common words, stays there when the gate keeps the ranking, though
 * the vector lane names it first. So after the gate and the slot, a page the
 * vector lane ranks within its first AGREE_DEPTH and the keyword lane within
 * its first SLOT_KEYWORD_DEPTH is moved up to rank LIFT_RANK (agreementLift).
 * Two lanes that read the question in unlike ways and both rank a page high
 * are better evidence than either alone, on any embedder. Only a page both
 * lanes hold is moved, so the scorer's first page keeps rank 1 and a page one
 * lane alone likes is left where the gate put it.
 */

import { isLookup, queryTerms } from '../lib/search-score.js';
import { cosineWithNorms, normOf } from './embed.js';
import type { StoredVector } from './store.js';

/**
 * The fusion constant `fuse` uses when none is given. The reciprocal rank
 * fusion paper uses 60; `make rag-eval` over `ollama:nomic-embed-text` held
 * more cases at 30 with both lanes at weight 1, and no value from 0 to 1000
 * held all 41 of the oracle's own cases. Measure again before you move it.
 */
export const DEFAULT_K = 30;

/** How a page's documents score the page: its best document, or the sum of its three best. */
export const AGGREGATIONS = ['best', 'top3'] as const;

export type Aggregation = (typeof AGGREGATIONS)[number];

/** The aggregation `make rag-eval` and `atlas_find` use when none is named. */
export const DEFAULT_AGGREGATION: Aggregation = 'best';

/** The ways the two lanes combine, in the order `make rag-eval --strategy` lists them. */
export const STRATEGIES = ['rrf', 'weighted', 'keyword-first', 'confidence-gated'] as const;

export type Strategy = (typeof STRATEGIES)[number];

/**
 * The strategy `make rag-eval` and `atlas_find` use when none is named: the
 * one that held every one of the oracle's own cases and the most paraphrases.
 */
export const DEFAULT_STRATEGY: Strategy = 'confidence-gated';

/**
 * A strategy's numeric settings: the fusion constant, the keyword lane's
 * weight, the confidence threshold, and the rank the case-study slot places a
 * case study at (0 turns the slot off).
 */
export const KNOBS = ['k', 'weight', 'threshold', 'slot'] as const;

export type Knob = (typeof KNOBS)[number];

/** A strategy and the knobs it reads, each set. */
export interface Settings {
  readonly strategy: Strategy;
  readonly k?: number;
  readonly weight?: number;
  readonly threshold?: number;
  readonly slot?: number;
  /**
   * Whether `confidence-gated` opens the case-study slot on a fused ranking
   * even where the two lanes agree on the scorer's first page; true when
   * absent, false keeps the agreement test on both branches.
   */
  readonly slotWhenFused?: boolean;
  /**
   * Whether `confidence-gated` moves the pages both lanes rank high up to
   * LIFT_RANK (agreementLift); true when absent.
   */
  readonly lift?: boolean;
}

/**
 * Each strategy's knobs, for an embedder with no row of its own in
 * EMBEDDER_KNOBS; a row there moves some of them, and a knob absent here is
 * one the strategy does not read. `weighted` at 1.5 and k=10 held 39 of the
 * oracle's 41 cases, and no weight up to 5 held all 41.
 *
 * `confidence-gated` was chosen on the oracle and the golden set's tune half.
 * Under a weight of 0.85, a page only the vector lane likes pushes the keyword
 * lane's near-tied pages out of the first three. The slot at 2 keeps the scorer's first page first; a slot of 3 held
 * the same cases, and a slot of 1 loses one of the oracle's own.
 */
export const STRATEGY_DEFAULTS: Readonly<Record<Strategy, Readonly<Partial<Record<Knob, number>>>>> = {
  rrf: { k: DEFAULT_K },
  weighted: { k: 10, weight: 1.5 },
  'keyword-first': {},
  'confidence-gated': { k: 10, weight: 0.95, threshold: 1.1, slot: 2 },
};

/**
 * The knobs of `confidence-gated` an embedder moves, by the name its store
 * records. `qwen3-embedding:8b` alone puts the right page first far more often
 * than the scorer does on a described problem, so its lane carries more of a
 * fused ranking and the keyword lane needs a wider margin to stand alone. Any
 * threshold from 1.15 to 1.25 with any weight from 0.25 to 0.6 held every
 * floor; at 1.3 one of the oracle's own cases is lost.
 *
 * `nomic-embed-text` is the other way round. On a question in a person's
 * words the scorer, which reads each page's `asks`, puts the right page first
 * more often than this embedder's lane does, so the keyword lane carries twice
 * the vector lane's weight in a fused ranking. At 2 every floor holds; from
 * 0.95 to 1.6 one blind set falls under its floor, and from 2.5 up the golden
 * set's tune half loses first answers.
 */
export const EMBEDDER_KNOBS: ReadonlyMap<string, Readonly<Partial<Record<Knob, number>>>> = new Map([
  ['ollama:qwen3-embedding:8b', { weight: 0.35, threshold: 1.2 }],
  ['ollama:nomic-embed-text', { weight: 2 }],
]);

/**
 * The most scored words a short question has. Every value from 5 to 8 held the
 * same cases on both embedders; at 4, one of the oracle's own is lost.
 */
export const SHORT_MAX_TERMS = 6;

/** The least weight and the greatest threshold a short question is gated with, on every embedder. */
export const SHORT_GATE = { weight: 0.85, threshold: 1.025 } as const;

/** The page kind of a case study, as a ranking names it. */
export const CASE_STUDY_KIND = 'design';

/**
 * How deep in the vector ranking the scorer's first page must sit for the two
 * lanes to agree on it, which keeps the case-study slot shut: the oracle's
 * default window of three hits.
 */
export const AGREE_DEPTH = 3;

/**
 * How high the keyword lane must rank one of the vector lane's AGREE_DEPTH
 * best case studies for that one, not the vector lane's first, to take the
 * slot: the depth the oracle judges a ranking to. Over
 * `ollama:nomic-embed-text` any depth from 5 to 20 held the same cases, and
 * the vector lane's first case study alone held one fewer.
 */
export const SLOT_KEYWORD_DEPTH = 10;

/**
 * The rank the agreement lift moves a page to: under the first page, which the
 * gate or the fusion chose. Over `ollama:nomic-embed-text` and
 * `ollama:qwen3-embedding:8b` on the pages of 2026-12-27, rank 2 held every
 * floor at a vector depth of 2 or 3 and a keyword depth of 8 or 10; rank 3
 * held one case fewer, and a keyword depth of 20 lost one of the oracle's own.
 */
export const LIFT_RANK = 2;

/** A page as a ranking names it: its id, kind and band. */
export interface RankedPage {
  readonly id: string;
  readonly kind: string;
  readonly band: string;
}

/** How many of a page's best documents `top3` sums. */
const TOP3 = 3;

/**
 * A query as each lane reads it. The scorer matches lower-cased words, as
 * kb.mjs `find` lower-cases its query, so `score` is lower-cased. The embedder
 * gets the words as the asker wrote them: a model reads case as meaning
 * ("CAP" the theorem, "cap" a limit), and a hosted model is trained on text
 * as people write it. Both are trimmed, so a stray space changes neither.
 */
export function queryText(q: string): { embed: string; score: string } {
  const embed = q.trim();
  return { embed, score: embed.toLowerCase() };
}

/** A page's best document for a query: its id and path under rag/, and its cosine. */
export interface BestDoc {
  readonly doc: string;
  readonly path: string;
  readonly score: number;
}

/** A page as `vectorPages` ranks it: the page, and the document that scored it highest. */
export interface RankedPageDoc extends RankedPage {
  readonly best: BestDoc;
}

/**
 * A stored vector whose width differs from the query's, so no cosine between
 * them means anything. `expected` is the query's width, `found` the stored
 * vector's, `id` the stored document's id. A store written by another
 * embedder is the usual cause.
 */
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

/**
 * Every page the stored documents hold, ranked for `query` as vectorRanking
 * ranks them, each with its best document: the one whose cosine is highest,
 * the first in `stored` on a tie. Under `top3` the page's score is a sum, but
 * its best document is still the single one nearest the query, which is what
 * a hit cites. A stored vector of another width than `query` throws a
 * VectorWidthError.
 */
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
  // Array.prototype.sort is stable, so equal scores keep the first-document order built above.
  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.page);
}

/**
 * Every page the stored documents hold, ranked for `query`: each page once,
 * scored by `aggregation` over its documents' cosines, best first. Ties keep
 * the order of the page's first document in `stored`, which a store gives in
 * id order.
 */
export function vectorRanking(query: readonly number[], stored: readonly StoredVector[], aggregation: Aggregation = DEFAULT_AGGREGATION): RankedPage[] {
  return vectorPages(query, stored, aggregation).map(({ id, kind, band }) => ({ id, kind, band }));
}

/**
 * The rankings fused into one by reciprocal rank fusion: each page's score is
 * the sum of weight / (k + rank) over the rankings that hold it, rank counted
 * from 1 and the ranking's weight from `weights` in the same order, 1 where
 * none is given. Every page of every ranking is in the result, best first; the
 * object kept for a page is the first one the rankings, read in turn, give for
 * its id. A page twice in one ranking counts at its first place there.
 */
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

/**
 * The keyword ranking in its own order, then each page of the vector ranking
 * it does not hold, in the vector order. A case the keyword lane holds within
 * its own ranking still holds. On a description the scorer matches nearly every
 * page on some word of its prose, so few vector pages are left to append.
 */
export function keywordFirst<T extends { readonly id: string }>(keyword: readonly T[], vector: readonly T[]): T[] {
  const held = new Set(keyword.map((p) => p.id));
  return [...keyword, ...vector.filter((p) => !held.has(p.id))];
}

/**
 * How far the keyword lane's first page stands above its second: the first
 * score over the second, from the scores in rank order. One page alone is
 * Infinity, sure of the only page it matched, and no page at all is 0.
 */
export function keywordMargin(scores: readonly number[]): number {
  const [first, second] = scores;
  if (first === undefined) return 0;
  if (second === undefined || second <= 0) return Number.POSITIVE_INFINITY;
  return first / second;
}

/**
 * Whether the keyword lane is sure of its ranking for `q`: it matched a page,
 * and `q` is a lookup or the first score is at least `threshold` times the
 * second. A lookup that matched nothing is a word the scorer does not know,
 * which is where the vector lane earns its place.
 */
export function confident(q: string, scores: readonly number[], threshold: number): boolean {
  return scores.length > 0 && (isLookup(q) || keywordMargin(scores) >= threshold);
}

/**
 * A strategy with its knobs: STRATEGY_DEFAULTS for the strategy, what
 * EMBEDDER_KNOBS holds for `embedder` over those when the strategy is
 * `confidence-gated`, and each knob in `given` over both. A RangeError names a knob the strategy does not
 * read, a k, weight or slot below 0, a slot that is not whole, and a
 * threshold below 1, since the margin is never below 1 and such a threshold
 * is always met.
 */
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

/**
 * `settings` as `q` is gated with them: a `confidence-gated` question of
 * SHORT_MAX_TERMS scored words or fewer takes SHORT_GATE's weight where that is
 * greater and its threshold where that is less, so a setting that already
 * trusts the keyword lane more is left alone. Every other question and
 * strategy takes `settings` as they are.
 */
export function gateFor(q: string, settings: Settings): Settings {
  if (settings.strategy !== 'confidence-gated' || queryTerms(q).length > SHORT_MAX_TERMS) return settings;
  const { weight = 1, threshold = 1 } = settings;
  return { ...settings, weight: Math.max(weight, SHORT_GATE.weight), threshold: Math.min(threshold, SHORT_GATE.threshold) };
}

/** The settings as one line: the strategy, then each knob it reads, as in `confidence-gated, k=10, weight=0.95, threshold=1.1, slot=2`. */
export function describe(settings: Settings): string {
  return [settings.strategy, ...KNOBS.flatMap((knob) => (settings[knob] === undefined ? [] : [`${knob}=${String(settings[knob])}`]))].join(', ');
}

/**
 * What `hybridRanking` answers: the pages; whether they are the keyword
 * ranking in its own order with nothing placed above its pages; whether
 * fusion ordered them; the id of the case study the slot placed, or null; and
 * the ids the agreement lift moved up, in their new order.
 */
export interface Hybrid<T> {
  readonly pages: T[];
  readonly kept: boolean;
  readonly fused: boolean;
  readonly slotted: string | null;
  readonly lifted: readonly string[];
}

/** A page a ranking names, with its kind where the ranking knows it. */
export interface KindedPage {
  readonly id: string;
  readonly kind?: string;
}

/** The keyword lane's evidence about its own ranking: the score of each page, in rank order, and the ratio that makes one score surer than another. */
export interface KeywordEvidence {
  readonly scores: readonly number[];
  readonly threshold: number;
}

/**
 * The case study the slot would place for `q`, or null where it places none:
 * `q` is a description, the keyword lane's first page is not a case study, the
 * vector lane's first page is, and one of three holds: `fused` (the gate did
 * not trust the keyword lane's first page), the vector lane ranks that first
 * page below AGREE_DEPTH, or the keyword lane's first case study is the vector
 * lane's first page.
 *
 * Which case study is the choice the file header lists. Without `evidence` the
 * keyword lane's scores are unknown, and the vector lane's second case study
 * never takes the slot from the first on them.
 */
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

/**
 * `ranking` with the slot's case study (slotCandidate) placed at rank `slot`,
 * when the scorer damped every case study for `q` and the vector lane names
 * one first; `fused` and `evidence` as slotCandidate reads them. Otherwise, or
 * with `slot` 0, null: nothing was placed. The case study leaves its old
 * place, and the pages from `slot` on move down one.
 */
export function caseStudySlot<T extends KindedPage>(q: string, keyword: readonly T[], vector: readonly T[], ranking: readonly T[], slot: number, fused = false, evidence?: KeywordEvidence): T[] | null {
  if (slot === 0) return null;
  const study = slotCandidate(q, keyword, vector, fused, evidence);
  return study === null ? null : placeAt(ranking, study, slot);
}

/** `ranking` without `study`, with it set back in at rank `slot` (1 is first). */
function placeAt<T extends KindedPage>(ranking: readonly T[], study: T, slot: number): T[] {
  const rest = ranking.filter((p) => p.id !== study.id);
  return [...rest.slice(0, slot - 1), study, ...rest.slice(slot - 1)];
}

/**
 * `ranking` with the pages both lanes rank high moved up to rank `at`, and
 * their ids: each page among the vector lane's first AGREE_DEPTH that the
 * keyword lane ranks within its first SLOT_KEYWORD_DEPTH and `ranking` ranks
 * below `at`, in the vector lane's order. The pages from `at` on move down. A
 * lookup moves nothing: the scorer answers a name by design.
 */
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

/**
 * The keyword and vector rankings for `q` combined by `settings`. `scores` are
 * the keyword ranking's scores in the same order; only `confidence-gated`
 * reads them, with `q` and each page's kind. Build `settings` with settingsOf.
 */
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
