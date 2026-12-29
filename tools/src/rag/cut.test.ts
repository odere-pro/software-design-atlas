/**
 * The corpus cut kept on disk (tools/src/rag/cut.ts), over the kb record
 * fixture. A kept cut must equal a fresh one, and an edit to a page or a data
 * file must be cut again, even by a caller still holding the corpus it read
 * before the edit; an edit made while a cut runs must keep nothing.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Corpus } from '../kb/corpus.js';
import { cacheDirOf } from '../kb/disk-cache.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { CUT_DIR, cutKey, cutOf, CUTS_KEPT, keptCut } from './cut.js';
import { ragOf, type RagSet } from './rag.js';

let sb: Sandbox;
let root: string;
beforeEach(() => {
  sb = makeSandbox();
  root = sb.dir;
  writeRecordFixture(root);
  fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
});
afterEach(() => sb.cleanup());

const dir = (): string => path.join(cacheDirOf(root) as string, CUT_DIR);
const files = (): string[] => (fs.existsSync(dir()) ? fs.readdirSync(dir()) : []);
const page = (): string => path.join(root, new Corpus(root).need('breaker').source);

/** `ragOf`, counting its calls and noting the corpus each one was handed. */
const counted = (): { cut: Corpus[]; setOf: (c: Corpus) => RagSet } => {
  const cut: Corpus[] = [];
  return {
    cut,
    setOf: (c) => {
      cut.push(c);
      return ragOf(c);
    },
  };
};

describe('keptCut', () => {
  it('cuts the corpus once, and hands the next run the same facts from disk', async () => {
    const c = counted();
    const first = await keptCut(new Corpus(root), c.setOf);
    const second = await keptCut(new Corpus(root), c.setOf);
    expect(c.cut).toHaveLength(1);
    expect(second).toEqual(first);
    const live = ragOf(new Corpus(root));
    expect(second).toEqual(cutOf(live));
    expect(second.fingerprint).toBe(live.header.fingerprint);
    expect([...second.docs.keys()]).toEqual(live.docs.map((d) => d.meta.doc));
    expect(files()).toEqual([`${cutKey(root)}.json`]);
  });

  it('cuts again after an edit to a page or a data file, whatever corpus the caller holds', async () => {
    const c = counted();
    const old = new Corpus(root);
    const before = await keptCut(old, c.setOf);
    fs.writeFileSync(page(), old.text('breaker').replace('A dependency stops answering', 'A dependency goes quiet'));
    const after = await keptCut(old, c.setOf);
    expect(after.fingerprint).not.toBe(before.fingerprint);
    expect(after).toEqual(cutOf(ragOf(new Corpus(root))));
    expect(c.cut).toHaveLength(2);
    expect(c.cut).not.toContain(old);
    fs.writeFileSync(path.join(root, 'docs/data/extra.json'), '{}\n');
    await keptCut(new Corpus(root), c.setOf);
    expect(c.cut).toHaveLength(3);
  });

  it('keeps nothing when a file changes while the corpus is cut', async () => {
    const edited = await keptCut(new Corpus(root), (c) => {
      const set = ragOf(c);
      fs.appendFileSync(page(), '\nWritten meanwhile.\n');
      return set;
    });
    expect(edited.docs.size).toBeGreaterThan(0);
    expect(files()).toEqual([]);
  });

  it('cuts again over a file that does not hold a cut', async () => {
    const c = counted();
    const whole = await keptCut(new Corpus(root), c.setOf);
    const file = path.join(dir(), files()[0] as string);
    for (const text of ['not json', '{}', '{"fingerprint":"x","docs":"no"}']) {
      fs.writeFileSync(file, text);
      expect(await keptCut(new Corpus(root), c.setOf)).toEqual(whole);
    }
    expect(c.cut).toHaveLength(4);
  });

  it('keeps no file for a root with no node_modules, and cuts the corpus it was handed', async () => {
    fs.rmdirSync(path.join(root, 'node_modules'));
    const c = counted();
    const corpus = new Corpus(root);
    await keptCut(corpus, c.setOf);
    await keptCut(corpus, c.setOf);
    expect(c.cut).toEqual([corpus, corpus]);
    expect(fs.existsSync(path.join(root, 'node_modules'))).toBe(false);
  });

  it('keeps the latest cuts up to its cap', async () => {
    const c = counted();
    for (let i = 0; i <= CUTS_KEPT; i += 1) {
      fs.writeFileSync(path.join(root, 'docs/data/extra.json'), `${String(i)}\n`);
      await keptCut(new Corpus(root), c.setOf);
    }
    expect(files()).toHaveLength(CUTS_KEPT);
    expect(files()).toContain(`${cutKey(root)}.json`);
  });
});

describe('cutKey', () => {
  it('names a root with no docs folder too', () => {
    fs.mkdirSync(path.join(root, 'empty'));
    expect(cutKey(path.join(root, 'empty'))).toMatch(/^[0-9a-f]{32}$/);
    expect(cutKey(path.join(root, 'empty'))).not.toBe(cutKey(root));
  });
});
