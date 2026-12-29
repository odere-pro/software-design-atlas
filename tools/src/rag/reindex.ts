/**
 * Reindex on demand: bring the operator's vector store level with docs/ as it
 * stands, in-process, so a person or an agent who changed a page brings the
 * hybrid lane up to date from the surface they wrote from. kb.mjs `reindex`,
 * the MCP tool `atlas_reindex` and `POST /tools/atlas_reindex` all run this.
 *
 * In order: take the store's lock; cut the retrieval corpus again from docs/
 * (site-rag.ts `readRag`, or the set the caller already holds); write it to
 * `<dist>/rag` (`writeRag`): whole, or with `ids` only those pages' document
 * files, while docs.jsonl and rag.json always come from the whole set, since
 * rag.json's fingerprint covers every page; then `sync` into the store with the embedder it records. With
 * `ids`, only those pages' documents are synced, their removals included, and
 * every other page's stored documents are left as they were. `dry` counts
 * what would change and writes nothing, neither the corpus nor the store.
 *
 * The store stays the store's: a call never changes its embedder. An asked
 * embedder that is not the one the store records, or a live model whose
 * digest is not the one the store records, is refused, since embedding a few
 * pages with another model would mix two vector spaces in one store; `make
 * rag-sync` re-embeds a whole store. The fingerprint a scoped sync records is
 * the corpus's only when every page outside the scope was already level, so a
 * store never claims a freshness it lacks.
 *
 * One reindex runs at a time per store, through the lock file beside it that
 * lock.ts takes and `rag-sync` shares: a lock whose pid is dead, or older than
 * LOCK_STALE_MS, is taken over, since its holder died without letting go.
 *
 * Every refusal is a ReindexRefusal, a KbError, so kb.mjs exits 1 with its
 * message, MCP answers it as `isError` and HTTP as 422 (409 for the lock):
 * no store configured, the lock held, a page the corpus cannot cut (the
 * corpus's own finding), an id that names no page, another embedder, and an
 * embedder that fails (the hybrid lane's fixed reasons, never the error's own
 * words, which reach `log` alone).
 *
 * usage: await reindex({ root, store: 'sqlite:tmp/rag.sqlite', env: process.env, ids: ['circuit-breaker'] })
 */

import path from 'node:path';

import { DATA } from '../kb/corpus.js';
import { readRag, writeRag } from '../site/site-rag.js';

import { DEFAULT_EMBED, digestOf, embedderOf, type Embedder, type Env } from './embed.js';
import { embedFailure, FAILED, failedText } from './failure.js';
import { lockStore, ReindexRefusal } from './lock.js';
import type { RagSet } from './rag.js';
import { checkRecorded, messageOf } from './setup.js';
import { openStore, StoreError, storeFileOf, type RagStore } from './store.js';
import { countsLine, DEFAULT_BATCH, pageOfDoc, sync, type Counts, type TreeDoc } from './sync.js';

export { isLockHeld, LOCK_HELD, LOCK_STALE_MS, ReindexRefusal, takeLock } from './lock.js';

/** The refusal when neither the call nor the environment names a store. */
export const NO_STORE = 'reindex needs a vector store: set ATLAS_RAG_STORE, as in sqlite:tmp/rag.sqlite, or pass --store';

/** What a reindex takes. */
export interface ReindexOptions {
  /** The tree whose docs/ is cut. */
  readonly root: string;
  /** The store, `sqlite:<path>` or `file:<path>`, relative to the root; null or empty is refused. */
  readonly store: string | null;
  /** The embedder asked for; the one the store records when null or left out, DEFAULT_EMBED for a store never written. */
  readonly embed?: string | null;
  /** The environment the embedder reads its host and key from. */
  readonly env: Env;
  /** Only these pages; every page when null, left out or empty. */
  readonly ids?: readonly string[] | null;
  /** Count, and write nothing. */
  readonly dry?: boolean;
  /** Where the corpus is written, as `<dist>/rag`; `<root>/site/dist` when left out. */
  readonly dist?: string;
  /** The corpus's retrieval set when the caller already cut it from the same docs/. */
  readonly set?: RagSet;
  /** Takes one line of detail the answer leaves out: an embedder's own error. */
  readonly log?: (line: string) => void;
  /** The clock a lock's age is read against; Date.now when left out. */
  readonly now?: () => number;
  /** Ends the run at the batch in flight once aborted, as a batch that failed: what is written stays and the store says it is not level. */
  readonly signal?: AbortSignal | undefined;
  /** Told after each batch how many documents are embedded and stored, of how many. */
  readonly onProgress?: ((done: number, total: number) => void) | null | undefined;
}

/** What a reindex answers: the corpus, the store and embedder, the sync's counts, its time, and whether the store is now level. */
export interface ReindexAnswer {
  readonly fingerprint: string;
  readonly store: string;
  readonly embedder: string;
  readonly added: number;
  readonly changed: number;
  readonly removed: number;
  readonly unchanged: number;
  /** The whole call, cut and write included, to one decimal. */
  readonly seconds: number;
  /** Whether the store's fingerprint is the corpus's once the call is done; for a dry run, whether it already is. */
  readonly fresh: boolean;
}

/** The answer as kb.mjs prints it in text: the counts as rag-sync prints them, the time and the store's state. */
export function answerLine(a: ReindexAnswer, dry: boolean): string {
  const state = a.fresh ? 'fresh' : 'not level with the whole corpus';
  return `[reindex] ${countsLine(a)}${dry ? ' (dry run, nothing written)' : ''} in ${a.seconds.toFixed(1)}s; ${a.store} (${a.embedder}), ${state}`;
}

/** The corpus a reindex syncs from: its retrieval set and every document with its body. */
interface Cut {
  readonly set: RagSet;
  readonly docs: readonly TreeDoc[];
}

/** The embedder a reindex embeds with: its name, the embedder, and its live model digest. */
interface Model {
  readonly name: string;
  readonly embedder: Embedder;
  readonly digest: string | null;
}

/** The absolute file a store value names, or the refusal that says why it names none. */
function storeFileFor(storeArg: string, root: string): string {
  try {
    return storeFileOf(storeArg, root);
  } catch (e) {
    // storeFileOf throws a UsageError alone, for a value with no known scheme or no path.
    throw new ReindexRefusal(messageOf(e));
  }
}

/** The retrieval set of `root`, or the refusal naming the page that cannot be cut. */
function setOf(root: string): RagSet {
  const read = readRag(root);
  const finding = read.findings[0];
  if (finding !== undefined) throw new ReindexRefusal(`${finding.file}: ${finding.what}`);
  if (read.rag === null) throw new ReindexRefusal(`the tree holds no knowledge base: no content model at ${DATA.model}`);
  return read.rag;
}

/** Cut the corpus: the caller's set, else the one docs/ gives, and every document with its body. */
function cutOf(o: ReindexOptions): Cut {
  const set = o.set ?? setOf(o.root);
  return { set, docs: set.rows.map((row, i) => ({ row, body: (set.docs[i] as { body: string }).body })) };
}

/** Scope the ids: null for every page, else the set of them, each a page the corpus or the store knows. */
function scopeOf(asked: readonly string[] | null | undefined, set: RagSet, state: ReadonlyMap<string, string>): ReadonlySet<string> | null {
  if ((asked ?? []).length === 0) return null;
  const ids = new Set(asked);
  const known = new Set(set.rows.map((r) => r.page));
  const held = new Set([...state.keys()].map(pageOfDoc));
  const unknown = [...ids].find((id) => !known.has(id) && !held.has(id));
  if (unknown !== undefined) throw new ReindexRefusal(`unknown id: ${unknown}`);
  return ids;
}

/**
 * The embedder for the store: the one asked for, else the one the store
 * records, else DEFAULT_EMBED. Another name than the store records, or the
 * same name at another model digest, is refused.
 */
async function modelFor(store: RagStore, storeArg: string, o: ReindexOptions): Promise<Model> {
  const named = await checkRecorded(store, o.embed ?? null);
  if (!named.ok && named.kind === 'embedder') {
    throw new ReindexRefusal(`${storeArg} records ${named.recorded}, not ${named.live}: ${failedText(FAILED.otherEmbedder)}; make rag-sync re-embeds a whole store`);
  }
  const name = named.ok ? named.recorded : (named.live ?? DEFAULT_EMBED);
  let embedder: Embedder;
  try {
    embedder = embedderOf(name, o.env);
  } catch (e) {
    // embedderOf throws a UsageError alone, for a name with no known scheme or no model.
    throw new ReindexRefusal(messageOf(e));
  }
  const digest = await digestOf(embedder);
  const built = await checkRecorded(store, embedder, { live: digest });
  if (!built.ok && built.kind === 'digest') {
    throw new ReindexRefusal(`${storeArg} records another build of ${name} than the one its server runs: ${failedText(FAILED.otherEmbedder)}; make rag-sync re-embeds a whole store`);
  }
  return { name, embedder, digest };
}

/** Whether the store holds every page outside `ids` level with the corpus, and nothing the corpus lacks. */
function levelOutside(ids: ReadonlySet<string>, docs: readonly TreeDoc[], state: ReadonlyMap<string, string>): boolean {
  const rowIds = new Set(docs.map((d) => d.row.doc));
  return docs.every((d) => ids.has(d.row.page) || state.get(d.row.doc) === d.row.sha256) && [...state.keys()].every((id) => ids.has(pageOfDoc(id)) || rowIds.has(id));
}

/** Write the corpus and sync the scoped documents into the store; a failed batch is the refusal, its own words to `log`. */
async function syncOf(o: ReindexOptions, store: RagStore, cut: Cut, state: ReadonlyMap<string, string>, ids: ReadonlySet<string> | null, model: Model): Promise<Counts> {
  // A scoped sync records the corpus's fingerprint only when every page outside the scope is already level.
  const level = ids === null || levelOutside(ids, cut.docs, state);
  if (o.dry !== true) writeRag(o.dist ?? path.join(o.root, 'site', 'dist'), cut.set, ids === null ? undefined : { ids });
  const result = await sync({
    docs: ids === null ? cut.docs : cut.docs.filter((d) => ids.has(d.row.page)),
    store,
    embedder: model.embedder,
    batch: DEFAULT_BATCH,
    dryRun: o.dry === true,
    fingerprint: level ? cut.set.header.fingerprint : null,
    digest: model.digest,
    signal: o.signal,
    onProgress: o.onProgress,
    ...(ids === null ? {} : { pages: ids }),
  });
  if (result.failure !== null) {
    o.log?.(`reindex: ${result.failure}`);
    throw new ReindexRefusal(`reindex stopped: ${failedText(embedFailure(result.failure))}; so far ${countsLine(result.counts)}; rerun to finish`);
  }
  return result.counts;
}

/** Bring the store level with docs/, as the file header says; a refusal is a ReindexRefusal. */
export async function reindex(o: ReindexOptions): Promise<ReindexAnswer> {
  const started = performance.now();
  const storeArg = o.store ?? '';
  if (storeArg === '') throw new ReindexRefusal(NO_STORE);
  const release = lockStore(storeFileFor(storeArg, o.root), o.root, o.now);
  // The store opens inside the try: a store that cannot be opened must let the
  // lock go too, or every reindex is refused until the lock goes stale.
  let store: RagStore | null = null;
  try {
    store = openStore(storeArg, o.root);
    const cut = cutOf(o);
    const state = await store.state();
    const ids = scopeOf(o.ids, cut.set, state);
    const model = await modelFor(store, storeArg, o);
    const counts = await syncOf(o, store, cut, state, ids, model);
    const fingerprint = cut.set.header.fingerprint;
    const fresh = (await store.fingerprint()) === fingerprint;
    return { fingerprint, store: storeArg, embedder: model.name, ...counts, seconds: Math.round((performance.now() - started) / 100) / 10, fresh };
  } catch (e) {
    if (e instanceof StoreError) throw new ReindexRefusal(e.message);
    throw e;
  } finally {
    await store?.close();
    release();
  }
}
