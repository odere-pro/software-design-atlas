/**
 * The questions' embeddings kept on disk (tools/src/rag/query-cache.ts). A
 * kept vector must come back exactly as it was answered, and never for
 * another question, model or build of the model; the cases also pin when
 * nothing is kept at all, a file that is not one, and the cap.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { cacheDirOf } from '../kb/disk-cache.js';
import { rmTree } from '../lib/sandbox.js';
import { QUERIES_KEPT, QUERY_DIR, QueryCache } from './query-cache.js';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'query-cache-'));
  fs.mkdirSync(path.join(root, 'node_modules'));
});
afterEach(() => rmTree(root));

const dir = (): string => path.join(cacheDirOf(root) as string, QUERY_DIR);
const files = (): string[] => (fs.existsSync(dir()) ? fs.readdirSync(dir()) : []);
const VECTOR = [0.1, -1 / 3, 2e-9, 1];

describe('QueryCache', () => {
  it('hands another run the same numbers, and names no file by the question', () => {
    new QueryCache(root, {}, 'ollama:m', 'd1').set('my secret question', VECTOR);
    expect(new QueryCache(root, {}, 'ollama:m', 'd1').get('my secret question')).toEqual(VECTOR);
    expect(files()).toEqual([expect.stringMatching(/^[0-9a-f]{32}\.f64$/)]);
    expect(fs.readFileSync(path.join(dir(), files()[0] as string)).includes('secret')).toBe(false);
  });

  it('keeps each question, model and digest apart', () => {
    new QueryCache(root, {}, 'ollama:m', 'd1').set('q', VECTOR);
    expect(new QueryCache(root, {}, 'ollama:m', 'd1').get('Q')).toBeNull();
    expect(new QueryCache(root, {}, 'ollama:other', 'd1').get('q')).toBeNull();
    expect(new QueryCache(root, {}, 'ollama:m', 'd2').get('q')).toBeNull();
  });

  it('keeps nothing without a digest, when it is turned off, or for a root with no node_modules', () => {
    const off = [new QueryCache(root, {}, 'ollama:m', null), new QueryCache(root, { ATLAS_QUERY_CACHE: 'off' }, 'ollama:m', 'd1')];
    fs.mkdirSync(path.join(root, 'bare'));
    for (const c of [...off, new QueryCache(path.join(root, 'bare'), {}, 'ollama:m', 'd1')]) {
      c.set('q', VECTOR);
      expect(c.get('q')).toBeNull();
    }
    expect(files()).toEqual([]);
    expect(fs.existsSync(path.join(root, 'bare/node_modules'))).toBe(false);
  });

  it('reads a file of a broken length as no answer', () => {
    const c = new QueryCache(root, {}, 'ollama:m', 'd1');
    c.set('q', VECTOR);
    const file = path.join(dir(), files()[0] as string);
    for (const bytes of ['', 'half a number']) {
      fs.writeFileSync(file, bytes);
      expect(c.get('q')).toBeNull();
    }
  });

  it('keeps the latest questions up to its cap', () => {
    const c = new QueryCache(root, {}, 'ollama:m', 'd1');
    fs.mkdirSync(dir(), { recursive: true });
    for (let i = 0; i < QUERIES_KEPT; i += 1) {
      const f = path.join(dir(), `old-${String(i)}.f64`);
      fs.writeFileSync(f, 'x');
      fs.utimesSync(f, 1000 + i, 1000 + i);
    }
    c.set('q', VECTOR);
    expect(files()).toHaveLength(QUERIES_KEPT);
    expect(files()).not.toContain('old-0.f64');
    expect(files()).toContain('old-1.f64');
    expect(c.get('q')).toEqual(VECTOR);
  });
});
