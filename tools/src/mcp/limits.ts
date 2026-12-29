export const MAX_BODY_BYTES = 1024 * 1024;

export const MAX_URL_BYTES = 8 * 1024;

export const REQUEST_TIMEOUT_MS = 30_000;

export const HEADERS_TIMEOUT_MS = 10_000;

export const KEEP_ALIVE_TIMEOUT_MS = 5_000;

export const MAX_DEPTH = 32;

export const MAX_IN_FLIGHT = 4;

export const LINGER_MS = 1000;

export const SHUTDOWN_GRACE_MS = 5000;

export const DEFAULT_REINDEX_TIMEOUT_S = 600;

export const MAX_LOGGED_BODY_BYTES = 4 * 1024;

export type LimitUnit = 'bytes' | 'ms' | 's' | 'levels' | 'calls';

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

export type LimitName = keyof typeof LIMITS;

const KIB = 1024;
const MIB = 1024 * KIB;

export function formatLimit(value: number, unit: LimitUnit): string {
  if (unit === 'bytes') {
    if (value !== 0 && value % MIB === 0) return `${String(value / MIB)} MiB`;
    if (value !== 0 && value % KIB === 0) return `${String(value / KIB)} KiB`;
    return `${String(value)} bytes`;
  }
  if (unit === 'ms') return value % 1000 === 0 ? `${String(value / 1000)} s` : `${String(value)} ms`;
  return `${String(value)} ${unit}`;
}

export function describeLimit(name: LimitName): string {
  const { value, unit } = LIMITS[name];
  return formatLimit(value, unit);
}
