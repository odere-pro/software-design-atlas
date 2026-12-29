import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Corpus } from '../kb/corpus.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { hashEmbedder, type Embedder } from './embed.js';
import { DOCS_FILE, HEADER_FILE, ragOf, type RagRow, type RagSet } from './rag.js';
import { fileStore } from './store.js';
import { bodyOf, pageOfDoc, rateClause, readTree, spec, sync, type TreeDoc } from './sync.js';

const RAG = 'site/dist/rag';
const STORE = 'tmp/rag.json';
const ARGS = ['--store', `file:${STORE}`];

let sb: Sandbox;
let set: RagSet;
let total: number;
beforeAll(() => {
  const src = makeSandbox();
  writeRecordFixture(src.dir);
  set = ragOf(new Corpus(src.dir));
  src.cleanup();
});
beforeEach(() => {
  sb = makeSandbox();
  for (const d of set.docs) sb.write(`${RAG}/${d.path}`, d.text);
  sb.write(`${RAG}/${DOCS_FILE}`, set.docsJsonl);
  sb.write(`${RAG}/${HEADER_FILE}`, set.headerJson);
  total = set.docs.length;
});
afterEach(() => sb.cleanup());

const rows = (): RagRow[] =>
  sb
    .read(`${RAG}/${DOCS_FILE}`)
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => JSON.parse(l) as RagRow);
const writeRows = (rs: readonly RagRow[]): void => {
  sb.write(`${RAG}/${DOCS_FILE}`, rs.map((r) => `${JSON.stringify(r)}\n`).join(''));
};
const timed = (counts: string): RegExp => new RegExp(`^${counts.replace(/[[\]+~=]/g, (c) => `\\${c}`)} in \\d+\\.\\d+s \\(\\d+\\.\\d docs/s\\)$`);

const stored = (): { embedder: string; fingerprint: string | null; docs: Record<string, { sha256: string; vector: number[] }> } => JSON.parse(sb.read(STORE));
const sha256 = (t: string): string => createHash('sha256').update(t, 'utf8').digest('hex');

function editDoc(doc: string, body: string): void {
  const all = rows();
  const r = all.find((x) => x.doc === doc) as RagRow;
  const text = sb.read(`${RAG}/${r.path}`);
  sb.write(`${RAG}/${r.path}`, `${text.slice(0, text.length - (bodyOf(text) as string).length)}${body}`);
  writeRows(all.map((x) => (x === r ? { ...r, sha256: sha256(body) } : x)));
}

describe('rateClause', () => {
  it('prints seconds and documents a second to one decimal, and 0 docs/s over no time', () => {
    expect(rateClause(100, 2500)).toBe(' in 2.5s (40.0 docs/s)');
    expect(rateClause(7, 3000)).toBe(' in 3.0s (2.3 docs/s)');
    expect(rateClause(0, 40)).toBe(' in 0.0s (0.0 docs/s)');
    expect(rateClause(5, 0)).toBe(' in 0.0s (0.0 docs/s)');
  });
});

describe('rag-sync', () => {
  it('adds every document, then finds every one unchanged', async () => {
    const first = await sb.run(spec, ARGS);
    expectPass(first);
    expect(first.out).toMatch(timed(`[rag-sync] +${String(total)} ~0 -0 =0`));
    const s = stored();
    expect(s.embedder).toBe('hash');
    expect(s.fingerprint).toBe(set.header.fingerprint);
    expect(Object.keys(s.docs)).toHaveLength(total);
    const card = s.docs['breaker/card'];
    expect(card?.sha256).toBe(rows().find((r) => r.doc === 'breaker/card')?.sha256);
    expect(card?.vector).toHaveLength(256);

    const before = sb.read(STORE);
    const second = await sb.run(spec, [...ARGS, '--batch', '7']);
    expectPass(second);
    expect(second.out).toMatch(timed(`[rag-sync] +0 ~0 -0 =${String(total)}`));
    expect(sb.read(STORE)).toBe(before);
  });

  it('refuses a row whose path leaves the corpus directory and reads nothing outside', async () => {
    sb.write('outside.md', '---\n---\nsecret\n');
    const [first, ...rest] = rows();
    writeRows([{ ...(first as RagRow), path: '../../../outside.md' }, ...rest]);
    const r = await sb.run(spec, ARGS);
    expectFail(r, 'leaves the corpus directory');
    expect(sb.exists(STORE)).toBe(false);
  });

  it('re-embeds an edited document alone', async () => {
    expectPass(await sb.run(spec, ARGS));
    const old = stored().docs['breaker/card']?.vector;
    editDoc('breaker/card', '# Breaker\n\nA different body altogether.\n');
    const r = await sb.run(spec, ARGS);
    expectPass(r);
    expect(r.out).toMatch(timed(`[rag-sync] +0 ~1 -0 =${String(total - 1)}`));
    expect(stored().docs['breaker/card']?.vector).not.toEqual(old);
  });

  it('removes the documents of a deleted page', async () => {
    expectPass(await sb.run(spec, ARGS));
    const gone = rows().filter((r) => r.page === 'retry');
    expect(gone.length).toBeGreaterThan(0);
    sb.rm(`${RAG}/${path.dirname(gone[0]?.path as string)}`);
    writeRows(rows().filter((r) => r.page !== 'retry'));
    const r = await sb.run(spec, ARGS);
    expectPass(r);
    expect(r.out).toMatch(timed(`[rag-sync] +0 ~0 -${String(gone.length)} =${String(total - gone.length)}`));
    expect(Object.keys(stored().docs).some((id) => id.startsWith('retry/'))).toBe(false);
  });

  it('re-embeds everything when the store holds another embedder', async () => {
    const tree = readTree(path.join(sb.dir, RAG));
    const other: Embedder = { name: 'other', embed: hashEmbedder.embed };
    const store = fileStore(path.join(sb.dir, STORE));
    expect((await sync({ docs: tree.docs, store, embedder: other, batch: 64, dryRun: false })).counts).toEqual({ added: total, changed: 0, removed: 0, unchanged: 0 });
    expect(stored().embedder).toBe('other');
    const back = await sb.run(spec, ARGS);
    expectPass(back);
    expect(back.out).toMatch(timed(`[rag-sync] +0 ~${String(total)} -0 =0`));
    expect(stored().embedder).toBe('hash');
  });

  it('re-embeds everything when the store records another build of the model, records the live digest, and keeps it when the live one is unknown', async () => {
    const tree = readTree(path.join(sb.dir, RAG));
    const store = fileStore(path.join(sb.dir, STORE));
    const run = (digest?: string | null): ReturnType<typeof sync> => sync({ docs: tree.docs, store, embedder: hashEmbedder, batch: 64, dryRun: false, ...(digest === undefined ? {} : { digest }) });
    expect((await run('d1')).counts.added).toBe(total);
    expect(await store.digest()).toBe('d1');
    expect((await run('d1')).counts.unchanged).toBe(total);
    expect((await run('d2')).counts).toEqual({ added: 0, changed: total, removed: 0, unchanged: 0 });
    expect(await store.digest()).toBe('d2');
    expect((await run(null)).counts.unchanged).toBe(total);
    expect((await run()).counts.unchanged).toBe(total);
    expect(await store.digest()).toBe('d2');
  });

  it('records the build before the first vector, so a rerun after an interruption never mixes two builds', async () => {
    const tree = readTree(path.join(sb.dir, RAG));
    const store = fileStore(path.join(sb.dir, STORE));
    const build = (n: number, batches: number): Embedder => {
      let calls = 0;
      return { name: 'm', embed: async (texts) => ((calls += 1) > batches ? Promise.reject(new Error('down')) : texts.map(() => [n])) };
    };
    const base = { docs: tree.docs, store, batch: 10, dryRun: false };
    expect((await sync({ ...base, embedder: build(1, 1), digest: 'one' })).failure).toContain('down');
    expect(await store.digest()).toBe('one');
    expect((await sync({ ...base, embedder: build(2, Infinity), digest: 'two' })).failure).toBeNull();
    expect(await store.digest()).toBe('two');
    expect(new Set(Object.values(stored().docs).map((d) => d.vector[0]))).toEqual(new Set([2]));
  });

  it('writes a file store a few times its size over a sync of many batches, not once for each batch', async () => {
    const [one] = readTree(path.join(sb.dir, RAG)).docs as [TreeDoc];
    const docs = Array.from({ length: 600 }, (_, i): TreeDoc => ({ row: { ...one.row, doc: `breaker/${String(i)}` }, body: one.body }));
    const real = fs.writeFileSync.bind(fs);
    let bytes = 0;
    const spy = vi.spyOn(fs, 'writeFileSync').mockImplementation((file, data, options) => {
      bytes += String(data).length;
      real(file, data, options);
    });
    try {
      const store = fileStore(path.join(sb.dir, STORE));
      expect((await sync({ docs, store, embedder: hashEmbedder, batch: 5, dryRun: false })).failure).toBeNull();
    } finally {
      spy.mockRestore();
    }
    expect(Object.keys(stored().docs)).toHaveLength(600);
    expect(bytes / sb.read(STORE).length).toBeLessThan(8);
  });

  it('scopes a sync to pages: another page\'s stored documents are neither gone nor counted', async () => {
    expectPass(await sb.run(spec, ARGS));
    const tree = readTree(path.join(sb.dir, RAG));
    const store = fileStore(path.join(sb.dir, STORE));
    const breaker = tree.docs.filter((d) => d.row.page === 'breaker');
    const r = await sync({ docs: breaker.slice(1), store, embedder: hashEmbedder, batch: 64, dryRun: false, pages: new Set(['breaker']) });
    expect(r.counts).toEqual({ added: 0, changed: 0, removed: 1, unchanged: breaker.length - 1 });
    expect(Object.keys(stored().docs)).toHaveLength(total - 1);
    expect(pageOfDoc('breaker/tradeoffs/pro')).toBe('breaker');
  });

  it('writes nothing on a dry run, to a new store or an old one', async () => {
    const empty = sb.snapshot();
    const fresh = await sb.run(spec, [...ARGS, '--dry-run']);
    expectPass(fresh);
    expect(fresh.out).toBe(`[rag-sync] +${String(total)} ~0 -0 =0 (dry run, nothing written)`);
    expect(sb.snapshot()).toEqual(empty);

    expectPass(await sb.run(spec, ARGS));
    editDoc('breaker/card', 'Changed.\n');
    writeRows(rows().filter((r) => r.page !== 'retry'));
    const filled = sb.snapshot();
    const dry = await sb.run(spec, [...ARGS, '--dry-run']);
    expectPass(dry);
    expect(dry.out).toMatch(/^\[rag-sync\] \+0 ~1 -10 =\d+ \(dry run, nothing written\)$/);
    expect(sb.snapshot()).toEqual(filled);
  });

  it('keeps the batches before a failed one, and a rerun finishes', async () => {
    const tree = readTree(path.join(sb.dir, RAG));
    const store = fileStore(path.join(sb.dir, STORE));
    let calls = 0;
    const flaky: Embedder = {
      name: 'hash',
      embed: async (texts) => {
        calls += 1;
        if (calls === 3) throw 'rate limited';
        if (calls === 4) return [];
        return hashEmbedder.embed(texts);
      },
    };
    const failed = await sync({ docs: tree.docs, store, embedder: flaky, batch: 10, dryRun: false });
    expect(failed.failure).toBe(`batch 3 of ${String(Math.ceil(total / 10))} failed: rate limited`);
    expect(failed.counts).toEqual({ added: 20, changed: 0, removed: 0, unchanged: 0 });
    expect(Object.keys(stored().docs)).toHaveLength(20);
    expect(stored().fingerprint).toBeNull();
    const short = await sync({ docs: tree.docs, store, embedder: flaky, batch: 10, dryRun: false });
    expect(short.failure).toBe(`batch 1 of ${String(Math.ceil((total - 20) / 10))} failed: hash returned 0 vectors for 10 texts`);
    const rest = await sb.run(spec, ARGS);
    expectPass(rest);
    expect(rest.out).toMatch(timed(`[rag-sync] +${String(total - 20)} ~0 -0 =20`));
    expect(stored().fingerprint).toBe(set.header.fingerprint);
  });

  it('says how far it is after each batch, and stops at the next one once its signal aborts, keeping what is stored', async () => {
    const tree = readTree(path.join(sb.dir, RAG));
    const store = fileStore(path.join(sb.dir, STORE));
    const cancel = new AbortController();
    const seen: number[][] = [];
    const base = { docs: tree.docs, store, embedder: hashEmbedder, batch: 10, dryRun: false, fingerprint: tree.fingerprint };
    const stopped = await sync({
      ...base,
      signal: cancel.signal,
      onProgress: (done, of) => {
        seen.push([done, of]);
        if (done === 20) cancel.abort(new Error('given up'));
      },
    });
    expect(seen).toEqual([[10, total], [20, total]]);
    expect(stopped).toEqual({ counts: { added: 20, changed: 0, removed: 0, unchanged: 0 }, failure: `batch 3 of ${String(Math.ceil(total / 10))} failed: given up` });
    expect(stored().fingerprint).toBeNull();
    seen.length = 0;
    expect((await sync({ ...base, onProgress: (done, of) => seen.push([done, of]) })).failure).toBeNull();
    expect(seen.at(-1)).toEqual([total - 20, total - 20]);
    expect(stored().fingerprint).toBe(tree.fingerprint);
  });

  it('clears the fingerprint of a finished store when a later run fails, and records none when given none', async () => {
    expectPass(await sb.run(spec, ARGS));
    const tree = readTree(path.join(sb.dir, RAG));
    const store = fileStore(path.join(sb.dir, STORE));
    const broken: Embedder = { name: 'other', embed: () => Promise.reject(new Error('down')) };
    expect((await sync({ docs: tree.docs, store, embedder: broken, batch: 64, dryRun: false, fingerprint: tree.fingerprint })).failure).toContain('down');
    expect(stored().fingerprint).toBeNull();
    expect((await sync({ docs: tree.docs, store, embedder: hashEmbedder, batch: 64, dryRun: false })).failure).toBeNull();
    expect(stored().fingerprint).toBeNull();
  });

  it('reports a batch the store cannot write, with the counts so far', async () => {
    sb.write(STORE, '{"embedder":"hash","docs":{}}\n');
    sb.mkdir(`${STORE}.${String(process.pid)}.tmp`);
    const r = await sb.run(spec, ARGS);
    expectFail(r, `batch 1 of ${String(Math.ceil(total / 64))} failed`);
    expect(r.err).toContain('so far +0 ~0 -0 =0; rerun to finish');
  });

  it('refuses a torn tree and writes nothing', async () => {
    const all = rows();
    const [a, b, c] = all;
    sb.write(`${RAG}/${a?.path as string}`, 'no frontmatter\n');
    sb.rm(`${RAG}/${b?.path as string}`);
    sb.write(`${RAG}/${c?.path as string}`, `${sb.read(`${RAG}/${c?.path as string}`)}tampered\n`);
    const before = sb.snapshot();
    const r = await sb.run(spec, ARGS);
    expectFail(r, `${a?.path as string}: the file of ${a?.doc as string} is missing or has no frontmatter; rebuild the corpus with make rag`);
    expect(r.err).toContain(`${b?.path as string}: the file of`);
    expect(r.err).toContain(`${c?.path as string}: the body does not hash`);
    expect(sb.snapshot()).toEqual(before);
  });

  it('refuses a docs.jsonl line that is not JSON by its line number, and a rag.json with no fingerprint', async () => {
    const lines = sb.read(`${RAG}/${DOCS_FILE}`).split('\n');
    lines.splice(2, 0, '{"doc": "torn');
    sb.write(`${RAG}/${DOCS_FILE}`, lines.join('\n'));
    sb.write(`${RAG}/${HEADER_FILE}`, '{"contract":"kb-rag/1"}');
    const r = await sb.run(spec, ARGS);
    expectFail(r, `${DOCS_FILE}:3: the line is not JSON; rebuild the corpus with make rag`);
    expect(r.err).toContain(`${HEADER_FILE}: missing, or names no fingerprint`);
    expect(sb.exists(STORE)).toBe(false);
    for (const header of ['not json', 'null']) {
      sb.write(`${RAG}/${HEADER_FILE}`, header);
      expect(readTree(path.join(sb.dir, RAG)).fingerprint).toBeNull();
    }
    sb.rm(`${RAG}/${HEADER_FILE}`);
    expect(readTree(path.join(sb.dir, RAG)).problems).toContain(`${HEADER_FILE}: missing, or names no fingerprint`);
  });

  it('refuses a store file that is not a store, and leaves it alone', async () => {
    sb.write(STORE, '{"docs":[]}');
    const r = await sb.run(spec, ARGS);
    expectFail(r, 'is not a RAG store');
    expect(sb.read(STORE)).toBe('{"docs":[]}');
  });

  it('holds the store lock a reindex takes: a held lock is a finding naming it, and the store is left alone', async () => {
    const pid = String(process.pid);
    sb.write(`${STORE}.lock`, `${pid}\n`);
    const r = await sb.run(spec, ARGS);
    expectFail(r, `another reindex holds ${STORE}.lock (pid ${pid}); try again when it finishes`);
    expect(sb.exists(STORE)).toBe(false);
    expect(sb.read(`${STORE}.lock`)).toBe(`${pid}\n`);
    sb.rm(`${STORE}.lock`);
    expectPass(await sb.run(spec, ARGS));
    expect(sb.exists(`${STORE}.lock`)).toBe(false);
  });

  it('lets an error taking the lock that is not the lock held through', async () => {
    sb.write('tmp/keep', '');
    fs.chmodSync(path.join(sb.dir, 'tmp'), 0o500);
    try {
      await expect(sb.run(spec, ARGS)).rejects.toThrow(/EACCES|EPERM/);
    } finally {
      fs.chmodSync(path.join(sb.dir, 'tmp'), 0o700);
    }
  });

  it('names a missing docs.jsonl relative to the root', async () => {
    const r = await sb.run(spec, [...ARGS, '--rag', 'nowhere']);
    expectMisuse(r);
    expect(r.output).toContain('nowhere/docs.jsonl does not exist; build the corpus with make rag');
    expect(r.output).not.toContain(sb.dir);
  });

  it('lets an error that is no store refusal through', async () => {
    sb.mkdir(STORE);
    await expect(sb.run(spec, ARGS)).rejects.toThrow(/EISDIR/);
  });

  it('is misuse without --store, with an unknown scheme, embedder, batch or flag, or with no corpus', async () => {
    const cases: string[][] = [
      [],
      ['--store', 's3:bucket/rag'],
      ['--store', 'file:'],
      [...ARGS, '--embed', 'cohere:embed-v4'],
      [...ARGS, '--batch', '0'],
      [...ARGS, '--batch', 'many'],
      [...ARGS, '--rag', 'nowhere'],
      [...ARGS, '--force'],
    ];
    const before = sb.snapshot();
    for (const argv of cases) expectMisuse(await sb.run(spec, argv));
    expect(sb.snapshot()).toEqual(before);
  });
});

describe('bodyOf', () => {
  it('is what follows the closing line of the frontmatter, or null', () => {
    expect(bodyOf('---\na: 1\n---\n# T\n\nbody\n')).toBe('# T\n\nbody\n');
    expect(bodyOf('---\na: 1\n')).toBeNull();
    expect(bodyOf('# no frontmatter\n')).toBeNull();
  });

  it('reads back exactly the body the builder hashed', () => {
    for (const d of set.docs) expect(bodyOf(d.text)).toBe(d.body);
  });
});
