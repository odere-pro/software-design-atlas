/**
 * The embeddings of questions already asked, kept on disk between runs, so a
 * repeated `kb.mjs find --lane hybrid` asks the embedder nothing.
 *
 * An embedding is a pure function of the model's weights and the text, so it
 * is filed under a hash of the embedder's name, the digest of the weights and
 * the question. A store that records no digest cannot say which weights its
 * vectors came from, and its questions are not kept. The file holds the
 * numbers alone, as the embedder answered them, and its name is a hash: the
 * question's text is never written.
 *
 * The files live beside the other kb.mjs cache (tools/src/kb/disk-cache.ts),
 * the QUERIES_KEPT latest of them. A root with no `node_modules` keeps none,
 * and neither does ATLAS_QUERY_CACHE=off, which a measurement of a question
 * asked for the first time sets.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { cacheDirOf, keepNewest, writeCacheFile } from '../kb/disk-cache.js';
import type { Env } from './embed.js';

/** The most questions kept: 8 MB on disk at 4,096 numbers a vector. */
export const QUERIES_KEPT = 256;

/** The folder the embeddings are kept in, under the cache folder. */
export const QUERY_DIR = 'queries';

/** One number's bytes: a float64, so a kept embedding ranks exactly as the answer it was. */
const BYTES = Float64Array.BYTES_PER_ELEMENT;

/** The questions one embedder at one digest has embedded for one root. */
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

  /** The kept embedding of `text`, or null when there is none or its file is not whole numbers' worth of bytes. */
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

  /** Keep `vector` as the embedding of `text`. */
  set(text: string, vector: readonly number[]): void {
    if (this.#dir === null) return;
    if (writeCacheFile(this.#file(this.#dir, text), new Uint8Array(Float64Array.from(vector).buffer))) keepNewest(this.#dir, QUERIES_KEPT);
  }
}
