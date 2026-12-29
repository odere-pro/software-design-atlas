/**
 * The hybrid lane: the keyword ranking kb.mjs `find` gives, combined with
 * cosine over a vector store by the default strategy of hybrid.ts. Two
 * surfaces answer through it, the MCP server's `atlas_find`
 * (tools/src/mcp/server.ts) and kb.mjs `find --lane hybrid`
 * (tools/src/kb/cli.ts); each shapes the ranked pages into its own output.
 *
 * The store is ATLAS_RAG_STORE (`sqlite:<path>` or `file:<path>`, relative
 * to the root) and the embedder ATLAS_RAG_EMBED, else the one the store
 * records, both read from the env the lane is built with. `rank` answers
 * `fallback` with the reason, and no pages, when no store is set, the store
 * cannot be read or holds no vectors, its embedder is not the one asked for,
 * or the embedder fails (embed.ts retries it and times each request out); the
 * caller answers on the keyword lane its own way.
 *
 * A failure's `fallback` is one of the fixed FAILED reasons and never the
 * error's own message, which can carry an absolute path or up to 200
 * characters of an embedding provider's answer: `fallback` reaches an MCP
 * client, and the message reaches `log` alone, as one line.
 *
 * A stale store still
 * answers: `store.fresh` is false when its fingerprint is not the corpus's,
 * and `store.staleDocs` counts the corpus's documents it lacks or holds at
 * another hash.
 *
 * The vectors are kept until the store's file, or its WAL beside it, changes,
 * and are then read again with one line to `log`, so a `make rag-sync`
 * reaches a long-running caller. What a find reads of the corpus's retrieval
 * set, its cut (cut.ts), is kept until the caller hands a different corpus
 * object, and on disk until a page, a data file or the code that cuts them
 * changes; the store's stale documents are kept until either the vectors or
 * the corpus object change. A question's embedding is kept, up to
 * `queryCacheMax` of them, the least recently asked dropped first, until the
 * vectors are read again, and on disk by query-cache.ts, so a repeated
 * question costs no call to the embedder.
 *
 * A find that has to read the store asks for the question's embedding first
 * and reads the vectors while the embedder works.
 *
 * A store that records its model's digest (sync.ts writes it from an
 * Ollama server's model list) and a live model at another digest is the
 * "another embedder" case too: the same name, other weights.
 *
 * With ATLAS_RAG_RERANK naming a model, a reranker (rerank.ts) reads the
 * first pages of the ranking and may move one of them to rank 1. When it
 * fails, the ranking stays as it was and one line goes to `log`: the answer
 * is still the hybrid lane's.
 *
 * It reads the store and calls the embedder; it writes nothing, unless
 * ATLAS_RAG_REINDEX is `auto`: then a store whose staleDocs is at most
 * AUTO_REINDEX_MAX is first brought level for the stale pages alone
 * (tools/src/rag/reindex.ts), so one edited page costs about a second, and a
 * wholesale change still waits for an explicit reindex. A reindex that is
 * refused is one line to `log`, and the stale store answers as before.
 *
 * usage: const lane = new HybridLane(root, env, log); await lane.rank(q, session, limit)
 */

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

/** What the lane needs of a kb.mjs Session: the corpus, the filtered listing and the keyword ranking. */
export type SessionLike = Pick<Session, 'corpus' | 'candidates' | 'search'>;

/** A lane a find is answered on. */
export type Lane = 'keyword' | 'hybrid';

/** The most stale documents ATLAS_RAG_REINDEX=auto reindexes before a find; about seven pages' worth. */
const AUTO_REINDEX_MAX = 200;

/** The most question embeddings a lane keeps. */
const QUERY_CACHE_MAX = 256;

/** The reindex a lane runs under ATLAS_RAG_REINDEX=auto: tools/src/rag/reindex.ts's, or a test's stub. */
type Reindex = typeof reindexStore;

/** What a lane may be built with besides its root, env, log and reindex cap. */
export interface LaneOptions {
  /** The reindex ATLAS_RAG_REINDEX=auto runs; reindex.ts's when absent. */
  readonly reindex?: Reindex;
  /** The most question embeddings kept; QUERY_CACHE_MAX when absent. */
  readonly queryCacheMax?: number;
}

/** `work`, with any throw turned into a LaneFailure with `reason`; no staged step throws a LaneFailure of its own. */
async function stage<T>(reason: FailedReason, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw new LaneFailure(reason, messageOf(e));
  }
}

/**
 * The reason for an embedder's failure: from an EmbedError's kind and status
 * (no answer; a body it cannot read; an HTTP status, a refusal unless it is a
 * rate limit or a server fault, the two embed.ts retries), else read from the
 * thrown value's message by embedFailure.
 */
function embedReason(e: unknown): FailedReason {
  if (!(e instanceof EmbedError)) return embedFailure(messageOf(e));
  if (e.kind === 'unreachable') return FAILED.noAnswer;
  if (e.kind === 'shape') return FAILED.badAnswer;
  const status = e.status as number;
  return status === 429 || status >= 500 ? FAILED.embedderFailed : FAILED.refused;
}

/** A vector store as the hybrid lane reads it: its name, the embedder for queries, every stored document and its sync state. */
export interface Vectors {
  readonly store: string;
  readonly stamp: string;
  readonly embedder: Embedder;
  /** The questions this store's model has embedded, as kept on disk. */
  readonly asked: QueryCache;
  readonly stored: readonly StoredVector[];
  readonly fingerprint: string | null;
  /** Document id → the sha256 its vector was embedded from. */
  readonly hashes: ReadonlyMap<string, string>;
}

/** The vector store as a find answer reports it. */
export interface StoreInfo {
  /** ATLAS_RAG_STORE as set. */
  readonly path: string;
  readonly embedder: string;
  /** The corpus fingerprint the store was last synced to; null for a store a sync left part done. */
  readonly fingerprint: string | null;
  /** Whether that fingerprint is the corpus's own. */
  readonly fresh: boolean;
  /** The corpus's documents the store lacks or holds at another hash. */
  readonly staleDocs: number;
}

/** A hit's document: the stored document nearest the query, and its citation; null where the live corpus no longer holds it. */
export interface HitDoc {
  readonly id: string;
  readonly path: string;
  readonly cite: string | null;
}

/** One ranked page: its catalog node, the line the keyword lane matched (null for a page only the vectors reached), its nearest document, and what that document says (null with no document, or none the live corpus holds). */
export interface LanePage {
  readonly node: CatalogNode;
  readonly why: string | null;
  readonly doc: HitDoc | null;
  readonly passage: string | null;
}

/** What `rank` answers: the hybrid ranking, or the reason it fell back and the store when it got that far. */
export type Ranked =
  | { readonly lane: 'hybrid'; readonly store: StoreInfo; readonly fallback: null; readonly settings: string; readonly pages: readonly LanePage[] }
  | { readonly lane: 'keyword'; readonly store: StoreInfo | null; readonly fallback: string; readonly settings: null; readonly pages: null };

/**
 * A store file's size and modified time, and those of the SQLite WAL beside
 * it: a sqlite store's writes land in the WAL until a checkpoint, so the main
 * file alone can look unchanged after a sync. A file that is not there reads
 * as `-`.
 */
export function storeStampOf(file: string): string {
  const one = (f: string): string => {
    const st = fs.statSync(f, { throwIfNoEntry: false });
    return st === undefined ? '-' : `${String(st.size)}:${String(st.mtimeMs)}`;
  };
  return `${one(file)}|${one(`${file}-wal`)}`;
}

/**
 * The hybrid lane over one root: the store and embedder its env names, the
 * vectors kept until the store's file changes, and the corpus's cut kept per
 * corpus. `log` takes one line, with no prefix: the caller adds its own.
 */
export class HybridLane {
  readonly root: string;
  readonly env: Env;
  /** The most stale documents ATLAS_RAG_REINDEX=auto reindexes before a find. */
  readonly autoReindexMax: number;
  readonly #log: (line: string) => void;
  readonly #reindex: Reindex | undefined;
  readonly #queryCacheMax: number;
  #vectors: Vectors | null = null;
  #set: { readonly corpus: Corpus; readonly set: RagSet } | null = null;
  #cut: { readonly corpus: Corpus; readonly cut: Cut } | null = null;
  #stale: { readonly vectors: Vectors; readonly corpus: Corpus; readonly pages: readonly string[] } | null = null;
  /** Embedder name and question → its embedding; a Map keeps insertion order, so the first key is the least recently asked. */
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

  /**
   * How many times the lane has read a store's vectors or cut a corpus's
   * retrieval set: the two loads that walk every document. A long-running
   * caller compares it across a call to learn that the call left that much
   * garbage behind (tools/src/mcp/server.ts compacts its heap then).
   */
  get loads(): number {
    return this.#loads;
  }

  /** The store ATLAS_RAG_STORE names, or null when it is unset or empty. */
  storeArg(): string | null {
    return storeFromEnv(undefined, this.env);
  }

  /** The lane a find takes when the call names none: hybrid when ATLAS_RAG_STORE names a store, keyword otherwise. */
  defaultLane(): Lane {
    return this.storeArg() === null ? 'keyword' : 'hybrid';
  }

  /**
   * The store `storeArg` names, read again when its file changed since the
   * last read: its embedder must be the one ATLAS_RAG_EMBED names, when set.
   * Every failure is a LaneFailure: a store value with no known scheme, a
   * store that cannot be read, one that holds no vectors or another
   * embedder's, and an embedder name embed.ts does not know.
   *
   * `onEmbedder` is called with the embedder and its kept questions once the
   * store is known to be readable by it and before the vectors are read, only
   * when they are read: the caller can have the embedder work meanwhile.
   */
  async vectors(storeArg: string, onEmbedder?: (embedder: Embedder, asked: QueryCache) => void): Promise<Vectors> {
    const stamp = await stage(FAILED.storeSetting, () => storeStampOf(storeFileOf(storeArg, this.root)));
    const kept = this.#vectors;
    if (kept !== null && kept.store === storeArg && kept.stamp === stamp) return kept;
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
      onEmbedder?.(embedder, asked);
      // Held to the live embedder: the same name was checked above, so only its model digest can differ here.
      const built = await stage(FAILED.storeUnreadable, () => checkRecorded(store, embedder));
      if (!built.ok) throw new LaneFailure(FAILED.otherEmbedder, `${storeArg} holds ${recorded} vectors at digest ${String(built.recorded)}, and the live model is at ${String(built.live)}`);
      const stored = await stage(FAILED.storeUnreadable, () => store.vectors());
      const fingerprint = await stage(FAILED.storeUnreadable, () => store.fingerprint());
      this.#vectors = { store: storeArg, stamp, embedder, asked, stored, fingerprint, hashes: new Map(stored.map((s) => [s.id, s.row.sha256])) };
      this.#loads += 1;
      if (kept !== null) this.#log(`${storeArg} changed on disk; read ${String(stored.length)} vectors again`);
      return this.#vectors;
    } finally {
      await store.close();
    }
  }

  /**
   * The retrieval set of `corpus`, cut from `from` with rag.ts's `ragOf` as
   * the site-rag gate builds it, and kept while the corpus object is the
   * same: a reindex needs the documents themselves, which a kept cut does not
   * hold. `from` is `corpus`, or the same root read afresh (cut.ts).
   */
  #setOf(corpus: Corpus, from: Corpus = corpus): RagSet {
    if (this.#set === null || this.#set.corpus !== corpus) {
      this.#set = { corpus, set: ragOf(from) };
      this.#loads += 1;
    }
    return this.#set.set;
  }

  /** What a find reads of the corpus's retrieval set (cut.ts), kept while the corpus object is the same. */
  async cut(corpus: Corpus): Promise<Cut> {
    if (this.#cut === null || this.#cut.corpus !== corpus) this.#cut = { corpus, cut: await keptCut(corpus, (from) => this.#setOf(corpus, from)) };
    return this.#cut.cut;
  }

  /** The store as a find answer reports it: its fingerprint against the corpus's, and how many documents it lacks or holds stale. */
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

  /** The page of each document the store lacks or holds at another hash, kept while the vectors and the corpus object are the same. */
  async #stalePages(v: Vectors, corpus: Corpus): Promise<readonly string[]> {
    const kept = this.#stale;
    if (kept !== null && kept.vectors === v && kept.corpus === corpus) return kept.pages;
    const { docs } = await this.cut(corpus);
    const pages = [...docs].filter(([id, d]) => v.hashes.get(id) !== d.sha256).map(([, d]) => d.page);
    this.#stale = { vectors: v, corpus, pages };
    return pages;
  }

  /**
   * `text` embedded as a query by `embedder`, kept by embedder name and text
   * up to the lane's cap, the least recently asked dropped first, and on disk
   * in `asked`. A failure is a LaneFailure with the embedder's reason, and
   * nothing is kept.
   */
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

  /**
   * Reindex the pages whose documents the store lacks or holds at another
   * hash, through tools/src/rag/reindex.ts with the corpus's retrieval set;
   * true when it ran, false, with one line to `log`, when it was refused.
   */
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

  /**
   * The keyword fallback for `e`, with `store` as far as it was read: its
   * reason a LaneFailure's own, otherEmbedder for a VectorWidthError (the
   * store's vectors come from another embedder than the query's), other for
   * anything else; its message goes to `log` as one line.
   */
  #fallback(store: StoreInfo | null, e: unknown): Ranked {
    const failure = e instanceof LaneFailure ? e : new LaneFailure(e instanceof VectorWidthError ? FAILED.otherEmbedder : FAILED.other, messageOf(e));
    this.#log(`the hybrid lane failed: ${failure.message}`);
    return { lane: 'keyword', store, fallback: failedText(failure.reason), settings: null, pages: null };
  }

  /**
   * `pages` as the reranker ATLAS_RAG_RERANK names leaves them, and what it
   * did as the answer's settings line says it; the same pages and nothing to
   * say when it names none. A failure keeps the order: a find is not worth
   * losing over the step that would have improved it.
   */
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

  /**
   * The hybrid ranking of `q` over the pages `session` lists (its filters
   * applied): the keyword ranking kb.mjs `find` gives, every page it matches,
   * combined with the store's vector ranking by the default strategy of
   * hybrid.ts, the first `limit` pages kept. The query is embedded as written
   * and scored lower-cased. Without a store, or when the store or the
   * embedder fails, the reason, with no pages; a failure's own message goes
   * to `log` as one line. An aborted `signal` ends the embedding, which is
   * one such failure: nobody reads the answer that follows.
   */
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
        // Awaited below, once the store is read; a store that fails first leaves its failure unheard.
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
