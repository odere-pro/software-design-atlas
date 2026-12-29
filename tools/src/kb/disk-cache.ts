import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const CACHE_DIR = 'node_modules/.cache/kb';

export const CACHE_FILE = `${CACHE_DIR}/derived.json`;

export function cacheDirOf(root: string): string | null {
  return fs.existsSync(path.join(root, 'node_modules')) ? path.join(root, CACHE_DIR) : null;
}

export function writeCacheFile(file: string, data: string | Uint8Array): boolean {
  const tmp = `${file}.${String(process.pid)}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
    return true;
  } catch {
    fs.rmSync(tmp, { force: true });
    return false;
  }
}

export function keepNewest(dir: string, keep: number): void {
  try {
    const files = fs.readdirSync(dir).map((name) => path.join(dir, name));
    if (files.length <= keep) return;
    const at = (f: string): number => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    const byAge = files.map((f) => ({ f, at: at(f) })).sort((a, b) => b.at - a.at);
    for (const { f } of byAge.slice(keep)) fs.rmSync(f, { force: true });
  } catch {
    return;
  }
}

export const CACHE_VERSION = 1;

export const MAX_ENTRIES = 4000;

interface CacheFile {
  readonly version: number;
  readonly entries: Record<string, unknown>;
}

export function keyOf(text: string, facet: string): string {
  return `${createHash('sha256').update(text).digest('hex').slice(0, 32)}|${facet}`;
}

export class DiskCache {
  readonly file: string | null;
  #entries: Map<string, unknown> | null = null;
  readonly #used = new Set<string>();
  #dirty = false;

  constructor(root: string) {
    this.file = cacheDirOf(root) === null ? null : path.join(root, CACHE_FILE);
  }

  #load(): Map<string, unknown> {
    if (this.#entries !== null) return this.#entries;
    let entries: Record<string, unknown> = {};
    if (this.file !== null) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<CacheFile>;
        if (parsed.version === CACHE_VERSION && typeof parsed.entries === 'object' && parsed.entries !== null) entries = parsed.entries;
      } catch {
        entries = {};
      }
    }
    this.#entries = new Map(Object.entries(entries));
    return this.#entries;
  }

  get<T>(text: string, facet: string, make: () => T): T {
    const entries = this.#load();
    const key = keyOf(text, facet);
    this.#used.add(key);
    if (entries.has(key)) return entries.get(key) as T;
    const v = make();
    entries.set(key, v);
    this.#dirty = true;
    return v;
  }

  save(): void {
    if (this.file === null || !this.#dirty || this.#entries === null) return;
    let entries = [...this.#entries];
    if (entries.length > MAX_ENTRIES) entries = entries.filter(([k]) => this.#used.has(k));
    if (writeCacheFile(this.file, JSON.stringify({ version: CACHE_VERSION, entries: Object.fromEntries(entries) }))) this.#dirty = false;
  }
}
