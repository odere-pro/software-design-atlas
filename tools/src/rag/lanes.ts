import type { CatalogNode, Scored } from '../kb/rank.js';

import { hybridRanking, vectorPages, type Aggregation, type Hybrid, type RankedPage, type RankedPageDoc, type Settings } from './hybrid.js';
import type { StoredVector } from './store.js';

export type LaneStep = 'keyword' | 'vector' | 'hybrid';

export type FusedPage = RankedPage | RankedPageDoc;

export interface LaneInput {
  readonly search: (text: string, nodes: readonly CatalogNode[], limit: number) => Promise<readonly Scored[]>;
  readonly nodes: readonly CatalogNode[];
  readonly text: string;
  readonly query: readonly number[] | null;
  readonly stored: readonly StoredVector[];
  readonly settings: Settings;
  readonly aggregation: Aggregation;
  readonly candidates?: { has(id: string): boolean };
  readonly fuse?: boolean;
  readonly onStep?: (step: LaneStep) => void;
}

export interface LaneRankings {
  readonly scored: readonly Scored[];
  readonly vector: readonly RankedPageDoc[];
  readonly hybrid: Hybrid<FusedPage> | null;
}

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
