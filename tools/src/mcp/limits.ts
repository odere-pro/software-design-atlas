/**
 * The servers' numeric limits, each with the unit it is counted in, so a
 * reader of a server, its OpenAPI document or its help can say a limit in
 * words, "1 MiB" or "30 s", from the one number the server enforces. The HTTP server (http.ts) holds to every one, and
 * re-exports each constant under the same name; the stdio server (protocol.ts)
 * holds to MAX_DEPTH and MAX_IN_FLIGHT.
 *
 * It holds numbers only: no limit here reads the environment, and the
 * reindex timeout's ATLAS_HTTP_REINDEX_TIMEOUT is read by http.ts.
 *
 * usage: import { describeLimit, MAX_BODY_BYTES } from './limits.js';
 */

/** The largest request body, in bytes: 1 MiB. */
export const MAX_BODY_BYTES = 1024 * 1024;

/** The longest request target, path and query, in bytes: 8 KiB. */
export const MAX_URL_BYTES = 8 * 1024;

/** How long a whole request may take to arrive, in milliseconds. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** How long a request's headers may take to arrive, in milliseconds. */
export const HEADERS_TIMEOUT_MS = 10_000;

/** How long an idle keep-alive connection stays open, in milliseconds. */
export const KEEP_ALIVE_TIMEOUT_MS = 5_000;

/** The deepest a request body's arrays and objects may nest. */
export const MAX_DEPTH = 32;

/** How many tool calls run at once; one more is answered 429 over HTTP, and waits its turn over stdio. */
export const MAX_IN_FLIGHT = 4;

/**
 * How long a body over MAX_BODY_BYTES is read, and dropped, before the 413
 * goes out anyway, in milliseconds. A socket closed with bytes unread resets
 * the connection, and a client that is still writing then loses the answer.
 */
export const LINGER_MS = 1000;

/** How long a shutdown waits for busy connections before it closes them, in milliseconds. */
export const SHUTDOWN_GRACE_MS = 5000;

/** How long a reindex call may take before the client is answered 503, in seconds, when ATLAS_HTTP_REINDEX_TIMEOUT is unset. */
export const DEFAULT_REINDEX_TIMEOUT_S = 600;

/** The most of a request body one log line shows under ATLAS_HTTP_LOG=bodies, in bytes. */
export const MAX_LOGGED_BODY_BYTES = 4 * 1024;

/** What a limit counts: bytes, milliseconds, seconds, nesting levels or calls. */
export type LimitUnit = 'bytes' | 'ms' | 's' | 'levels' | 'calls';

/** Every limit by its exported name, with its value and its unit. */
export const LIMITS = {
  MAX_BODY_BYTES: { value: MAX_BODY_BYTES, unit: 'bytes' },
  MAX_URL_BYTES: { value: MAX_URL_BYTES, unit: 'bytes' },
  REQUEST_TIMEOUT_MS: { value: REQUEST_TIMEOUT_MS, unit: 'ms' },
  HEADERS_TIMEOUT_MS: { value: HEADERS_TIMEOUT_MS, unit: 'ms' },
  KEEP_ALIVE_TIMEOUT_MS: { value: KEEP_ALIVE_TIMEOUT_MS, unit: 'ms' },
  MAX_DEPTH: { value: MAX_DEPTH, unit: 'levels' },
  MAX_IN_FLIGHT: { value: MAX_IN_FLIGHT, unit: 'calls' },
  LINGER_MS: { value: LINGER_MS, unit: 'ms' },
  SHUTDOWN_GRACE_MS: { value: SHUTDOWN_GRACE_MS, unit: 'ms' },
  DEFAULT_REINDEX_TIMEOUT_S: { value: DEFAULT_REINDEX_TIMEOUT_S, unit: 's' },
  MAX_LOGGED_BODY_BYTES: { value: MAX_LOGGED_BODY_BYTES, unit: 'bytes' },
} as const satisfies Record<string, { readonly value: number; readonly unit: LimitUnit }>;

/** The name of one limit, as limits.ts and http.ts export it. */
export type LimitName = keyof typeof LIMITS;

const KIB = 1024;
const MIB = 1024 * KIB;

/**
 * `value` in `unit` as words: bytes in the largest binary unit that divides
 * them whole ("1 MiB", "8 KiB", "100 bytes"), milliseconds as seconds when
 * they are whole ("30 s", "250 ms"), and a count with its noun ("32 levels",
 * "4 calls").
 */
export function formatLimit(value: number, unit: LimitUnit): string {
  if (unit === 'bytes') {
    if (value !== 0 && value % MIB === 0) return `${String(value / MIB)} MiB`;
    if (value !== 0 && value % KIB === 0) return `${String(value / KIB)} KiB`;
    return `${String(value)} bytes`;
  }
  if (unit === 'ms') return value % 1000 === 0 ? `${String(value / 1000)} s` : `${String(value)} ms`;
  return `${String(value)} ${unit}`;
}

/** One limit as words, for a description that must not restate the number: `describeLimit('MAX_BODY_BYTES')` is "1 MiB". */
export function describeLimit(name: LimitName): string {
  const { value, unit } = LIMITS[name];
  return formatLimit(value, unit);
}
