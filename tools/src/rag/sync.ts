import fs from 'node:fs';
import path from 'node:path';

import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { digestOf, embedderOf, otherDigest, type Embedder } from './embed.js';
import { lockStore, ReindexRefusal } from './lock.js';
import { DOCS_FILE, RAG_DIR, type RagRow } from './rag.js';
import { embedArgOf, headerFingerprint, messageOf, OFFLINE_EMBED, sha256Hex, storeArgOf, wholeOf } from './setup.js';
import { openStore, StoreError, storeFileOf, type RagStore, type StoredDoc } from './store.js';

export const DEFAULT_BATCH = 64;

export interface TreeDoc {
  readonly row: RagRow;
  readonly body: string;
}

export interface Tree {
  readonly docs: readonly TreeDoc[];
  readonly fingerprint: string | null;
  readonly problems: readonly string[];
}

export function bodyOf(text: string): string | null {
  if (!text.startsWith('---\n')) return null;
  const end = text.indexOf('\n---\n', 3);
  return end < 0 ? null : text.slice(end + '\n---\n'.length);
}

function fingerprintOf(ragDir: string): { fingerprint: string | null; problem: string | null } {
  try {
    return { fingerprint: headerFingerprint(ragDir).fingerprint, problem: null };
  } catch (e) {
    return { fingerprint: null, problem: messageOf(e) };
  }
}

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

export interface Counts {
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
}

export interface SyncResult {
  readonly counts: Counts;
  readonly failure: string | null;
}

export interface SyncOptions {
  readonly docs: readonly TreeDoc[];
  readonly store: RagStore;
  readonly embedder: Embedder;
  readonly batch: number;
  readonly dryRun: boolean;
  readonly fingerprint?: string | null;
  readonly digest?: string | null;
  readonly pages?: ReadonlySet<string>;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((done: number, total: number) => void) | null | undefined;
}

export const pageOfDoc = (id: string): string => id.split('/')[0] as string;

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

  if ((todo.length > 0 || gone.length > 0) && (await o.store.fingerprint()) !== null) await o.store.setFingerprint(null);
  if (!sameModel) {
    await o.store.reset(o.embedder.name);
    if (o.digest !== undefined && o.digest !== null) await o.store.setDigest(o.digest);
  }
  const batches = Math.ceil(todo.length / o.batch);
  for (let b = 0; b < batches; b += 1) {
    const slice = todo.slice(b * o.batch, (b + 1) * o.batch);
    try {
      o.signal?.throwIfAborted();
      const vectors = await o.embedder.embed(slice.map((t) => t.doc.body), 'document', o.signal);
      if (vectors.length !== slice.length) throw new Error(`${o.embedder.name} returned ${String(vectors.length)} vectors for ${String(slice.length)} texts`);
      await o.store.upsert(slice.map((t, i): StoredDoc => ({ row: t.doc.row, body: t.doc.body, vector: vectors[i] as number[] })), { more: b + 1 < batches });
    } catch (e) {
      await o.store.flush();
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

export const countsLine = (c: Counts): string => `+${String(c.added)} ~${String(c.changed)} -${String(c.removed)} =${String(c.unchanged)}`;

export function rateClause(embedded: number, ms: number): string {
  const seconds = ms / 1000;
  const rate = seconds > 0 ? embedded / seconds : 0;
  return ` in ${seconds.toFixed(1)}s (${rate.toFixed(1)} docs/s)`;
}

function lockOrFinding(ctx: GateContext, file: string): (() => void) | null {
  try {
    return lockStore(file, ctx.root);
  } catch (e) {
    if (!(e instanceof ReindexRefusal)) throw e;
    ctx.failLine(e.message);
    return null;
  }
}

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
