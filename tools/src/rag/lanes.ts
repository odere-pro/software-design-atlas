/**
 * The one ranking pipeline both hybrid-lane callers run: the keyword scorer's
 * ranking, the stored vectors read as pages, and the two combined by
 * hybridRanking in hybrid.ts. The recall eval's `rankCase`
 * (tools/src/rag/eval.ts), which the benchmark times, and the live lane's
 * `rank` (tools/src/rag/lane.ts), which `atlas_find` and kb.mjs
 * `find --lane hybrid` answer through, both call `rankLanes`, so the ranking
 * the eval judges is the ranking a client gets.
 *
 * Each caller keeps its own frame. The eval ranks the vector lane over every
 * stored page and maps the result into oracle hits; the live lane passes the
 * session's filtered listing as `candidates`, so a vector page outside the
 * filters never reaches the fusion, and shapes the result into its pages.
 *
 * It reads and writes nothing: the query is already embedded, the vectors
 * already read, and the scorer is the caller's.
 *
 * usage: const { scored, vector, hybrid } = await rankLanes({ search, nodes, text, query, stored, settings, aggregation })
 */

import type { CatalogNode, Scored } from '../kb/rank.js';

import { hybridRanking, vectorPages, type Aggregation, type Hybrid, type RankedPage, type RankedPageDoc, type Settings } from './hybrid.js';
import type { StoredVector } from './store.js';

/** A step of the pipeline, in the order it runs. */
export type LaneStep = 'keyword' | 'vector' | 'hybrid';

/** A page the hybrid ranking names: a keyword page, or a vector page with its best document. */
export type FusedPage = RankedPage | RankedPageDoc;

/** What one ranking takes. */
export interface LaneInput {
  /** The keyword scorer, as kb.mjs `Session.search`: a ranking of `nodes` for `text`, `limit` 0 for every page it matches. */
  readonly search: (text: string, nodes: readonly CatalogNode[], limit: number) => Promise<readonly Scored[]>;
  /** The pages the keyword scorer ranks. */
  readonly nodes: readonly CatalogNode[];
  /** The query as the scorer reads it: `queryText(q).score`. */
  readonly text: string;
  /** The query already embedded; null runs no vector lane, and the fusion takes an empty one. */
  readonly query: readonly number[] | null;
  readonly stored: readonly StoredVector[];
  readonly settings: Settings;
  readonly aggregation: Aggregation;
  /** The pages the vector lane may name; absent, every page the store holds. */
  readonly candidates?: { has(id: string): boolean };
  /** Whether to combine the two lanes; false leaves `hybrid` null. Default true. */
  readonly fuse?: boolean;
  /** Hears each step as it finishes, so a caller can time it; a step that does not run is not heard. */
  readonly onStep?: (step: LaneStep) => void;
}

/** What one ranking answers: the scorer's own result, the vector lane's pages, and their combination. */
export interface LaneRankings {
  readonly scored: readonly Scored[];
  readonly vector: readonly RankedPageDoc[];
  readonly hybrid: Hybrid<FusedPage> | null;
}

/**
 * Rank `text` on the keyword lane, `query` on the vector lane, and combine
 * the two by `settings`. The keyword lane keeps every page it matches, since
 * fusion needs the whole ranking; the vector lane keeps the pages
 * `candidates` holds.
 */
export async function rankLanes(input: LaneInput): Promise<LaneRankings> {
  const { candidates, onStep } = input;
  const scored = await input.search(input.text, input.nodes, 0);
  onStep?.('keyword');
  let vector: RankedPageDoc[] = [];
  if (input.query !== null) {
    vector = vectorPages(input.query, input.stored, input.aggregation);
    if (candidates !== undefined) vector = vector.filter((p) => candidates.has(p.id));
    onStep?.('vector');
  }
  if (input.fuse === false) return { scored, vector, hybrid: null };
  const keyword = scored.map((s): RankedPage => ({ id: s.n.id, kind: s.n.kind, band: s.n.band }));
  const hybrid = hybridRanking<FusedPage>(input.text, keyword, scored.map((s) => s.score), vector, input.settings);
  onStep?.('hybrid');
  return { scored, vector, hybrid };
}
