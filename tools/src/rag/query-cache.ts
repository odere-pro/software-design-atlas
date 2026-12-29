import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { cacheDirOf, keepNewest, writeCacheFile } from '../kb/disk-cache.js';
import type { Env } from './embed.js';

export const QUERIES_KEPT = 256;

export const QUERY_DIR = 'queries';

const BYTES = Float64Array.BYTES_PER_ELEMENT;

export class QueryCache {
  readonly #dir: string | null;
  readonly #model: string;

  constructor(root: string, env: Env, embedder: string, digest: string | null) {
    const cache = env['ATLAS_QUERY_CACHE'] === 'off' || digest === null ? null : cacheDirOf(root);
    this.#dir = cache === null ? null : path.join(cache, QUERY_DIR);
    this.#model = `${embedder}\0${String(digest)}`;
  }

  #file(dir: string, text: string): string {
    return path.join(dir, `${createHash('sha256').update(`${this.#model}\0${text}`).digest('hex').slice(0, 32)}.f64`);
  }

  get(text: string): readonly number[] | null {
    if (this.#dir === null) return null;
    try {
      const bytes = fs.readFileSync(this.#file(this.#dir, text));
      if (bytes.length === 0 || bytes.length % BYTES !== 0) return null;
      return Array.from(new Float64Array(new Uint8Array(bytes).buffer));
    } catch {
      return null;
    }
  }

  set(text: string, vector: readonly number[]): void {
    if (this.#dir === null) return;
    if (writeCacheFile(this.#file(this.#dir, text), new Uint8Array(Float64Array.from(vector).buffer))) keepNewest(this.#dir, QUERIES_KEPT);
  }
}
