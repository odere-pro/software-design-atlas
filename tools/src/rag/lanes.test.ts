/**
 * The shared ranking pipeline (tools/src/rag/lanes.ts) over hand-made pages
 * and vectors: the keyword ranking taken whole, the vector lane over every
 * stored page or only the candidates, no vector lane without a query, the
 * fusion left out on request, and each step heard in order as it finishes.
 */

import { describe, expect, it } from 'vitest';

import type { CatalogNode, Scored } from '../kb/rank.js';

import { settingsOf } from './hybrid.js';
import { rankLanes, type LaneInput, type LaneStep } from './lanes.js';
import type { RagRow } from './rag.js';
import type { StoredVector } from './store.js';

const node = (id: string, kind = 'pattern'): CatalogNode => ({ id, name: id, kind, band: kind, essence: '', path: `${id}.md` });

const row = (page: string): RagRow => ({ doc: `${page}/card`, path: `${page}.md`, page, title: 'T', kind: 'pattern', band: 'pattern', group: 'pattern', block: null, part: null, fact: null, element: null, tags: [], tokens: 1, sha256: 's', page_sha256: 'p' });

const NODES = [node('a'), node('b'), node('c')];

/** Stored vectors: c nearest [1, 0], then b, then a. */
const STORED: StoredVector[] = [
  { id: 'a/card', row: row('a'), vector: [0, 1] },
  { id: 'b/card', row: row('b'), vector: [1, 1] },
  { id: 'c/card', row: row('c'), vector: [1, 0] },
];

/** A scorer that ranks every node it is handed, in order, at falling scores, and records the limit it was asked for. */
const searcher = (limits: number[]): LaneInput['search'] => (_text, nodes, limit) => {
  limits.push(limit);
  return Promise.resolve(nodes.map((n, i): Scored => ({ n, score: 10 - i, why: `line ${n.id}` })));
};

const input = (over: Partial<LaneInput> = {}, limits: number[] = []): LaneInput => ({
  search: searcher(limits),
  nodes: NODES,
  text: 'zzyzx qwvx plugh',
  query: [1, 0],
  stored: STORED,
  settings: settingsOf('rrf'),
  aggregation: 'best',
  ...over,
});

describe('rankLanes', () => {
  it('ranks every page the scorer matches, every stored page by cosine, and fuses the two', async () => {
    const limits: number[] = [];
    const r = await rankLanes(input({}, limits));
    expect(limits).toEqual([0]);
    expect(r.scored.map((s) => s.n.id)).toEqual(['a', 'b', 'c']);
    expect(r.vector.map((p) => p.id)).toEqual(['c', 'b', 'a']);
    expect(r.vector[0]?.best).toMatchObject({ doc: 'c/card', path: 'c.md' });
    expect(r.hybrid?.fused).toBe(true);
    expect(r.hybrid?.pages.map((p) => p.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('keeps the vector lane to the candidates when given', async () => {
    const r = await rankLanes(input({ candidates: new Set(['a', 'b']) }));
    expect(r.vector.map((p) => p.id)).toEqual(['b', 'a']);
  });

  it('runs no vector lane without a query, leaves the fusion out on request, and hears each step that runs', async () => {
    const heard: LaneStep[] = [];
    const none = await rankLanes(input({ query: null, onStep: (s) => heard.push(s) }));
    expect(none.vector).toEqual([]);
    expect(none.hybrid?.pages.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(heard).toEqual(['keyword', 'hybrid']);
    heard.length = 0;
    const unfused = await rankLanes(input({ fuse: false, onStep: (s) => heard.push(s) }));
    expect(unfused.hybrid).toBeNull();
    expect(unfused.vector).toHaveLength(3);
    expect(heard).toEqual(['keyword', 'vector']);
    expect((await rankLanes(input({ fuse: false }))).hybrid).toBeNull();
  });
});
