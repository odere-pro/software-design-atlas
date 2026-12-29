/**
 * The RAG tools' shared setup (tools/src/rag/setup.ts): the `--store` value
 * and its misuse, the store from a flag or the env, the `--embed` value with a
 * stated default, rag.json's fingerprint and its refusals, the store check's
 * every kind over a `file:` store, sha256 in hex, an error's message, and the
 * option parsers' bounds and misuse.
 */

import { createHash } from 'node:crypto';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { UsageError } from '../lib/gate.js';
import { makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { DEFAULT_EMBED as EMBED_DEFAULT, hashEmbedder, type Embedder } from './embed.js';
import { FINGERPRINT_CHARS as FETCH_CHARS } from './fetch.js';
import { HEADER_FILE } from './rag.js';
import {
  checkRecorded,
  DEFAULT_EMBED,
  embedArgOf,
  FINGERPRINT_CHARS,
  FINGERPRINT_RE,
  headerFingerprint,
  messageOf,
  numberOf,
  OFFLINE_EMBED,
  oneOf,
  sha256Hex,
  storeArgOf,
  storeFromEnv,
  wholeOf,
} from './setup.js';
import { fileStore, type RagStore } from './store.js';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
});
afterEach(() => sb.cleanup());

const opts = (o: Record<string, string>): ReadonlyMap<string, string> => new Map(Object.entries(o));
const FP = 'a'.repeat(64);

describe('storeArgOf', () => {
  it('answers the --store value', () => {
    expect(storeArgOf(opts({ '--store': 'file:tmp/rag.json' }))).toBe('file:tmp/rag.json');
    expect(storeArgOf(opts({ '--store': 'sqlite:tmp/rag.sqlite' }), { sqlite: true })).toBe('sqlite:tmp/rag.sqlite');
  });

  it('words a missing --store by the scheme the program takes, its own example or a closing hint', () => {
    expect(() => storeArgOf(opts({}))).toThrow(new UsageError('--store is required, as in --store file:tmp/rag.json'));
    expect(() => storeArgOf(opts({}), { sqlite: true })).toThrow(new UsageError('--store is required, as in --store sqlite:tmp/rag.sqlite'));
    expect(() => storeArgOf(opts({}), { example: 'sqlite:tmp/rag.sqlite', hint: 'only --lane keyword runs without one' })).toThrow(
      new UsageError('--store is required, as in --store sqlite:tmp/rag.sqlite; only --lane keyword runs without one'),
    );
  });

  it('refuses a store that is not sqlite: when only sqlite: is taken', () => {
    expect(() => storeArgOf(opts({ '--store': 'file:tmp/rag.json' }), { sqlite: true })).toThrow(
      new UsageError('--store file:tmp/rag.json is not a sqlite: store; the published store is a SQLite database'),
    );
  });
});

describe('storeFromEnv', () => {
  it('takes the flag first, then ATLAS_RAG_STORE, and reads unset or empty as none', () => {
    expect(storeFromEnv('file:a.json', { ATLAS_RAG_STORE: 'file:b.json' })).toBe('file:a.json');
    expect(storeFromEnv(null, { ATLAS_RAG_STORE: 'file:b.json' })).toBe('file:b.json');
    expect(storeFromEnv(undefined, { ATLAS_RAG_STORE: 'file:b.json' })).toBe('file:b.json');
    expect(storeFromEnv(null, {})).toBeNull();
    expect(storeFromEnv(null, { ATLAS_RAG_STORE: '' })).toBeNull();
    expect(storeFromEnv('', { ATLAS_RAG_STORE: 'file:b.json' })).toBeNull();
  });
});

describe('embedArgOf', () => {
  it('answers --embed, else the default the caller states', () => {
    expect(OFFLINE_EMBED).toBe('hash');
    expect(DEFAULT_EMBED).toBe(EMBED_DEFAULT);
    expect(embedArgOf(opts({ '--embed': 'ollama:m' }), { fallback: OFFLINE_EMBED })).toBe('ollama:m');
    expect(embedArgOf(opts({}), { fallback: OFFLINE_EMBED })).toBe('hash');
    expect(embedArgOf(opts({}), { fallback: DEFAULT_EMBED })).toBe(EMBED_DEFAULT);
  });
});

describe('headerFingerprint', () => {
  it('keeps the fingerprint width fetch.ts names assets by', () => {
    expect(FINGERPRINT_CHARS).toBe(FETCH_CHARS);
    expect(FINGERPRINT_RE.test('0123456789ab')).toBe(true);
    expect(FINGERPRINT_RE.test('0123456789a')).toBe(false);
    expect(FINGERPRINT_RE.test('0123456789AB')).toBe(false);
  });

  it('reads the fingerprint, and the document count when it is a whole number', () => {
    sb.write(`rag/${HEADER_FILE}`, JSON.stringify({ fingerprint: FP, documents: 42 }));
    expect(headerFingerprint(path.join(sb.dir, 'rag'))).toEqual({ fingerprint: FP, documents: 42 });
    sb.write(`rag/${HEADER_FILE}`, JSON.stringify({ fingerprint: FP, documents: 4.5 }));
    expect(headerFingerprint(path.join(sb.dir, 'rag'))).toEqual({ fingerprint: FP, documents: null });
    sb.write(`rag/${HEADER_FILE}`, JSON.stringify({ fingerprint: FP }));
    expect(headerFingerprint(path.join(sb.dir, 'rag'))).toEqual({ fingerprint: FP, documents: null });
  });

  it.each([
    ['missing', null],
    ['not JSON', '{'],
    ['JSON null', 'null'],
    ['no fingerprint', '{"documents": 3}'],
    ['a fingerprint that is not a string', '{"fingerprint": 3}'],
    ['a fingerprint too short', '{"fingerprint": "abc"}'],
    ['a fingerprint not hex', `{"fingerprint": "${'z'.repeat(64)}"}`],
  ])('refuses a header %s, naming the file relative to the root', (_what, text) => {
    if (text !== null) sb.write(`site/dist/rag/${HEADER_FILE}`, text);
    const dir = path.join(sb.dir, 'site', 'dist', 'rag');
    expect(() => headerFingerprint(dir, sb.dir)).toThrow(new UsageError('site/dist/rag/rag.json: missing, or names no fingerprint'));
    expect(() => headerFingerprint(dir)).toThrow(new UsageError('rag.json: missing, or names no fingerprint'));
  });
});

describe('checkRecorded', () => {
  /** A file store in the sandbox, recording `embedder` and `digest` when given. */
  async function storeOf(embedder: string | null, digest: string | null = null): Promise<RagStore> {
    const store = fileStore(path.join(sb.dir, 'tmp', 'rag.json'));
    if (embedder !== null) await store.reset(embedder);
    if (digest !== null) await store.setDigest(digest);
    return store;
  }

  /** The hash embedder reporting `digest`, counting how often it is asked. */
  const withDigest = (digest: string | null): Embedder & { asked: number } => {
    const e = {
      ...hashEmbedder,
      asked: 0,
      digest: (): Promise<string | null> => {
        e.asked += 1;
        return Promise.resolve(digest);
      },
    };
    return e;
  };

  it('answers empty for a store never written, with the name asked for', async () => {
    const store = await storeOf(null);
    expect(await checkRecorded(store, hashEmbedder)).toEqual({ ok: false, kind: 'empty', recorded: null, live: 'hash' });
    expect(await checkRecorded(store, 'ollama:m')).toEqual({ ok: false, kind: 'empty', recorded: null, live: 'ollama:m' });
    expect(await checkRecorded(store, null)).toEqual({ ok: false, kind: 'empty', recorded: null, live: null });
  });

  it('answers embedder for another name, by Embedder or by name', async () => {
    const store = await storeOf('ollama:m');
    expect(await checkRecorded(store, hashEmbedder)).toEqual({ ok: false, kind: 'embedder', recorded: 'ollama:m', live: 'hash' });
    expect(await checkRecorded(store, 'hash')).toEqual({ ok: false, kind: 'embedder', recorded: 'ollama:m', live: 'hash' });
  });

  it('accepts whatever the store records when no name is asked for, and checks no digest', async () => {
    const store = await storeOf('hash', 'd1');
    expect(await checkRecorded(store, null)).toEqual({ ok: true, recorded: 'hash' });
  });

  it('answers digest when the live model is another build, asking the server only when the store records a digest', async () => {
    const other = withDigest('d2');
    expect(await checkRecorded(await storeOf('hash', 'd1'), other)).toEqual({ ok: false, kind: 'digest', recorded: 'd1', live: 'd2' });
    expect(other.asked).toBe(1);
    const unasked = withDigest('d2');
    expect(await checkRecorded(await storeOf('hash'), unasked)).toEqual({ ok: true, recorded: 'hash' });
    expect(unasked.asked).toBe(0);
  });

  it('holds a store with a digest when the live one is the same or unknown', async () => {
    expect(await checkRecorded(await storeOf('hash', 'd1'), withDigest('d1'))).toEqual({ ok: true, recorded: 'hash' });
    expect(await checkRecorded(await storeOf('hash', 'd1'), withDigest(null))).toEqual({ ok: true, recorded: 'hash' });
    expect(await checkRecorded(await storeOf('hash', 'd1'), hashEmbedder)).toEqual({ ok: true, recorded: 'hash' });
  });

  it('takes a live digest the caller holds instead of asking, and a name alone skips the digest', async () => {
    const asked = withDigest('d1');
    expect(await checkRecorded(await storeOf('hash', 'd1'), asked, { live: 'd2' })).toEqual({ ok: false, kind: 'digest', recorded: 'd1', live: 'd2' });
    expect(asked.asked).toBe(0);
    expect(await checkRecorded(await storeOf('hash', 'd1'), asked, { live: null })).toEqual({ ok: true, recorded: 'hash' });
    expect(await checkRecorded(await storeOf('hash', 'd1'), 'hash')).toEqual({ ok: true, recorded: 'hash' });
    expect(await checkRecorded(await storeOf('hash', 'd1'), 'hash', { live: 'd2' })).toEqual({ ok: false, kind: 'digest', recorded: 'd1', live: 'd2' });
  });
});

describe('sha256Hex', () => {
  it('hashes a text as UTF-8 and bytes as they are, in lower-case hex', () => {
    const want = createHash('sha256').update('café', 'utf8').digest('hex');
    expect(sha256Hex('café')).toBe(want);
    expect(sha256Hex(new Uint8Array(Buffer.from('café', 'utf8')))).toBe(want);
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('messageOf', () => {
  it('answers an Error by its message and anything else as a string', () => {
    expect(messageOf(new Error('boom'))).toBe('boom');
    expect(messageOf('plain')).toBe('plain');
    expect(messageOf(42)).toBe('42');
  });
});

describe('the option parsers', () => {
  it('wholeOf: the fallback when absent, the number from its minimum, misuse otherwise', () => {
    expect(wholeOf('--top', undefined, 10, 1)).toBe(10);
    expect(wholeOf('--top', '3', 10, 1)).toBe(3);
    expect(wholeOf('--slot', '0', 2, 0)).toBe(0);
    for (const bad of ['0', '1.5', 'x', '', ' ']) expect(() => wholeOf('--batch', bad, 64, 1)).toThrow(new UsageError(`--batch ${bad} is not a whole number from 1`));
  });

  it('numberOf: undefined when absent, any finite number, or one from a minimum; misuse otherwise', () => {
    expect(numberOf('--weight', undefined)).toBeUndefined();
    expect(numberOf('--weight', '-0.5')).toBe(-0.5);
    expect(numberOf('--sync-docs', '0', 0)).toBe(0);
    for (const bad of ['heavy', '', ' ', 'Infinity']) expect(() => numberOf('--weight', bad)).toThrow(new UsageError(`--weight ${bad} is not a number`));
    for (const bad of ['soon', ' ', '-1']) expect(() => numberOf('--sync-seconds', bad, 0)).toThrow(new UsageError(`--sync-seconds ${bad} is not a number from 0`));
  });

  it('oneOf: the fallback when absent, the word as a list of one, misuse naming the list otherwise', () => {
    const words = ['keyword', 'vector', 'hybrid'] as const;
    expect(oneOf('--lane', undefined, words, words)).toEqual(words);
    expect(oneOf('--lane', 'vector', words, words)).toEqual(['vector']);
    expect(() => oneOf('--lane', 'fuzzy', words, words)).toThrow(new UsageError('--lane fuzzy is not one of keyword, vector, hybrid'));
  });
});
