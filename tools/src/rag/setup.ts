import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { UsageError } from '../lib/gate.js';
import { DEFAULT_EMBED, digestOf, otherDigest, type Embedder, type Env } from './embed.js';
import { HEADER_FILE } from './rag.js';
import type { RagStore } from './store.js';

export { DEFAULT_EMBED };

export const OFFLINE_EMBED = 'hash';

export const FINGERPRINT_CHARS = 12;

export const FINGERPRINT_RE = new RegExp(`^[0-9a-f]{${String(FINGERPRINT_CHARS)},}$`);

const STORE_EXAMPLE = { file: 'file:tmp/rag.json', sqlite: 'sqlite:tmp/rag.sqlite' } as const;

export interface StoreArgOptions {
  readonly sqlite?: boolean;
  readonly example?: string;
  readonly hint?: string;
}

export function storeArgOf(args: ReadonlyMap<string, string>, opts: StoreArgOptions = {}): string {
  const value = args.get('--store');
  if (value === undefined) {
    const example = opts.example ?? (opts.sqlite === true ? STORE_EXAMPLE.sqlite : STORE_EXAMPLE.file);
    throw new UsageError(`--store is required, as in --store ${example}${opts.hint === undefined ? '' : `; ${opts.hint}`}`);
  }
  if (opts.sqlite === true && !value.startsWith('sqlite:')) throw new UsageError(`--store ${value} is not a sqlite: store; the published store is a SQLite database`);
  return value;
}

export function storeFromEnv(flag: string | null | undefined, env: Env): string | null {
  const store = flag ?? env['ATLAS_RAG_STORE'];
  return store === undefined || store === '' ? null : store;
}

export function embedArgOf(args: ReadonlyMap<string, string>, opts: { readonly fallback: string }): string {
  return args.get('--embed') ?? opts.fallback;
}

export interface HeaderFingerprint {
  readonly fingerprint: string;
  readonly documents: number | null;
}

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

export type Recorded =
  | { readonly ok: true; readonly recorded: string }
  | { readonly ok: false; readonly kind: 'empty'; readonly recorded: null; readonly live: string | null }
  | { readonly ok: false; readonly kind: 'embedder' | 'digest'; readonly recorded: string; readonly live: string };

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

export const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function wholeOf(flag: string, value: string | undefined, fallback: number, min: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (value.trim() === '' || !Number.isInteger(n) || n < min) throw new UsageError(`${flag} ${value} is not a whole number from ${String(min)}`);
  return n;
}

export function numberOf(flag: string, value: string, min?: number): number;
export function numberOf(flag: string, value: string | undefined, min?: number): number | undefined;
export function numberOf(flag: string, value: string | undefined, min?: number): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  const from = min === undefined ? '' : ` from ${String(min)}`;
  if (value.trim() === '' || !Number.isFinite(n) || (min !== undefined && n < min)) throw new UsageError(`${flag} ${value} is not a number${from}`);
  return n;
}

export function oneOf<T extends string>(flag: string, value: string | undefined, words: readonly T[], fallback: readonly T[]): readonly T[] {
  if (value === undefined) return fallback;
  if (!(words as readonly string[]).includes(value)) throw new UsageError(`${flag} ${value} is not one of ${words.join(', ')}`);
  return [value as T];
}
