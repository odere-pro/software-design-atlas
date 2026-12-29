/**
 * Reindex on demand (tools/src/rag/reindex.ts) over the record fixture and a
 * `file:` store with the `hash` embedder: the first fill, a run with nothing
 * to do, a changed page, the ids filter that leaves every other page alone,
 * a removal, a dry run that writes nothing, the lock (held, stale by age or
 * by a dead pid, and a folder that refuses it), and each refusal: no store, a
 * store named badly or unreadable, an unknown id, another embedder or another build of the model,
 * an embedder that fails, a page that cannot be cut and a tree with no
 * knowledge base. A set the caller already holds is synced from as it is.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DATA } from '../kb/corpus.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { readRag } from '../site/site-rag.js';

import { setTransport } from './embed.js';
import type { RagSet } from './rag.js';
import { readTree } from './sync.js';
import { answerLine, isLockHeld, LOCK_HELD, LOCK_STALE_MS, NO_STORE, reindex, ReindexRefusal, takeLock, type ReindexOptions } from './reindex.js';
import { fileStore } from './store.js';

const STORE = 'file:tmp/rag.json';
const BREAKER = 'docs/patterns/distributed/resilience/breaker.md';
const RETRY = 'docs/patterns/distributed/resilience/retry.md';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
});
afterEach(() => sb.cleanup());

/** A reindex of the sandbox into the file store with the hash embedder, `o` over those. */
const run = (o: Partial<ReindexOptions> = {}): ReturnType<typeof reindex> => reindex({ root: sb.dir, store: STORE, embed: 'hash', env: {}, ...o });

/** The store's state, read afresh. */
const state = async (): Promise<Map<string, string>> => fileStore(path.join(sb.dir, 'tmp/rag.json')).state();

/** Change one line of a page's prose. */
const edit = (rel: string, from: string, to: string): void => {
  sb.write(rel, sb.read(rel).replace(from, to));
};

/** The refusal a reindex answers, as its message. */
const refusal = async (o: Partial<ReindexOptions>): Promise<string> => {
  const e = (await run(o).catch((x: unknown) => x)) as Error;
  expect(e).toBeInstanceOf(ReindexRefusal);
  return e.message;
};

describe('reindex', () => {
  it('fills an empty store, writes the corpus, and answers the counts with the store level', async () => {
    const a = await run();
    expect(Object.keys(a)).toEqual(['fingerprint', 'store', 'embedder', 'added', 'changed', 'removed', 'unchanged', 'seconds', 'fresh']);
    expect(a).toMatchObject({ store: STORE, embedder: 'hash', changed: 0, removed: 0, unchanged: 0, fresh: true });
    expect(a.added).toBeGreaterThan(50);
    expect(a.seconds).toBeGreaterThanOrEqual(0);
    const tree = readTree(path.join(sb.dir, 'site/dist/rag'));
    expect(tree.problems).toEqual([]);
    expect(tree.fingerprint).toBe(a.fingerprint);
    expect((await state()).size).toBe(a.added);
    // The lock is let go.
    expect(sb.exists('tmp/rag.json.lock')).toBe(false);
    const again = await run();
    expect(again).toMatchObject({ added: 0, changed: 0, removed: 0, unchanged: a.added, fresh: true });
  });

  it('embeds a changed page again, and with ids leaves every other page as it was, saying the store is not level', async () => {
    const first = await run();
    edit(BREAKER, 'A dependency stops answering and your threads wait.', 'A dependency stops answering and every thread waits.');
    edit(RETRY, '<!--meta block=usage-->', '<!--meta block=usage-->\n\nTry once more, later.');
    const before = await state();
    const one = await run({ ids: ['breaker'] });
    expect(one.changed).toBeGreaterThan(0);
    expect(one.added + one.removed).toBeGreaterThanOrEqual(0);
    expect(one.fingerprint).not.toBe(first.fingerprint);
    // retry is stale and was left alone, so the store does not claim the corpus's fingerprint.
    expect(one.fresh).toBe(false);
    const after = await state();
    for (const [id, sha] of before) if (id.startsWith('retry/')) expect(after.get(id), id).toBe(sha);
    const all = await run();
    expect(all.fresh).toBe(true);
    expect(all.changed + all.added).toBeGreaterThan(0);
  });

  it('writes only the named pages\' documents to the corpus folder, and the whole folder without ids, the same bytes either way', async () => {
    await run();
    const rag = 'site/dist/rag';
    const retryFile = fs.readdirSync(path.join(sb.dir, rag, 'patterns/distributed/resilience/retry'))[0] as string;
    const marker = `${rag}/patterns/distributed/resilience/retry/${retryFile}`;
    sb.write(marker, 'marker');
    edit(BREAKER, 'A dependency stops answering and your threads wait.', 'A dependency stops answering and every thread waits.');
    await run({ ids: ['breaker'] });
    expect(sb.read(marker)).toBe('marker');
    const scoped = readTree(path.join(sb.dir, rag));
    expect(scoped.fingerprint).toBe(readRag(sb.dir).rag?.header.fingerprint);
    await run();
    expect(sb.read(marker)).not.toBe('marker');
    expect(readTree(path.join(sb.dir, rag)).problems).toEqual([]);
  });

  it('records the corpus fingerprint after a scoped run when every other page is level', async () => {
    await run();
    edit(BREAKER, 'A dependency stops answering and your threads wait.', 'A dependency stops answering and every thread waits.');
    const a = await run({ ids: ['breaker'] });
    expect(a.fresh).toBe(true);
  });

  it('removes a stored document its page no longer has, and one of a page the store holds and the corpus does not', async () => {
    const first = await run();
    const store = fileStore(path.join(sb.dir, 'tmp/rag.json'));
    const [one] = await store.vectors();
    const ghost = { ...(one as { row: { doc: string; page: string } }).row, doc: 'ghost/card', page: 'ghost' };
    const stray = { ...(one as { row: { doc: string; page: string } }).row, doc: 'breaker/zzz', page: 'breaker' };
    await store.upsert([
      { row: ghost as never, body: 'x', vector: one?.vector as number[] },
      { row: stray as never, body: 'x', vector: one?.vector as number[] },
    ]);
    const scoped = await run({ ids: ['breaker'] });
    expect(scoped.removed).toBe(1);
    // A store document outside the corpus keeps the store from being level.
    expect(scoped.fresh).toBe(false);
    expect((await state()).has('ghost/card')).toBe(true);
    const gone = await run({ ids: ['ghost'] });
    expect(gone).toMatchObject({ removed: 1, added: 0, changed: 0, fresh: true });
    expect((await state()).size).toBe(first.added);
  });

  it('counts on a dry run and writes nothing: no corpus, no store, no vector', async () => {
    const dry = await run({ dry: true });
    expect(dry.added).toBeGreaterThan(50);
    expect(dry.fresh).toBe(false);
    expect(sb.exists('site/dist/rag')).toBe(false);
    expect(sb.exists('tmp/rag.json')).toBe(false);
    expect(answerLine(dry, true)).toMatch(/^\[reindex\] \+\d+ ~0 -0 =0 \(dry run, nothing written\) in \d+\.\ds; file:tmp\/rag\.json \(hash\), not level with the whole corpus$/);
    const done = await run({ dist: path.join(sb.dir, 'out') });
    expect(sb.exists('out/rag/docs.jsonl')).toBe(true);
    expect(answerLine(done, false)).toMatch(/^\[reindex\] \+\d+ ~0 -0 =0 in \d+\.\ds; file:tmp\/rag\.json \(hash\), fresh$/);
  });

  it('takes the embedder the store records, and DEFAULT_EMBED for a store never written', async () => {
    await run();
    expect((await run({ embed: null })).embedder).toBe('hash');
    // A dry run embeds nothing, so the default embedder's server need not answer; its digest reads as unknown.
    const never = await run({ store: 'file:tmp/other.json', embed: null, dry: true, env: { OLLAMA_HOST: 'http://127.0.0.1:9' } });
    expect(never.embedder).toBe('ollama:qwen3-embedding:8b');
  });

  it('runs one at a time: a held lock is a refusal naming it, and a lock older than an hour or of a dead pid is taken over', async () => {
    const pid = String(process.pid);
    sb.write('tmp/rag.json.lock', `${pid}\n`);
    const held = await refusal({});
    expect(held).toBe(`${LOCK_HELD}tmp/rag.json.lock (pid ${pid}); try again when it finishes`);
    expect(isLockHeld(held)).toBe(true);
    expect(isLockHeld(NO_STORE)).toBe(false);
    expect(sb.read('tmp/rag.json.lock')).toBe(`${pid}\n`);
    const later = (): number => Date.now() + LOCK_STALE_MS + 60_000;
    expect((await run({ now: later })).added).toBeGreaterThan(0);
    expect(sb.exists('tmp/rag.json.lock')).toBe(false);
    // No process runs at a pid above every system's limit.
    sb.write('tmp/rag.json.lock', `${String(2 ** 30)}\n`);
    expect((await run()).unchanged).toBeGreaterThan(0);
    expect(sb.exists('tmp/rag.json.lock')).toBe(false);
  });

  it('lets an error other than a held lock through', () => {
    const dir = path.join(sb.dir, 'locked');
    fs.mkdirSync(dir);
    fs.chmodSync(dir, 0o500);
    try {
      expect(() => takeLock(path.join(dir, 'x.lock'), 'locked/x.lock')).toThrow(/EACCES|EPERM/);
    } finally {
      fs.chmodSync(dir, 0o700);
    }
  });

  it('refuses a call with no store, a store named in no known form, and a store it cannot read', async () => {
    expect(await refusal({ store: null })).toBe(NO_STORE);
    expect(await refusal({ store: '' })).toBe(NO_STORE);
    expect(await refusal({ store: 'bogus:tmp/x' })).toMatch(/bogus/);
    sb.write('tmp/rag.json', '{ not json');
    expect(await refusal({})).toBe('file:tmp/rag.json is not JSON');
    expect(sb.exists('tmp/rag.json.lock')).toBe(false);
  });

  it('syncs from a retrieval set the caller already holds', async () => {
    const first = await run();
    const set = readRag(sb.dir).rag as RagSet;
    // With the content model gone, only the set in hand can be synced from.
    sb.rm(DATA.model);
    expect(await run({ set })).toMatchObject({ unchanged: first.added, fresh: true });
  });

  it('refuses an id that names no page and no stored document', async () => {
    expect(await refusal({ ids: ['breaker', 'nope'] })).toBe('unknown id: nope');
  });

  it('refuses another embedder than the store records, an embedder it does not know, and another build of the model', async () => {
    await run();
    expect(await refusal({ embed: 'ollama:other' })).toBe('file:tmp/rag.json records hash, not ollama:other: the hybrid lane failed: the store records another embedder than the one asked for; make rag-sync re-embeds a whole store');
    expect(await refusal({ store: 'file:tmp/new.json', embed: 'nope:x' })).toMatch(/names no embedder/);
    const store = fileStore(path.join(sb.dir, 'tmp/m.json'));
    await store.reset('ollama:m');
    await store.setDigest('aaa');
    const restore = setTransport({ fetch: () => Promise.resolve(new Response(JSON.stringify({ models: [{ name: 'm:latest', digest: 'bbb' }] }))) });
    try {
      expect(await refusal({ store: 'file:tmp/m.json', embed: null })).toBe(
        'file:tmp/m.json records another build of ollama:m than the one its server runs: the hybrid lane failed: the store records another embedder than the one asked for; make rag-sync re-embeds a whole store',
      );
    } finally {
      restore();
    }
  });

  it('refuses an embedder that does not answer with the lane\'s fixed reason, its own words to the log alone', async () => {
    const lines: string[] = [];
    const restore = setTransport({ fetch: () => Promise.reject(new Error('connect ECONNREFUSED')), sleep: () => Promise.resolve() });
    try {
      const said = await refusal({ store: 'file:tmp/o.json', embed: 'ollama:m', log: (l) => lines.push(l) });
      expect(said).toBe('reindex stopped: the hybrid lane failed: the embedder did not answer; so far +0 ~0 -0 =0; rerun to finish');
      expect(lines).toEqual([expect.stringMatching(/^reindex: batch 1 of \d+ failed: ollama:m: .* did not answer: connect ECONNREFUSED/)]);
      expect(await refusal({ store: 'file:tmp/o.json', embed: 'ollama:m' })).toMatch(/^reindex stopped: /);
    } finally {
      restore();
    }
  });

  it('refuses a page the corpus cannot cut with the corpus\'s own finding, and a tree with no knowledge base', async () => {
    sb.rm(BREAKER);
    expect(await refusal({})).toBe(`${BREAKER}: its RAG documents cannot be built: breaker: cannot read ${BREAKER}`);
    sb.rm(DATA.model);
    expect(await refusal({})).toBe(`the tree holds no knowledge base: no content model at ${DATA.model}`);
  });
});
