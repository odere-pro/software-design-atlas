/**
 * The RAG sync: brings a vector store level with a built corpus,
 * site/dist/rag (rag.ts writes it, contract `kb-rag/1`), embedding only what
 * changed. Unregistered: a tool make runs, not a check gate, though it keeps
 * the gate contract (tools/src/lib/gate.ts).
 *
 *     node_modules/.bin/tsx tools/src/rag/sync.ts --store file:tmp/rag.json [--embed hash] [--rag site/dist/rag] [--batch 64] [--dry-run]
 *
 * `--embed` is `hash` (the default: offline, no server), `ollama:<model>` (a
 * local Ollama server, OLLAMA_HOST or localhost:11434) or
 * `openai-compatible:<model>` (an OpenAI-shaped /embeddings server at
 * ATLAS_EMBED_URL, Ollama's /v1 by default); embed.ts holds them.
 *
 * It reads docs.jsonl, the corpus fingerprint in rag.json and every
 * document's body, the markdown after the file's closing `---`: the bytes the
 * row's `sha256` hashes, and the bytes embedded, so the hash a store keeps
 * names exactly what its vector came from. A docs.jsonl line that is not
 * JSON, a rag.json with no fingerprint, and a body missing or not matching
 * its row are each a finding, and nothing is written: the tree is torn, and
 * `make rag` rebuilds it.
 *
 * Then it sorts the rows against the store's state: new (no id in the store),
 * changed (another hash), same, and gone (an id in the store with no row). A
 * store whose vectors came from another embedder, or from another build of
 * the same model (its recorded digest is not the live one's), is reset first
 * and every document it held counts as changed. New and changed are embedded in batches
 * and upserted batch by batch, then the gone are removed. Summary:
 *
 *     [rag-sync] +added ~changed -removed =unchanged in 12.3s (40.1 docs/s)
 *
 * the time the whole sync took, store reads and writes included, and the
 * documents embedded (added and changed) a second over it, each to one
 * decimal, so a slow embedder shows before the next full run is waited out.
 * A dry run embeds nothing and prints the counts alone.
 *
 * A batch that fails is a finding with the counts reached, exit 1; the batches
 * before it are stored, so a rerun embeds only the rest. `--dry-run` prints
 * the counts and writes nothing.
 *
 * With `pages`, the sync is scoped to those pages: a stored document of
 * another page is neither gone nor counted, so kb.mjs `reindex <id>` brings
 * one page level and leaves the rest as they were.
 *
 * The store's fingerprint says which corpus it is level with. A run with
 * anything to write sets it to null before its first write, and only a run
 * that finishes sets it to rag.json's fingerprint, so a store a failed batch
 * or a crash left part done never claims to be fresh.
 *
 * The program holds the store's lock (lock.ts) from opening the store to
 * closing it, the one a reindex takes, so a sync and a reindex never write one
 * store at once; a lock another holds is a finding, exit 1.
 */

import fs from 'node:fs';
import path from 'node:path';

import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { digestOf, embedderOf, otherDigest, type Embedder } from './embed.js';
import { lockStore, ReindexRefusal } from './lock.js';
import { DOCS_FILE, RAG_DIR, type RagRow } from './rag.js';
import { embedArgOf, headerFingerprint, messageOf, OFFLINE_EMBED, sha256Hex, storeArgOf, wholeOf } from './setup.js';
import { openStore, StoreError, storeFileOf, type RagStore, type StoredDoc } from './store.js';

/** How many documents one embedding call takes when `--batch` is not given. */
export const DEFAULT_BATCH = 64;

/** One document read from the tree: its row and its body. */
export interface TreeDoc {
  readonly row: RagRow;
  readonly body: string;
}

/** The tree read whole, or what is wrong with it. */
export interface Tree {
  readonly docs: readonly TreeDoc[];
  /** rag.json's `fingerprint`; null when the header is missing or names none, which is a problem too. */
  readonly fingerprint: string | null;
  readonly problems: readonly string[];
}

/** A document file's body: what follows the line that closes its frontmatter; null when it has none. */
export function bodyOf(text: string): string | null {
  if (!text.startsWith('---\n')) return null;
  const end = text.indexOf('\n---\n', 3);
  return end < 0 ? null : text.slice(end + '\n---\n'.length);
}

/** rag.json's fingerprint, or the problem that says the header is missing or names none. */
function fingerprintOf(ragDir: string): { fingerprint: string | null; problem: string | null } {
  try {
    return { fingerprint: headerFingerprint(ragDir).fingerprint, problem: null };
  } catch (e) {
    // headerFingerprint throws a UsageError alone, naming rag.json; here a bad header is a finding, not misuse.
    return { fingerprint: null, problem: messageOf(e) };
  }
}

/**
 * docs.jsonl's rows and each row's body, rag.json's fingerprint, and every
 * problem: a line that is not JSON (named by its line number), a header with
 * no fingerprint, a row whose path leaves `ragDir`, a row whose file is missing
 * or disagrees with it.
 */
export function readTree(ragDir: string): Tree {
  const docs: TreeDoc[] = [];
  const problems: string[] = [];
  const rows: RagRow[] = [];
  fs.readFileSync(path.join(ragDir, DOCS_FILE), 'utf8')
    .split('\n')
    .forEach((line, i) => {
      if (line === '') return;
      try {
        rows.push(JSON.parse(line) as RagRow);
      } catch {
        problems.push(`${DOCS_FILE}:${String(i + 1)}: the line is not JSON`);
      }
    });
  const { fingerprint, problem } = fingerprintOf(ragDir);
  if (problem !== null) problems.push(problem);
  for (const row of rows) {
    const file = path.resolve(ragDir, row.path);
    const rel = path.relative(ragDir, file);
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      problems.push(`${row.path}: the path of ${row.doc} leaves the corpus directory`);
      continue;
    }
    const body = fs.existsSync(file) ? bodyOf(fs.readFileSync(file, 'utf8')) : null;
    if (body === null) problems.push(`${row.path}: the file of ${row.doc} is missing or has no frontmatter`);
    else if (sha256Hex(body) !== row.sha256) problems.push(`${row.path}: the body does not hash to the sha256 docs.jsonl gives ${row.doc}`);
    else docs.push({ row, body });
  }
  return { docs, fingerprint, problems };
}

/** What a sync did or, in a dry run, would do. */
export interface Counts {
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
}

/** A sync's counts, and the failure that stopped it, null when it finished. */
export interface SyncResult {
  readonly counts: Counts;
  readonly failure: string | null;
}

/** What a sync takes: the documents, the store, the embedder, the batch size, whether to write, and the corpus fingerprint. */
export interface SyncOptions {
  readonly docs: readonly TreeDoc[];
  readonly store: RagStore;
  readonly embedder: Embedder;
  readonly batch: number;
  readonly dryRun: boolean;
  /** The fingerprint a finished run records in the store; null or left out records none. */
  readonly fingerprint?: string | null;
  /** The live model's digest (embed.ts `digestOf`), recorded by a finished run; null or left out keeps the store's. */
  readonly digest?: string | null;
  /** Only these pages' documents: a stored document of any other page is left alone. */
  readonly pages?: ReadonlySet<string>;
  /** Once aborted, the batch in flight fails and no other starts. */
  readonly signal?: AbortSignal | undefined;
  /** Told after each batch how many documents are embedded and stored, of how many. */
  readonly onProgress?: ((done: number, total: number) => void) | null | undefined;
}

/** The page a document id belongs to: the part before its first `/`. */
export const pageOfDoc = (id: string): string => id.split('/')[0] as string;

/** Bring `store` level with `docs`; see the file header for the order of the steps. */
export async function sync(o: SyncOptions): Promise<SyncResult> {
  const stored = await o.store.state();
  const sameModel = (await o.store.embedder()) === o.embedder.name && !otherDigest(await o.store.digest(), o.digest ?? null);
  const live = new Set(o.docs.map((d) => d.row.doc));
  const inScope = (id: string): boolean => o.pages === undefined || o.pages.has(pageOfDoc(id));
  const gone = [...stored.keys()].filter((id) => inScope(id) && !live.has(id));
  const todo: { doc: TreeDoc; isNew: boolean }[] = [];
  const counts: Counts = { added: 0, changed: 0, removed: 0, unchanged: 0 };
  for (const doc of o.docs) {
    const had = stored.get(doc.row.doc);
    if (had === undefined) todo.push({ doc, isNew: true });
    else if (had !== doc.row.sha256 || !sameModel) todo.push({ doc, isNew: false });
    else counts.unchanged += 1;
  }
  if (o.dryRun) {
    counts.added = todo.filter((t) => t.isNew).length;
    counts.changed = todo.length - counts.added;
    counts.removed = gone.length;
    return { counts, failure: null };
  }

  // Null before the first write, so a run that stops part way leaves a store that says it is not level.
  if ((todo.length > 0 || gone.length > 0) && (await o.store.fingerprint()) !== null) await o.store.setFingerprint(null);
  if (!sameModel) await o.store.reset(o.embedder.name);
  const batches = Math.ceil(todo.length / o.batch);
  for (let b = 0; b < batches; b += 1) {
    const slice = todo.slice(b * o.batch, (b + 1) * o.batch);
    try {
      o.signal?.throwIfAborted();
      const vectors = await o.embedder.embed(slice.map((t) => t.doc.body), 'document', o.signal);
      if (vectors.length !== slice.length) throw new Error(`${o.embedder.name} returned ${String(vectors.length)} vectors for ${String(slice.length)} texts`);
      await o.store.upsert(slice.map((t, i): StoredDoc => ({ row: t.doc.row, body: t.doc.body, vector: vectors[i] as number[] })));
    } catch (e) {
      return { counts, failure: `batch ${String(b + 1)} of ${String(batches)} failed: ${messageOf(e)}` };
    }
    for (const t of slice) counts[t.isNew ? 'added' : 'changed'] += 1;
    o.onProgress?.(counts.added + counts.changed, todo.length);
  }
  if (gone.length > 0) await o.store.remove(gone);
  counts.removed = gone.length;
  const fp = o.fingerprint ?? null;
  if ((await o.store.fingerprint()) !== fp) await o.store.setFingerprint(fp);
  if (o.digest !== undefined && o.digest !== null && (await o.store.digest()) !== o.digest) await o.store.setDigest(o.digest);
  return { counts, failure: null };
}

/** The counts as the summary line prints them. */
export const countsLine = (c: Counts): string => `+${String(c.added)} ~${String(c.changed)} -${String(c.removed)} =${String(c.unchanged)}`;

/** The timing clause of the summary line: ` in <s>s (<docs/s> docs/s)`, each to one decimal, 0 docs/s over no time. */
export function rateClause(embedded: number, ms: number): string {
  const seconds = ms / 1000;
  const rate = seconds > 0 ? embedded / seconds : 0;
  return ` in ${seconds.toFixed(1)}s (${rate.toFixed(1)} docs/s)`;
}

/** Take the store's lock, or report the lock another holds as a finding and answer null. */
function lockOrFinding(ctx: GateContext, file: string): (() => void) | null {
  try {
    return lockStore(file, ctx.root);
  } catch (e) {
    if (!(e instanceof ReindexRefusal)) throw e;
    ctx.failLine(e.message);
    return null;
  }
}

/** The rag-sync program, run through the gate contract. */
export const spec: GateSpec = {
  name: 'rag-sync',
  usage: 'usage: rag-sync --store file:<path>|sqlite:<path> [--embed hash|ollama:<model>|openai-compatible:<model>] [--rag site/dist/rag] [--batch 64] [--dry-run]',
  options: ['--rag', '--store', '--embed', '--batch'],
  flags: ['--dry-run'],
  async run(ctx: GateContext): Promise<string> {
    const storeArg = storeArgOf(ctx.options);
    const file = storeFileOf(storeArg, ctx.root);
    const embedder = embedderOf(embedArgOf(ctx.options, { fallback: OFFLINE_EMBED }));
    const batch = wholeOf('--batch', ctx.options.get('--batch'), DEFAULT_BATCH, 1);
    const ragDir = path.resolve(ctx.root, ctx.options.get('--rag') ?? path.join('site', 'dist', RAG_DIR));
    const docsFile = path.join(ragDir, DOCS_FILE);
    if (!fs.existsSync(docsFile)) throw new UsageError(`${path.relative(ctx.root, docsFile).split(path.sep).join('/')} does not exist; build the corpus with make rag`);

    const tree = readTree(ragDir);
    for (const p of tree.problems) ctx.failLine(`${p}; rebuild the corpus with make rag`);
    if (ctx.findings > 0) return '';

    const release = lockOrFinding(ctx, file);
    if (release === null) return '';
    const dryRun = ctx.flags.has('--dry-run');
    const started = performance.now();
    const store = openStore(storeArg, ctx.root);
    let result: SyncResult;
    try {
      const digest = await digestOf(embedder);
      result = await sync({ docs: tree.docs, store, embedder, batch, dryRun, fingerprint: tree.fingerprint, digest });
    } catch (e) {
      if (!(e instanceof StoreError)) throw e;
      ctx.failLine(e.message);
      return '';
    } finally {
      await store.close();
      release();
    }
    if (result.failure !== null) {
      ctx.failLine(`${result.failure}; so far ${countsLine(result.counts)}; rerun to finish`);
      return '';
    }
    const { added, changed } = result.counts;
    return `[rag-sync] ${countsLine(result.counts)}${dryRun ? ' (dry run, nothing written)' : rateClause(added + changed, performance.now() - started)}`;
  },
};

main(spec, import.meta.url);
