/**
 * Program setup the RAG tools share: the `--store` and `--embed` values, the
 * numeric and closed-list option parsers, rag.json's fingerprint, the check
 * that a store's vectors came from the embedder at hand, a sha256 in hex and
 * an error's message.
 *
 * Every misuse is a UsageError, so a program run through the gate contract
 * (tools/src/lib/gate.ts) exits 2 on it. It writes nothing; `headerFingerprint`
 * reads one file and `checkRecorded` reads a store and may ask the embedder's
 * server for its model digest.
 *
 * It imports no program module (sync.ts, eval.ts, bench.ts, fetch.ts,
 * publish.ts, probe.ts, reindex.ts, lane.ts), so each of them can import it
 * without a cycle. FINGERPRINT_CHARS is defined here for that reason, and
 * fetch.ts's equals it.
 *
 * usage: const store = storeArgOf(ctx.options); const spec = embedArgOf(ctx.options, { fallback: OFFLINE_EMBED })
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { UsageError } from '../lib/gate.js';
import { DEFAULT_EMBED, digestOf, otherDigest, type Embedder, type Env } from './embed.js';
import { HEADER_FILE } from './rag.js';
import type { RagStore } from './store.js';

export { DEFAULT_EMBED };

/** The embedder a program falls back to when it must run with no server: in-process and offline. */
export const OFFLINE_EMBED = 'hash';

/** How many hex characters of the fingerprint a published asset name carries, and the fewest a fingerprint may have. */
export const FINGERPRINT_CHARS = 12;

/** A corpus fingerprint: lower-case hex, at least FINGERPRINT_CHARS of it. */
export const FINGERPRINT_RE = new RegExp(`^[0-9a-f]{${String(FINGERPRINT_CHARS)},}$`);

/** The `--store` example a missing value names, by the scheme the program takes. */
const STORE_EXAMPLE = { file: 'file:tmp/rag.json', sqlite: 'sqlite:tmp/rag.sqlite' } as const;

/** How `storeArgOf` words its misuse and which schemes it takes. */
export interface StoreArgOptions {
  /** Only a `sqlite:` store: another scheme is misuse. */
  readonly sqlite?: boolean;
  /** The value the missing-store message shows; the sqlite example with `sqlite`, the file example otherwise. */
  readonly example?: string;
  /** A clause the missing-store message ends with, after a `; `. */
  readonly hint?: string;
}

/**
 * The `--store` value in `args`. A missing one is a UsageError, `--store is
 * required, as in --store <example>`; with `sqlite`, so is a value that is
 * not a `sqlite:` store.
 */
export function storeArgOf(args: ReadonlyMap<string, string>, opts: StoreArgOptions = {}): string {
  const value = args.get('--store');
  if (value === undefined) {
    const example = opts.example ?? (opts.sqlite === true ? STORE_EXAMPLE.sqlite : STORE_EXAMPLE.file);
    throw new UsageError(`--store is required, as in --store ${example}${opts.hint === undefined ? '' : `; ${opts.hint}`}`);
  }
  if (opts.sqlite === true && !value.startsWith('sqlite:')) throw new UsageError(`--store ${value} is not a sqlite: store; the published store is a SQLite database`);
  return value;
}

/** The store a flag names, else ATLAS_RAG_STORE; null when both are unset or empty. */
export function storeFromEnv(flag: string | null | undefined, env: Env): string | null {
  const store = flag ?? env['ATLAS_RAG_STORE'];
  return store === undefined || store === '' ? null : store;
}

/** The `--embed` value in `args`, else `fallback`: OFFLINE_EMBED or DEFAULT_EMBED, as the caller states. */
export function embedArgOf(args: ReadonlyMap<string, string>, opts: { readonly fallback: string }): string {
  return args.get('--embed') ?? opts.fallback;
}

/** rag.json's fingerprint, and its document count when it gives a whole number. */
export interface HeaderFingerprint {
  readonly fingerprint: string;
  readonly documents: number | null;
}

/**
 * The fingerprint `<ragDir>/rag.json` names, held to FINGERPRINT_RE, and its
 * `documents`. A file that is missing, not JSON or names no such fingerprint
 * is a UsageError naming the file relative to `root` (rag.json alone when no
 * root is given).
 */
export function headerFingerprint(ragDir: string, root: string = ragDir): HeaderFingerprint {
  const file = path.join(ragDir, HEADER_FILE);
  const shown = path.relative(root, file).split(path.sep).join('/');
  let data: { fingerprint?: unknown; documents?: unknown } | null = null;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8')) as { fingerprint?: unknown; documents?: unknown } | null;
  } catch {
    data = null;
  }
  const fp = data?.fingerprint;
  if (typeof fp !== 'string' || !FINGERPRINT_RE.test(fp)) throw new UsageError(`${shown}: missing, or names no fingerprint`);
  const documents = data?.documents;
  return { fingerprint: fp, documents: Number.isInteger(documents) ? (documents as number) : null };
}

/**
 * Whether a store's vectors came from the embedder at hand. `ok` carries the
 * embedder the store records. Otherwise `kind` says what differs:
 *
 *   empty     the store records no embedder (never written); `live` is the name asked for, null when none was
 *   embedder  it records another name; `recorded` and `live` are the two names
 *   digest    the same name at another model digest; `recorded` and `live` are the two digests
 */
export type Recorded =
  | { readonly ok: true; readonly recorded: string }
  | { readonly ok: false; readonly kind: 'empty'; readonly recorded: null; readonly live: string | null }
  | { readonly ok: false; readonly kind: 'embedder' | 'digest'; readonly recorded: string; readonly live: string };

/**
 * Check `store` against `embedder`. An Embedder is held to its name and, when
 * the store records a digest, to its live digest (embed.ts `digestOf`, asked
 * only then); a name alone is held to the name; null accepts whatever the
 * store records, so only an empty store fails it. `live` is the live digest
 * when the caller already holds it, so the server is not asked twice; null
 * says it is unknown and skips the digest check. A store read that throws is
 * not caught.
 */
export async function checkRecorded(store: RagStore, embedder: Embedder | string | null, opts: { readonly live?: string | null } = {}): Promise<Recorded> {
  const name = embedder === null || typeof embedder === 'string' ? embedder : embedder.name;
  const recorded = await store.embedder();
  if (recorded === null) return { ok: false, kind: 'empty', recorded: null, live: name };
  if (name !== null && recorded !== name) return { ok: false, kind: 'embedder', recorded, live: name };
  const canCompare = opts.live !== undefined || (embedder !== null && typeof embedder !== 'string');
  if (canCompare) {
    const digest = await store.digest();
    if (digest !== null) {
      const live = opts.live !== undefined ? opts.live : await digestOf(embedder as Embedder);
      if (otherDigest(digest, live)) return { ok: false, kind: 'digest', recorded: digest, live: live as string };
    }
  }
  return { ok: true, recorded };
}

/** The sha256 of a text, as UTF-8, or of bytes, in lower-case hex. */
export const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** An error's message, or the thrown value as a string when it is not an Error. */
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A whole-number option: `fallback` when absent, a UsageError below `min` or when not a whole number. */
export function wholeOf(flag: string, value: string | undefined, fallback: number, min: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (value.trim() === '' || !Number.isInteger(n) || n < min) throw new UsageError(`${flag} ${value} is not a whole number from ${String(min)}`);
  return n;
}

/**
 * A number option: undefined when absent, a UsageError when it is not a
 * finite number, or, with `min`, when it is below `min`.
 */
export function numberOf(flag: string, value: string, min?: number): number;
export function numberOf(flag: string, value: string | undefined, min?: number): number | undefined;
export function numberOf(flag: string, value: string | undefined, min?: number): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  const from = min === undefined ? '' : ` from ${String(min)}`;
  if (value.trim() === '' || !Number.isFinite(n) || (min !== undefined && n < min)) throw new UsageError(`${flag} ${value} is not a number${from}`);
  return n;
}

/** One of a closed list of words: `fallback` when absent, a UsageError naming the list otherwise. */
export function oneOf<T extends string>(flag: string, value: string | undefined, words: readonly T[], fallback: readonly T[]): readonly T[] {
  if (value === undefined) return fallback;
  if (!(words as readonly string[]).includes(value)) throw new UsageError(`${flag} ${value} is not one of ${words.join(', ')}`);
  return [value as T];
}
