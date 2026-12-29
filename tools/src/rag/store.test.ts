/**
 * The `RagStore` contract over both adapters, file and sqlite: an empty store
 * that creates nothing, upsert, state, replacing a changed doc, remove, vectors
 * in id order, reset, the fingerprint, the model digest, what a second instance reads back, and a parent folder
 * created on the first write. Then what each adapter adds: the file store's
 * JSON shape, its temporary file and its refusals; the sqlite store's schema
 * and journal, Float32 vectors, atomic writes, close and reopen, and its
 * refusals of a directory and a file that is not a database. Then
 * `openStore` and `storeFileOf`: both schemes from the root, and misuse on an
 * empty path or another scheme.
 */

import fs from 'node:fs';
import path from 'node:path';

import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UsageError } from '../lib/gate.js';
import { makeSandbox, type Sandbox } from '../lib/sandbox.js';
import type { RagRow } from './rag.js';
import { fileStore, openStore, sqliteStore, storeFileOf, StoreError, vectorOfBlob, type RagStore } from './store.js';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
});
afterEach(() => sb.cleanup());

const row = (doc: string, sha256: string): RagRow => ({
  doc,
  path: `patterns/${doc}.md`,
  page: doc.split('/')[0] as string,
  title: 'T',
  kind: 'pattern',
  band: 'distributed',
  group: 'resilience',
  block: null,
  part: null,
  fact: null,
  element: null,
  tags: [],
  tokens: 1,
  sha256,
  page_sha256: 'p',
});

const ADAPTERS: readonly [string, string, (file: string) => RagStore][] = [
  ['file', 'store.json', fileStore],
  ['sqlite', 'store.sqlite', sqliteStore],
];

describe.each(ADAPTERS)('the %s store keeps the RagStore contract', (_name, base, make) => {
  /** Every instance a test opens, closed after it, so a temporary folder is never held open. */
  const opened: RagStore[] = [];
  const open = (file: string): RagStore => {
    const store = make(file);
    opened.push(store);
    return store;
  };
  afterEach(async () => {
    for (const store of opened.splice(0)) await store.close();
  });

  it('starts empty and writes nothing until asked', async () => {
    const file = path.join(sb.dir, 'tmp', base);
    const store = open(file);
    expect(await store.embedder()).toBeNull();
    expect(await store.fingerprint()).toBeNull();
    expect(await store.state()).toEqual(new Map());
    expect(await store.vectors()).toEqual([]);
    expect(fs.existsSync(path.join(sb.dir, 'tmp'))).toBe(false);
  });

  it('keeps rows, hashes and vectors across instances, in id order, creating the parent folders', async () => {
    const file = path.join(sb.dir, 'tmp/deep', base);
    const store = open(file);
    await store.reset('hash');
    await store.upsert([
      { row: row('b/card', 'h2'), body: 'B', vector: [0, 1] },
      { row: row('a/card', 'h1'), body: 'A', vector: [1, 0] },
    ]);
    await store.upsert([{ row: row('b/card', 'h3'), body: 'B2', vector: [0.5, 0.5] }]);
    expect(await store.state()).toEqual(
      new Map([
        ['b/card', 'h3'],
        ['a/card', 'h1'],
      ]),
    );
    const again = open(file);
    expect(await again.embedder()).toBe('hash');
    const got = await again.vectors();
    expect(got.map((v) => ({ id: v.id, row: v.row, vector: Array.from(v.vector), norm: v.norm }))).toEqual([
      { id: 'a/card', row: row('a/card', 'h1'), vector: [1, 0], norm: 1 },
      { id: 'b/card', row: row('b/card', 'h3'), vector: [0.5, 0.5], norm: Math.sqrt(0.5) },
    ]);

    await again.remove(['a/card', 'never/there']);
    expect([...(await open(file).state()).keys()]).toEqual(['b/card']);
    await again.reset('other');
    expect(await open(file).embedder()).toBe('other');
    expect(await open(file).state()).toEqual(new Map());
    expect(await open(file).vectors()).toEqual([]);
  });

  it('keeps a fingerprint across instances, clears it on null and drops it on reset', async () => {
    const file = path.join(sb.dir, 'tmp', base);
    const store = open(file);
    await store.reset('hash');
    expect(await store.fingerprint()).toBeNull();
    await store.setFingerprint('f1');
    await store.setFingerprint('f2');
    expect(await open(file).fingerprint()).toBe('f2');
    await store.setFingerprint(null);
    expect(await open(file).fingerprint()).toBeNull();
    await store.setFingerprint('f3');
    await store.reset('other');
    expect(await open(file).fingerprint()).toBeNull();
    expect(await open(file).embedder()).toBe('other');
  });

  it('keeps the model digest across instances, drops it on null and on reset, and reads none from a store never written', async () => {
    const file = path.join(sb.dir, 'tmp', base);
    const store = open(file);
    expect(await store.digest()).toBeNull();
    await store.reset('ollama:m');
    await store.setDigest('d1');
    await store.setDigest('d2');
    expect(await open(file).digest()).toBe('d2');
    await store.setDigest(null);
    expect(await open(file).digest()).toBeNull();
    await store.setDigest('d3');
    await store.reset('ollama:n');
    expect(await open(file).digest()).toBeNull();
  });
});

describe('fileStore', () => {
  it('reads a file with no fingerprint key as null, and refuses one that is not a string', async () => {
    sb.write('old.json', '{"embedder":"hash","docs":{}}');
    expect(await fileStore(path.join(sb.dir, 'old.json')).fingerprint()).toBeNull();
    sb.write('bad-fp.json', '{"embedder":"hash","fingerprint":3,"docs":{}}');
    await expect(fileStore(path.join(sb.dir, 'bad-fp.json')).fingerprint()).rejects.toThrow('its fingerprint is not a string or null');
    expect(await fileStore(path.join(sb.dir, 'old.json')).digest()).toBeNull();
    sb.write('digest.json', '{"embedder":"ollama:m","fingerprint":null,"digest":"abc","docs":{}}');
    expect(await fileStore(path.join(sb.dir, 'digest.json')).digest()).toBe('abc');
    sb.write('bad-digest.json', '{"embedder":"hash","digest":7,"docs":{}}');
    await expect(fileStore(path.join(sb.dir, 'bad-digest.json')).digest()).rejects.toThrow('its digest is not a string or null');
  });

  it('writes { embedder, docs } and leaves no temporary file', async () => {
    const file = path.join(sb.dir, 'tmp/store.json');
    const store = fileStore(file);
    await store.reset('hash');
    await store.upsert([{ row: row('a/card', 'h1'), body: 'A', vector: [1, 0] }]);
    await store.close();
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).docs['a/card']).toEqual({ sha256: 'h1', row: row('a/card', 'h1'), vector: [1, 0] });
    expect(fs.readdirSync(path.dirname(file))).toEqual(['store.json']);
  });

  it('refuses a file that is not JSON or not a store, and leaves it as it was', async () => {
    sb.write('bad.json', '{ not json');
    await expect(fileStore(path.join(sb.dir, 'bad.json')).state()).rejects.toThrow(StoreError);
    for (const text of ['[]', '{"docs":{}}', '{"embedder":1,"docs":{}}', '{"embedder":"hash","docs":[]}']) {
      sb.write('shape.json', text);
      await expect(fileStore(path.join(sb.dir, 'shape.json')).embedder()).rejects.toThrow('is not a RAG store');
      expect(sb.read('shape.json')).toBe(text);
    }
  });
});

describe('vectorOfBlob', () => {
  const numbers = new Float32Array([0.5, -2, 3.25]);
  const bytes = new Uint8Array(numbers.buffer);

  it('reads a blob in place where its bytes are aligned, and from a copy where they are not', () => {
    const whole = vectorOfBlob(bytes, 3);
    expect(whole).toEqual(numbers);
    expect(whole.buffer).toBe(numbers.buffer);
    const shifted = new Uint8Array(bytes.length + 1);
    shifted.set(bytes, 1);
    const copied = vectorOfBlob(shifted.subarray(1), 3);
    expect(copied).toEqual(numbers);
    expect(copied.buffer).not.toBe(shifted.buffer);
  });
});

describe('sqliteStore', () => {
  const file = (): string => path.join(sb.dir, 'tmp/store.sqlite');

  it('holds the meta and docs tables, a WAL journal, and each vector as Float32 bytes', async () => {
    const store = sqliteStore(file());
    await store.reset('hash');
    const vector = [0.1, -1 / 3, 1e-8, 123.456];
    await store.upsert([{ row: row('a/card', 'h1'), body: 'A', vector }]);
    const got = (await store.vectors())[0];
    expect(got?.vector).toBeInstanceOf(Float32Array);
    expect(Array.from(got?.vector ?? [])).toEqual(Array.from(new Float32Array(vector)));
    expect(Array.from(got?.vector ?? [])).not.toEqual(vector);
    expect(got?.norm).toBeCloseTo(Math.hypot(...new Float32Array(vector)), 12);
    await store.close();

    const db = new DatabaseSync(file(), { readOnly: true });
    try {
      expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
      expect(db.prepare('SELECT key, value FROM meta').all()).toEqual([{ key: 'embedder', value: 'hash' }]);
      const got = db.prepare('SELECT id, sha256, row, vector, dim FROM docs').get() as Record<string, unknown>;
      expect(got).toMatchObject({ id: 'a/card', sha256: 'h1', row: JSON.stringify(row('a/card', 'h1')), dim: 4 });
      expect(Buffer.from(got['vector'] as Uint8Array)).toEqual(Buffer.from(new Float32Array(vector).buffer));
    } finally {
      db.close();
    }
  });

  it('sets synchronous = NORMAL on the connection it opens', async () => {
    // The setting lives on the connection alone, so it is read off the store's own exec calls.
    const exec = vi.spyOn(DatabaseSync.prototype, 'exec');
    const store = sqliteStore(file());
    await store.reset('hash');
    await store.close();
    expect(exec.mock.calls.map(([sql]) => sql).join('\n')).toContain('PRAGMA synchronous = NORMAL');
    exec.mockRestore();
  });

  it('writes a batch whole or not at all', async () => {
    const store = sqliteStore(file());
    await store.reset('hash');
    await store.upsert([{ row: row('a/card', 'h1'), body: 'A', vector: [1] }]);
    const unbindable = { ...row('b/card', 'h2'), sha256: undefined as unknown as string };
    await expect(
      store.upsert([
        { row: row('a/card', 'h9'), body: 'A2', vector: [0] },
        { row: unbindable, body: 'B', vector: [1] },
      ]),
    ).rejects.toThrow();
    expect(await store.state()).toEqual(new Map([['a/card', 'h1']]));
    await store.close();
  });

  it('opens again after close, and reads a database that has docs but no embedder', async () => {
    const store = sqliteStore(file());
    await store.upsert([{ row: row('a/card', 'h1'), body: 'A', vector: [1, 2] }]);
    await store.close();
    await store.close();
    expect(await store.embedder()).toBeNull();
    expect([...(await store.state()).keys()]).toEqual(['a/card']);
    await store.close();
  });

  it('refuses a directory and a file that is not a database, and leaves the file as it was', async () => {
    fs.mkdirSync(path.join(sb.dir, 'dir.sqlite'));
    await expect(sqliteStore(path.join(sb.dir, 'dir.sqlite')).state()).rejects.toThrow(StoreError);
    sb.write('text.sqlite', 'not a database, but long enough to have a header the SQLite reader rejects\n');
    const store = sqliteStore(path.join(sb.dir, 'text.sqlite'));
    await expect(store.reset('hash')).rejects.toThrow('cannot be opened as a SQLite RAG store');
    expect(sb.read('text.sqlite')).toContain('not a database');
  });
});

describe('stored rows are checked as they are read', () => {
  const bad = (patch: Record<string, unknown>): string => JSON.stringify({ ...row('a/card', 'h1'), ...patch });
  const FAULTS: readonly [string, Record<string, unknown>, string][] = [
    ['a number where a string belongs', { title: 3 }, 'title is not a string'],
    ['a number where a nullable string belongs', { block: 3 }, 'block is not a string or null'],
    ['an unknown fact', { fact: 'x' }, 'fact is not polarity, requirement or null'],
    ['tags that are not strings', { tags: [1] }, 'tags is not a list of strings'],
    ['tags that are not a list', { tags: 'a' }, 'tags is not a list of strings'],
    ['tokens that are not a number', { tokens: '1' }, 'tokens is not a number'],
    ['an absolute path', { path: '/etc/passwd' }, 'path is not relative'],
    ['a Windows absolute path', { path: 'C:\\x.md' }, 'path is not relative'],
    ['an empty path', { path: '' }, 'path is not relative'],
    ['a .. segment', { path: 'patterns/../../x.md' }, 'path has a .. segment'],
    ['a backslash .. segment', { path: 'patterns\\..\\x.md' }, 'path has a .. segment'],
    ['a NUL byte', { path: 'patterns/a\0.md' }, 'path holds a NUL byte'],
  ];

  it.each(FAULTS)('refuses a sqlite row with %s, naming the store and the id but not the row', async (_what, patch, why) => {
    const file = path.join(sb.dir, 'tmp/rows.sqlite');
    const store = sqliteStore(file, 'sqlite:tmp/rows.sqlite');
    await store.upsert([{ row: row('a/card', 'h1'), body: '', vector: [1] }]);
    await store.close();
    const db = new DatabaseSync(file);
    db.prepare('UPDATE docs SET row = ?').run(bad(patch));
    db.close();
    const e = (await sqliteStore(file, 'sqlite:tmp/rows.sqlite').vectors().catch((x: unknown) => x)) as Error;
    expect(e).toBeInstanceOf(StoreError);
    expect(e.message).toBe(`sqlite:tmp/rows.sqlite holds a bad row for "a/card": ${why}`);
  });

  it('refuses a sqlite row that is not JSON or not an object, and a vector whose bytes do not match dim', async () => {
    const file = path.join(sb.dir, 'tmp/rows.sqlite');
    const store = sqliteStore(file, 'sqlite:s');
    await store.upsert([{ row: row('a/card', 'h1'), body: '', vector: [1, 2] }]);
    await store.close();
    const db = new DatabaseSync(file);
    const set = (sql: string, v: string | number): void => void db.prepare(sql).run(v);
    set('UPDATE docs SET row = ?', '{ nope');
    await expect(sqliteStore(file, 'sqlite:s').vectors()).rejects.toThrow('sqlite:s holds a bad row for "a/card": it is not JSON');
    set('UPDATE docs SET row = ?', '[]');
    await expect(sqliteStore(file, 'sqlite:s').vectors()).rejects.toThrow('it is not an object');
    set('UPDATE docs SET row = ?', JSON.stringify(row('a/card', 'h1')));
    set('UPDATE docs SET dim = ?', 3);
    await expect(sqliteStore(file, 'sqlite:s').vectors()).rejects.toThrow('its vector is not 3 floats');
    db.close();
  });

  it.each(FAULTS)('refuses a file store row with %s on load', async (_what, patch, why) => {
    const doc = { sha256: 'h1', row: JSON.parse(bad(patch)), vector: [1] };
    sb.write('rows.json', JSON.stringify({ embedder: 'hash', fingerprint: null, docs: { 'a/card': doc } }));
    const e = (await fileStore(path.join(sb.dir, 'rows.json'), 'file:rows.json').state().catch((x: unknown) => x)) as Error;
    expect(e).toBeInstanceOf(StoreError);
    expect(e.message).toBe(`file:rows.json holds a bad row for "a/card": ${why}`);
  });

  it('refuses a file store entry that is not { sha256, row, vector }, and a row that is not an object', async () => {
    for (const entry of ['3', '{"sha256":1,"row":{},"vector":[]}', '{"sha256":"h","row":{},"vector":"v"}', '{"sha256":"h","row":{},"vector":["x"]}']) {
      sb.write('entry.json', `{"embedder":"hash","docs":{"a/card":${entry}}}`);
      await expect(fileStore(path.join(sb.dir, 'entry.json'), 'file:entry.json').state()).rejects.toThrow('the entry for "a/card" needs { sha256, row, vector }');
    }
    sb.write('entry.json', '{"embedder":"hash","docs":{"a/card":{"sha256":"h","row":null,"vector":[]}}}');
    await expect(fileStore(path.join(sb.dir, 'entry.json'), 'file:entry.json').state()).rejects.toThrow('it is not an object');
  });
});

describe('openStore', () => {
  it('opens a file store at a path read from the root', async () => {
    const store = openStore('file:tmp/s.json', sb.dir);
    await store.reset('hash');
    expect(sb.exists('tmp/s.json')).toBe(true);
    const abs = path.join(sb.dir, 'abs.json');
    await openStore(`file:${abs}`, '/nowhere').reset('hash');
    expect(sb.exists('abs.json')).toBe(true);
  });

  it('opens a sqlite store at a path read from the root', async () => {
    const store = openStore('sqlite:tmp/s.sqlite', sb.dir);
    await store.reset('hash');
    await store.close();
    expect(sb.exists('tmp/s.sqlite')).toBe(true);
    expect(await store.embedder()).toBe('hash');
    await store.close();
  });

  it('names a store it cannot read by the value as given, never by its absolute path', async () => {
    sb.write('tmp/bad.json', '{ not json');
    const file = openStore('file:tmp/bad.json', sb.dir).state();
    await expect(file).rejects.toThrow(/^file:tmp\/bad\.json is not JSON$/);
    sb.write('tmp/bad.sqlite', 'not a database, but long enough to have a header the SQLite reader rejects\n');
    const e = (await openStore('sqlite:tmp/bad.sqlite', sb.dir).reset('hash').catch((x: unknown) => x)) as Error;
    expect(e).toBeInstanceOf(StoreError);
    expect(e.message).toMatch(/^sqlite:tmp\/bad\.sqlite cannot be opened as a SQLite RAG store: /);
    expect(e.message).not.toContain(sb.dir);
  });

  it('names the file a value points at, from the root, and refuses what openStore refuses', () => {
    expect(storeFileOf('file:tmp/s.json', sb.dir)).toBe(path.join(sb.dir, 'tmp/s.json'));
    expect(storeFileOf('sqlite:/abs/s.sqlite', sb.dir)).toBe('/abs/s.sqlite');
    expect(() => storeFileOf('s3:x', sb.dir)).toThrow(UsageError);
  });

  it('refuses an empty path, another scheme and a value with no scheme as misuse', () => {
    expect(() => openStore('file:', sb.dir)).toThrow('as in file:tmp/rag.json');
    expect(() => openStore('sqlite:', sb.dir)).toThrow('as in sqlite:tmp/rag.sqlite');
    expect(() => openStore('sqlite', sb.dir)).toThrow(UsageError);
    expect(() => openStore('s3:bucket/key', sb.dir)).toThrow('known schemes: file:<path>, sqlite:<path>');
    expect(() => openStore('tmp/rag.json', sb.dir)).toThrow(UsageError);
    expect(() => openStore('toString:x', sb.dir)).toThrow('names no store');
  });
});
