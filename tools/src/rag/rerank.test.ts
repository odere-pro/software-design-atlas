/**
 * The reranker (tools/src/rag/rerank.ts) against a fake Ollama server: what it
 * asks, how it reads the letter and its probability, when it moves a page and
 * when it leaves the order, that a call is tried once, and the setting that
 * switches it on. The lane that runs it is lane.test.ts's.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { Corpus } from '../kb/corpus.js';
import { UsageError } from '../lib/gate.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { makeSandbox } from '../lib/sandbox.js';
import { EmbedError, QUERY_KEEP_ALIVE, setTransport } from './embed.js';
import { BAR, cardOf, MEASURED_RERANKER, pickOf, promptOf, rerank, RERANK_DEPTH, rerankerFromEnv, rerankerOf } from './rerank.js';

let restore = (): void => undefined;
afterEach(() => restore());

interface Asked {
  readonly url: string;
  readonly body: Record<string, unknown>;
}

/** A server that answers every call with these likeliest tokens, as token → probability. */
function server(tokens: Record<string, number>, status = 200): Asked[] {
  const asked: Asked[] = [];
  const top = Object.entries(tokens).map(([token, p]) => ({ token, logprob: Math.log(p) }));
  restore = setTransport({
    sleep: () => Promise.reject(new Error('a reranker call is not retried')),
    fetch: (url, init) => {
      asked.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return Promise.resolve(new Response(JSON.stringify({ logprobs: [{ top_logprobs: top }] }), { status }));
    },
  });
  return asked;
}

const pagesOf = (...ids: string[]): { id: string }[] => ids.map((id) => ({ id }));
const ids = (pages: readonly { id: string }[]): string[] => pages.map((p) => p.id);
const card = (p: { id: string }): string => `card of ${p.id}`;

describe('promptOf', () => {
  it('letters each card and asks the question on both sides of them', () => {
    expect(promptOf('why?', ['one', 'two'])).toBe('Query: why?\n\nPages:\nA. one\nB. two\n\nQuery again: why?\nLetter of the best page:');
  });
});

describe('pickOf', () => {
  const token = (t: string, p: number): { token: string; logprob: number } => ({ token: t, logprob: Math.log(p) });

  it('takes the likeliest letter, with or without a space before it', () => {
    expect(pickOf([token('A', 0.2), token(' B', 0.7), token('B', 0.1)], 3)).toEqual({ at: 1, p: expect.closeTo(0.7) as number });
  });

  it('reads no word, no letter past the pages and no empty answer as a pick', () => {
    expect(pickOf([token('The', 0.8), token('C', 0.1), token('', 0.1)], 2)).toBeNull();
    expect(pickOf([], 5)).toBeNull();
  });
});

describe('rerank', () => {
  const reranker = rerankerOf('ollama:m', {});

  it('moves a pick it is sure of to rank 1 and keeps the others in order', async () => {
    const asked = server({ C: 0.95, A: 0.05 });
    const r = await rerank(reranker, 'q', pagesOf('a', 'b', 'c', 'd'), card);
    expect(r.moved).toBe('c');
    expect(ids(r.pages)).toEqual(['c', 'a', 'b', 'd']);
    expect(asked).toHaveLength(1);
  });

  it('leaves the order when it is less than sure, names the first page, or names none', async () => {
    const pages = pagesOf('a', 'b', 'c');
    for (const tokens of [{ B: BAR - 0.01 }, { A: 0.99 }, { Sorry: 0.99 }]) {
      server(tokens as Record<string, number>);
      const r = await rerank(reranker, 'q', pages, card);
      expect(r).toEqual({ pages, moved: null });
      restore();
    }
  });

  it('reads the first pages only, and asks nothing with fewer than two', async () => {
    const asked = server({ A: 0.99 });
    const many = pagesOf(...'abcdefgh');
    await rerank(reranker, 'q', many, card);
    const [, user] = asked[0]?.body['messages'] as { content: string }[];
    expect(user?.content).toBe(promptOf('q', many.slice(0, RERANK_DEPTH).map(card)));
    expect(await rerank(reranker, 'q', pagesOf('a'), card)).toEqual({ pages: pagesOf('a'), moved: null });
    expect(asked).toHaveLength(1);
  });
});

describe('rerankerOf', () => {
  it('asks /api/chat for one token without thinking, at temperature 0, and keeps the model loaded', async () => {
    const asked = server({ A: 0.99 });
    await rerankerOf('ollama:gemma4:e4b', { OLLAMA_HOST: 'http://box:1' }).pick('q', ['x', 'y']);
    expect(asked[0]?.url).toBe('http://box:1/api/chat');
    expect(asked[0]?.body).toMatchObject({ model: 'gemma4:e4b', stream: false, think: false, logprobs: true, top_logprobs: 20, keep_alive: QUERY_KEEP_ALIVE, options: { temperature: 0, num_predict: 1 } });
    await rerankerOf('ollama:m', { ATLAS_EMBED_KEEP_ALIVE: 'server' }).pick('q', ['x', 'y']);
    expect('keep_alive' in (asked[1]?.body as object)).toBe(false);
  });

  it('tries a call once, and throws what failed', async () => {
    server({}, 503);
    await expect(rerankerOf('ollama:m', {}).pick('q', ['x', 'y'])).rejects.toThrow(/^ollama:m: HTTP 503 from /);
    restore();
    restore = setTransport({ fetch: () => Promise.resolve(new Response('{"message":{}}')) });
    const shapeless = await rerankerOf('ollama:m', {}).pick('q', ['x', 'y']).catch((e: unknown) => e);
    expect(shapeless).toBeInstanceOf(EmbedError);
    expect((shapeless as Error).message).toMatch(/holds no token probabilities$/);
  });

  it('refuses a name that is no Ollama model', () => {
    for (const name of ['hash', 'ollama:', 'gemma4']) expect(() => rerankerOf(name, {})).toThrow(UsageError);
  });
});

describe('rerankerFromEnv', () => {
  it('is off unless ATLAS_RAG_RERANK names a model', () => {
    for (const v of [undefined, '', ' ', 'off']) expect(rerankerFromEnv({ ATLAS_RAG_RERANK: v })).toBeNull();
    expect(rerankerFromEnv({ ATLAS_RAG_RERANK: ` ${MEASURED_RERANKER} ` })?.name).toBe(MEASURED_RERANKER);
  });
});

describe('cardOf', () => {
  it('words a page by its name, kind, description and opening, then the problems it lists', () => {
    const sb = makeSandbox();
    try {
      writeRecordFixture(sb.dir);
      const text = cardOf(new Corpus(sb.dir), { id: 'breaker', name: 'Breaker', kind: 'pattern', essence: 'Stops the calls' });
      expect(text).toMatch(/^Breaker \(pattern\): Stops the calls\. \S/);
      expect(text.length).toBeLessThanOrEqual('Breaker (pattern): Stops the calls. '.length + 350);
      expect(text).not.toContain('Problems it answers');
      expect(cardOf(new Corpus(sb.dir), { id: 'breaker', name: 'Breaker', kind: 'pattern', essence: 'Stops the calls', solves: ['threads hang', 'calls pile up'] })).toBe(`${text}\n   Problems it answers: threads hang; calls pile up`);
    } finally {
      sb.cleanup();
    }
  });
});
