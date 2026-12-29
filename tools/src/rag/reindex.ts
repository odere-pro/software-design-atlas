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

export const NO_STORE = 'reindex needs a vector store: set ATLAS_RAG_STORE, as in sqlite:tmp/rag.sqlite, or pass --store';

export interface ReindexOptions {
  readonly root: string;
  readonly store: string | null;
  readonly embed?: string | null;
  readonly env: Env;
  readonly ids?: readonly string[] | null;
  readonly dry?: boolean;
  readonly dist?: string;
  readonly set?: RagSet;
  readonly log?: (line: string) => void;
  readonly now?: () => number;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((done: number, total: number) => void) | null | undefined;
}

export interface ReindexAnswer {
  readonly fingerprint: string;
  readonly store: string;
  readonly embedder: string;
  readonly added: number;
  readonly changed: number;
  readonly removed: number;
  readonly unchanged: number;
  readonly seconds: number;
  readonly fresh: boolean;
}

export function answerLine(a: ReindexAnswer, dry: boolean): string {
  const state = a.fresh ? 'fresh' : 'not level with the whole corpus';
  return `[reindex] ${countsLine(a)}${dry ? ' (dry run, nothing written)' : ''} in ${a.seconds.toFixed(1)}s; ${a.store} (${a.embedder}), ${state}`;
}

interface Cut {
  readonly set: RagSet;
  readonly docs: readonly TreeDoc[];
}

interface Model {
  readonly name: string;
  readonly embedder: Embedder;
  readonly digest: string | null;
}

function storeFileFor(storeArg: string, root: string): string {
  try {
    return storeFileOf(storeArg, root);
  } catch (e) {
    throw new ReindexRefusal(messageOf(e));
  }
}

function setOf(root: string): RagSet {
  const read = readRag(root);
  const finding = read.findings[0];
  if (finding !== undefined) throw new ReindexRefusal(`${finding.file}: ${finding.what}`);
  if (read.rag === null) throw new ReindexRefusal(`the tree holds no knowledge base: no content model at ${DATA.model}`);
  return read.rag;
}

function cutOf(o: ReindexOptions): Cut {
  const set = o.set ?? setOf(o.root);
  return { set, docs: set.rows.map((row, i) => ({ row, body: (set.docs[i] as { body: string }).body })) };
}

function scopeOf(asked: readonly string[] | null | undefined, set: RagSet, state: ReadonlyMap<string, string>): ReadonlySet<string> | null {
  if ((asked ?? []).length === 0) return null;
  const ids = new Set(asked);
  const known = new Set(set.rows.map((r) => r.page));
  const held = new Set([...state.keys()].map(pageOfDoc));
  const unknown = [...ids].find((id) => !known.has(id) && !held.has(id));
  if (unknown !== undefined) throw new ReindexRefusal(`unknown id: ${unknown}`);
  return ids;
}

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
    throw new ReindexRefusal(messageOf(e));
  }
  const digest = await digestOf(embedder);
  const built = await checkRecorded(store, embedder, { live: digest });
  if (!built.ok && built.kind === 'digest') {
    throw new ReindexRefusal(`${storeArg} records another build of ${name} than the one its server runs: ${failedText(FAILED.otherEmbedder)}; make rag-sync re-embeds a whole store`);
  }
  return { name, embedder, digest };
}

function levelOutside(ids: ReadonlySet<string>, docs: readonly TreeDoc[], state: ReadonlyMap<string, string>): boolean {
  const rowIds = new Set(docs.map((d) => d.row.doc));
  return docs.every((d) => ids.has(d.row.page) || state.get(d.row.doc) === d.row.sha256) && [...state.keys()].every((id) => ids.has(pageOfDoc(id)) || rowIds.has(id));
}

async function syncOf(o: ReindexOptions, store: RagStore, cut: Cut, state: ReadonlyMap<string, string>, ids: ReadonlySet<string> | null, model: Model): Promise<Counts> {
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

export async function reindex(o: ReindexOptions): Promise<ReindexAnswer> {
  const started = performance.now();
  const storeArg = o.store ?? '';
  if (storeArg === '') throw new ReindexRefusal(NO_STORE);
  const release = lockStore(storeFileFor(storeArg, o.root), o.root, o.now);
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
