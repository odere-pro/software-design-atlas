/**
 * Where the RAG sync keeps its vectors: the `RagStore` interface, the `file`
 * and `sqlite` adapters and the factory that reads a `--store` value.
 *
 * A store holds, per document id, the vector, the docs.jsonl row it was
 * embedded from (whose `sha256` says which body that was) and, for the whole
 * store, the name of the embedder that made every vector and the fingerprint
 * of the corpus it was last brought level with (rag.json's `fingerprint`),
 * null while a sync is part done, and the digest of the model's weights when
 * its server reports one (an Ollama model's), so a model pulled again under
 * the same name reads as another embedder. The sync reads the state, embeds what is
 * new or changed, and upserts and removes; the eval and the MCP server read
 * the vectors and rows back, and the server compares the fingerprint with
 * the corpus's to say whether the store is fresh. A store never decides what
 * is stale: the sync compares hashes.
 *
 *   fileStore  `file:<path>`: one JSON file, `{ embedder, fingerprint,
 *              digest, docs: { [id]: { sha256, row, vector } } }` (a file
 *              with no `fingerprint` or `digest` key reads as null), rewritten whole through a
 *              temporary file and a rename at each write, so a crash leaves
 *              the last complete write. It keeps no body: the row and the
 *              vector are what a reader of the store needs, and the body is in
 *              site/dist/rag. Fine for the corpus's few thousand documents; a
 *              hosted vector database is another adapter behind the same
 *              interface.
 *   sqliteStore  `sqlite:<path>`: one SQLite database through node:sqlite, a
 *              `meta` table holding the embedder's name, the fingerprint
 *              and the digest, each a row, and a `docs` table
 *              of id, sha256, the row as JSON and the vector as a
 *              Float32Array's bytes. Each write is one transaction, and the
 *              journal is WAL with `synchronous = NORMAL`, so a crash loses at
 *              most the last transaction and never corrupts the file. It keeps
 *              no body either. `vectors()` reads every document: the eval's
 *              brute-force cosine over 6-10k vectors takes milliseconds, so
 *              no vector index is needed at this size.
 *   openStore  a `--store` value as a store, relative paths from the repo
 *              root; a value with no known scheme is a UsageError.
 *   storeFileOf  the file a `--store` value names, for a reader that stats it.
 *
 * A store file that is not this shape is a StoreError, never overwritten. Its
 * message names the store by its label, the `--store` value as given (such
 * as `sqlite:tmp/rag.sqlite`) when openStore opened it, and never by the
 * absolute path: a message can reach a client of the MCP server, which has
 * no business learning where the tree sits on disk.
 * A stored row is checked as it is read: every field the pipeline relies on
 * has its type, and `path` is relative with no `..` segment and no NUL byte,
 * so a store file from elsewhere (a published release asset, say) cannot
 * smuggle a path out of the tree. A bad row is a StoreError naming the store
 * and the row's id, never the row's text.
 * Every adapter opens lazily and reads nothing until called; `close()`
 * releases what it holds, and a later call opens it again.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

import { isObject } from '../lib/data-json.js';
import { UsageError } from '../lib/gate.js';
import type { RagRow } from './rag.js';

/** One document as the sync hands it to a store. */
export interface StoredDoc {
  readonly row: RagRow;
  /**
   * The markdown the vector was embedded from; `row.sha256` hashes it. No
   * adapter persists it: the row's hash is what a store keeps of the body.
   */
  readonly body: string;
  readonly vector: number[];
}

/** One document as a store hands it back. */
export interface StoredVector {
  readonly id: string;
  readonly row: RagRow;
  /**
   * The vector as stored: a Float32Array from the sqlite adapter, float64
   * numbers from the file adapter. Index it and read `length`; it is not an
   * Array (no `.map`, and no spread without `Array.from`).
   */
  readonly vector: ArrayLike<number>;
  /** The Euclidean length of `vector`, computed once as `vectors()` reads it; a ranking divides by it instead of recomputing. */
  readonly norm?: number;
}

/** A vector store the sync writes and the eval reads. */
export interface RagStore {
  /** The embedder every vector came from; null for a store never written. */
  embedder(): Promise<string | null>;
  /** Drop every document and the fingerprint, and record a new embedder: what a change of model needs. */
  reset(embedder: string): Promise<void>;
  /** The corpus fingerprint the store was last brought level with; null for a store never finished or part done. */
  fingerprint(): Promise<string | null>;
  /** Record the corpus fingerprint, or null to say the store is part done. */
  setFingerprint(fp: string | null): Promise<void>;
  /** The digest of the model every vector came from, as its server reported it; null when none was recorded. */
  digest(): Promise<string | null>;
  /** Record the model's digest; null drops it. */
  setDigest(digest: string | null): Promise<void>;
  /** Document id → the `sha256` of the body its vector was embedded from. */
  state(): Promise<Map<string, string>>;
  upsert(docs: readonly StoredDoc[]): Promise<void>;
  /** Remove these ids; an id the store lacks is no error. */
  remove(ids: readonly string[]): Promise<void>;
  /** Every document, in id order. */
  vectors(): Promise<StoredVector[]>;
  /** Release the store's handle; a call after it opens the store again. */
  close(): Promise<void>;
}

/** A store's content that cannot be read as a store. */
export class StoreError extends Error {}

/** The file adapter's content. */
interface StoreFile {
  embedder: string | null;
  fingerprint: string | null;
  digest?: string;
  docs: Record<string, { sha256: string; row: RagRow; vector: number[] }>;
}

const isString = (v: unknown): v is string => typeof v === 'string';
const nullOrString = (v: unknown): boolean => v === null || isString(v);
const STRING_FIELDS = ['doc', 'path', 'page', 'title', 'kind', 'band', 'group', 'sha256', 'page_sha256'] as const;
const NULLABLE_FIELDS = ['block', 'part', 'element'] as const;

/** Why a stored `path` cannot be a page path, or null when it can: relative, no `..` segment, no NUL. */
function pathFault(p: string): string | null {
  if (p.includes('\0')) return 'path holds a NUL byte';
  if (p === '' || path.posix.isAbsolute(p) || path.win32.isAbsolute(p)) return 'path is not relative';
  if (p.split(/[\\/]/).includes('..')) return 'path has a .. segment';
  return null;
}

/** The first thing wrong with a stored row as a short phrase naming the field; null when it is sound. */
function rowFault(v: unknown): string | null {
  if (!isObject(v)) return 'it is not an object';
  for (const k of STRING_FIELDS) if (!isString(v[k])) return `${k} is not a string`;
  for (const k of NULLABLE_FIELDS) if (!nullOrString(v[k])) return `${k} is not a string or null`;
  if (v['fact'] !== null && v['fact'] !== 'polarity' && v['fact'] !== 'requirement') return 'fact is not polarity, requirement or null';
  if (!Array.isArray(v['tags']) || !v['tags'].every(isString)) return 'tags is not a list of strings';
  if (typeof v['tokens'] !== 'number' || !Number.isFinite(v['tokens'])) return 'tokens is not a number';
  return pathFault(v['path'] as string);
}

/** `value` as a RagRow, or a StoreError naming the store `label`, the row's `id` and the field at fault. */
function checkRow(value: unknown, label: string, id: string): RagRow {
  const fault = rowFault(value);
  if (fault !== null) throw new StoreError(`${label} holds a bad row for ${JSON.stringify(id)}: ${fault}`);
  return value as RagRow;
}

/** A row stored as JSON text, parsed and checked as checkRow checks it. */
function rowOf(json: string, label: string, id: string): RagRow {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new StoreError(`${label} holds a bad row for ${JSON.stringify(id)}: it is not JSON`);
  }
  return checkRow(value, label, id);
}

/** The Euclidean length of a vector. */
function normOf(vector: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const x = vector[i] as number;
    sum += x * x;
  }
  return Math.sqrt(sum);
}

/** The file's content, or an empty store when there is no file; `label` names it in a StoreError. */
function load(file: string, label: string): StoreFile {
  if (!fs.existsSync(file)) return { embedder: null, fingerprint: null, docs: {} };
  // A file that cannot be read at all is no finding about its content: that error propagates.
  const text = fs.readFileSync(file, 'utf8');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new StoreError(`${label} is not JSON`);
  }
  if (!isObject(data) || !nullOrString(data['embedder']) || !isObject(data['docs'])) {
    throw new StoreError(`${label} is not a RAG store: it needs { embedder, docs }`);
  }
  const fp = data['fingerprint'] ?? null;
  if (!nullOrString(fp)) throw new StoreError(`${label} is not a RAG store: its fingerprint is not a string or null`);
  const digest = data['digest'] ?? null;
  if (!nullOrString(digest)) throw new StoreError(`${label} is not a RAG store: its digest is not a string or null`);
  const docs = data['docs'];
  for (const [id, d] of Object.entries(docs)) {
    if (!isObject(d) || !isString(d['sha256']) || !Array.isArray(d['vector']) || !d['vector'].every((x) => typeof x === 'number')) {
      throw new StoreError(`${label} is not a RAG store: the entry for ${JSON.stringify(id)} needs { sha256, row, vector }`);
    }
    checkRow(d['row'], label, id);
  }
  return {
    embedder: data['embedder'] as string | null,
    fingerprint: fp as string | null,
    ...(digest === null ? {} : { digest: digest as string }),
    docs: docs as StoreFile['docs'],
  };
}

/**
 * The `file` adapter over one JSON file, read once and written whole at each
 * change; `label` names it in a StoreError.
 *
 * Every write reaches the disk before its call resolves, never buffered: the
 * sync sets the fingerprint to null before it upserts, and that order must
 * hold for a crash mid-sync to leave a store that says it is part done. For
 * the same reason `close()` is a no-op: the file is closed after every read
 * and write, so there is nothing to flush or release.
 */
export function fileStore(file: string, label: string = file): RagStore {
  let cache: StoreFile | null = null;
  const data = (): StoreFile => (cache ??= load(file, label));
  const save = (): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${String(process.pid)}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data())}\n`);
    fs.renameSync(tmp, file);
  };
  // Async throughout, so a store file that cannot be read rejects the call rather than throwing from it.
  return {
    embedder: async () => data().embedder,
    async reset(embedder) {
      cache = { embedder, fingerprint: null, docs: {} };
      save();
    },
    fingerprint: async () => data().fingerprint,
    async setFingerprint(fp) {
      data().fingerprint = fp;
      save();
    },
    digest: async () => data().digest ?? null,
    async setDigest(digest) {
      const d = data();
      if (digest === null) delete d.digest;
      else d.digest = digest;
      save();
    },
    state: async () => new Map(Object.entries(data().docs).map(([id, d]) => [id, d.sha256])),
    async upsert(docs) {
      const { docs: all } = data();
      for (const d of docs) all[d.row.doc] = { sha256: d.row.sha256, row: d.row, vector: d.vector };
      save();
    },
    async remove(ids) {
      const { docs: all } = data();
      for (const id of ids) delete all[id];
      save();
    },
    vectors: async () =>
      Object.entries(data().docs)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([id, d]) => ({ id, row: d.row, vector: d.vector, norm: normOf(d.vector) })),
    // Nothing stays open between calls, so there is nothing to release.
    close: async () => undefined,
  };
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS docs (
    id TEXT PRIMARY KEY,
    sha256 TEXT NOT NULL,
    row TEXT NOT NULL,
    vector BLOB NOT NULL,
    dim INTEGER NOT NULL
  );`;

/**
 * A vector as the bytes of a Float32Array. The byte order is the platform's,
 * little-endian on every machine Node ships for, so a file moves between them.
 */
const toBlob = (vector: readonly number[]): Uint8Array => new Uint8Array(Float32Array.from(vector).buffer);

/**
 * The vector a blob holds: a Float32Array over the blob's own bytes, since a
 * large store is hundreds of megabytes and a second copy of each vector costs
 * more than ranking it. A blob whose bytes do not start on a multiple of four
 * cannot be read in place and is copied whole.
 */
export function vectorOfBlob(blob: Uint8Array, dim: number): Float32Array {
  const aligned = blob.byteOffset % Float32Array.BYTES_PER_ELEMENT === 0 ? blob : new Uint8Array(blob);
  return new Float32Array(aligned.buffer, aligned.byteOffset, dim);
}

/** The `sqlite` adapter over one database file, opened at the first call that needs it; `label` names it in a StoreError. */
export function sqliteStore(file: string, label: string = file): RagStore {
  let db: DatabaseSync | null = null;
  const open = (): DatabaseSync => {
    if (db !== null) return db;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let opened: DatabaseSync | null = null;
    try {
      opened = new DatabaseSync(file);
      opened.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
      opened.exec(SCHEMA);
    } catch (e) {
      opened?.close();
      // node:sqlite throws only Error objects.
      throw new StoreError(`${label} cannot be opened as a SQLite RAG store: ${(e as Error).message}`);
    }
    db = opened;
    return db;
  };
  // Statements are prepared once per open database and dropped with it.
  let prepared = new Map<string, StatementSync>();
  const prep = (d: DatabaseSync, sql: string): StatementSync => {
    let st = prepared.get(sql);
    if (st === undefined) {
      st = d.prepare(sql);
      prepared.set(sql, st);
    }
    return st;
  };
  // A read of a database that does not exist answers empty and creates nothing, as the file adapter does.
  const reader = (): DatabaseSync | null => (db === null && !fs.existsSync(file) ? null : open());
  const transaction = (work: (d: DatabaseSync) => void): void => {
    const d = open();
    d.exec('BEGIN IMMEDIATE');
    try {
      work(d);
      d.exec('COMMIT');
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
  };
  // The three meta keys are 'embedder', 'fingerprint' and 'digest'; a null value deletes its key.
  const metaGet = (key: string): string | null => {
    const d = reader();
    const got = d === null ? undefined : prep(d, 'SELECT value FROM meta WHERE key = ?').get(key);
    return got === undefined ? null : (got['value'] as string);
  };
  const metaSet = (d: DatabaseSync, key: string, value: string | null): void => {
    if (value === null) prep(d, 'DELETE FROM meta WHERE key = ?').run(key);
    else prep(d, 'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);
  };
  return {
    embedder: async () => metaGet('embedder'),
    async reset(embedder) {
      transaction((d) => {
        d.exec('DELETE FROM docs');
        metaSet(d, 'fingerprint', null);
        metaSet(d, 'digest', null);
        metaSet(d, 'embedder', embedder);
      });
    },
    fingerprint: async () => metaGet('fingerprint'),
    async setFingerprint(fp) {
      transaction((d) => metaSet(d, 'fingerprint', fp));
    },
    digest: async () => metaGet('digest'),
    async setDigest(digest) {
      transaction((d) => metaSet(d, 'digest', digest));
    },
    async state() {
      const d = reader();
      const rows = d === null ? [] : prep(d, 'SELECT id, sha256 FROM docs').all();
      return new Map(rows.map((r) => [r['id'] as string, r['sha256'] as string]));
    },
    async upsert(docs) {
      transaction((d) => {
        const put = prep(d, 'INSERT OR REPLACE INTO docs (id, sha256, row, vector, dim) VALUES (?, ?, ?, ?, ?)');
        for (const doc of docs) put.run(doc.row.doc, doc.row.sha256, JSON.stringify(doc.row), toBlob(doc.vector), doc.vector.length);
      });
    },
    async remove(ids) {
      transaction((d) => {
        const drop = prep(d, 'DELETE FROM docs WHERE id = ?');
        for (const id of ids) drop.run(id);
      });
    },
    async vectors() {
      const d = reader();
      const rows = d === null ? [] : prep(d, 'SELECT id, row, vector, dim FROM docs ORDER BY id').all();
      return rows.map((r) => {
        const id = r['id'] as string;
        const blob = r['vector'] as Uint8Array;
        const dim = r['dim'] as number;
        if (blob.byteLength !== dim * 4) throw new StoreError(`${label} holds a bad row for ${JSON.stringify(id)}: its vector is not ${String(dim)} floats`);
        const vector = vectorOfBlob(blob, dim);
        return { id, row: rowOf(r['row'] as string, label, id), vector, norm: normOf(vector) };
      });
    },
    async close() {
      prepared = new Map();
      db?.close();
      db = null;
    },
  };
}

/** Each scheme `--store` takes, the adapter it opens and an example path. */
const ADAPTERS = {
  file: { open: fileStore, example: 'tmp/rag.json' },
  sqlite: { open: sqliteStore, example: 'tmp/rag.sqlite' },
} as const;

/** The schemes `--store` takes. */
export const STORE_SCHEMES = Object.keys(ADAPTERS) as readonly (keyof typeof ADAPTERS)[];

/**
 * The store a `--store` value names, a relative path read from `root`:
 * `file:<path>` a JSON file, `sqlite:<path>` a SQLite database, named in its
 * errors by `value`. A value with no known scheme, or a known one with no
 * path, is a UsageError.
 */
export function openStore(value: string, root: string): RagStore {
  const { scheme, file } = parseStore(value, root);
  return ADAPTERS[scheme].open(file, value);
}

/**
 * The absolute path of the file a `--store` value names, read from `root`,
 * refused as openStore refuses it. A reader that keeps a store's vectors
 * stats this file to see whether a sync wrote it since.
 */
export function storeFileOf(value: string, root: string): string {
  return parseStore(value, root).file;
}

/** A `--store` value split into its scheme and its absolute path, or a UsageError. */
function parseStore(value: string, root: string): { scheme: keyof typeof ADAPTERS; file: string } {
  const colon = value.indexOf(':');
  const scheme = colon < 0 ? value : value.slice(0, colon);
  const rest = colon < 0 ? '' : value.slice(colon + 1);
  if (!Object.hasOwn(ADAPTERS, scheme)) {
    throw new UsageError(`--store ${value} names no store; known schemes: ${STORE_SCHEMES.map((s) => `${s}:<path>`).join(', ')}`);
  }
  const adapter = ADAPTERS[scheme as keyof typeof ADAPTERS];
  if (rest === '') throw new UsageError(`--store ${scheme}: needs a path, as in ${scheme}:${adapter.example}`);
  return { scheme: scheme as keyof typeof ADAPTERS, file: path.resolve(root, rest) };
}
