import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { parseArgs } from '../kb/args.js';
import { Session } from '../kb/cli.js';
import { Corpus } from '../kb/corpus.js';
import { PASSAGE_MAX } from '../kb/ops.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { makeSandbox, rmTree, type Sandbox } from '../lib/sandbox.js';

import { hashEmbedder, setTransport } from './embed.js';
import { citeOfDoc, embedFailure, FAILED, failedText, HybridLane, NO_STORE, passageOf, storeStampOf, type LaneOptions, type Ranked } from './lane.js';
import { docsOf, ragOf, type RagDoc, type RagRow } from './rag.js';
import { fileStore } from './store.js';
import { sync } from './sync.js';

let sb: Sandbox;
let root: string;
let fingerprint: string;
const STORE = 'tmp/rag.json';

const treeDocs = (): { row: RagRow; body: string }[] => {
  const set = ragOf(new Corpus(root));
  return set.rows.map((row, i) => ({ row, body: set.docs[i]?.body as string }));
};

const logged = (env: Record<string, string>): { lane: HybridLane; lines: string[] } => {
  const lines: string[] = [];
  return { lane: new HybridLane(root, env, (l) => lines.push(l)), lines };
};

const session = (...argv: string[]): Session => new Session(new Corpus(root), parseArgs(argv));

const hybrid = (r: Ranked): Extract<Ranked, { lane: 'hybrid' }> => {
  expect(r.lane, r.fallback ?? '').toBe('hybrid');
  return r as Extract<Ranked, { lane: 'hybrid' }>;
};

beforeAll(async () => {
  sb = makeSandbox();
  root = sb.dir;
  writeRecordFixture(root);
  fingerprint = ragOf(new Corpus(root)).header.fingerprint;
  await sync({ docs: treeDocs(), store: fileStore(path.join(root, STORE)), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint });
});
afterAll(() => sb.cleanup());

describe('passageOf', () => {
  it('quotes a document below its title and breadcrumb, cut at a word', () => {
    const of = (body: string): string => passageOf({ body } as RagDoc);
    expect(of('# Breaker · Trade-offs\n\n> Pattern · Network\n\n- one\n- two\n')).toBe('- one\n- two');
    expect(of('# Breaker\n\nNo breadcrumb.')).toBe('No breadcrumb.');
    const long = of(`# T\n\n> b\n\n${'words '.repeat(200)}`);
    expect(long).toMatch(/^(words )+words…$/);
    expect(long.length).toBeLessThanOrEqual(PASSAGE_MAX + 1);
    expect(long.length).toBeGreaterThan(PASSAGE_MAX - 10);
    expect(of(`# T\n\n${'x'.repeat(PASSAGE_MAX)}`)).toBe('x'.repeat(PASSAGE_MAX));
  });
});

describe('rank', () => {
  it('ranks over a fresh store, each page with its matched line and its nearest document\'s citation', async () => {
    const { lane, lines } = logged({ ATLAS_RAG_STORE: `file:${STORE}` });
    const s = session();
    const r = hybrid(await lane.rank('threads hang dependency', s, 3));
    expect(r.store).toEqual({ path: `file:${STORE}`, embedder: 'hash', fingerprint, fresh: true, staleDocs: 0 });
    expect(r.settings).toBe('confidence-gated, k=10, weight=0.95, threshold=1.025, slot=2; the keyword ranking kept, sure of its first page');
    expect(r.pages.length).toBeLessThanOrEqual(3);
    const first = r.pages[0];
    expect(first?.node.id).toBe('breaker');
    expect(first?.why).toBe('A dependency stops answering and your threads wait.');
    const live = docsOf(s.corpus, s.corpus.need('breaker')).find((d) => d.meta.doc === first?.doc?.id) as RagDoc;
    expect(first?.doc).toEqual({ id: live.meta.doc, path: expect.stringMatching(/^patterns\/.*\.md$/) as string, cite: citeOfDoc(live) });
    expect(lines).toEqual([]);
  });

  it('keeps to the session\'s filters and the limit, a page the vectors alone reached with no line', async () => {
    const { lane } = logged({ ATLAS_RAG_STORE: `file:${STORE}` });
    const all = hybrid(await lane.rank('zzyzx qwvx plugh', session(), 4));
    expect(all.pages).toHaveLength(4);
    expect(all.pages.every((p) => p.why === null && p.doc !== null)).toBe(true);
    const live = ragOf(new Corpus(root)).docs;
    for (const p of all.pages) expect(p.passage).toBe(passageOf(live.find((d) => d.meta.doc === p.doc?.id) as RagDoc));
    expect(all.settings).toMatch(/; fused with the vector ranking$/);
    const hazards = hybrid(await lane.rank('zzyzx qwvx plugh', session('--kind', 'hazard'), 50));
    expect(hazards.pages.length).toBeGreaterThan(0);
    expect(hazards.pages.every((p) => p.node.kind === 'hazard')).toBe(true);
  });

  it('reports a stale store, counts what it lacks, and gives a document the live corpus lacks no citation', async () => {
    const STALE = 'tmp/stale.json';
    const docs = treeDocs();
    const store = fileStore(path.join(root, STALE));
    await sync({ docs, store, embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint: 'an-older-corpus' });
    const first = docs[0] as { row: RagRow; body: string };
    await store.remove([first.row.doc, (docs[1] as { row: RagRow }).row.doc]);
    await store.upsert([{ row: { ...first.row, doc: `${first.row.page}/gone`, sha256: 'x' }, body: '', vector: (await hashEmbedder.embed(['zzyzx qwvx plugh']))[0] as number[] }]);
    const { lane, lines } = logged({ ATLAS_RAG_STORE: `file:${STALE}` });
    const r = hybrid(await lane.rank('zzyzx qwvx plugh', session(), 50));
    expect(r.store).toEqual({ path: `file:${STALE}`, embedder: 'hash', fingerprint: 'an-older-corpus', fresh: false, staleDocs: 2 });
    expect(lines).toEqual([]);
    const gone = r.pages.find((p) => p.doc?.id === `${first.row.page}/gone`);
    expect(gone?.doc).toEqual({ id: `${first.row.page}/gone`, path: first.row.path, cite: null });
    expect(gone?.passage).toBeNull();
    const before = (await store.vectors()).length;
    const breaker = (await store.vectors()).filter((v) => v.row.page === 'breaker').map((v) => v.id);
    expect(breaker.length).toBeGreaterThan(0);
    await store.remove(breaker);
    const t = fs.statSync(path.join(root, STALE)).mtime;
    fs.utimesSync(path.join(root, STALE), t, new Date(t.getTime() + 5000));
    const kept = hybrid(await lane.rank('threads hang dependency', session(), 5));
    expect(kept.pages[0]).toMatchObject({ node: { id: 'breaker' }, doc: null });
    expect(kept.store.staleDocs).toBe(2 + breaker.length);
    expect(lines).toEqual([`file:${STALE} changed on disk; read ${String(before - breaker.length)} vectors again`]);
  });

  it('reads the store again when a sync rewrites it, with one log line, and keeps it otherwise', async () => {
    const LIVE = 'tmp/live.json';
    const docs = treeDocs();
    await sync({ docs: docs.slice(1), store: fileStore(path.join(root, LIVE)), embedder: hashEmbedder, batch: 64, dryRun: false });
    const { lane, lines } = logged({ ATLAS_RAG_STORE: `file:${LIVE}`, ATLAS_RAG_EMBED: 'hash' });
    const first = await lane.vectors(`file:${LIVE}`);
    expect(await lane.vectors(`file:${LIVE}`)).toBe(first);
    expect(hybrid(await lane.rank('retry', session(), 5)).store).toMatchObject({ fresh: false, staleDocs: 1 });
    await sync({ docs, store: fileStore(path.join(root, LIVE)), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint });
    const file = path.join(root, LIVE);
    const t = fs.statSync(file).mtime;
    fs.utimesSync(file, t, new Date(t.getTime() + 5000));
    expect(hybrid(await lane.rank('retry', session(), 5)).store).toMatchObject({ fresh: true, staleDocs: 0 });
    expect(lines).toEqual([`file:${LIVE} changed on disk; read ${String(docs.length)} vectors again`]);
  });

  it('falls back with a fixed reason and no pages when no store is set, or the store or the embedder fails, the error\'s own words to the log', async () => {
    sb.write('tmp/broken.json', '{ not json');
    const cases: [Record<string, string>, string, string[]][] = [
      [{}, NO_STORE, []],
      [{ ATLAS_RAG_STORE: '' }, NO_STORE, []],
      [{ ATLAS_RAG_STORE: 'ftp:x' }, failedText(FAILED.storeSetting), ['the hybrid lane failed: --store ftp:x names no store; known schemes: file:<path>, sqlite:<path>']],
      [{ ATLAS_RAG_STORE: 'file:tmp/nothing.json' }, failedText(FAILED.storeEmpty), ['the hybrid lane failed: file:tmp/nothing.json holds no vectors; fill it with make rag-sync']],
      [{ ATLAS_RAG_STORE: 'file:tmp/broken.json' }, 'the hybrid lane failed: the store is unreadable', ['the hybrid lane failed: file:tmp/broken.json is not JSON']],
      [
        { ATLAS_RAG_STORE: `file:${STORE}`, ATLAS_RAG_EMBED: 'ollama:x' },
        'the hybrid lane failed: the store records another embedder than the one asked for',
        [`the hybrid lane failed: file:${STORE} holds hash vectors, not ATLAS_RAG_EMBED's ollama:x`],
      ],
    ];
    for (const [env, why, log] of cases) {
      const { lane, lines } = logged(env);
      expect(await lane.rank('threads hang dependency', session(), 5), JSON.stringify(env)).toEqual({ lane: 'keyword', store: null, fallback: why, settings: null, pages: null });
      expect(lines, JSON.stringify(env)).toEqual(log);
    }
    const spy = vi.spyOn(hashEmbedder, 'embed').mockRejectedValueOnce('no route to host');
    const failed = logged({ ATLAS_RAG_STORE: `file:${STORE}` });
    const r = await failed.lane.rank('threads hang dependency', session(), 5);
    spy.mockRestore();
    expect(r).toMatchObject({ lane: 'keyword', fallback: 'the hybrid lane failed: the embedder failed', store: { fresh: true }, pages: null });
    expect(failed.lines).toEqual(['the hybrid lane failed: no route to host']);
  });

  it('names a store that records an embedder this program does not know, and an error past the store as unexpected', async () => {
    const ODD = 'tmp/odd.json';
    await sync({ docs: treeDocs(), store: fileStore(path.join(root, ODD)), embedder: { name: 'carrier-pigeon:m', embed: hashEmbedder.embed }, batch: 64, dryRun: false, fingerprint });
    const odd = logged({ ATLAS_RAG_STORE: `file:${ODD}` });
    expect((await odd.lane.rank('retry', session(), 5)).fallback).toBe(failedText(FAILED.unknownEmbedder));
    expect(odd.lines).toEqual([expect.stringMatching(/^the hybrid lane failed: --embed carrier-pigeon:m names no embedder/)]);
    const { lane, lines } = logged({ ATLAS_RAG_STORE: `file:${STORE}` });
    const broken = { ...session(), get corpus(): never {
      throw new Error('disk on fire');
    } } as unknown as Parameters<HybridLane['rank']>[1];
    expect((await lane.rank('retry', broken, 5)).fallback).toBe('the hybrid lane failed: an unexpected error, named on stderr');
    expect(lines).toEqual(['the hybrid lane failed: disk on fire']);
  });

  it('falls back as another embedder\'s store when its vectors are narrower than the query\'s, the store still reported', async () => {
    const NARROW = 'tmp/narrow.json';
    const narrow = { name: 'hash', embed: (texts: readonly string[]) => hashEmbedder.embed(texts).then((vs) => vs.map((v) => v.slice(0, 3))) };
    await sync({ docs: treeDocs(), store: fileStore(path.join(root, NARROW)), embedder: narrow, batch: 64, dryRun: false, fingerprint });
    const { lane, lines } = logged({ ATLAS_RAG_STORE: `file:${NARROW}` });
    const r = await lane.rank('threads hang dependency', session(), 5);
    expect(r).toMatchObject({ lane: 'keyword', fallback: failedText(FAILED.otherEmbedder), store: { path: `file:${NARROW}`, embedder: 'hash' }, settings: null, pages: null });
    expect(r.store).not.toBeNull();
    expect(lines).toEqual([expect.stringMatching(/^the hybrid lane failed: stored vector \S+ is 3 wide; the query vector is \d+ wide$/)]);
  });

  it('falls back when the embedder times out, the store still reported, and keeps a provider\'s answer out of the fallback', async () => {
    const OLLAMA = 'tmp/ollama.json';
    await sync({ docs: treeDocs(), store: fileStore(path.join(root, OLLAMA)), embedder: { name: 'ollama:m', embed: hashEmbedder.embed }, batch: 64, dryRun: false, fingerprint });
    const restore = setTransport({
      timeoutMs: 5,
      sleep: () => Promise.resolve(),
      fetch: (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error))),
    });
    try {
      const { lane, lines } = logged({ ATLAS_RAG_STORE: `file:${OLLAMA}` });
      const r = await lane.rank('threads hang dependency', session(), 5);
      expect(r).toMatchObject({ lane: 'keyword', store: { embedder: 'ollama:m', fresh: true }, fallback: 'the hybrid lane failed: the embedder did not answer', settings: null, pages: null });
      expect(lines).toEqual(['the hybrid lane failed: ollama:m: http://localhost:11434/api/embed did not answer within 5 ms after 4 tries']);
    } finally {
      restore();
    }
    const refuse = setTransport({ sleep: () => Promise.resolve(), fetch: () => Promise.resolve(new Response('secret key sk-123 is invalid', { status: 401 })) });
    try {
      const { lane, lines } = logged({ ATLAS_RAG_STORE: `file:${OLLAMA}` });
      expect((await lane.rank('threads hang dependency', session(), 5)).fallback).toBe('the hybrid lane failed: the embedder refused the question');
      expect(lines[0]).toContain('secret key sk-123');
    } finally {
      refuse();
    }
  });

  it('moves the reranker\'s pick to rank 1 when ATLAS_RAG_RERANK names one, and keeps the order when it fails', async () => {
    const STORE_ENV = { ATLAS_RAG_STORE: `file:${STORE}` };
    const plain = hybrid(await logged(STORE_ENV).lane.rank('zzyzx qwvx plugh', session(), 4));
    const second = plain.pages[1]?.node.id as string;
    const env = { ...STORE_ENV, ATLAS_RAG_RERANK: 'ollama:r' };
    const answers = (body: unknown, status = 200): (() => void) => setTransport({ fetch: () => Promise.resolve(new Response(JSON.stringify(body), { status })) });
    const picking = (token: string): unknown => ({ logprobs: [{ top_logprobs: [{ token, logprob: -0.01 }] }] });
    const idsOf = (r: Ranked): string[] => hybrid(r).pages.map((p) => p.node.id);
    let restore = answers(picking('B'));
    try {
      const r = await logged(env).lane.rank('zzyzx qwvx plugh', session(), 4);
      expect(idsOf(r)).toEqual([second, ...idsOf(plain).filter((id) => id !== second)]);
      expect(r.settings).toBe(`${plain.settings}; ${second} moved to rank 1 by ollama:r`);
      restore();
      restore = answers(picking('A'));
      const same = await logged(env).lane.rank('zzyzx qwvx plugh', session(), 4);
      expect(idsOf(same)).toEqual(idsOf(plain));
      expect(same.settings).toBe(`${plain.settings}; order left as it was by ollama:r`);
      restore();
      restore = answers({ error: 'model "r" not found' }, 404);
      const { lane, lines } = logged(env);
      const failed = await lane.rank('zzyzx qwvx plugh', session(), 4);
      expect(idsOf(failed)).toEqual(idsOf(plain));
      expect(failed).toMatchObject({ fallback: null, settings: `${plain.settings}; the reranker failed, so the order stands` });
      expect(lines).toEqual([expect.stringMatching(/^the reranker failed, so the order stands: ollama:r: HTTP 404 from /)]);
    } finally {
      restore();
    }
  });

  it('falls back when the store records another build of its model than the live one, and answers when the two agree', async () => {
    const BUILD = 'tmp/build.json';
    const store = fileStore(path.join(root, BUILD));
    await sync({ docs: treeDocs(), store, embedder: { name: 'ollama:m', embed: hashEmbedder.embed }, batch: 64, dryRun: false, fingerprint, digest: 'aaa' });
    const serve = (digest: string): (() => void) =>
      setTransport({
        sleep: () => Promise.resolve(),
        fetch: (url, init) => {
          if (String(url).endsWith('/api/tags')) return Promise.resolve(new Response(JSON.stringify({ models: [{ name: 'm:latest', digest }] })));
          const input = (JSON.parse(String(init?.body)) as { input: string[] }).input;
          return hashEmbedder.embed(input).then((embeddings) => new Response(JSON.stringify({ embeddings })));
        },
      });
    let restore = serve('bbb');
    try {
      const { lane, lines } = logged({ ATLAS_RAG_STORE: `file:${BUILD}` });
      expect((await lane.rank('threads hang dependency', session(), 3)).fallback).toBe(failedText(FAILED.otherEmbedder));
      expect(lines).toEqual([`the hybrid lane failed: file:${BUILD} holds ollama:m vectors at digest aaa, and the live model is at bbb`]);
    } finally {
      restore();
    }
    restore = serve('aaa');
    try {
      expect(hybrid(await logged({ ATLAS_RAG_STORE: `file:${BUILD}` }).lane.rank('threads hang dependency', session(), 3)).store.embedder).toBe('ollama:m');
    } finally {
      restore();
    }
  });

  it('reindexes the stale pages first under ATLAS_RAG_REINDEX=auto, within its cap, and answers a stale store when the reindex is refused', async () => {
    const page = path.join(root, 'docs/patterns/distributed/resilience/breaker.md');
    const before = fs.readFileSync(page, 'utf8');
    const AUTO = 'tmp/auto.json';
    await sync({ docs: treeDocs(), store: fileStore(path.join(root, AUTO)), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint });
    try {
      fs.writeFileSync(page, before.replace('A dependency stops answering and your threads wait.', 'A dependency stops answering and every thread waits.'));
      const env = { ATLAS_RAG_STORE: `file:${AUTO}`, ATLAS_RAG_REINDEX: 'auto' };
      const capped = new HybridLane(root, env, () => undefined, 0);
      expect(hybrid(await capped.rank('threads hang dependency', session(), 3)).store.fresh).toBe(false);
      sb.write(`${AUTO}.lock`, `${String(process.pid)}\n`);
      const held = logged(env);
      expect(hybrid(await held.lane.rank('threads hang dependency', session(), 3)).store.fresh).toBe(false);
      expect(held.lines).toEqual([`ATLAS_RAG_REINDEX=auto did not reindex: another reindex holds ${AUTO}.lock (pid ${String(process.pid)}); try again when it finishes`]);
      sb.rm(`${AUTO}.lock`);
      const { lane, lines } = logged(env);
      const r = hybrid(await lane.rank('threads hang dependency', session(), 3));
      expect(r.store).toMatchObject({ fresh: true, staleDocs: 0 });
      expect(lines[0]).toMatch(/^reindexed breaker before answering: \+\d+ ~[1-9]\d* -\d+$/);
      expect(lines.slice(1)).toEqual([expect.stringMatching(new RegExp(`^file:${AUTO} changed on disk; read \\d+ vectors again$`))]);
    } finally {
      fs.writeFileSync(page, before);
    }
  });

  it('runs an injected reindex in place of reindex.ts, and answers the stale store when it throws', async () => {
    const STUBBED = 'tmp/stubbed.json';
    await sync({ docs: treeDocs().slice(1), store: fileStore(path.join(root, STUBBED)), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint });
    const env = { ATLAS_RAG_STORE: `file:${STUBBED}`, ATLAS_RAG_REINDEX: 'auto' };
    const lacking = (treeDocs()[0] as { row: RagRow }).row.page;
    const calls: unknown[] = [];
    const lines: string[] = [];
    const reindex = vi.fn((o: unknown) => {
      calls.push(o);
      return Promise.resolve({ added: 1, changed: 0, removed: 0 });
    }) as unknown as NonNullable<LaneOptions['reindex']>;
    const lane = new HybridLane(root, env, (l) => lines.push(l), undefined, { reindex });
    expect(hybrid(await lane.rank('threads hang dependency', session(), 3)).store.staleDocs).toBe(1);
    expect(calls).toEqual([expect.objectContaining({ root, store: `file:${STUBBED}`, embed: 'hash', ids: [lacking] })]);
    expect(lines).toEqual([`reindexed ${lacking} before answering: +1 ~0 -0`]);
    const refused = vi.fn(() => Promise.reject(new Error('the store is busy'))) as unknown as typeof reindex;
    const failed = { lines: [] as string[] };
    const other = new HybridLane(root, env, (l) => failed.lines.push(l), undefined, { reindex: refused });
    expect(hybrid(await other.rank('threads hang dependency', session(), 3)).store.staleDocs).toBe(1);
    expect(failed.lines).toEqual(['ATLAS_RAG_REINDEX=auto did not reindex: the store is busy']);
  });

  it('embeds a repeated question once, keeps the most recently asked up to its cap, and embeds again after the store is read again', async () => {
    const KEPT = 'tmp/kept.json';
    await sync({ docs: treeDocs(), store: fileStore(path.join(root, KEPT)), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint });
    const spy = vi.spyOn(hashEmbedder, 'embed');
    try {
      const lane = new HybridLane(root, { ATLAS_RAG_STORE: `file:${KEPT}` }, () => undefined, undefined, { queryCacheMax: 2 });
      const s = session();
      const asked = async (...qs: string[]): Promise<string[]> => {
        spy.mockClear();
        for (const q of qs) hybrid(await lane.rank(q, s, 3));
        return spy.mock.calls.map((c) => (c[0] as string[])[0] as string);
      };
      const first = hybrid(await lane.rank('retry', s, 3));
      expect(await asked('retry')).toEqual([]);
      expect(hybrid(await lane.rank('retry', s, 3))).toEqual(first);
      expect(await asked('queue', 'retry', 'storm', 'retry', 'queue')).toEqual(['queue', 'storm', 'queue']);
      const file = path.join(root, KEPT);
      const t = fs.statSync(file).mtime;
      fs.utimesSync(file, t, new Date(t.getTime() + 5000));
      expect(await asked('queue')).toEqual(['queue']);
    } finally {
      spy.mockRestore();
    }
  });

  it('answers a question a run before it asked with no embedder, from the store\'s digest and the disk', async () => {
    const DISK = 'tmp/disk.json';
    await sync({ docs: treeDocs(), store: fileStore(path.join(root, DISK)), embedder: { name: 'ollama:m', embed: hashEmbedder.embed }, batch: 64, dryRun: false, fingerprint, digest: 'aaa' });
    const env = { ATLAS_RAG_STORE: `file:${DISK}` };
    const urls: string[] = [];
    const answering = setTransport({
      sleep: () => Promise.resolve(),
      fetch: (url, init) => {
        urls.push(String(url));
        if (String(url).endsWith('/api/tags')) return Promise.resolve(new Response('{}'));
        return hashEmbedder.embed((JSON.parse(String(init?.body)) as { input: string[] }).input).then((embeddings) => new Response(JSON.stringify({ embeddings })));
      },
    });
    fs.mkdirSync(path.join(root, 'node_modules'));
    try {
      const first = hybrid(await logged(env).lane.rank('threads hang dependency', session(), 3));
      expect(urls.filter((u) => u.endsWith('/api/embed'))).toHaveLength(1);
      answering();
      const silent = setTransport({ sleep: () => Promise.resolve(), fetch: () => Promise.reject(new Error('ECONNREFUSED')) });
      try {
        expect(hybrid(await logged(env).lane.rank('threads hang dependency', session(), 3))).toEqual(first);
        expect((await logged(env).lane.rank('another question', session(), 3)).fallback).toBe(failedText(FAILED.noAnswer));
        expect((await logged({ ...env, ATLAS_QUERY_CACHE: 'off' }).lane.rank('threads hang dependency', session(), 3)).fallback).toBe(failedText(FAILED.noAnswer));
      } finally {
        silent();
      }
    } finally {
      answering();
      rmTree(path.join(root, 'node_modules'));
    }
  });

  it('asks for the question\'s embedding before it reads the vectors, once, whether or not it fails', async () => {
    const order: string[] = [];
    const { lane } = logged({ ATLAS_RAG_STORE: `file:${STORE}` });
    const read = lane.vectors.bind(lane);
    vi.spyOn(lane, 'vectors').mockImplementation(async (storeArg, onEmbedder) => {
      const v = await read(storeArg, onEmbedder);
      order.push('vectors read');
      return v;
    });
    const spy = vi.spyOn(hashEmbedder, 'embed').mockImplementationOnce(() => {
      order.push('embedded');
      return Promise.reject(new Error('no route to host'));
    });
    try {
      expect((await lane.rank('threads hang dependency', session(), 3)).fallback).toBe(failedText(FAILED.embedderFailed));
      expect(order).toEqual(['embedded', 'vectors read']);
      expect(spy).toHaveBeenCalledTimes(1);
      hybrid(await lane.rank('threads hang dependency', session(), 3));
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('reads an embedder\'s failure from its kind and status: an unreadable body, and a rate limit or server fault after the retries', async () => {
    const OLLAMA = 'tmp/ollama-kinds.json';
    await sync({ docs: treeDocs(), store: fileStore(path.join(root, OLLAMA)), embedder: { name: 'ollama:m', embed: hashEmbedder.embed }, batch: 64, dryRun: false, fingerprint });
    const answers: [Response, (typeof FAILED)[keyof typeof FAILED]][] = [
      [new Response('not json'), FAILED.badAnswer],
      [new Response('slow down', { status: 429 }), FAILED.embedderFailed],
      [new Response('busy', { status: 503 }), FAILED.embedderFailed],
    ];
    for (const [response, reason] of answers) {
      const restore = setTransport({ sleep: () => Promise.resolve(), fetch: () => Promise.resolve(response.clone()) });
      try {
        const { lane } = logged({ ATLAS_RAG_STORE: `file:${OLLAMA}` });
        expect((await lane.rank('threads hang dependency', session(), 5)).fallback).toBe(failedText(reason));
      } finally {
        restore();
      }
    }
  });

  it('names the case study the slot placed in its settings', async () => {
    const shortener = (await fileStore(path.join(root, STORE)).vectors()).find((v) => v.row.page === 'shortener') as { vector: ArrayLike<number> };
    const spy = vi.spyOn(hashEmbedder, 'embed').mockResolvedValueOnce([Array.from(shortener.vector)]);
    try {
      const r = hybrid(await logged({ ATLAS_RAG_STORE: `file:${STORE}` }).lane.rank('threads hang dependency', session(), 5));
      expect(r.settings).toMatch(/; case study shortener placed at rank 2$/);
      expect(r.pages[1]?.node.id).toBe('shortener');
    } finally {
      spy.mockRestore();
    }
  });

  it('embeds the query as written and scores it lower-cased', async () => {
    const spy = vi.spyOn(hashEmbedder, 'embed');
    try {
      await logged({ ATLAS_RAG_STORE: `file:${STORE}` }).lane.rank('  Threads HANG ', session(), 5);
      expect(spy).toHaveBeenCalledWith(['Threads HANG'], 'query', undefined);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('embedFailure', () => {
  it('reads each failure embed.ts throws as one fixed reason', () => {
    expect(embedFailure('ollama:m: http://h/api/embed did not answer: ECONNREFUSED')).toBe(FAILED.noAnswer);
    expect(embedFailure('ollama:m: http://h/api/embed did not answer within 5 ms after 4 tries')).toBe(FAILED.noAnswer);
    expect(embedFailure('ollama:m: HTTP 400 from http://h/api/embed: model "x" not found')).toBe(FAILED.refused);
    expect(embedFailure('openai:m: HTTP 401 from https://h/v1/embeddings: bad key')).toBe(FAILED.refused);
    expect(embedFailure('ollama:m: HTTP 429 from http://h/api/embed after 4 tries: slow down')).toBe(FAILED.embedderFailed);
    expect(embedFailure('ollama:m: HTTP 503 from http://h/api/embed after 4 tries: busy')).toBe(FAILED.embedderFailed);
    expect(embedFailure('ollama:m: HTTP 200 from http://h/api/embed is not JSON')).toBe(FAILED.badAnswer);
    expect(embedFailure('ollama:m: HTTP 200 from http://h/api/embed holds no embeddings array of 1 vectors')).toBe(FAILED.badAnswer);
    expect(embedFailure('no route to host')).toBe(FAILED.embedderFailed);
  });
});

describe('the default lane and the retrieval set', () => {
  it('takes the hybrid lane when ATLAS_RAG_STORE names a store, and the keyword lane when it is unset or empty', () => {
    expect(logged({ ATLAS_RAG_STORE: `file:${STORE}` }).lane.defaultLane()).toBe('hybrid');
    expect(logged({ ATLAS_RAG_STORE: `file:${STORE}` }).lane.storeArg()).toBe(`file:${STORE}`);
    for (const env of [{}, { ATLAS_RAG_STORE: '' }]) {
      expect(logged(env).lane.defaultLane()).toBe('keyword');
      expect(logged(env).lane.storeArg()).toBeNull();
    }
  });

  it('keeps the cut while the corpus object is the same, and makes it again for another', async () => {
    const { lane } = logged({});
    const corpus = new Corpus(root);
    const one = await lane.cut(corpus);
    expect(await lane.cut(corpus)).toBe(one);
    expect(one.docs.get('breaker/card')).toMatchObject({ page: 'breaker', cite: null });
    const other = await lane.cut(new Corpus(root));
    expect(other).not.toBe(one);
    expect(other.fingerprint).toBe(one.fingerprint);
  });

  it('shares one load and one cut between calls that arrive together, each question still embedded', async () => {
    const { lane, lines } = logged({ ATLAS_RAG_STORE: `file:${STORE}` });
    const s = session();
    const answers = await Promise.all(['retry', 'queue', 'storm', 'breaker'].map((q) => lane.rank(q, s, 3)));
    expect(answers.map((a) => a.lane)).toEqual(['hybrid', 'hybrid', 'hybrid', 'hybrid']);
    expect(lane.loads).toBe(2);
    expect(lines).toEqual([]);
    const alone = hybrid(await logged({ ATLAS_RAG_STORE: `file:${STORE}` }).lane.rank('storm', session(), 3));
    expect(hybrid(answers[2] as Ranked).pages.map((p) => p.node.id)).toEqual(alone.pages.map((p) => p.node.id));
  });

  it('gives the embedder at once to a call that joins a load whose embedder is open', async () => {
    const { lane } = logged({});
    const told: string[] = [];
    let late: Promise<unknown> = Promise.resolve();
    const first = await lane.vectors(`file:${STORE}`, () => {
      late = lane.vectors(`file:${STORE}`, (embedder) => told.push(embedder.name));
    });
    expect(await late).toBe(first);
    expect(told).toEqual([hashEmbedder.name]);
    expect(lane.loads).toBe(1);
  });

  it('fails every call that shared a failed load, and loads again for the next', async () => {
    const LATER = 'tmp/later.json';
    const { lane } = logged({ ATLAS_RAG_STORE: `file:${LATER}` });
    const failed = await Promise.all([lane.rank('retry', session(), 3), lane.rank('queue', session(), 3)]);
    expect(failed.map((a) => a.fallback)).toEqual([failedText(FAILED.storeEmpty), failedText(FAILED.storeEmpty)]);
    await sync({ docs: treeDocs(), store: fileStore(path.join(root, LATER)), embedder: hashEmbedder, batch: 64, dryRun: false, fingerprint });
    hybrid(await lane.rank('retry', session(), 3));
  });

  it('makes a cut again after one that failed', async () => {
    const { lane } = logged({});
    const corpus = new Corpus(root);
    const spy = vi.spyOn(corpus, 'cached').mockImplementationOnce(() => {
      throw new Error('EMFILE');
    });
    await expect(lane.cut(corpus)).rejects.toThrow('EMFILE');
    spy.mockRestore();
    expect((await lane.cut(corpus)).fingerprint).toBe(fingerprint);
  });

  it('counts each load that walks every document: a retrieval set cut, a store read, and nothing it kept', async () => {
    const { lane } = logged({ ATLAS_RAG_STORE: `file:${STORE}` });
    expect(lane.loads).toBe(0);
    const corpus = new Corpus(root);
    await lane.cut(corpus);
    await lane.cut(corpus);
    expect(lane.loads).toBe(1);
    await lane.vectors(`file:${STORE}`);
    await lane.vectors(`file:${STORE}`);
    expect(lane.loads).toBe(2);
    await lane.rank('retry', session(), 5);
    expect(lane.loads).toBe(3);
  });
});

describe('citeOfDoc', () => {
  it('cites a document\'s own element, else its first pinned one, else its block, else nothing', () => {
    const corpus = new Corpus(root);
    const docs = docsOf(corpus, corpus.need('breaker'));
    const byDoc = (id: string): RagDoc => docs.find((d) => d.meta.doc === id) as RagDoc;
    const card = byDoc('breaker/card');
    expect(citeOfDoc(card)).toBeNull();
    const withElement = docs.find((d) => d.meta.element !== null) as RagDoc;
    expect(citeOfDoc(withElement)).toMatch(new RegExp(`^breaker#${withElement.meta.element as string}@[0-9a-f]{8}$`));
    const meta = (over: Partial<RagDoc['meta']>): RagDoc => ({ ...card, meta: { ...card.meta, ...over } });
    expect(citeOfDoc(meta({ element: null, cite: ['breaker#usage', 'breaker#usage-p-1@0000abcd'] }))).toBe('breaker#usage-p-1@0000abcd');
    expect(citeOfDoc(meta({ element: 'usage-x', cite: ['breaker#usage', 'breaker#usage-p-1@0000abcd'] }))).toBe('breaker#usage-p-1@0000abcd');
    expect(citeOfDoc(meta({ element: null, cite: ['breaker#usage'] }))).toBe('breaker#usage');
  });
});

describe('storeStampOf', () => {
  it('changes when the store file or its WAL changes, and reads a missing file as -', () => {
    const file = path.join(root, 'tmp/stamp.sqlite');
    expect(storeStampOf(file)).toBe('-|-');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'x');
    expect(storeStampOf(file)).toMatch(/^1:[\d.]+\|-$/);
    fs.writeFileSync(`${file}-wal`, '');
    expect(storeStampOf(file)).toMatch(/^1:[\d.]+\|-$/);
    fs.writeFileSync(`${file}-wal`, 'yy');
    expect(storeStampOf(file)).toMatch(/^1:[\d.]+\|2:[\d.]+$/);
  });
});
