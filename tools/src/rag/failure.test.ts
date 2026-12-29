/**
 * The hybrid lane's fallback vocabulary (tools/src/rag/failure.ts): the text
 * of every FAILED reason, the error that carries one, and the reason each
 * shape of embedder message reads as.
 */

import { describe, expect, it } from 'vitest';

import { embedFailure, FAILED, failedText, LaneFailure, NO_STORE } from './failure.js';

describe('FAILED', () => {
  it.each([
    ['storeSetting', 'the store is named in a form this program cannot open'],
    ['storeUnreadable', 'the store is unreadable'],
    ['storeEmpty', 'the store holds no vectors; fill it with make rag-sync'],
    ['otherEmbedder', 'the store records another embedder than the one asked for'],
    ['unknownEmbedder', 'the store records an embedder this program does not know'],
    ['noAnswer', 'the embedder did not answer'],
    ['refused', 'the embedder refused the question'],
    ['embedderFailed', 'the embedder failed'],
    ['badAnswer', 'the embedder answered in a shape this program cannot read'],
    ['other', 'an unexpected error, named on stderr'],
  ] as const)('says %s as a fixed reason, prefixed in its fallback text', (key, reason) => {
    expect(FAILED[key]).toBe(reason);
    expect(failedText(FAILED[key])).toBe(`the hybrid lane failed: ${reason}`);
  });

  it('holds exactly the reasons above, and the no-store reason apart from them', () => {
    expect(Object.keys(FAILED)).toHaveLength(10);
    expect(NO_STORE).toBe('the hybrid lane needs a vector store, and ATLAS_RAG_STORE is not set');
    expect(Object.values(FAILED)).not.toContain(NO_STORE);
  });
});

describe('LaneFailure', () => {
  it('carries the reason for the client and the detail for the log', () => {
    const e = new LaneFailure(FAILED.storeEmpty, '/abs/tmp/rag.json holds no vectors');
    expect(e).toBeInstanceOf(Error);
    expect(e.reason).toBe(FAILED.storeEmpty);
    expect(e.message).toBe('/abs/tmp/rag.json holds no vectors');
  });
});

describe('embedFailure', () => {
  it('reads an embedder message into a fixed reason: no answer, a refusal, a retried fault, a body it cannot read', () => {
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

  it('reads a sync batch failure that wraps an embedder message the same way', () => {
    expect(embedFailure('batch 1 of 3 failed: ollama:m: HTTP 404 from http://h/api/embed: no model')).toBe(FAILED.refused);
    expect(embedFailure('batch 2 of 3 failed: hash returned 1 vectors for 2 texts')).toBe(FAILED.embedderFailed);
  });
});
