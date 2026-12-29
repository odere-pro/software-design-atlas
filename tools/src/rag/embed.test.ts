/**
 * The embedders: the `hash` vector's width, length, determinism and what it
 * counts; the `ollama` and `openai-compatible` adapters against a stubbed
 * `fetch` (request URL, body and headers, the base URL from the environment,
 * the batching, the index order, and every error path); the retry schedule,
 * the give-up, the refusal to retry a 4xx and the timeout, through a stubbed
 * sleep; the `--embed` names and the refusal of an unknown one; the default
 * embedder the Makefile names; the model digest Ollama's model list gives
 * and when two digests name two models; and cosine. Every test runs with a sleep that
 * does not wait, so a retried failure costs no real backoff.
 *
 * Two live smoke tests embed through a real Ollama server, once through its
 * native /api/embed and once through its OpenAI-compatible /v1. They run only
 * when KB_EMBED_LIVE is `1`, against the server at OLLAMA_HOST or at
 * localhost:11434 with DEFAULT_MODEL pulled, and skip everywhere else, CI
 * included, so the default run opens no connection.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { UsageError } from '../lib/gate.js';
import { REPO_ROOT } from '../lib/sandbox.js';
import {
  compatibleBase,
  cosine,
  cosineWithNorms,
  digestOf,
  DEFAULT_EMBED,
  DEFAULT_MODEL,
  EmbedError,
  embedderOf,
  HASH_DIMS,
  hashEmbedder,
  hashVector,
  keepAliveOf,
  normOf,
  OLLAMA_BATCH,
  OLLAMA_NUM_CTX,
  ollamaBase,
  ollamaDigest,
  otherDigest,
  QUERY_KEEP_ALIVE,
  REQUEST_TIMEOUT_MS,
  LEAST_TIMEOUT_MS,
  timeoutMsOf,
  RETRY_DELAYS_MS,
  setTransport,
} from './embed.js';

/** Every wait the stubbed sleep was asked for, in order. */
const slept: number[] = [];
let restoreTransport: () => void;
beforeAll(() => {
  restoreTransport = setTransport({ sleep: (ms) => Promise.resolve(void slept.push(ms)) });
});
afterAll(() => restoreTransport());

const norm = (v: readonly number[]): number => Math.hypot(...v);

describe('hashVector', () => {
  it('is a unit vector of the hash width, the same on every call', () => {
    const v = hashVector('A breaker opens after failures.');
    expect(v).toHaveLength(HASH_DIMS);
    expect(norm(v)).toBeCloseTo(1, 12);
    expect(hashVector('A breaker opens after failures.')).toEqual(v);
  });

  it('counts lower-cased words in any script and ignores punctuation', () => {
    expect(hashVector('Breaker, BREAKER! breaker?')).toEqual(hashVector('breaker breaker breaker'));
    expect(hashVector('Größe')).toEqual(hashVector('größe'));
    expect(cosine(hashVector('retry retry storm'), hashVector('retry storm'))).toBeLessThan(1);
  });

  it('is all zeros for a text with no word', () => {
    expect(hashVector(' -- ! ')).toEqual(new Array<number>(HASH_DIMS).fill(0));
  });
});

describe('hashEmbedder and embedderOf', () => {
  it('embeds a batch in order under the name hash, documents and queries alike', async () => {
    expect(hashEmbedder.name).toBe('hash');
    expect(await hashEmbedder.embed(['one', 'two'])).toEqual([hashVector('one'), hashVector('two')]);
    expect(await hashEmbedder.embed(['one'], 'query')).toEqual([hashVector('one')]);
    expect(embedderOf('hash')).toBe(hashEmbedder);
  });

  it('names each embedder by its whole --embed value', () => {
    expect(embedderOf('ollama:nomic-embed-text', {}).name).toBe('ollama:nomic-embed-text');
    expect(embedderOf('ollama:bge-m3:latest', {}).name).toBe('ollama:bge-m3:latest');
    expect(embedderOf('openai-compatible:nomic-embed-text', {}).name).toBe('openai-compatible:nomic-embed-text');
    expect(embedderOf('openai-compatible:bge-m3:latest', {}).name).toBe('openai-compatible:bge-m3:latest');
    expect(embedderOf(DEFAULT_EMBED, {}).name).toBe(`ollama:${DEFAULT_MODEL}`);
  });

  it('refuses an unknown scheme and a missing model as misuse', () => {
    for (const name of ['cohere:embed-v4', 'voyage:voyage-3.5', 'openai:text-embedding-3-small', 'nomic-embed-text', 'constructor:x', ':x', '']) {
      expect(() => embedderOf(name, {})).toThrow(UsageError);
    }
    expect(() => embedderOf('cohere:embed-v4', {})).toThrow('known: hash, ollama:<model>, openai-compatible:<model>');
    expect(() => embedderOf('ollama:', {})).toThrow('names no model');
    expect(() => embedderOf('ollama: ', {})).toThrow(UsageError);
    expect(() => embedderOf('openai-compatible:', {})).toThrow('names no model');
  });

  it('reads the process environment when no env is given', () => {
    vi.stubEnv('ATLAS_EMBED_URL', 'http://gpu-box:8080/v1');
    expect(embedderOf('openai-compatible:m').url).toBe('http://gpu-box:8080/v1/embeddings');
    vi.unstubAllEnvs();
  });

  it('names where each embedder sends its requests, and none for hash', () => {
    expect(hashEmbedder.url).toBeUndefined();
    expect(embedderOf('ollama:m', {}).url).toBe('http://localhost:11434/api/embed');
    expect(embedderOf('openai-compatible:m', {}).url).toBe('http://localhost:11434/v1/embeddings');
  });
});

describe('the default embedder', () => {
  it('is the qwen3 8b model through Ollama', () => {
    expect(DEFAULT_MODEL).toBe('qwen3-embedding:8b');
    expect(DEFAULT_EMBED).toBe('ollama:qwen3-embedding:8b');
  });

  it('is the one the Makefile defaults RAG_EMBED to', () => {
    const lines = fs.readFileSync(path.join(REPO_ROOT, 'Makefile'), 'utf8').split('\n');
    expect(lines).toContain(`RAG_EMBED ?= ${DEFAULT_EMBED}`);
  });
});

/** One request the stubbed `fetch` received. */
interface Asked {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** Stubs `fetch` with `answer`, which turns each request into a Response or throws; returns what was asked. */
function network(answer: (a: Asked) => Response): Asked[] {
  const asked: Asked[] = [];
  vi.stubGlobal('fetch', (url: string, init: { headers: Record<string, string>; body: string }) => {
    const a: Asked = { url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> };
    asked.push(a);
    return Promise.resolve(answer(a));
  });
  return asked;
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

/** A distinct two-number vector per text, so order is checkable. */
const vec = (text: string): number[] => [text.length, Number(text.replace(/\D/g, '') || '0')];

describe('ollama', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts model, input and a wide context to /api/embed with no key', async () => {
    const asked = network((a) => json({ embeddings: (a.body['input'] as string[]).map(vec) }));
    const e = embedderOf('ollama:nomic-embed-text', {});
    expect(await e.embed(['a1', 'bb2'])).toEqual([vec('a1'), vec('bb2')]);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.url).toBe('http://localhost:11434/api/embed');
    expect(asked[0]?.body).toEqual({ model: 'nomic-embed-text', input: ['a1', 'bb2'], options: { num_ctx: OLLAMA_NUM_CTX } });
    expect(asked[0]?.headers).toEqual({ 'content-type': 'application/json' });
  });

  it('sends at most 32 texts a request and keeps the order across requests', async () => {
    const asked = network((a) => json({ embeddings: (a.body['input'] as string[]).map(vec) }));
    const texts = Array.from({ length: OLLAMA_BATCH + 1 }, (_, i) => `t${String(i)}`);
    expect(await embedderOf('ollama:bge-m3', {}).embed(texts, 'query')).toEqual(texts.map(vec));
    expect(asked.map((a) => (a.body['input'] as string[]).length)).toEqual([32, 1]);
    expect(asked[1]?.body['input']).toEqual(['t32']);
    expect(asked.every((a) => !('input_type' in a.body))).toBe(true);
  });

  it('asks the server to keep the model loaded after a question, and leaves that to the server for a document', async () => {
    const asked = network(() => json({ embeddings: [[1]] }));
    const sent = async (env: Record<string, string>, kind?: 'query' | 'document'): Promise<unknown> => {
      await embedderOf('ollama:m', env).embed(['x'], kind);
      return asked.at(-1)?.body['keep_alive'];
    };
    expect(await sent({}, 'query')).toBe(QUERY_KEEP_ALIVE);
    expect(await sent({}, 'document')).toBeUndefined();
    expect(await sent({})).toBeUndefined();
    expect(await sent({ ATLAS_EMBED_KEEP_ALIVE: '2h' }, 'query')).toBe('2h');
    expect(await sent({ ATLAS_EMBED_KEEP_ALIVE: 'server' }, 'query')).toBeUndefined();
    expect('keep_alive' in (asked.at(-1)?.body as object)).toBe(false);
  });

  it('reads ATLAS_EMBED_KEEP_ALIVE as a duration, a number of seconds or `server`, and anything else as unset', () => {
    const of = (v: string): string | number | null => keepAliveOf({ ATLAS_EMBED_KEEP_ALIVE: v });
    expect(['90s', '1h30m', '-1m', '1.5h', ' 10m ', '500ms'].map(of)).toEqual(['90s', '1h30m', '-1m', '1.5h', '10m', '500ms']);
    expect(['-1', '0', '600'].map(of)).toEqual([-1, 0, 600]);
    expect(of('server')).toBeNull();
    expect(['', 'soon', '30 m', '10x'].map(of)).toEqual(Array(4).fill(QUERY_KEEP_ALIVE));
    expect(keepAliveOf({})).toBe(QUERY_KEEP_ALIVE);
  });

  it('makes no request for no texts', async () => {
    const asked = network(() => json({ embeddings: [] }));
    expect(await embedderOf('ollama:bge-m3', {}).embed([])).toEqual([]);
    expect(asked).toHaveLength(0);
  });

  it('reads OLLAMA_HOST the way Ollama does', async () => {
    const asked = network(() => json({ embeddings: [[1]] }));
    await embedderOf('ollama:m', { OLLAMA_HOST: 'http://127.0.0.1:11434/' }).embed(['x']);
    expect(asked[0]?.url).toBe('http://127.0.0.1:11434/api/embed');
    expect(ollamaBase({})).toBe('http://localhost:11434');
    expect(ollamaBase({ OLLAMA_HOST: '  ' })).toBe('http://localhost:11434');
    expect(ollamaBase({ OLLAMA_HOST: '127.0.0.1' })).toBe('http://127.0.0.1:11434');
    expect(ollamaBase({ OLLAMA_HOST: '0.0.0.0:8080' })).toBe('http://0.0.0.0:8080');
    expect(ollamaBase({ OLLAMA_HOST: 'gpu-box:80' })).toBe('http://gpu-box');
    expect(ollamaBase({ OLLAMA_HOST: 'https://ollama.example.com' })).toBe('https://ollama.example.com');
  });

  it('throws an Error naming the model and status on a non-2xx answer', async () => {
    network(() => json({ error: 'model "nope" not found, try pulling it first' }, 404));
    const p = embedderOf('ollama:nope', {}).embed(['x']);
    await expect(p).rejects.toThrow(/^ollama:nope: HTTP 404 from http:\/\/localhost:11434\/api\/embed: .*not found/);
    await expect(embedderOf('ollama:nope', {}).embed(['x'])).rejects.not.toBeInstanceOf(UsageError);
  });

  it('throws on a body that is not JSON or not the embeddings shape', async () => {
    const bodies: Response[] = [
      new Response('<html>', { status: 200 }),
      json(null),
      json({}),
      json({ embeddings: [[1]] }),
      json({ embeddings: [[1], []] }),
      json({ embeddings: [[1], ['a']] }),
      json({ embeddings: 'no' }),
    ];
    for (const body of bodies) {
      network(() => body);
      await expect(embedderOf('ollama:m', {}).embed(['x', 'y'])).rejects.toThrow(/^ollama:m: HTTP 200 from /);
      vi.unstubAllGlobals();
    }
  });

  it('throws an Error naming the model when the server does not answer', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
    await expect(embedderOf('ollama:m', {}).embed(['x'])).rejects.toThrow('ollama:m: http://localhost:11434/api/embed did not answer: fetch failed');
    vi.stubGlobal('fetch', () => Promise.reject('refused'));
    await expect(embedderOf('ollama:m', {}).embed(['x'])).rejects.toThrow('did not answer: refused');
  });
});

/** An OpenAI-shaped answer for the texts of a request, in reverse index order. */
const reversed = (a: Asked): Response =>
  json({ object: 'list', data: (a.body['input'] as string[]).map((t, index) => ({ object: 'embedding', embedding: vec(t), index })).reverse(), model: a.body['model'] });

describe('openai-compatible', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts model and input to <base>/embeddings with no auth header and no input type', async () => {
    const asked = network(reversed);
    const e = embedderOf('openai-compatible:nomic-embed-text', {});
    expect(await e.embed(['a1', 'bb2', 'ccc3'])).toEqual([vec('a1'), vec('bb2'), vec('ccc3')]);
    await e.embed(['q'], 'query');
    expect(asked[0]?.url).toBe('http://localhost:11434/v1/embeddings');
    expect(asked.map((a) => a.body)).toEqual([
      { model: 'nomic-embed-text', input: ['a1', 'bb2', 'ccc3'] },
      { model: 'nomic-embed-text', input: ['q'] },
    ]);
    expect(asked[0]?.headers).toEqual({ 'content-type': 'application/json' });
  });

  it('sends ATLAS_EMBED_KEY as a bearer only when it is set', async () => {
    const asked = network(reversed);
    await embedderOf('openai-compatible:m', { ATLAS_EMBED_KEY: ' sk-local ' }).embed(['x']);
    await embedderOf('openai-compatible:m', { ATLAS_EMBED_KEY: '  ' }).embed(['x']);
    expect(asked[0]?.headers).toEqual({ 'content-type': 'application/json', authorization: 'Bearer sk-local' });
    expect(asked[1]?.headers).toEqual({ 'content-type': 'application/json' });
  });

  it('reads the base from ATLAS_EMBED_URL, trimmed and without one trailing slash', async () => {
    const asked = network(reversed);
    await embedderOf('openai-compatible:m', { ATLAS_EMBED_URL: ' http://127.0.0.1:8080/v1/ ' }).embed(['x']);
    expect(asked[0]?.url).toBe('http://127.0.0.1:8080/v1/embeddings');
    expect(compatibleBase({})).toBe('http://localhost:11434/v1');
    expect(compatibleBase({ ATLAS_EMBED_URL: '   ' })).toBe('http://localhost:11434/v1');
    expect(compatibleBase({ ATLAS_EMBED_URL: 'http://localhost:1234/v1' })).toBe('http://localhost:1234/v1');
  });

  it('sends at most 32 texts a request and keeps the order across requests', async () => {
    const asked = network(reversed);
    const texts = Array.from({ length: OLLAMA_BATCH * 2 + 1 }, (_, i) => `t${String(i)}`);
    expect(await embedderOf('openai-compatible:m', {}).embed(texts)).toEqual(texts.map(vec));
    expect(asked.map((a) => (a.body['input'] as string[]).length)).toEqual([32, 32, 1]);
    expect(asked[2]?.body['input']).toEqual(['t64']);
  });

  it('makes no request for no texts', async () => {
    const asked = network(reversed);
    expect(await embedderOf('openai-compatible:m', {}).embed([])).toEqual([]);
    expect(asked).toHaveLength(0);
  });

  it('retries a 429 and answers the try that succeeds', async () => {
    slept.length = 0;
    let n = 0;
    const asked = network((a) => {
      n += 1;
      return n === 1 ? json({ error: { message: 'Rate limit reached' } }, 429) : reversed(a);
    });
    expect(await embedderOf('openai-compatible:m', {}).embed(['x'])).toEqual([vec('x')]);
    expect(asked).toHaveLength(2);
    expect(slept).toEqual([1000]);
    slept.length = 0;
  });

  it('fails at once on a 400, quoting at most 200 characters of the body', async () => {
    const body = `${'a'.repeat(200)}TAIL-NEVER-QUOTED`;
    const asked = network(() => new Response(body, { status: 400 }));
    const p = embedderOf('openai-compatible:m', {}).embed(['x']);
    await expect(p).rejects.toThrow(`openai-compatible:m: HTTP 400 from http://localhost:11434/v1/embeddings: ${'a'.repeat(200)}`);
    await expect(embedderOf('openai-compatible:m', {}).embed(['x'])).rejects.not.toThrow('TAIL');
    expect(asked).toHaveLength(2);
  });

  it('throws on a body that is not JSON', async () => {
    network(() => new Response('', { status: 200 }));
    await expect(embedderOf('openai-compatible:m', {}).embed(['x'])).rejects.toThrow('openai-compatible:m: HTTP 200 from http://localhost:11434/v1/embeddings is not JSON');
  });

  it('throws on a data array of the wrong length, index or vector', async () => {
    const bodies: Response[] = [
      json({}),
      json(null),
      json({ data: [{ embedding: [1], index: 0 }] }),
      json({ data: [{ embedding: [1], index: 0 }, { embedding: [2], index: 0 }] }),
      json({ data: [{ embedding: [1], index: 0 }, { embedding: [2] }] }),
      json({ data: [{ embedding: [1], index: 0 }, { embedding: 'v', index: 1 }] }),
    ];
    for (const body of bodies) {
      network(() => body);
      await expect(embedderOf('openai-compatible:m', {}).embed(['x', 'y'])).rejects.toThrow('openai-compatible:m: HTTP 200 from http://localhost:11434/v1/embeddings holds no data array of 2 indexed embeddings');
      vi.unstubAllGlobals();
    }
  });
});

describe('retries and the timeout', () => {
  beforeEach(() => {
    slept.length = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    slept.length = 0;
  });

  it('waits 1s, 2s and 4s between tries and answers the first that succeeds', async () => {
    expect(RETRY_DELAYS_MS).toEqual([1000, 2000, 4000]);
    expect(REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(LEAST_TIMEOUT_MS).toBe(1_000);
    expect(timeoutMsOf({})).toBe(REQUEST_TIMEOUT_MS);
    expect(timeoutMsOf({ ATLAS_EMBED_TIMEOUT_MS: ' 180000 ' })).toBe(180_000);
    expect(timeoutMsOf({ ATLAS_EMBED_TIMEOUT_MS: '999' })).toBe(REQUEST_TIMEOUT_MS);
    expect(timeoutMsOf({ ATLAS_EMBED_TIMEOUT_MS: '1000' })).toBe(1_000);
    expect(timeoutMsOf({ ATLAS_EMBED_TIMEOUT_MS: '30s' })).toBe(REQUEST_TIMEOUT_MS);
    expect(timeoutMsOf({ ATLAS_EMBED_TIMEOUT_MS: '-5000' })).toBe(REQUEST_TIMEOUT_MS);
    let n = 0;
    const asked = network(() => {
      n += 1;
      if (n === 1) return json({ error: 'busy' }, 503);
      if (n === 2) return json({ error: 'slow down' }, 429);
      if (n === 3) return json({ error: 'bad gateway' }, 502);
      return json({ embeddings: [[1]] });
    });
    expect(await embedderOf('ollama:m', {}).embed(['x'])).toEqual([[1]]);
    expect(asked).toHaveLength(4);
    expect(slept).toEqual([1000, 2000, 4000]);
  });

  it('retries a request that does not answer, and gives up after the third retry', async () => {
    let n = 0;
    vi.stubGlobal('fetch', () => {
      n += 1;
      return Promise.reject(new TypeError('fetch failed'));
    });
    await expect(embedderOf('ollama:m', {}).embed(['x'])).rejects.toThrow('ollama:m: http://localhost:11434/api/embed did not answer: fetch failed after 4 tries');
    expect(n).toBe(4);
    expect(slept).toEqual([1000, 2000, 4000]);
    slept.length = 0;
    network(() => json({ error: 'overloaded' }, 500));
    await expect(embedderOf('ollama:m', {}).embed(['x'])).rejects.toThrow(/^ollama:m: HTTP 500 from http:\/\/localhost:11434\/api\/embed after 4 tries: .*overloaded/);
  });

  it('fails at once on a 4xx other than 429', async () => {
    const asked = network(() => json({ error: 'bad input' }, 400));
    await expect(embedderOf('ollama:m', {}).embed(['x'])).rejects.toThrow(/^ollama:m: HTTP 400 from http:\/\/localhost:11434\/api\/embed: .*bad input/);
    expect(asked).toHaveLength(1);
    expect(slept).toEqual([]);
  });

  it('abandons a request that outlasts the timeout, and retries it', async () => {
    const restore = setTransport({ sleep: (ms) => Promise.resolve(void slept.push(ms)), timeoutMs: 5 });
    let n = 0;
    vi.stubGlobal('fetch', (_url: string, init: { signal: AbortSignal }) => {
      n += 1;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason as Error));
      });
    });
    try {
      await expect(embedderOf('ollama:m', {}).embed(['x'])).rejects.toThrow('ollama:m: http://localhost:11434/api/embed did not answer within 5 ms after 4 tries');
      expect(n).toBe(4);
    } finally {
      restore();
      restoreTransport = setTransport({ sleep: (ms) => Promise.resolve(void slept.push(ms)) });
    }
  });

  it('drops the request in flight when its signal aborts, tries no other, and makes none under a signal already aborted', async () => {
    let n = 0;
    vi.stubGlobal('fetch', (_url: string, init: { signal: AbortSignal }) => {
      n += 1;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason as Error));
      });
    });
    for (const name of ['ollama:m', 'openai-compatible:m']) {
      n = 0;
      const cancel = new AbortController();
      const asked = embedderOf(name, {}).embed(['x'], 'query', cancel.signal);
      cancel.abort(new Error('given up'));
      await expect(asked, name).rejects.toThrow('given up');
      expect(n, name).toBe(1);
      await expect(embedderOf(name, {}).embed(['x'], 'query', cancel.signal), name).rejects.toThrow('given up');
      expect(n, name).toBe(1);
    }
    expect(slept).toEqual([]);
  });

  it('sleeps for real and fetches the global fetch by default', async () => {
    restoreTransport();
    vi.useFakeTimers();
    try {
      let n = 0;
      network(() => {
        n += 1;
        return n === 1 ? json({}, 503) : json({ embeddings: [[2]] });
      });
      const p = embedderOf('ollama:m', {}).embed(['x']);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await p).toEqual([[2]]);
    } finally {
      vi.useRealTimers();
      restoreTransport = setTransport({ sleep: (ms) => Promise.resolve(void slept.push(ms)) });
    }
  });
});

describe('the model digest', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Answer every fetch with `body` as JSON at `status`, keeping each URL asked. */
  const tags = (body: unknown, status = 200): string[] => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      urls.push(url);
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    });
    return urls;
  };

  it('reads the digest of a model from /api/tags, a name without a tag being :latest', async () => {
    const urls = tags({ models: [{ name: 'other:latest', digest: 'x' }, { name: 'nomic-embed-text:latest', digest: 'abc' }, { model: 'bge-m3:v2', digest: 'def' }] });
    expect(await ollamaDigest('nomic-embed-text', { OLLAMA_HOST: 'gpu:11434' })).toBe('abc');
    expect(await ollamaDigest('bge-m3:v2', {})).toBe('def');
    expect(await embedderOf('ollama:nomic-embed-text', {}).digest?.()).toBe('abc');
    expect(urls[0]).toBe('http://gpu:11434/api/tags');
  });

  it('reads null when the list does not name the model, gives it no digest, is not a list, or the server fails', async () => {
    tags({ models: [{ name: 'm:latest', digest: '' }, { name: 'n:latest' }] });
    expect(await ollamaDigest('m', {})).toBeNull();
    expect(await ollamaDigest('n', {})).toBeNull();
    expect(await ollamaDigest('gone', {})).toBeNull();
    tags({ models: 'none' });
    expect(await ollamaDigest('m', {})).toBeNull();
    tags(null);
    expect(await ollamaDigest('m', {})).toBeNull();
    tags({}, 500);
    expect(await ollamaDigest('m', {})).toBeNull();
    vi.stubGlobal('fetch', () => Promise.reject(new Error('down')));
    expect(await ollamaDigest('m', {})).toBeNull();
  });

  it('is null for an embedder with no digest or one whose digest throws, and two digests differ only when both are known', async () => {
    expect(await digestOf(hashEmbedder)).toBeNull();
    expect(await digestOf({ ...hashEmbedder, digest: () => Promise.reject(new Error('x')) })).toBeNull();
    expect(await digestOf({ ...hashEmbedder, digest: () => Promise.resolve('d') })).toBe('d');
    expect(otherDigest('a', 'b')).toBe(true);
    expect(otherDigest('a', 'a')).toBe(false);
    expect(otherDigest(null, 'b')).toBe(false);
    expect(otherDigest('a', null)).toBe(false);
  });
});

describe('cosine', () => {
  it('is 1 for one direction, 0 at right angles and 0 against a zero vector', () => {
    expect(cosine([1, 2], [2, 4])).toBeCloseTo(1, 12);
    expect(cosine([1, 0], [0, 3])).toBe(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
    expect(cosine([1, 1], [0, 0])).toBe(0);
  });

  it('ranks vectors of any width', () => {
    const a = Array.from({ length: 1024 }, (_, i) => Math.sin(i));
    expect(cosine(a, a)).toBeCloseTo(1, 12);
    expect(cosine(a, a.map((x) => -x))).toBeCloseTo(-1, 12);
  });
});

describe('cosine on typed arrays and with norms', () => {
  it('takes a Float32Array and matches the number[] answer', () => {
    const a = [1, 2, 3];
    const b = [3, 2, 1];
    expect(cosine(new Float32Array(a), new Float32Array(b))).toBeCloseTo(cosine(a, b), 6);
  });

  it('throws on vectors of different widths, in either order', () => {
    expect(() => cosine([1, 2], [1])).toThrow(/differ in width: 2 and 1/);
    expect(() => cosine([1], [1, 2])).toThrow(/differ in width/);
    expect(() => cosineWithNorms([1, 2], 1, [1], 1)).toThrow(/differ in width/);
  });

  it('normOf is the Euclidean length', () => {
    expect(normOf([3, 4])).toBe(5);
    expect(normOf(new Float32Array([0, 0]))).toBe(0);
  });

  it('sums every number at any width, a multiple of four or not', () => {
    for (const n of [1, 3, 4, 5, 8, 11]) {
      const a = Array.from({ length: n }, (_, i) => i + 1);
      const b = Array.from({ length: n }, (_, i) => 2 * i - 3);
      expect(cosineWithNorms(a, 1, b, 1)).toBe(a.reduce((sum, x, i) => sum + x * (b[i] as number), 0));
    }
  });

  it('cosineWithNorms agrees with cosine and is 0 against a zero norm', () => {
    const a = [1, 2, 3];
    const b = [3, 2, 1];
    expect(cosineWithNorms(a, normOf(a), b, normOf(b))).toBeCloseTo(cosine(a, b), 12);
    expect(cosineWithNorms([0, 0], 0, [1, 1], normOf([1, 1]))).toBe(0);
    expect(cosineWithNorms([1, 1], normOf([1, 1]), [0, 0], 0)).toBe(0);
  });
});

describe('EmbedError', () => {
  const answer = (status: number, body: string): void => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(body, { status })));
  };
  afterEach(() => vi.unstubAllGlobals());

  it('is kind unreachable, with no status, when the server does not answer', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('refused')));
    const e = await embedderOf('ollama:m', {}).embed(['x']).catch((err: unknown) => err);
    expect(e).toBeInstanceOf(EmbedError);
    expect(e).toMatchObject({ kind: 'unreachable', name: 'EmbedError' });
    expect((e as EmbedError).status).toBeUndefined();
  });

  it('is kind http, with the status, for a refusal', async () => {
    answer(400, 'bad');
    const e = await embedderOf('ollama:m', {}).embed(['x']).catch((err: unknown) => err);
    expect(e).toMatchObject({ kind: 'http', status: 400 });
  });

  it('is kind shape, with the status, for a body that is not JSON or not the shape', async () => {
    answer(200, 'not json');
    expect(await embedderOf('ollama:m', {}).embed(['x']).catch((err: unknown) => err)).toMatchObject({ kind: 'shape', status: 200 });
    answer(200, '{}');
    expect(await embedderOf('ollama:m', {}).embed(['x']).catch((err: unknown) => err)).toMatchObject({ kind: 'shape', status: 200 });
    expect(await embedderOf('openai-compatible:m', {}).embed(['x']).catch((err: unknown) => err)).toMatchObject({ kind: 'shape', status: 200 });
  });
});

/** The live tests reach a real server, so they are opt-in. */
const LIVE = process.env['KB_EMBED_LIVE'] === '1';

describe.skipIf(!LIVE)('ollama, live (KB_EMBED_LIVE=1)', () => {
  const sentences = ['A circuit breaker stops calls to a failing service.', 'Retries with backoff spread load over time.'];

  it('embeds two sentences into two vectors of one width', async () => {
    const vectors = await embedderOf(DEFAULT_EMBED).embed(sentences);
    expect(vectors).toHaveLength(2);
    expect(vectors[0]?.length).toBeGreaterThan(100);
    expect(vectors[1]?.length).toBe(vectors[0]?.length);
  });

  it('embeds them through the OpenAI-compatible /v1 too', async () => {
    const vectors = await embedderOf(`openai-compatible:${DEFAULT_MODEL}`, { ATLAS_EMBED_URL: `${ollamaBase(process.env)}/v1` }).embed(sentences);
    expect(vectors).toHaveLength(2);
    expect(vectors[0]?.length).toBeGreaterThan(100);
    expect(vectors[1]?.length).toBe(vectors[0]?.length);
  });
});
