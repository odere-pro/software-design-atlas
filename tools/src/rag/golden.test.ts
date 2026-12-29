/**
 * The golden eval over a fixture store: the record fixture's corpus with
 * hand-made vectors and the query embedding stubbed, so every lane's ranking
 * is known and every figure is worked out by hand. It proves the summary line
 * of each lane and group, the halves `--split` picks, the oracle's groups
 * under `--oracle`, `--top`, `--lane` with no store, the run record `--out`
 * writes and the comparison `--against` prints. It proves that no holdout
 * query reaches stdout, stderr or the run record, while a miss of the tune
 * half is noted, and that a retired case is measured nowhere. Then the refusals: a golden file or an oracle that is
 * missing or malformed (exit 1), and a store, a run record or an argument
 * that is wrong (exit 2). Last, the pure functions alone: the two case
 * readers, one ranking measured, a group summed up and two runs compared.
 *
 * The figures rest on these rankings. Every query embeds as [1, 0], so the
 * vector lane always ranks storm, breaker, retry, boundary, brokers, loop,
 * queue, queues, quick, shortener, steady, validators. The keyword lane ranks
 * a page's title first, and matches nothing for a nonsense query. The hybrid
 * lane keeps the keyword order for a title and takes the vector order where
 * the keyword lane matched nothing.
 */

import path from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { SRC, type OracleCase } from '../gates/check-search-oracle.js';
import { Corpus } from '../kb/corpus.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { expectFail, expectMisuse, expectPass, makeSandbox, type Captured, type Sandbox } from '../lib/sandbox.js';
import { GOLDEN_SRC, type GoldenCase } from '../lib/search-golden.js';
import { hashEmbedder, setTransport } from './embed.js';
import { caseOfGolden, caseOfOracle, compare, measure, RUN_CONTRACT, spec, summarise, type EvalCase, type Measure, type RunRecord } from './golden.js';
import { ragOf } from './rag.js';
import { fileStore } from './store.js';
import { sync } from './sync.js';

const ARGS = ['--store', 'file:tmp/rag.json'];
const SETTINGS = 'confidence-gated, k=10, weight=0.95, threshold=1.1, slot=2';
const HYBRID = `hybrid (${SETTINGS})`;

const TUNE: GoldenCase[] = [
  { id: 'g001', q: 'Breaker', split: 'tune', form: 'lookup', answers: { breaker: 3, retry: 1 }, block: 'breaker#usage' },
  { id: 'g002', q: 'Shortener', split: 'tune', form: 'lookup', answers: { shortener: 3 }, block: 'shortener#growth' },
  { id: 'g003', q: 'zzyzx qwvx', split: 'tune', form: 'symptom', answers: { storm: 3, retry: 2 }, block: 'storm#causes' },
  { id: 'g004', q: 'qqqq zzzz', split: 'tune', form: 'none', answers: {} },
];
const HOLDOUT: GoldenCase[] = [
  { id: 'g005', q: 'Validators', split: 'holdout', form: 'lookup', answers: { queues: 3 }, block: 'queues#mapping' },
  { id: 'g006', q: 'Retry', split: 'holdout', form: 'lookup', answers: { retry: 3, breaker: 1 }, block: 'retry#usage' },
  { id: 'g007', q: 'vvvv wwww', split: 'holdout', form: 'none', answers: {} },
];
const ORACLE = [
  { q: 'Storm', top: ['storm'], set: 'core' },
  { q: 'Steady loop', kind: 'theme', n: 2, set: 'core' },
  { q: 'Queues', covers: { ids: ['queues', 'queue'], n: 2, min: 2 }, set: 'blind-1' },
];
const file = (cases: unknown): string => `${JSON.stringify({ version: 1, updated: 'x', note: 'fixture', cases })}\n`;

/**
 * The nDCG of the vector lane's rankings: breaker at 2 and retry at 3 over 1
 * and 2; shortener at 10; storm at 1 and retry at 3 over 1 and 2.
 */
const LOG3 = Math.log2(3);
const NDCG = {
  g001: (7 / LOG3 + 1 / 2) / (7 + 1 / LOG3),
  g002: 1 / Math.log2(11),
  g003: (7 + 3 / 2) / (7 + 3 / LOG3),
};

const KEYWORD_TUNE = '[rag-golden] keyword tune: 3 cases, hit@1 66.7%, hit@3 66.7%, hit@10 66.7%, MRR 0.667, nDCG@10 0.667; no-answer 1/1 return nothing';
const VECTOR_TUNE = '[rag-golden] vector tune: 3 cases, hit@1 33.3%, hit@3 66.7%, hit@10 100.0%, MRR 0.533, nDCG@10 0.630, block@3 2/3; no-answer 0/1 return nothing';
const HYBRID_TUNE = `[rag-golden] ${HYBRID} tune: 3 cases, hit@1 100.0%, hit@3 100.0%, hit@10 100.0%, MRR 1.000, nDCG@10 0.985, block@3 3/3; no-answer 0/1 return nothing`;
const KEYWORD_HOLDOUT = '[rag-golden] keyword holdout: 2 cases, hit@1 50.0%, hit@3 50.0%, hit@10 50.0%, MRR 0.500, nDCG@10 0.500; no-answer 1/1 return nothing';
const VECTOR_HOLDOUT = '[rag-golden] vector holdout: 2 cases, hit@1 0.0%, hit@3 50.0%, hit@10 100.0%, MRR 0.229, nDCG@10 0.428, block@3 0/2; no-answer 0/1 return nothing';
const HYBRID_HOLDOUT = `[rag-golden] ${HYBRID} holdout: 2 cases, hit@1 50.0%, hit@3 50.0%, hit@10 50.0%, MRR 0.500, nDCG@10 0.500, block@3 0/2; no-answer 0/1 return nothing`;
const MISS_G003 = '[rag-golden] MISS keyword g003 "zzyzx qwvx" → no answer in the first 10 (nothing)';
const MISS_G002 = '[rag-golden] MISS vector g002 "Shortener" → the first answer at 10 (storm, breaker, retry)';

/** The cosine of a document's vector with the query; a page's best document is the block it cites. */
function cosineOf(page: string, doc: string): number {
  if (page === 'storm') return doc === 'storm/causes' ? 1 : 0.9;
  if (page === 'breaker') return doc === 'breaker/usage' ? 0.8 : 0.7;
  if (page === 'retry') return doc === 'retry/card' ? 0.6 : 0.5;
  if (page === 'shortener') return doc === 'shortener/growth' ? 0 : -0.5;
  return 0;
}

let sb: Sandbox;
beforeAll(async () => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
  const set = ragOf(new Corpus(sb.dir));
  const docs = set.rows.map((row, i) => ({ row, body: set.docs[i]?.body as string }));
  const store = fileStore(path.join(sb.dir, 'tmp/rag.json'));
  await store.reset('hash');
  await store.upsert(
    docs.map((d) => {
      const cos = cosineOf(d.row.page, d.row.doc);
      return { row: d.row, body: d.body, vector: [cos, Math.sqrt(1 - cos * cos)] };
    }),
  );
  await sync({ docs, store: fileStore(path.join(sb.dir, 'tmp/other.json')), embedder: { name: 'other', embed: hashEmbedder.embed }, batch: 64, dryRun: false });
});
beforeEach(() => {
  sb.write(GOLDEN_SRC, file([...TUNE, ...HOLDOUT]));
  sb.write(SRC, file(ORACLE));
});
afterAll(() => sb.cleanup());

/** One run with every query embedded as [1, 0], and the calls the embedder took. */
async function run(argv: readonly string[]): Promise<Captured & { readonly embeds: readonly unknown[][] }> {
  const spy = vi.spyOn(hashEmbedder, 'embed').mockImplementation((texts) => Promise.resolve(texts.map(() => [1, 0])));
  try {
    const r = await sb.run(spec, argv);
    return { ...r, embeds: [...spy.mock.calls] };
  } finally {
    spy.mockRestore();
  }
}
const lines = (text: string): string[] => (text === '' ? [] : text.split('\n'));

describe('rag-golden', () => {
  it('prints one line per lane over the tune half by default, and a MISS note per tune case not answered in the first three', async () => {
    const r = await run(ARGS);
    expectPass(r);
    expect(lines(r.out)).toEqual([KEYWORD_TUNE, VECTOR_TUNE, HYBRID_TUNE]);
    expect(lines(r.err)).toEqual([MISS_G002, MISS_G003]);
    expect(r.embeds).toEqual([[TUNE.map((c) => c.q), 'query']]);
    expect((await run([...ARGS, '--split', 'tune'])).output).toBe(r.output);
  });

  it('runs the holdout half only when named, and prints none of its queries', async () => {
    const holdout = await run([...ARGS, '--split', 'holdout']);
    expectPass(holdout);
    expect(lines(holdout.out)).toEqual([KEYWORD_HOLDOUT, VECTOR_HOLDOUT, HYBRID_HOLDOUT]);
    expect(holdout.err).toBe('');
    const all = await run([...ARGS, '--split', 'all', '--out', 'tmp/all.json']);
    expectPass(all);
    expect(lines(all.out)).toEqual([KEYWORD_TUNE, KEYWORD_HOLDOUT, VECTOR_TUNE, VECTOR_HOLDOUT, HYBRID_TUNE, HYBRID_HOLDOUT]);
    expect(lines(all.err)).toEqual([MISS_G002, MISS_G003]);
    for (const { q } of HOLDOUT) for (const text of [holdout.output, all.output, sb.read('tmp/all.json')]) expect(text).not.toContain(q);
  });

  it('reranks the hybrid lane alone with --rerank, and names the model on its line and in the run record', async () => {
    // The model always picks the second page: it answers one case of the three as well as the first page did.
    const restore = setTransport({ fetch: () => Promise.resolve(new Response(JSON.stringify({ logprobs: [{ top_logprobs: [{ token: 'B', logprob: -0.01 }] }] }))) });
    try {
      const r = await run([...ARGS, '--rerank', 'ollama:r', '--out', 'tmp/reranked.json']);
      expectPass(r);
      const [keyword, vector, hybrid] = lines(r.out);
      expect([keyword, vector]).toEqual([KEYWORD_TUNE, VECTOR_TUNE]);
      expect(hybrid).toContain(`[rag-golden] ${HYBRID.slice(0, -1)}, reranked by ollama:r) tune: 3 cases, hit@1 33.3%, hit@3 100.0%`);
      expect((JSON.parse(sb.read('tmp/reranked.json')) as { hybrid: string }).hybrid).toMatch(/, reranked by ollama:r$/);
      const refused = await run([...ARGS, '--rerank', 'r']);
      expectMisuse(refused);
      expect(refused.err).toContain('the reranker "r" is not ollama:<model>');
    } finally {
      restore();
    }
  });

  it('runs the keyword lane with no store and no embedding, and prints no block figure for it', async () => {
    const r = await run(['--lane', 'keyword']);
    expectPass(r);
    expect(r.out).toBe(KEYWORD_TUNE);
    expect(r.out).not.toContain('block@');
    expect(r.embeds).toEqual([]);
  });

  it('adds each oracle set as a group with --oracle, leaving out a case that names only a kind', async () => {
    const r = await run([...ARGS, '--lane', 'vector', '--oracle']);
    expectPass(r);
    // Queue at 7 and queues at 8, each graded 2: 3 (1/3 + 1/log2 9) over 3 (1 + 1/log2 3) is 0.398.
    expect(lines(r.out)).toEqual([
      VECTOR_TUNE,
      '[rag-golden] vector core: 1 cases, hit@1 100.0%, hit@3 100.0%, hit@10 100.0%, MRR 1.000, nDCG@10 1.000',
      '[rag-golden] vector blind-1: 1 cases, hit@1 0.0%, hit@3 0.0%, hit@10 100.0%, MRR 0.143, nDCG@10 0.398',
    ]);
    expect(lines(r.err)).toEqual([MISS_G002, '[rag-golden] MISS vector o003 "Queues" → the first answer at 7 (storm, breaker, retry)']);
  });

  it('measures the first --top pages, and drops hit@10 when --top is under it', async () => {
    const r = await run([...ARGS, '--lane', 'vector', '--top', '5']);
    expectPass(r);
    expect(r.out).toBe('[rag-golden] vector tune: 3 cases, hit@1 33.3%, hit@3 66.7%, MRR 0.500, nDCG@5 0.533, block@3 2/3; no-answer 0/1 return nothing');
    expect(r.err).toBe('[rag-golden] MISS vector g002 "Shortener" → no answer in the first 5 (storm, breaker, retry)');
  });

  it('writes the run with --out, making the directory it names', async () => {
    const r = await run([...ARGS, '--lane', 'vector', '--out', 'tmp/new/dir/run.json']);
    expectPass(r);
    const near = (x: number): unknown => expect.closeTo(x, 10);
    expect(JSON.parse(sb.read('tmp/new/dir/run.json'))).toEqual({
      contract: 'rag-golden-run/1',
      embedder: 'hash',
      hybrid: SETTINGS,
      top: 10,
      cases: [
        { id: 'g001', group: 'tune', lanes: { vector: { rank: 2, ndcg: near(NDCG.g001), block: true } } },
        { id: 'g002', group: 'tune', lanes: { vector: { rank: 10, ndcg: near(NDCG.g002), block: false } } },
        { id: 'g003', group: 'tune', lanes: { vector: { rank: 1, ndcg: near(NDCG.g003), block: true } } },
        { id: 'g004', group: 'tune', lanes: { vector: { rank: 0, ndcg: 0, returned: 10 } } },
      ],
    });
  });

  describe('--against', () => {
    const BEFORE = 'tmp/before.json';
    const record = (cases: RunRecord['cases']): string => JSON.stringify({ contract: RUN_CONTRACT, embedder: 'hash', hybrid: SETTINGS, top: 10, cases } satisfies RunRecord);

    it('prints the paired comparison under the lane and group it compares, a none case left out', async () => {
      // One case of three moves, from rank 2 to 1 and from nDCG 0.5 to 1: a mean of 1/6, resampled from 0 to 1/2.
      sb.write(
        BEFORE,
        record([
          { id: 'g001', group: 'tune', lanes: { keyword: { rank: 2, ndcg: 0.5 } } },
          { id: 'g002', group: 'tune', lanes: { keyword: { rank: 1, ndcg: 1 } } },
          { id: 'g003', group: 'tune', lanes: { keyword: { rank: 0, ndcg: 0 } } },
          { id: 'g004', group: 'tune', lanes: { keyword: { rank: 0, ndcg: 0, returned: 0 } } },
        ]),
      );
      const r = await run(['--lane', 'keyword', '--against', BEFORE]);
      expectPass(r);
      expect(lines(r.out)).toEqual([
        KEYWORD_TUNE,
        `[rag-golden] keyword tune against ${BEFORE}: 3 cases paired, hit@1 +1 -0 (p 1.000), hit@3 +0 -0 (p 1.000), MRR +0.167 [+0.000, +0.500] (p 1.000), nDCG@10 +0.167 [+0.000, +0.500] (p 1.000)`,
      ]);
      expect(r.err).toBe(MISS_G003);
    });

    it('reads what --out wrote, and notes each lane and group the record holds no case of', async () => {
      expectPass(await run([...ARGS, '--lane', 'hybrid', '--out', BEFORE]));
      const r = await run([...ARGS, '--split', 'all', '--against', BEFORE]);
      expectPass(r);
      expect(lines(r.out)).toEqual([
        KEYWORD_TUNE,
        KEYWORD_HOLDOUT,
        VECTOR_TUNE,
        VECTOR_HOLDOUT,
        HYBRID_TUNE,
        `[rag-golden] ${HYBRID} tune against ${BEFORE}: 3 cases paired, hit@1 +0 -0 (p 1.000), hit@3 +0 -0 (p 1.000), MRR +0.000 [+0.000, +0.000] (p 1.000), nDCG@10 +0.000 [+0.000, +0.000] (p 1.000)`,
        HYBRID_HOLDOUT,
      ]);
      expect(lines(r.err).filter((l) => !l.includes(' MISS '))).toEqual(
        ['keyword case of tune', 'keyword case of holdout', 'vector case of tune', 'vector case of holdout', 'hybrid case of holdout'].map((what) => `[rag-golden] --against ${BEFORE} holds no ${what}`),
      );
    });

    it('refuses a path that names no file, and a file that is not a run record', async () => {
      const missing = await run(['--lane', 'keyword', '--against', 'tmp/no-such.json']);
      expectMisuse(missing);
      expect(lines(missing.err)[0]).toBe('[rag-golden] --against tmp/no-such.json names no file');
      const holding = (cases: unknown): string => JSON.stringify({ contract: RUN_CONTRACT, embedder: 'hash', hybrid: SETTINGS, top: 10, cases });
      for (const text of [
        '{ nope',
        '[]',
        '{"contract":"other/1","top":10,"cases":[]}',
        holding({}),
        holding([null]),
        holding([{ id: 1, group: 'tune', lanes: {} }]),
        holding([{ id: 'g001', group: 'tune' }]),
        JSON.stringify({ contract: RUN_CONTRACT, cases: [{ id: 'g001', group: 'tune', lanes: {} }] }),
      ]) {
        sb.write(BEFORE, text);
        const r = await run(['--lane', 'keyword', '--against', BEFORE]);
        expectMisuse(r);
        expect(lines(r.err)[0]).toBe(`[rag-golden] --against ${BEFORE} is not a run record; write one with --out`);
        expect(r.out).toBe('');
      }
    });

    it('refuses a record measured over another depth, naming the --top that matches it', async () => {
      expectPass(await run(['--lane', 'keyword', '--top', '5', '--out', BEFORE]));
      const r = await run(['--lane', 'keyword', '--against', BEFORE]);
      expectMisuse(r);
      expect(lines(r.err)[0]).toBe(`[rag-golden] --against ${BEFORE} was measured over the first 5 pages and this run over the first 10; pass --top 5`);
      expect(r.out).toBe('');
      expectPass(await run(['--lane', 'keyword', '--top', '5', '--against', BEFORE]));
    });

    it('prints no comparison and no note for a group whose cases are all none', async () => {
      sb.write(GOLDEN_SRC, file([TUNE[3]]));
      expectPass(await run(['--lane', 'keyword', '--out', BEFORE]));
      const r = await run(['--lane', 'keyword', '--against', BEFORE]);
      expectPass(r);
      expect(r.output).toBe('[rag-golden] keyword tune: 0 cases; no-answer 1/1 return nothing');
    });
  });

  it('measures no retired case: none in a count, a MISS note, the embedded queries or the run record', async () => {
    // Without g002 the vector lane has ranks 2 and 1: an MRR of 0.75 and an nDCG of (0.644 + 0.956) / 2.
    sb.write(GOLDEN_SRC, file(TUNE.map((c) => (c.id === 'g002' || c.id === 'g004' ? { ...c, retired: 'Its page is gone.' } : c))));
    const r = await run([...ARGS, '--lane', 'vector', '--split', 'all', '--out', 'tmp/retired.json']);
    expectPass(r);
    expect(r.output).toBe('[rag-golden] vector tune: 2 cases, hit@1 50.0%, hit@3 100.0%, hit@10 100.0%, MRR 0.750, nDCG@10 0.800, block@3 2/2');
    expect(r.embeds).toEqual([[['Breaker', 'zzyzx qwvx'], 'query']]);
    expect((JSON.parse(sb.read('tmp/retired.json')) as RunRecord).cases.map((c) => c.id)).toEqual(['g001', 'g003']);
  });

  it('is a finding when the golden file is missing, not JSON or not its shape, and nothing is measured', async () => {
    for (const [text, what] of [
      [null, 'is missing — it holds the cases to measure (restore it from git)'],
      ['{ nope', 'is not valid JSON'],
      ['[]', 'is not a JSON object'],
      [file([{ ...TUNE[0], answers: { 'no-such-page': 3 }, block: undefined }]), 'case 1 g001: `answers` names "no-such-page", which is no page'],
      [file([{ ...TUNE[0], block: 'breaker#mapping' }]), 'case 1 g001: `block` names "mapping", which is no block of breaker'],
    ] as const) {
      if (text === null) sb.rm(GOLDEN_SRC);
      else sb.write(GOLDEN_SRC, text);
      const r = await run(['--lane', 'keyword']);
      expectFail(r, `[rag-golden] FAIL ${GOLDEN_SRC}: ${what}`);
      expect(r.out).toBe('');
      expect(r.err).not.toContain('MISS');
    }
  });

  it('is a finding when the oracle is malformed under --oracle, and reads no oracle without it', async () => {
    sb.write(SRC, '{ nope');
    const r = await run(['--lane', 'keyword', '--oracle']);
    expectFail(r, `[rag-golden] FAIL ${SRC}: is not valid JSON`);
    expect(r.out).toBe('');
    expectPass(await run(['--lane', 'keyword']));
  });

  it('refuses a store that is missing, never filled, without a vector or of another embedder, and every bad argument', async () => {
    await fileStore(path.join(sb.dir, 'tmp/bare.json')).reset('hash');
    sb.write('tmp/empty.json', JSON.stringify({ embedder: null, fingerprint: null, digest: null, docs: {} }));
    for (const [argv, said] of [
      [['--lane', 'vector'], '--store is required, as in --store sqlite:tmp/rag.sqlite; only --lane keyword runs without one'],
      [['--store', 'file:tmp/absent.json', '--lane', 'vector'], '--store file:tmp/absent.json holds no vectors; fill it with make rag-sync'],
      [['--store', 'file:tmp/empty.json', '--lane', 'vector'], '--store file:tmp/empty.json holds no vectors; fill it with make rag-sync'],
      [['--store', 'file:tmp/bare.json', '--lane', 'vector'], '--store file:tmp/bare.json holds no vectors; fill it with make rag-sync'],
      [['--store', 'file:tmp/other.json'], '--store file:tmp/other.json holds other vectors; pass --embed other'],
      [[...ARGS, '--lane', 'site'], '--lane site is not one of keyword, vector, hybrid'],
      [[...ARGS, '--split', 'blind'], '--split blind is not one of tune, holdout, all'],
      [[...ARGS, '--top', '0'], '--top 0 is not a whole number from 1'],
      [[...ARGS, '--aggregate', 'mean'], '--aggregate mean is not one of best, top3'],
    ] as const) {
      const r = await run(argv);
      expectMisuse(r);
      expect(lines(r.err)[0]).toBe(`[rag-golden] ${said}`);
    }
  });
});

describe('caseOfGolden', () => {
  it('groups a case by its split, and lets a line quote only the tune half', () => {
    expect(caseOfGolden(TUNE[0] as GoldenCase)).toEqual({ id: 'g001', q: 'Breaker', group: 'tune', answers: { breaker: 3, retry: 1 }, none: false, quotable: true, block: 'breaker#usage' });
    const none = caseOfGolden(HOLDOUT[2] as GoldenCase);
    expect(none).toEqual({ id: 'g007', q: 'vvvv wwww', group: 'holdout', answers: {}, none: true, quotable: false });
    expect(none).not.toHaveProperty('block');
  });
});

describe('caseOfOracle', () => {
  it('grades the pages of top and within 3 and those of covers 2, the higher grade winning, and numbers the case from 1', () => {
    const c: OracleCase = { q: 'Q', set: 'blind-2', top: ['a'], within: { b: 5 }, covers: { ids: ['b', 'c'], n: 3, min: 1 } };
    expect(caseOfOracle(c, 11)).toEqual({ id: 'o012', q: 'Q', group: 'blind-2', answers: { a: 3, b: 3, c: 2 }, none: false, quotable: true });
  });

  it('is null for a case that names no page', () => {
    expect(caseOfOracle({ q: 'Q', set: 'core', kind: 'theme', n: 2 } as OracleCase, 0)).toBeNull();
  });
});

describe('measure', () => {
  const c: EvalCase = { id: 'x', q: 'Q', group: 'tune', answers: { a: 3, b: 1 }, block: 'a#usage', none: false, quotable: true };
  const cites = (block: string | null) => (): string | null => block;

  it('ranks the first page graded 2 or more, so a page graded 1 earns gain and no rank', () => {
    const { block: _, ...plain } = c;
    const m = measure(['b', 'a'], plain, 10, cites('usage'));
    expect(m).toEqual({ rank: 2, ndcg: expect.closeTo((1 + 7 / LOG3) / (7 + 1 / LOG3), 10) as unknown });
    expect(m).not.toHaveProperty('block');
  });

  it('reads only the first top pages', () => {
    expect(measure(['x', 'a'], c, 1)).toEqual({ rank: 0, ndcg: 0 });
  });

  it('holds the block when its page is in the first three and cites it, and says nothing when the lane cites none', () => {
    expect(measure(['x', 'y', 'a'], c, 10, cites('usage')).block).toBe(true);
    expect(measure(['x', 'y', 'z', 'a'], c, 10, cites('usage')).block).toBe(false);
    expect(measure(['x'], c, 10, cites('usage')).block).toBe(false);
    expect(measure(['a'], c, 10, cites('wild')).block).toBe(false);
    expect(measure(['a'], c, 10, cites(null)).block).toBe(false);
    expect(measure(['a'], c, 10)).not.toHaveProperty('block');
  });

  it('counts the pages a none case got back, up to top', () => {
    const none: EvalCase = { id: 'x', q: 'Q', group: 'tune', answers: {}, none: true, quotable: true };
    expect(measure([], none, 10)).toEqual({ rank: 0, ndcg: 0, returned: 0 });
    expect(measure(['a', 'b', 'c'], none, 2)).toEqual({ rank: 0, ndcg: 0, returned: 2 });
  });
});

describe('summarise', () => {
  it('averages the cases asked, a rank of 0 a miss at every depth', () => {
    const ms: Measure[] = [
      { rank: 1, ndcg: 1, block: true },
      { rank: 4, ndcg: 0.5, block: false },
      { rank: 0, ndcg: 0 },
      { rank: 2, ndcg: 0.7 },
    ];
    expect(summarise(ms, 10)).toBe('4 cases, hit@1 25.0%, hit@3 50.0%, hit@10 75.0%, MRR 0.438, nDCG@10 0.550, block@3 1/2');
    expect(summarise(ms.slice(3), 2)).toBe('1 cases, hit@1 0.0%, MRR 0.500, nDCG@2 0.700');
  });

  it('counts the none cases apart, and prints no figure when there is nothing else', () => {
    expect(summarise([{ rank: 0, ndcg: 0, returned: 0 }, { rank: 0, ndcg: 0, returned: 3 }], 10)).toBe('0 cases; no-answer 1/2 return nothing');
  });
});

describe('compare', () => {
  const at = (rank: number, ndcg = 0): Measure => ({ rank, ndcg });

  it('counts the hits gained and lost, and signs a loss', () => {
    // MRR falls by 1/2 on one case of two, so a resampled mean is -1/2, -1/4 or 0; nDCG rises likewise.
    expect(compare([at(1, 0), at(1, 1)], [at(2, 0.5), at(1, 1)], 10)).toBe(
      '2 cases paired, hit@1 +0 -1 (p 1.000), hit@3 +0 -0 (p 1.000), MRR -0.250 [-0.500, +0.000] (p 1.000), nDCG@10 +0.250 [+0.000, +0.500] (p 1.000)',
    );
  });

  it('prints a p-value under 0.001 as such', () => {
    // Twenty cases that all move from rank 2 to 1: the sign test's p is 2 in 2^20.
    expect(compare(Array.from({ length: 20 }, () => at(2)), Array.from({ length: 20 }, () => at(1)), 10)).toBe(
      '20 cases paired, hit@1 +20 -0 (p <0.001), hit@3 +0 -0 (p 1.000), MRR +0.500 [+0.500, +0.500] (p <0.001), nDCG@10 +0.000 [+0.000, +0.000] (p 1.000)',
    );
  });

  it('tests only the hits --top reaches', () => {
    expect(compare([at(1, 1)], [at(1, 1)], 2)).toBe('1 cases paired, hit@1 +0 -0 (p 1.000), MRR +0.000 [+0.000, +0.000] (p 1.000), nDCG@2 +0.000 [+0.000, +0.000] (p 1.000)');
  });
});
