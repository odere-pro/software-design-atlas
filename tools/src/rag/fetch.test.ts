/**
 * The published-store fetch over a stubbed `fetch`: a store whose embedder
 * and fingerprint match is written atomically (exit 0); a 404 for the asset,
 * another HTTP status, an unreachable server, a rag.json that is not JSON,
 * names no fingerprint or does not answer, a body that is not a SQLite store,
 * and a store recording another embedder or fingerprint, or another build of
 * the model than the local one (each removed, the store already there left
 * as it was), and a store lock another reindex holds (the store left as it
 * was, no lock left behind by a fetch that succeeds),
 * are each a finding (exit 1); and a missing or non-sqlite `--store` is
 * misuse (exit 2); an error taking the lock other than a held one is
 * thrown, the download still removed. The network is not trusted: a timeout, a body over the
 * size cap (by header or by stream), a missing, malformed or different
 * sha256 beside the asset are each a finding and write nothing; a bare-hex
 * checksum is accepted. The asset name is checked on its own.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { expectFail, expectMisuse, expectPass, makeSandbox, capture, type Sandbox } from '../lib/sandbox.js';
import { PUBLIC_ROOT } from '../site/site-output.js';
import { DEFAULT_EMBED } from './embed.js';
import { assetName, checksumOf, MAX_STORE_BYTES, RELEASE_BASE, spec, specOf } from './fetch.js';
import { LOCK_HELD } from './lock.js';
import { sqliteStore } from './store.js';

const FP = 'abcdef0123456789'.repeat(4);
const EMBED = DEFAULT_EMBED;
const SITE = 'https://site.test/atlas';
const RELEASE = 'https://rel.test/dl';
const NAME = `rag-ollama-qwen3-embedding-8b-${FP.slice(0, 12)}.sqlite`;
const ARGS = ['--store', 'sqlite:tmp/rag.sqlite', '--site', SITE, '--release', RELEASE];

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
});
afterEach(() => sb.cleanup());

/** The bytes of a store that records `embedder` and `fingerprint`. */
async function storeBytes(embedder: string, fingerprint: string | null, digest: string | null = null): Promise<Uint8Array> {
  const file = sb.write('src.sqlite', '');
  fs.rmSync(file);
  const store = sqliteStore(file);
  if (embedder === '') await store.state();
  else await store.reset(embedder);
  await store.setFingerprint(fingerprint);
  if (digest !== null) await store.setDigest(digest);
  await store.close();
  return fs.readFileSync(file);
}

/** A fetch answering from a map of URL to status and body; an absent URL is a thrown network error. */
function stub(routes: Record<string, { status: number; body: string | Uint8Array }>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const hit = routes[String(input)];
    if (hit === undefined) throw new Error('connection refused');
    return new Response(hit.body, { status: hit.status });
  }) as typeof fetch;
}

const sha = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');

/** The asset and its checksum file, the checksum in sha256sum format unless `sum` says otherwise. */
const asset = (body: Uint8Array, sum: string = `${sha(body)}  ${NAME}\n`) => ({
  [`${RELEASE}/${NAME}`]: { status: 200, body },
  [`${RELEASE}/${NAME}.sha256`]: { status: 200, body: sum },
});

const header = (body: string, status = 200) => ({ [`${SITE}/rag/rag.json`]: { status, body } });
const goodHeader = header(JSON.stringify({ fingerprint: FP }));

describe('assetName', () => {
  it('slugs the embedder and keeps 12 hex of the fingerprint', () => {
    expect(assetName('ollama:qwen3-embedding:8b', FP)).toBe(NAME);
    expect(assetName('ollama:nomic-embed-text', FP)).toBe(`rag-ollama-nomic-embed-text-${FP.slice(0, 12)}.sqlite`);
    expect(assetName('openai-compatible:BGE-M3:Latest', FP)).toBe(`rag-openai-compatible-bge-m3-latest-${FP.slice(0, 12)}.sqlite`);
  });
});

describe('checksumOf', () => {
  const hex = 'a'.repeat(64);
  it('reads sha256sum format and a bare hex, and refuses another file or junk', () => {
    expect(checksumOf(`${hex.toUpperCase()}  ${NAME}\n`, NAME)).toBe(hex);
    expect(checksumOf(`${hex} *${NAME}`, NAME)).toBe(hex);
    expect(checksumOf(`${hex}\n`, NAME)).toBe(hex);
    expect(checksumOf(`${hex}  other.sqlite`, NAME)).toBeNull();
    expect(checksumOf('not a checksum', NAME)).toBeNull();
  });
});

describe('rag-fetch trust', () => {
  const got = async (routes: Record<string, { status: number; body: string | Uint8Array }>, f?: typeof fetch) =>
    capture(specOf(f ?? stub({ ...goodHeader, ...routes })), ARGS, sb.dir);

  it('accepts a bare-hex checksum', async () => {
    const b = await storeBytes(EMBED, FP);
    expectPass(await got(asset(b, sha(b))));
  });

  it('refuses a missing checksum file and writes nothing', async () => {
    const b = await storeBytes(EMBED, FP);
    const r = await got({ [`${RELEASE}/${NAME}`]: { status: 200, body: b }, [`${RELEASE}/${NAME}.sha256`]: { status: 404, body: '' } });
    expectFail(r, `${NAME} has no checksum beside it`);
    expect(sb.exists('tmp/rag.sqlite')).toBe(false);
    expect(sb.exists('tmp/rag.sqlite.download')).toBe(false);
  });

  it('refuses a checksum file that cannot be fetched', async () => {
    const b = await storeBytes(EMBED, FP);
    const r = await got({ [`${RELEASE}/${NAME}`]: { status: 200, body: b } });
    expectFail(r, 'has no checksum beside it');
    expect(sb.exists('tmp/rag.sqlite')).toBe(false);
  });

  it('refuses a malformed checksum file', async () => {
    const r = await got(asset(await storeBytes(EMBED, FP), 'garbage'));
    expectFail(r, `${NAME}.sha256 is not a sha256 checksum`);
    expect(sb.exists('tmp/rag.sqlite')).toBe(false);
  });

  it('refuses a checksum that differs and never opens the body', async () => {
    const r = await got(asset(await storeBytes(EMBED, FP), `${'0'.repeat(64)}  ${NAME}`));
    expectFail(r, 'does not hash to the sha256 beside it');
    expect(r.err).not.toContain(sb.dir);
    expect(sb.exists('tmp/rag.sqlite')).toBe(false);
    expect(sb.exists('tmp/rag.sqlite.download')).toBe(false);
  });

  it('refuses a content-length over the cap before reading the body', async () => {
    const f = (async (input: string | URL | Request) => {
      if (String(input).endsWith('rag.json')) return new Response(JSON.stringify({ fingerprint: FP }));
      return new Response('x', { headers: { 'content-length': String(MAX_STORE_BYTES + 1) } });
    }) as typeof fetch;
    const r = await got({}, f);
    expectFail(r, 'over the');
    expect(sb.exists('tmp/rag.sqlite')).toBe(false);
  });

  it('stops a streamed body that passes the cap whatever its header says', async () => {
    const chunk = new Uint8Array(64 * 1024 * 1024);
    let sent = 0;
    const f = (async (input: string | URL | Request) => {
      if (String(input).endsWith('rag.json')) return new Response(JSON.stringify({ fingerprint: FP }));
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          sent += 1;
          c.enqueue(chunk);
        },
      });
      return new Response(body);
    }) as typeof fetch;
    const r = await got({}, f);
    expectFail(r, 'passed the');
    expect(sent).toBeLessThan(8);
    expect(sb.exists('tmp/rag.sqlite')).toBe(false);
  });

  it('abandons a request that outlives the timeout', async () => {
    const f = ((input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('rag.json')) return Promise.resolve(new Response(JSON.stringify({ fingerprint: FP })));
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('the operation timed out')));
      });
    }) as typeof fetch;
    const r = await capture(specOf(f, 20), ARGS, sb.dir);
    expectFail(r, 'timed out');
    expect(sb.exists('tmp/rag.sqlite')).toBe(false);
  });
});

describe('rag-fetch', () => {
  it('writes a store whose embedder and fingerprint match, and leaves no temporary file', async () => {
    const f = stub({ ...goodHeader, ...asset(await storeBytes(EMBED, FP)) });
    const r = await capture(specOf(f), ARGS, sb.dir);
    expectPass(r);
    expect(r.out).toContain(NAME);
    expect(sb.exists('tmp/rag.sqlite')).toBe(true);
    expect(sb.exists('tmp/rag.sqlite.download')).toBe(false);
    expect(sb.exists('tmp/rag.sqlite.lock')).toBe(false);
  });

  it('leaves the store as it was while another reindex holds its lock, and removes the download', async () => {
    sb.write('tmp/rag.sqlite', 'old');
    sb.write('tmp/rag.sqlite.lock', `${String(process.pid)}\n`);
    const f = stub({ ...goodHeader, ...asset(await storeBytes(EMBED, FP)) });
    const r = await capture(specOf(f), ARGS, sb.dir);
    expectFail(r, `${LOCK_HELD}tmp/rag.sqlite.lock (pid ${String(process.pid)}); try again when it finishes`);
    expect(sb.read('tmp/rag.sqlite')).toBe('old');
    expect(sb.read('tmp/rag.sqlite.lock')).toBe(`${String(process.pid)}\n`);
    expect(sb.exists('tmp/rag.sqlite.download')).toBe(false);
  });

  it('lets an error taking the lock other than a held lock through, and removes the download', async () => {
    sb.write('tmp/rag.sqlite', 'old');
    fs.symlinkSync('rag.sqlite.lock', `${sb.dir}/tmp/rag.sqlite.lock`);
    const f = stub({ ...goodHeader, ...asset(await storeBytes(EMBED, FP)) });
    await expect(capture(specOf(f), ARGS, sb.dir)).rejects.toThrow(/ELOOP/);
    expect(sb.read('tmp/rag.sqlite')).toBe('old');
    expect(sb.exists('tmp/rag.sqlite.download')).toBe(false);
  });

  it('replaces a store already there', async () => {
    sb.write('tmp/rag.sqlite', 'old');
    sb.write('tmp/rag.sqlite-wal', 'old');
    const f = stub({ ...goodHeader, ...asset(await storeBytes(EMBED, FP)) });
    expectPass(await capture(specOf(f), ARGS, sb.dir));
    expect(sb.exists('tmp/rag.sqlite-wal')).toBe(false);
  });

  it('accepts site and release addresses with a trailing slash', async () => {
    const f = stub({ ...goodHeader, ...asset(await storeBytes(EMBED, FP)) });
    expectPass(await capture(specOf(f), ['--store', 'sqlite:tmp/rag.sqlite', '--site', `${SITE}/`, '--release', `${RELEASE}/`], sb.dir));
  });

  it('names the keyword lane on a 404 for the asset and writes nothing', async () => {
    const f = stub({ ...goodHeader, [`${RELEASE}/${NAME}`]: { status: 404, body: 'Not Found' } });
    const r = await capture(specOf(f), ARGS, sb.dir);
    expectFail(r, `no published store for corpus ${FP.slice(0, 12)}; the keyword lane answers until the nightly run publishes one`);
    expect(sb.exists('tmp/rag.sqlite')).toBe(false);
  });

  it('reads an answer with no body as an empty one', async () => {
    const f = (async (input: string | URL | Request) => {
      if (String(input).endsWith('rag.json')) return new Response(JSON.stringify({ fingerprint: FP }));
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    expectFail(await capture(specOf(f), ARGS, sb.dir), 'no published store');
  });

  it('reports another HTTP status for the asset', async () => {
    const f = stub({ ...goodHeader, [`${RELEASE}/${NAME}`]: { status: 500, body: '' } });
    expectFail(await capture(specOf(f), ARGS, sb.dir), 'HTTP 500');
  });

  it('reports an asset server that does not answer', async () => {
    expectFail(await capture(specOf(stub(goodHeader)), ARGS, sb.dir), 'connection refused');
  });

  it('reports a rag.json that is unreachable, not 200, not JSON or without a fingerprint', async () => {
    expectFail(await capture(specOf(stub({})), ARGS, sb.dir), 'did not answer');
    expectFail(await capture(specOf(stub(header('', 503))), ARGS, sb.dir), 'HTTP 503');
    expectFail(await capture(specOf(stub(header('not json'))), ARGS, sb.dir), 'is not JSON');
    expectFail(await capture(specOf(stub(header('{}'))), ARGS, sb.dir), 'names no hex fingerprint');
    expectFail(await capture(specOf(stub(header('null'))), ARGS, sb.dir), 'names no hex fingerprint');
    expectFail(await capture(specOf(stub(header('{"fingerprint":"nothex"}'))), ARGS, sb.dir), 'names no hex fingerprint');
  });

  it('removes a store that records another embedder', async () => {
    const f = stub({ ...goodHeader, ...asset(await storeBytes('hash', FP)) });
    expectFail(await capture(specOf(f), ARGS, sb.dir), 'records embedder hash');
    expect(sb.exists('tmp/rag.sqlite')).toBe(false);
  });

  it('removes a store that records another build of the model than the local one, and keeps one at the same build', async () => {
    const bytes = await storeBytes(EMBED, FP, 'aaa');
    const local = (digest: string): void => {
      vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify({ models: [{ name: 'qwen3-embedding:8b', digest }] }))));
    };
    try {
      local('bbb');
      expectFail(await capture(specOf(stub({ ...goodHeader, ...asset(bytes) })), ARGS, sb.dir), 'records ollama:qwen3-embedding:8b at digest aaa, and the local model is at bbb');
      expect(sb.exists('tmp/rag.sqlite')).toBe(false);
      local('aaa');
      expectPass(await capture(specOf(stub({ ...goodHeader, ...asset(bytes) })), ARGS, sb.dir));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('checks a download before it replaces the store, so a mismatched or broken asset leaves the store it found', async () => {
    const live = await storeBytes(EMBED, FP);
    sb.write('tmp/rag.sqlite', '');
    fs.writeFileSync(`${sb.dir}/tmp/rag.sqlite`, live);
    const other = stub({ ...goodHeader, ...asset(await storeBytes('hash', FP)) });
    expectFail(await capture(specOf(other), ARGS, sb.dir), 'records embedder hash');
    const broken = stub({ ...goodHeader, ...asset(new TextEncoder().encode('this is not a database file at all, just text')) });
    const r = await capture(specOf(broken), ARGS, sb.dir);
    expectFail(r, `${NAME} is not a RAG store: sqlite:tmp/rag.sqlite cannot be opened as a SQLite RAG store`);
    expect(fs.readFileSync(`${sb.dir}/tmp/rag.sqlite`).equals(Buffer.from(live))).toBe(true);
    expect(fs.readdirSync(`${sb.dir}/tmp`)).toEqual(['rag.sqlite']);
  });

  it('removes a store that records no embedder', async () => {
    const f = stub({ ...goodHeader, ...asset(await storeBytes('', FP)) });
    expectFail(await capture(specOf(f), ARGS, sb.dir), 'records embedder none');
  });

  it('reports a request that fails with something other than an Error', async () => {
    const f = (async (input: string | URL | Request) => {
      if (String(input).endsWith('rag.json')) return new Response(JSON.stringify({ fingerprint: FP }));
      return Promise.reject('refused');
    }) as typeof fetch;
    expectFail(await capture(specOf(f), ARGS, sb.dir), 'refused');
  });

  it('defaults to the published site, the latest release and DEFAULT_EMBED', async () => {
    const f = stub({
      [`${PUBLIC_ROOT}rag/rag.json`]: { status: 200, body: JSON.stringify({ fingerprint: FP }) },
      [`${RELEASE_BASE}/${NAME}`]: { status: 404, body: '' },
    });
    expectFail(await capture(specOf(f), ['--store', 'sqlite:tmp/rag.sqlite'], sb.dir), 'no published store');
  });

  it('removes a store that records another fingerprint, or none', async () => {
    for (const fp of ['0'.repeat(64), null]) {
      const f = stub({ ...goodHeader, ...asset(await storeBytes(EMBED, fp)) });
      expectFail(await capture(specOf(f), ARGS, sb.dir), 'not ollama:qwen3-embedding:8b');
      expect(sb.exists('tmp/rag.sqlite')).toBe(false);
    }
  });

  it('removes a body that is not a SQLite store', async () => {
    const f = stub({ ...goodHeader, ...asset(new TextEncoder().encode('this is not a database file at all, just text')) });
    expectFail(await capture(specOf(f), ARGS, sb.dir), 'is not a RAG store');
    expect(sb.exists('tmp/rag.sqlite')).toBe(false);
  });

  it('is misuse without --store, with a file: store or with an unknown embedder', async () => {
    expectMisuse(await capture(specOf(stub({})), [], sb.dir));
    expectMisuse(await capture(specOf(stub({})), ['--store', 'file:tmp/rag.json'], sb.dir));
    expectMisuse(await capture(specOf(stub({})), ['--store', 'sqlite:tmp/rag.sqlite', '--embed', 'nope:x'], sb.dir));
  });

  it('fetches through the global fetch by default', async () => {
    const f = vi.fn(stub({ ...goodHeader, [`${RELEASE}/${NAME}`]: { status: 404, body: '' } }));
    vi.stubGlobal('fetch', f);
    try {
      expectFail(await capture(spec, ARGS, sb.dir), 'no published store');
      expect(f).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
