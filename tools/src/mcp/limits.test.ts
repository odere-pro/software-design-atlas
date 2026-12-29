/**
 * The HTTP server's limits (tools/src/mcp/limits.ts): every limit said in
 * words, and the formatter's each unit and each rounding.
 */

import { describe, expect, it } from 'vitest';

import { describeLimit, formatLimit, LIMITS, MAX_BODY_BYTES, MAX_IN_FLIGHT, type LimitName } from './limits.js';

describe('describeLimit', () => {
  it('says every limit in words', () => {
    const said = Object.fromEntries(Object.keys(LIMITS).map((name) => [name, describeLimit(name as LimitName)]));
    expect(said).toEqual({
      MAX_BODY_BYTES: '1 MiB',
      MAX_URL_BYTES: '8 KiB',
      REQUEST_TIMEOUT_MS: '30 s',
      HEADERS_TIMEOUT_MS: '10 s',
      KEEP_ALIVE_TIMEOUT_MS: '5 s',
      MAX_DEPTH: '32 levels',
      MAX_IN_FLIGHT: '4 calls',
      LINGER_MS: '1 s',
      SHUTDOWN_GRACE_MS: '5 s',
      DEFAULT_REINDEX_TIMEOUT_S: '600 s',
      MAX_LOGGED_BODY_BYTES: '4 KiB',
    });
  });

  it('reads the value each constant exports', () => {
    expect(LIMITS.MAX_BODY_BYTES.value).toBe(MAX_BODY_BYTES);
    expect(LIMITS.MAX_IN_FLIGHT.value).toBe(MAX_IN_FLIGHT);
  });
});

describe('formatLimit', () => {
  it('says bytes in the largest binary unit that divides them whole', () => {
    expect(formatLimit(2 * 1024 * 1024, 'bytes')).toBe('2 MiB');
    expect(formatLimit(1536 * 1024, 'bytes')).toBe('1536 KiB');
    expect(formatLimit(100, 'bytes')).toBe('100 bytes');
    expect(formatLimit(0, 'bytes')).toBe('0 bytes');
  });

  it('says milliseconds as seconds when they are whole, and a count with its noun', () => {
    expect(formatLimit(2000, 'ms')).toBe('2 s');
    expect(formatLimit(250, 'ms')).toBe('250 ms');
    expect(formatLimit(20, 's')).toBe('20 s');
    expect(formatLimit(3, 'calls')).toBe('3 calls');
  });
});
