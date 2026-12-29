import fs from 'node:fs';

import type { Session } from '../kb/cli.js';
import type { Corpus } from '../kb/corpus.js';
import type { CatalogNode } from '../kb/rank.js';

import { keptCut, type Cut } from './cut.js';
import { EmbedError, embedderOf, type Embedder, type Env } from './embed.js';
import { embedFailure, FAILED, failedText, LaneFailure, NO_STORE, type FailedReason } from './failure.js';
import { DEFAULT_AGGREGATION, describe, gateFor, LIFT_RANK, queryText, settingsOf, VectorWidthError, type BestDoc } from './hybrid.js';
import { rankLanes, type FusedPage, type LaneRankings } from './lanes.js';
import { QueryCache } from './query-cache.js';
import { ragOf, type RagSet } from './rag.js';
import { reindex as reindexStore } from './reindex.js';
import { cardOf, rerank, rerankerFromEnv } from './rerank.js';
import { checkRecorded, messageOf, storeFromEnv } from './setup.js';
import { openStore, storeFileOf, type StoredVector } from './store.js';

export { citeOfDoc, passageOf } from './cut.js';
export { embedFailure, FAILED, failedText, NO_STORE } from './failure.js';

export type SessionLike = Pick<Session, 'corpus' | 'candidates' | 'search'>;

export type Lane = 'keyword' | 'hybrid';

const AUTO_REINDEX_MAX = 200;

const QUERY_CACHE_MAX = 256;

type Reindex = typeof reindexStore;

export interface LaneOptions {
  readonly reindex?: Reindex;
  readonly queryCacheMax?: number;
}

async function stage<T>(reason: FailedReason, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw new LaneFailure(reason, messageOf(e));
  }
}

function embedReason(e: unknown): FailedReason {
  if (!(e instanceof EmbedError)) return embedFailure(messageOf(e));
  if (e.kind === 'unreachable') return FAILED.noAnswer;
  if (e.kind === 'shape') return FAILED.badAnswer;
  const status = e.status as number;
  return status === 429 || status >= 500 ? FAILED.embedderFailed : FAILED.refused;
}

export interface Vectors {
  readonly store: string;
  readonly stamp: string;
  readonly embedder: Embedder;
  readonly asked: QueryCache;
  readonly stored: readonly StoredVector[];
  readonly fingerprint: string | null;
  readonly hashes: ReadonlyMap<string, string>;
}

type OnEmbedder = (embedder: Embedder, asked: QueryCache) => void;

interface Loading {
  readonly store: string;
  readonly stamp: string;
  readonly vectors: Promise<Vectors>;
  readonly waiting: OnEmbedder[];
  opened: { readonly embedder: Embedder; readonly asked: QueryCache } | null;
}

export interface StoreInfo {
  readonly path: string;
  readonly embedder: string;
  readonly fingerprint: string | null;
  readonly fresh: boolean;
  readonly staleDocs: number;
}

export interface HitDoc {
  readonly id: string;
  readonly path: string;
  readonly cite: string | null;
}

export interface LanePage {
  readonly node: CatalogNode;
  readonly why: string | null;
  readonly doc: HitDoc | null;
  readonly passage: string | null;
}

export type Ranked =
  | { readonly lane: 'hybrid'; readonly store: StoreInfo; readonly fallback: null; readonly settings: string; readonly pages: readonly LanePage[] }
  | { readonly lane: 'keyword'; readonly store: StoreInfo | null; readonly fallback: string; readonly settings: null; readonly pages: null };

export function storeStampOf(file: string): string {
  const one = (f: string): { size: number; stamp: string } | null => {
    const st = fs.statSync(f, { throwIfNoEntry: false });
    return st === undefined ? null : { size: st.size, stamp: `${String(st.size)}:${String(st.mtimeMs)}` };
  };
  const wal = one(`${file}-wal`);
  return `${one(file)?.stamp ?? '-'}|${wal === null || wal.size === 0 ? '-' : wal.stamp}`;
}

export class HybridLane {
  readonly root: string;
  readonly env: Env;
  readonly autoReindexMax: number;
  readonly #log: (line: string) => void;
  readonly #reindex: Reindex | undefined;
  readonly #queryCacheMax: number;
  #vectors: Vectors | null = null;
  #loading: Loading | null = null;
  #set: { readonly corpus: Corpus; readonly set: RagSet } | null = null;
  #cut: { readonly corpus: Corpus; readonly cut: Promise<Cut> } | null = null;
  #stale: { readonly vectors: Vectors; readonly corpus: Corpus; readonly pages: readonly string[] } | null = null;
  readonly #queries = new Map<string, readonly number[]>();
  #loads = 0;

  constructor(root: string, env: Env, log: (line: string) => void, autoReindexMax: number = AUTO_REINDEX_MAX, opts: LaneOptions = {}) {
    this.root = root;
    this.env = env;
    this.#log = log;
    this.autoReindexMax = autoReindexMax;
    this.#reindex = opts.reindex;
    this.#queryCacheMax = opts.queryCacheMax ?? QUERY_CACHE_MAX;
  }

  get loads(): number {
    return this.#loads;
  }

  storeArg(): string | null {
    return storeFromEnv(undefined, this.env);
  }

  defaultLane(): Lane {
    return this.storeArg() === null ? 'keyword' : 'hybrid';
  }

  async vectors(storeArg: string, onEmbedder?: OnEmbedder): Promise<Vectors> {
    const stamp = await stage(FAILED.storeSetting, () => storeStampOf(storeFileOf(storeArg, this.root)));
    const kept = this.#vectors;
    if (kept !== null && kept.store === storeArg && kept.stamp === stamp) return kept;
    const under = this.#loading;
    if (under !== null && under.store === storeArg && under.stamp === stamp) {
      if (onEmbedder !== undefined) {
        if (under.opened === null) under.waiting.push(onEmbedder);
        else onEmbedder(under.opened.embedder, under.opened.asked);
      }
      return under.vectors;
    }
    const waiting = onEmbedder === undefined ? [] : [onEmbedder];
    const loading: Loading = {
      store: storeArg,
      stamp,
      waiting,
      opened: null,
      vectors: this.#load(storeArg, stamp, (embedder, asked) => {
        loading.opened = { embedder, asked };
        for (const tell of waiting) tell(embedder, asked);
      }),
    };
    this.#loading = loading;
    try {
      return await loading.vectors;
    } finally {
      if (this.#loading === loading) this.#loading = null;
    }
  }

  async #load(storeArg: string, stamp: string, onEmbedder: OnEmbedder): Promise<Vectors> {
    const store = openStore(storeArg, this.root);
    try {
      const named = await stage(FAILED.storeUnreadable, () => checkRecorded(store, this.env['ATLAS_RAG_EMBED'] ?? null));
      if (!named.ok) {
        if (named.kind === 'empty') throw new LaneFailure(FAILED.storeEmpty, `${storeArg} holds no vectors; fill it with make rag-sync`);
        throw new LaneFailure(FAILED.otherEmbedder, `${storeArg} holds ${named.recorded} vectors, not ATLAS_RAG_EMBED's ${named.live}`);
      }
      const recorded = named.recorded;
      const embedder = await stage(FAILED.unknownEmbedder, () => embedderOf(recorded, this.env));
      const digest = await stage(FAILED.storeUnreadable, () => store.digest());
      const asked = new QueryCache(this.root, this.env, embedder.name, digest);
      this.#queries.clear();
      onEmbedder(embedder, asked);
      const built = await stage(FAILED.storeUnreadable, () => checkRecorded(store, embedder));
      if (!built.ok) throw new LaneFailure(FAILED.otherEmbedder, `${storeArg} holds ${recorded} vectors at digest ${String(built.recorded)}, and the live model is at ${String(built.live)}`);
      const reread = this.#vectors !== null;
      const stored = await stage(FAILED.storeUnreadable, () => store.vectors());
      const fingerprint = await stage(FAILED.storeUnreadable, () => store.fingerprint());
      this.#vectors = { store: storeArg, stamp, embedder, asked, stored, fingerprint, hashes: new Map(stored.map((s) => [s.id, s.row.sha256])) };
      this.#loads += 1;
      if (reread) this.#log(`${storeArg} changed on disk; read ${String(stored.length)} vectors again`);
      return this.#vectors;
    } finally {
      await store.close();
    }
  }

  #setOf(corpus: Corpus, from: Corpus = corpus): RagSet {
    if (this.#set === null || this.#set.corpus !== corpus) {
      this.#set = { corpus, set: ragOf(from) };
      this.#loads += 1;
    }
    return this.#set.set;
  }

  async cut(corpus: Corpus): Promise<Cut> {
    const kept = this.#cut;
    if (kept !== null && kept.corpus === corpus) return kept.cut;
    const made = { corpus, cut: keptCut(corpus, (from) => this.#setOf(corpus, from)) };
    this.#cut = made;
    try {
      return await made.cut;
    } catch (e) {
      if (this.#cut === made) this.#cut = null;
      throw e;
    }
  }

  async storeInfo(v: Vectors, corpus: Corpus): Promise<StoreInfo> {
    const { fingerprint } = await this.cut(corpus);
    return {
      path: v.store,
      embedder: v.embedder.name,
      fingerprint: v.fingerprint,
      fresh: v.fingerprint === fingerprint,
      staleDocs: (await this.#stalePages(v, corpus)).length,
    };
  }

  async #stalePages(v: Vectors, corpus: Corpus): Promise<readonly string[]> {
    const kept = this.#stale;
    if (kept !== null && kept.vectors === v && kept.corpus === corpus) return kept.pages;
    const { docs } = await this.cut(corpus);
    const pages = [...docs].filter(([id, d]) => v.hashes.get(id) !== d.sha256).map(([, d]) => d.page);
    this.#stale = { vectors: v, corpus, pages };
    return pages;
  }

  async #embedQuery(embedder: Embedder, asked: QueryCache, text: string, signal?: AbortSignal): Promise<readonly number[]> {
    const key = `${embedder.name}\n${text}`;
    const kept = this.#queries.get(key);
    if (kept !== undefined) {
      this.#queries.delete(key);
      this.#queries.set(key, kept);
      return kept;
    }
    let query = asked.get(text);
    if (query === null) {
      const embedded = await embedder.embed([text], 'query', signal).catch((e: unknown) => {
        throw new LaneFailure(embedReason(e), messageOf(e));
      });
      query = embedded[0] as number[];
      asked.set(text, query);
    }
    if (this.#queries.size >= this.#queryCacheMax) this.#queries.delete(this.#queries.keys().next().value as string);
    this.#queries.set(key, query);
    return query;
  }

  async reindexStale(storeArg: string, v: Vectors, corpus: Corpus, signal?: AbortSignal): Promise<boolean> {
    const set = this.#setOf(corpus);
    const ids = [...new Set(await this.#stalePages(v, corpus))];
    const reindex = this.#reindex ?? reindexStore;
    try {
      const a = await reindex({ root: this.root, store: storeArg, embed: v.embedder.name, env: this.env, ids, set, log: this.#log, signal });
      this.#log(`reindexed ${ids.join(', ')} before answering: +${String(a.added)} ~${String(a.changed)} -${String(a.removed)}`);
      return true;
    } catch (e) {
      this.#log(`ATLAS_RAG_REINDEX=auto did not reindex: ${messageOf(e)}`);
      return false;
    }
  }

  #fallback(store: StoreInfo | null, e: unknown): Ranked {
    const failure = e instanceof LaneFailure ? e : new LaneFailure(e instanceof VectorWidthError ? FAILED.otherEmbedder : FAILED.other, messageOf(e));
    this.#log(`the hybrid lane failed: ${failure.message}`);
    return { lane: 'keyword', store, fallback: failedText(failure.reason), settings: null, pages: null };
  }

  async #reranked(q: string, pages: readonly FusedPage[], byId: ReadonlyMap<string, CatalogNode>, corpus: Corpus, signal?: AbortSignal): Promise<{ readonly pages: readonly FusedPage[]; readonly did: string }> {
    try {
      const reranker = rerankerFromEnv(this.env);
      if (reranker === null) return { pages, did: '' };
      const { pages: order, moved } = await rerank(reranker, q, pages, (p) => cardOf(corpus, byId.get(p.id) as CatalogNode), signal);
      return { pages: order, did: moved === null ? `; order left as it was by ${reranker.name}` : `; ${moved} moved to rank 1 by ${reranker.name}` };
    } catch (e) {
      this.#log(`the reranker failed, so the order stands: ${messageOf(e)}`);
      return { pages, did: '; the reranker failed, so the order stands' };
    }
  }

  async rank(q: string, session: SessionLike, limit: number, signal?: AbortSignal): Promise<Ranked> {
    const storeArg = this.storeArg();
    if (storeArg === null) return { lane: 'keyword', store: null, fallback: NO_STORE, settings: null, pages: null };
    const text = queryText(q);
    let vectors: Vectors;
    let store: StoreInfo | null = null;
    let query: readonly number[];
    let early: Promise<readonly number[]> | null = null;
    try {
      vectors = await this.vectors(storeArg, (embedder, asked) => {
        early = this.#embedQuery(embedder, asked, text.embed, signal);
        early.catch(() => undefined);
      });
      store = await this.storeInfo(vectors, session.corpus);
      if (this.env['ATLAS_RAG_REINDEX'] === 'auto' && store.staleDocs > 0 && store.staleDocs <= this.autoReindexMax && (await this.reindexStale(storeArg, vectors, session.corpus, signal))) {
        vectors = await this.vectors(storeArg);
        store = await this.storeInfo(vectors, session.corpus);
      }
      query = await (early ?? this.#embedQuery(vectors.embedder, vectors.asked, text.embed, signal));
    } catch (e) {
      return this.#fallback(store, e);
    }
    const nodes = session.candidates();
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const settings = settingsOf(undefined, {}, vectors.embedder.name);
    let ranked: LaneRankings;
    try {
      ranked = await rankLanes({
        search: (t, n, l) => session.search(t, n, l),
        nodes,
        text: text.score,
        query,
        stored: vectors.stored,
        settings,
        aggregation: DEFAULT_AGGREGATION,
        candidates: byId,
      });
    } catch (e) {
      return this.#fallback(store, e);
    }
    const why = new Map(ranked.scored.map((s) => [s.n.id, s.why]));
    const best = new Map<string, BestDoc>(ranked.vector.map((p) => [p.id, p.best]));
    const hybrid = ranked.hybrid as NonNullable<typeof ranked.hybrid>;
    const { docs } = await this.cut(session.corpus);
    const { pages: order, did } = await this.#reranked(q, hybrid.pages, byId, session.corpus, signal);
    const pages = order.slice(0, limit).map((p): LanePage => {
      const b = best.get(p.id);
      const live = b === undefined ? undefined : docs.get(b.doc);
      const doc = b === undefined ? null : { id: b.doc, path: b.path, cite: live === undefined ? null : live.cite };
      return { node: byId.get(p.id) as CatalogNode, why: why.get(p.id) ?? null, doc, passage: live?.passage ?? null };
    });
    const how = hybrid.fused ? 'fused with the vector ranking' : 'the keyword ranking kept, sure of its first page';
    const slotted = hybrid.slotted === null ? '' : `; case study ${hybrid.slotted} placed at rank ${String(settings.slot)}`;
    const lifted = hybrid.lifted.length === 0 ? '' : `; ${hybrid.lifted.join(', ')} moved up to rank ${String(LIFT_RANK)}, high in both lanes`;
    return { lane: 'hybrid', store, fallback: null, settings: `${describe(gateFor(text.score, settings))}; ${how}${slotted}${lifted}${did}`, pages };
  }
}
