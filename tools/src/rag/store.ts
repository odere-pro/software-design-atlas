import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

import { isObject } from '../lib/data-json.js';
import { UsageError } from '../lib/gate.js';
import type { RagRow } from './rag.js';

export interface StoredDoc {
  readonly row: RagRow;
  readonly body: string;
  readonly vector: number[];
}

export interface StoredVector {
  readonly id: string;
  readonly row: RagRow;
  readonly vector: ArrayLike<number>;
  readonly norm?: number;
}

export interface RagStore {
  embedder(): Promise<string | null>;
  reset(embedder: string): Promise<void>;
  fingerprint(): Promise<string | null>;
  setFingerprint(fp: string | null): Promise<void>;
  digest(): Promise<string | null>;
  setDigest(digest: string | null): Promise<void>;
  state(): Promise<Map<string, string>>;
  upsert(docs: readonly StoredDoc[], opts?: { readonly more?: boolean }): Promise<void>;
  flush(): Promise<void>;
  remove(ids: readonly string[]): Promise<void>;
  vectors(): Promise<StoredVector[]>;
  close(): Promise<void>;
}

export class StoreError extends Error {}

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

function pathFault(p: string): string | null {
  if (p.includes('\0')) return 'path holds a NUL byte';
  if (p === '' || path.posix.isAbsolute(p) || path.win32.isAbsolute(p)) return 'path is not relative';
  if (p.split(/[\\/]/).includes('..')) return 'path has a .. segment';
  return null;
}

function rowFault(v: unknown): string | null {
  if (!isObject(v)) return 'it is not an object';
  for (const k of STRING_FIELDS) if (!isString(v[k])) return `${k} is not a string`;
  for (const k of NULLABLE_FIELDS) if (!nullOrString(v[k])) return `${k} is not a string or null`;
  if (v['fact'] !== null && v['fact'] !== 'polarity' && v['fact'] !== 'requirement') return 'fact is not polarity, requirement or null';
  if (!Array.isArray(v['tags']) || !v['tags'].every(isString)) return 'tags is not a list of strings';
  if (typeof v['tokens'] !== 'number' || !Number.isFinite(v['tokens'])) return 'tokens is not a number';
  return pathFault(v['path'] as string);
}

function checkRow(value: unknown, label: string, id: string): RagRow {
  const fault = rowFault(value);
  if (fault !== null) throw new StoreError(`${label} holds a bad row for ${JSON.stringify(id)}: ${fault}`);
  return value as RagRow;
}

function rowOf(json: string, label: string, id: string): RagRow {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new StoreError(`${label} holds a bad row for ${JSON.stringify(id)}: it is not JSON`);
  }
  return checkRow(value, label, id);
}

function normOf(vector: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const x = vector[i] as number;
    sum += x * x;
  }
  return Math.sqrt(sum);
}

function load(file: string, label: string): StoreFile {
  if (!fs.existsSync(file)) return { embedder: null, fingerprint: null, docs: {} };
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

const HELD_SHARE = 0.25;

export function fileStore(file: string, label: string = file): RagStore {
  let cache: StoreFile | null = null;
  const data = (): StoreFile => (cache ??= load(file, label));
  let held = 0;
  let written = 0;
  const save = (): void => {
    held = 0;
    written = Object.keys(data().docs).length;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${String(process.pid)}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data())}\n`);
    fs.renameSync(tmp, file);
  };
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
    async upsert(docs, opts = {}) {
      const { docs: all } = data();
      for (const d of docs) all[d.row.doc] = { sha256: d.row.sha256, row: d.row, vector: d.vector };
      held += docs.length;
      if (opts.more !== true || held > written * HELD_SHARE) save();
    },
    async flush() {
      if (held > 0) save();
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

const toBlob = (vector: readonly number[]): Uint8Array => new Uint8Array(Float32Array.from(vector).buffer);

export function vectorOfBlob(blob: Uint8Array, dim: number): Float32Array {
  const aligned = blob.byteOffset % Float32Array.BYTES_PER_ELEMENT === 0 ? blob : new Uint8Array(blob);
  return new Float32Array(aligned.buffer, aligned.byteOffset, dim);
}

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
      throw new StoreError(`${label} cannot be opened as a SQLite RAG store: ${(e as Error).message}`);
    }
    db = opened;
    return db;
  };
  let prepared = new Map<string, StatementSync>();
  const prep = (d: DatabaseSync, sql: string): StatementSync => {
    let st = prepared.get(sql);
    if (st === undefined) {
      st = d.prepare(sql);
      prepared.set(sql, st);
    }
    return st;
  };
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
    flush: async () => undefined,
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

const ADAPTERS = {
  file: { open: fileStore, example: 'tmp/rag.json' },
  sqlite: { open: sqliteStore, example: 'tmp/rag.sqlite' },
} as const;

export const STORE_SCHEMES = Object.keys(ADAPTERS) as readonly (keyof typeof ADAPTERS)[];

export function openStore(value: string, root: string): RagStore {
  const { scheme, file } = parseStore(value, root);
  return ADAPTERS[scheme].open(file, value);
}

export function storeFileOf(value: string, root: string): string {
  return parseStore(value, root).file;
}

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
