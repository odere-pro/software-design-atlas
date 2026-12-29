/**
 * The RAG pass (tools/src/site/site-rag.ts) over the record fixture tree, with
 * no built site: it writes every document of the set, `docs.jsonl` and
 * `rag.json` under `<dist>/rag`, byte for byte what tools/src/rag/rag.ts
 * builds, replaces the folder whole on every run, removes it in a tree with no
 * knowledge base, and writes nothing when a page is refused.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Corpus, DATA, KbError } from '../kb/corpus.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { DOCS_FILE, HEADER_FILE, ragOf, type RagSet } from '../rag/rag.js';
import { readRag, refusalOf, spec, writeRag } from './site-rag.js';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
});
afterEach(() => sb.cleanup());

const BREAKER = 'docs/patterns/distributed/resilience/breaker.md';
const RAG = 'site/dist/rag';

/** What the builder makes of the sandbox's tree. */
const built = (): RagSet => ragOf(new Corpus(sb.dir));

/** Every file under `rel`, relative to it, sorted. */
function filesUnder(rel: string): string[] {
  const root = path.join(sb.dir, rel);
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(path.relative(root, p).split(path.sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

describe('site-rag', () => {
  it('writes every document, docs.jsonl and rag.json under site/dist/rag, with no built site, and says how many', async () => {
    expect(sb.exists('site/dist')).toBe(false);
    const r = await sb.run(spec);
    expectPass(r);
    const rag = built();
    expect(r.out).toBe(`[site-rag-pass] wrote ${rag.docs.length} document(s) for 12 page(s), docs.jsonl and rag.json under ${RAG}`);
    expect(filesUnder(RAG)).toEqual([...rag.docs.map((d) => d.path), DOCS_FILE, HEADER_FILE].sort());
    for (const d of rag.docs) expect(sb.read(`${RAG}/${d.path}`), d.path).toBe(d.text);
    expect(sb.read(`${RAG}/${DOCS_FILE}`)).toBe(rag.docsJsonl);
    expect(sb.read(`${RAG}/${HEADER_FILE}`)).toBe(rag.headerJson);
    expect(sb.exists(`${RAG}/patterns/distributed/resilience/breaker/card.md`)).toBe(true);
  });

  it('changes no byte on a second run', async () => {
    expectPass(await sb.run(spec));
    const first = sb.snapshot();
    expectPass(await sb.run(spec));
    expect(sb.snapshot()).toEqual(first);
  });

  it('replaces the folder whole: a file no document owns is gone', async () => {
    sb.write(`${RAG}/stale.md`, 'stale');
    sb.write(`${RAG}/patterns/gone/card.md`, 'gone');
    expectPass(await sb.run(spec));
    expect(sb.exists(`${RAG}/stale.md`)).toBe(false);
    expect(sb.exists(`${RAG}/patterns/gone`)).toBe(false);
  });

  it('leaves the rest of the built site alone', async () => {
    sb.write('site/dist/index.html', '<p>home</p>');
    sb.write('site/dist/patterns/x.md', 'x');
    expectPass(await sb.run(spec));
    expect(sb.read('site/dist/index.html')).toBe('<p>home</p>');
    expect(sb.read('site/dist/patterns/x.md')).toBe('x');
  });

  it('removes rag/ and writes nothing in a tree that holds no knowledge base', async () => {
    expectPass(await sb.run(spec));
    sb.rm(DATA.model);
    sb.write('site/dist/index.html', '<p>home</p>');
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toBe('[site-rag-pass] the tree holds no knowledge base: rag/ removed, nothing written');
    expect(sb.exists(RAG)).toBe(false);
    expect(sb.exists('site/dist/index.html')).toBe(true);
    expect(readRag(sb.dir)).toEqual({ rag: null, findings: [] });
  });

  it('names a page it cannot read by its markdown, and writes and deletes nothing', async () => {
    expectPass(await sb.run(spec));
    sb.rm(BREAKER);
    const before = sb.snapshot();
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err.trim()).toBe(`[site-rag-pass] FAIL ${BREAKER}: its RAG documents cannot be built: breaker: cannot read ${BREAKER}`);
    expect(r.out).toBe('');
    expect(sb.snapshot()).toEqual(before);
  });

  it('puts a refusal that names no page on the structure file', () => {
    const pages = new Corpus(sb.dir).listing;
    expect(refusalOf(pages, new KbError('the corpus is empty'))).toEqual({ file: DATA.structure, what: 'its RAG documents cannot be built: the corpus is empty' });
    expect(refusalOf(pages, new KbError('ghost: no such page'))).toEqual({ file: DATA.structure, what: 'its RAG documents cannot be built: ghost: no such page' });
    expect(refusalOf(pages, new KbError('retry: two documents have the id retry/card')).file).toBe('docs/patterns/distributed/resilience/retry.md');
  });

  it('throws what is no refusal of a page: a fault in the build, not a finding', () => {
    const file = 'docs/data/relations.json';
    const data = JSON.parse(sb.read(file)) as { relations: unknown[] };
    data.relations = [{ a: 'breaker' }];
    sb.write(file, JSON.stringify(data));
    expect(() => readRag(sb.dir)).toThrow('relations: unknown verb');
  });

  it('writes under a --dist given relative to the repository root', async () => {
    const r = await sb.run(spec, ['--dist', 'out/site']);
    expectPass(r);
    expect(r.out).toMatch(/ under out\/site\/rag$/);
    expect(sb.read(`out/site/rag/${HEADER_FILE}`)).toBe(built().headerJson);
    expect(sb.exists('site/dist')).toBe(false);
  });

  it('writes under an absolute --dist', async () => {
    const r = await sb.run(spec, ['--dist', path.join(sb.dir, 'abs')]);
    expectPass(r);
    expect(r.out).toMatch(/ under abs\/rag$/);
    expect(sb.read(`abs/rag/${DOCS_FILE}`)).toBe(built().docsJsonl);
  });

  it('exits 2, writing nothing, on --dist without a value, an empty --dist and an unknown flag', async () => {
    const before = sb.snapshot();
    for (const argv of [['--dist'], ['--dist', ''], ['--quiet']]) {
      const r = await sb.run(spec, argv);
      expectMisuse(r);
      expect(r.err, argv.join(' ')).toContain('usage: site-rag [--dist <dir>]');
    }
    expect(sb.snapshot()).toEqual(before);
  });

  describe('writeRag with a scope', () => {
    const IN_THE_WILD = /## In the wild[\s\S]*?(?=## Operating it)/;

    /** The folder `dist` holds under rag/, every file with its text. */
    const tree = (dist: string): Record<string, string> => Object.fromEntries(filesUnder(`${dist}/rag`).map((f) => [f, sb.read(`${dist}/rag/${f}`)]));

    /** The sandbox's tree after one page's prose changes, and again after one of its blocks goes. */
    const next = (drop: boolean): RagSet => {
      sb.write(BREAKER, sb.read(BREAKER).replace('your threads wait.', 'your threads queue.'));
      if (drop) sb.write(BREAKER, sb.read(BREAKER).replace(IN_THE_WILD, ''));
      return built();
    };

    it('gives the folder, docs.jsonl and rag.json a whole write of the same set gives, and drops the files the page no longer has', () => {
      const before = built();
      writeRag(path.join(sb.dir, 'a'), before);
      const after = next(true);
      const gone = before.docs.map((d) => d.path).filter((p) => !after.docs.some((d) => d.path === p));
      expect(gone.length).toBeGreaterThan(0);
      writeRag(path.join(sb.dir, 'a'), after, { ids: new Set(['breaker']) });
      writeRag(path.join(sb.dir, 'b'), after);
      expect(tree('a')).toEqual(tree('b'));
      for (const p of gone) expect(sb.exists(`a/rag/${p}`)).toBe(false);
    });

    it('touches no document of another page when the folder already matches its docs.jsonl', () => {
      writeRag(path.join(sb.dir, 'a'), built());
      const after = next(false);
      const other = after.docs.find((d) => !d.path.includes('breaker/')) as { path: string };
      sb.write(`a/rag/${other.path}`, 'marker');
      writeRag(path.join(sb.dir, 'a'), after, { ids: new Set(['breaker']) });
      expect(sb.read(`a/rag/${other.path}`)).toBe('marker');
      expect(sb.read(`a/rag/${DOCS_FILE}`)).toBe(after.docsJsonl);
      expect(sb.read(`a/rag/${HEADER_FILE}`)).toBe(after.headerJson);
    });

    it('rewrites a page whose rows differ from the docs.jsonl held even when the ids do not name it', () => {
      writeRag(path.join(sb.dir, 'a'), built());
      const after = next(true);
      writeRag(path.join(sb.dir, 'a'), after, { ids: new Set() });
      writeRag(path.join(sb.dir, 'b'), after);
      expect(tree('a')).toEqual(tree('b'));
    });

    it('removes the files of a page the set no longer holds, and the folders they leave empty', () => {
      const before = built();
      writeRag(path.join(sb.dir, 'a'), before);
      const keep = before.rows.map((r) => r.page !== 'breaker');
      const after: RagSet = { ...before, docs: before.docs.filter((_, i) => keep[i]), rows: before.rows.filter((_, i) => keep[i]) };
      writeRag(path.join(sb.dir, 'a'), after, { ids: new Set(['breaker']) });
      writeRag(path.join(sb.dir, 'b'), after);
      expect(tree('a')).toEqual(tree('b'));
      expect(sb.exists('a/rag/patterns/distributed/resilience/breaker')).toBe(false);
    });

    it('writes the folder whole when there is no docs.jsonl to compare against, or one it cannot read', () => {
      const rag = built();
      writeRag(path.join(sb.dir, 'a'), rag, { ids: new Set(['breaker']) });
      writeRag(path.join(sb.dir, 'b'), rag);
      expect(tree('a')).toEqual(tree('b'));
      sb.write(`a/rag/${DOCS_FILE}`, 'not json\n');
      sb.write('a/rag/stale.md', 'stale');
      writeRag(path.join(sb.dir, 'a'), rag, { ids: new Set(['breaker']) });
      expect(tree('a')).toEqual(tree('b'));
    });
  });
});
