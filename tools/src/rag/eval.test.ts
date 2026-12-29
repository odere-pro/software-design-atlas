/**
 * The recall eval over a fixture store: the record fixture's corpus synced
 * into a file store with the `hash` embedder, measured against a small oracle
 * the test writes. It proves the mechanics, not the recall: the pages a
 * ranking yields, the questions embedded as queries, the cases that hold and
 * miss on each of the three lanes, `via: cli` and `via: hybrid` counted apart,
 * each set counted on the lane's line, `--lane`, `--strategy` with its knobs,
 * `--aggregate` and `--top`, exit 0 whatever the count. A store of hand-made
 * vectors, with the query embedding stubbed, makes the lanes disagree on
 * purpose. Then the floors: met, missed (exit 1), judged only on the lanes
 * that run, `--floor` over `--floors`, and a floors file not its shape (exit
 * 1), and a hybrid key per embedder, `hybrid@<embedder>`, judging only
 * the runs of that embedder. Then the refusals: an oracle missing or malformed (exit 1), and a store
 * that is empty or of another embedder, a floor naming no lane or set, or an
 * argument that is wrong (exit 2). Last, rankCase alone: the lanes it runs
 * and the times it reports.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { SRC } from '../gates/check-search-oracle.js';
import { Corpus } from '../kb/corpus.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { UsageError } from '../lib/gate.js';
import { expectFail, expectMisuse, expectPass, makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';
import { hashEmbedder, setTransport, type Embedder } from './embed.js';
import { parseArgs } from '../kb/args.js';
import { Session } from '../kb/cli.js';
import { DEFAULT_TOP, floorsFor, laneAndSet, LANES, pageHits, rankCase, spec, storedVectors, type Floor, type Lane } from './eval.js';
import { settingsOf } from './hybrid.js';
import { ragOf, type RagRow } from './rag.js';
import { fileStore, type StoredVector } from './store.js';
import { sync, type TreeDoc } from './sync.js';

const STORE = 'tmp/rag.json';
const ARGS = ['--store', `file:${STORE}`];
/** The hybrid lane's name in a summary line, at the default strategy's settings. */
const HYBRID = 'hybrid (confidence-gated, k=10, weight=0.95, threshold=1.1, slot=2)';
const named = (lane: string): string => (lane === 'hybrid' ? HYBRID : lane);

const CASES = [
  { q: 'Breaker', top: ['breaker'], set: 'core' },
  { q: 'Shortener', top: ['shortener'], set: 'core' },
  { q: 'Steady loop', kind: 'theme', n: 2, set: 'blind-1' },
  { q: 'Quick', top: ['storm'], set: 'blind-1' },
  { q: 'Storm', within: { storm: 1 }, via: 'cli', set: 'core' },
  { q: 'Validators', covers: { ids: ['validators', 'queues'], n: 2, min: 2 }, via: 'cli', set: 'core' },
];
/** The by-set line every lane prints for CASES: the "Validators" miss is core's, the "Quick" miss blind-1's. */
const BY_SET = 'core 3/4, blind-1 1/2';
const FLOORS = 'docs/data/rag-floors.json';
const floors = (data: unknown): string => `${JSON.stringify(data)}\n`;
const oracle = (cases: unknown): string => `${JSON.stringify({ version: 1, updated: '2026-11-06', note: 'fixture', cases })}\n`;

let sb: Sandbox;
let docs: TreeDoc[];
beforeAll(async () => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
  const set = ragOf(new Corpus(sb.dir));
  docs = set.rows.map((row, i) => ({ row, body: set.docs[i]?.body as string }));
  await sync({ docs, store: fileStore(path.join(sb.dir, STORE)), embedder: hashEmbedder, batch: 64, dryRun: false });
  sb.write(SRC, oracle(CASES));
});
afterAll(() => sb.cleanup());

describe('rag-eval', () => {
  it('embeds the oracle questions as queries', async () => {
    const spy = vi.spyOn(hashEmbedder, 'embed');
    expectPass(await sb.run(spec, ARGS));
    expect(spy).toHaveBeenCalledWith(CASES.map((c) => c.q), 'query');
    spy.mockRestore();
  });

  it('counts the cases that hold on each lane, via cli apart, and prints a line per miss, exit 0', async () => {
    const r = await sb.run(spec, ARGS);
    expectPass(r);
    expect(LANES).toEqual(['keyword', 'vector', 'hybrid']);
    expect(r.out).toBe(LANES.map((l) => `[rag-eval] ${named(l)}: 4/6 cases hold (1/2 of them via cli); by set: ${BY_SET}`).join('\n'));
    for (const lane of LANES) {
      expect(r.err).toContain(`[rag-eval] MISS ${lane} "Quick" → got quick, wanted storm`);
      expect(r.err).toMatch(new RegExp(`\\[rag-eval\\] MISS ${lane} "Validators" → got 1 of 2 in the first 2 \\(validators, \\w+\\), wanted 2; missing queues`));
    }
  });

  it('judges the hybrid lane after the model --rerank names, and names it on that lane\'s line alone', async () => {
    const asked: string[] = [];
    const restore = setTransport({
      fetch: (url) => {
        asked.push(String(url));
        return Promise.resolve(new Response(JSON.stringify({ logprobs: [{ top_logprobs: [{ token: 'A', logprob: -0.01 }] }] })));
      },
    });
    try {
      const plain = await sb.run(spec, ARGS);
      expect(asked).toEqual([]);
      const r = await sb.run(spec, [...ARGS, '--rerank', 'ollama:r']);
      expectPass(r);
      // A model that keeps the first page first changes the lane's name and nothing it holds.
      expect(r.out).toBe(plain.out.replace(HYBRID, `${HYBRID.slice(0, -1)}, reranked by ollama:r)`));
      expect(new Set(asked)).toEqual(new Set(['http://localhost:11434/api/chat']));
    } finally {
      restore();
    }
  });

  it('judges each case on the first --top pages', async () => {
    const r = await sb.run(spec, [...ARGS, '--top', '1', '--embed', 'hash']);
    expectPass(r);
    expect(r.out.split('\n')).toContain('[rag-eval] vector: 3/6 cases hold (1/2 of them via cli); by set: core 3/4, blind-1 0/2');
    expect(r.err).toContain('MISS vector "Steady loop" → got 1 hits');
  });

  it('runs one lane with --lane, and the keyword lane needs no store', async () => {
    const one = await sb.run(spec, [...ARGS, '--lane', 'hybrid', '--k', '0', '--aggregate', 'top3']);
    expectPass(one);
    expect(one.out).toBe(`[rag-eval] hybrid (confidence-gated, k=0, weight=0.95, threshold=1.1, slot=2): 4/6 cases hold (1/2 of them via cli); by set: ${BY_SET}`);
    expect(one.err).not.toContain('MISS keyword');
    const spy = vi.spyOn(hashEmbedder, 'embed');
    const keyword = await sb.run(spec, ['--lane', 'keyword']);
    expectPass(keyword);
    expect(keyword.out).toBe(`[rag-eval] keyword: 4/6 cases hold (1/2 of them via cli); by set: ${BY_SET}`);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  describe('on a store whose vectors disagree with the keyword lane', () => {
    // Every query embeds as [1, 0]: the storm page is nearest, the breaker page next, the rest last.
    // "Breaker" puts breaker first and storm ninth on the keyword lane; fused, storm rises to fourth.
    const CTL = ['--store', 'file:tmp/ctl.json'];
    const PARAPHRASES = [
      { q: 'Breaker', top: ['breaker'], set: 'core' },
      { q: 'zzyzx qwvx', within: { storm: 1 }, via: 'hybrid', set: 'paraphrase' },
      { q: 'Breaker', within: { breaker: 1, storm: 4 }, via: 'hybrid', set: 'blind-1' },
    ];
    const runCtl = async (argv: readonly string[]): Promise<Awaited<ReturnType<Sandbox['run']>>> => {
      const spy = vi.spyOn(hashEmbedder, 'embed').mockImplementation((texts) => Promise.resolve(texts.map(() => [1, 0])));
      sb.write(SRC, oracle(PARAPHRASES));
      try {
        return await sb.run(spec, [...CTL, ...argv]);
      } finally {
        spy.mockRestore();
        sb.write(SRC, oracle(CASES));
      }
    };
    beforeAll(async () => {
      const ctl = fileStore(path.join(sb.dir, 'tmp/ctl.json'));
      await ctl.reset('hash');
      const near: Record<string, number[]> = { storm: [1, 0], breaker: [0.6, 0.8] };
      await ctl.upsert(docs.map((d) => ({ row: d.row, body: d.body, vector: near[d.row.page] ?? [0, 1] })));
    });

    it('counts the hybrid cases apart, where rrf holds what neither lane holds alone', async () => {
      const r = await runCtl(['--strategy', 'rrf']);
      expectPass(r);
      expect(r.out.split('\n')).toEqual([
        '[rag-eval] keyword: 1/1 cases hold (0/0 of them via cli), 0/2 via hybrid; by set: core 1/1, paraphrase 0/1, blind-1 0/1',
        '[rag-eval] vector: 0/1 cases hold (0/0 of them via cli), 1/2 via hybrid; by set: core 0/1, paraphrase 1/1, blind-1 0/1',
        '[rag-eval] hybrid (rrf, k=30): 1/1 cases hold (0/0 of them via cli), 2/2 via hybrid; by set: core 1/1, paraphrase 1/1, blind-1 1/1',
      ]);
      expect(r.err).toContain('MISS keyword "zzyzx qwvx" → got storm absent (nothing), wanted it within the first 1');
      expect(r.err).toContain('MISS vector "Breaker" → got storm, wanted breaker');
      expect(r.err).toContain('MISS keyword "Breaker" → got storm at 9');
      expect(r.err).not.toContain('MISS hybrid');
    });

    it('keeps the keyword ranking for a lookup under confidence-gated, and fuses where the keyword lane matched nothing', async () => {
      const r = await runCtl(['--lane', 'hybrid']);
      expectPass(r);
      expect(r.out).toBe(`[rag-eval] ${HYBRID}: 1/1 cases hold (0/0 of them via cli), 1/2 via hybrid; by set: core 1/1, paraphrase 1/1, blind-1 0/1`);
      expect(r.err).toContain('MISS hybrid "Breaker" → got storm at 9');
      expect(r.err).not.toContain('MISS hybrid "zzyzx qwvx"');
    });

    it('places the case study the scorer damped at --slot, and nowhere with --slot 0', async () => {
      // The keyword lane puts breaker first for its own symptom; the vectors put the shortener case study first and breaker last.
      const slotStore = fileStore(path.join(sb.dir, 'tmp/slot.json'));
      await slotStore.reset('hash');
      const near: Record<string, number[]> = { shortener: [1, 0], breaker: [-1, 0] };
      await slotStore.upsert(docs.map((d) => ({ row: d.row, body: d.body, vector: near[d.row.page] ?? [0, 1] })));
      const spy = vi.spyOn(hashEmbedder, 'embed').mockImplementation((texts) => Promise.resolve(texts.map(() => [1, 0])));
      sb.write(SRC, oracle([{ q: 'my threads hang on a dead dependency', top: ['breaker'], within: { shortener: 2 }, via: 'hybrid', set: 'paraphrase' }]));
      try {
        const on = await sb.run(spec, ['--store', 'file:tmp/slot.json', '--lane', 'hybrid']);
        expect(on.out).toBe(`[rag-eval] ${HYBRID}: 0/0 cases hold (0/0 of them via cli), 1/1 via hybrid; by set: paraphrase 1/1`);
        const off = await sb.run(spec, ['--store', 'file:tmp/slot.json', '--lane', 'hybrid', '--slot', '0']);
        expect(off.out).toBe('[rag-eval] hybrid (confidence-gated, k=10, weight=0.95, threshold=1.1, slot=0): 0/0 cases hold (0/0 of them via cli), 0/1 via hybrid; by set: paraphrase 0/1');
      } finally {
        spy.mockRestore();
        sb.write(SRC, oracle(CASES));
      }
    });

    it('moves a strategy\'s knobs with --k, --weight and --threshold', async () => {
      const weighted = await runCtl(['--lane', 'hybrid', '--strategy', 'weighted', '--k', '0', '--weight', '0']);
      expect(weighted.out).toBe('[rag-eval] hybrid (weighted, k=0, weight=0): 0/1 cases hold (0/0 of them via cli), 1/2 via hybrid; by set: core 0/1, paraphrase 1/1, blind-1 0/1');
      const first = await runCtl(['--lane', 'hybrid', '--strategy', 'keyword-first']);
      expect(first.out).toBe('[rag-eval] hybrid (keyword-first): 1/1 cases hold (0/0 of them via cli), 1/2 via hybrid; by set: core 1/1, paraphrase 1/1, blind-1 0/1');
      const gated = await runCtl(['--lane', 'hybrid', '--threshold', '1', '--weight', '2']);
      expect(gated.out).toBe('[rag-eval] hybrid (confidence-gated, k=10, weight=2, threshold=1, slot=2): 1/1 cases hold (0/0 of them via cli), 1/2 via hybrid; by set: core 1/1, paraphrase 1/1, blind-1 0/1');
    });
  });

  describe('with floors', () => {
    afterAll(() => sb.rm(FLOORS));

    it('passes when every lane that runs holds each set at its floor, and judges only the lanes that run', async () => {
      sb.write(FLOORS, floors({ version: 1, updated: 'x', note: 'n', floors: { keyword: { core: 3, 'blind-1': 1 }, hybrid: { core: 3, 'blind-3': 0 }, vector: { core: 99 } } }));
      const r = await sb.run(spec, [...ARGS, '--lane', 'hybrid', '--floors', FLOORS]);
      expectPass(r);
      expect(r.out).toBe(`[rag-eval] ${HYBRID}: 4/6 cases hold (1/2 of them via cli); by set: ${BY_SET}`);
      expectPass(await sb.run(spec, ['--lane', 'keyword', '--floors', FLOORS, '--floor', 'keyword:core=3', '--floor', 'hybrid:core=99']));
    });

    it('is a finding for each lane and set below its floor, naming where the floor came from, and empties stdout', async () => {
      sb.write(FLOORS, floors({ version: 1, updated: 'x', note: 'n', floors: { keyword: { core: 4, 'blind-1': 1 } } }));
      const r = await sb.run(spec, [...ARGS, '--lane', 'keyword', '--floors', FLOORS, '--floor', 'keyword:blind-1=2', '--floor', 'keyword:blind-3=1']);
      expectFail(r);
      expect(r.out).toBe('');
      expect(r.err.split('\n').filter((l) => l.includes(' FAIL '))).toEqual([
        `[rag-eval] FAIL ${SRC}: keyword holds 3/4 of core, below its floor of 4 (${FLOORS}); the MISS lines name the cases it lost`,
        `[rag-eval] FAIL ${SRC}: keyword holds 1/2 of blind-1, below its floor of 2 (--floor); the MISS lines name the cases it lost`,
        `[rag-eval] FAIL ${SRC}: keyword holds 0/0 of blind-3, below its floor of 1 (--floor); the MISS lines name the cases it lost`,
      ]);
    });

    it('lets a --floor replace the file\'s floor for the same lane and set', async () => {
      sb.write(FLOORS, floors({ version: 1, updated: 'x', note: 'n', floors: { keyword: { core: 4 } } }));
      expectPass(await sb.run(spec, ['--lane', 'keyword', '--floors', FLOORS, '--floor', 'keyword:core=3']));
    });

    it('is a finding against a floors file that is not JSON or not its shape, before anything is measured', async () => {
      for (const [text, needles] of [
        ['{ nope', [`FAIL ${FLOORS}: is not valid JSON`]],
        ['[]\n', [`FAIL ${FLOORS}: is not a JSON object`]],
        [floors({ floors: [] }), ['lacks `version`', 'lacks `note`', '`floors` is missing or is not an object']],
        [floors({ version: 1, updated: 'x', note: 'n', floors: { keyword: 3, hybrid: { core: -1, 'blind-1': 1.5, 'blind-2': '4' } } }), ['`floors.keyword` is not an object of set → count', '`floors.hybrid.core` is -1, not a whole number from 0', '`floors.hybrid.blind-1` is 1.5', '`floors.hybrid.blind-2` is "4"']],
      ] as const) {
        sb.write(FLOORS, text);
        const r = await sb.run(spec, ['--lane', 'keyword', '--floors', FLOORS]);
        for (const needle of needles) expectFail(r, needle);
        expect(r.err).not.toContain('MISS');
      }
    });

    it('refuses a floor naming no lane or set, a --floor not of its shape and a --floors naming no file', async () => {
      sb.write(FLOORS, floors({ version: 1, updated: 'x', note: 'n', floors: { site: { core: 1 } } }));
      const unknownLane = await sb.run(spec, ['--lane', 'keyword', '--floors', FLOORS]);
      expectMisuse(unknownLane);
      expect(unknownLane.err).toContain(`--floors ${FLOORS} names the lane site, not one of keyword, vector, hybrid`);
      sb.write(FLOORS, floors({ version: 1, updated: 'x', note: 'n', floors: { keyword: { 'blind-9': 1 } } }));
      expectMisuse(await sb.run(spec, ['--lane', 'keyword', '--floors', FLOORS]));
      for (const argv of [['--floor', 'keyword:blind-9=1'], ['--floor', 'site:core=1'], ['--floor', 'keyword-core-1'], ['--floor', 'keyword:core=-1'], ['--floors', 'tmp/no-such.json']]) {
        expectMisuse(await sb.run(spec, ['--lane', 'keyword', ...argv]));
      }
      const set = await sb.run(spec, ['--lane', 'keyword', '--floor', 'keyword:blind-9=1']);
      expect(set.err).toContain('--floor keyword:blind-9=1 names the set blind-9, not one of core, paraphrase, blind-1, blind-2, blind-3, blind-4, blind-5');
      expect((await sb.run(spec, ['--lane', 'keyword', '--floor', 'keyword-core-1'])).err).toContain('is not <lane>:<set>=<n>');
      expect((await sb.run(spec, ['--lane', 'keyword', '--floors', 'tmp/no-such.json'])).err).toContain('--floors tmp/no-such.json names no file');
    });

    describe('per embedder', () => {
      const QWEN = 'ollama:qwen3-embedding:4b';

      it('reads hybrid@<embedder> as the hybrid lane and the embedder, split at the first @ though the embedder holds colons', () => {
        expect(laneAndSet(`hybrid@${QWEN}`, 'blind-1', 'w')).toEqual({ lane: 'hybrid', set: 'blind-1', embed: QWEN });
        expect(laneAndSet('hybrid@hash', 'core', 'w')).toEqual({ lane: 'hybrid', set: 'core', embed: 'hash' });
        expect(laneAndSet('hybrid', 'core', 'w')).toEqual({ lane: 'hybrid', set: 'core' });
      });

      it('refuses an embedder on the keyword lane, and a suffix that names no embedder', () => {
        expect(() => laneAndSet('keyword@x', 'core', 'w')).toThrow(UsageError);
        expect(() => laneAndSet('keyword@x', 'core', 'w')).toThrow('w gives the keyword lane an embedder, keyword@x; only hybrid@<embedder> takes one');
        expect(() => laneAndSet(`keyword@${QWEN}`, 'core', 'w')).toThrow('only hybrid@<embedder> takes one');
        expect(() => laneAndSet('hybrid@notanembedder', 'core', 'w')).toThrow(UsageError);
        expect(() => laneAndSet('hybrid@notanembedder', 'core', 'w')).toThrow('w names the lane hybrid@notanembedder, whose suffix is no embedder');
        expect(() => laneAndSet('hybrid@ollama:', 'core', 'w')).toThrow('names no model');
        expect(() => laneAndSet('hybrid@', 'core', 'w')).toThrow(UsageError);
      });

      it('refuses those keys from a floors file and a --floor, exit 2', async () => {
        for (const key of ['keyword@x', 'hybrid@notanembedder']) {
          sb.write(FLOORS, floors({ version: 1, updated: 'x', note: 'n', floors: { [key]: { core: 1 } } }));
          const r = await sb.run(spec, ['--lane', 'keyword', '--floors', FLOORS]);
          expectMisuse(r);
          expect(r.err).toContain(`--floors ${FLOORS}`);
          expectMisuse(await sb.run(spec, ['--lane', 'keyword', '--floor', `${key}:core=1`]));
        }
      });

      it('judges a lane by its key for the run\'s embedder when there is one, else by its plain key', () => {
        const at = (lane: Lane, set: Floor['set'], n: number, embed?: string): Floor => ({ lane, set, n, from: 'f', ...(embed === undefined ? {} : { embed }) });
        const all = [at('keyword', 'core', 1), at('hybrid', 'core', 2), at('hybrid', 'blind-1', 3), at('hybrid', 'core', 9, QWEN)];
        expect(floorsFor(all, ['keyword', 'hybrid'], QWEN)).toEqual([at('keyword', 'core', 1), at('hybrid', 'core', 9, QWEN)]);
        expect(floorsFor(all, ['keyword', 'hybrid'], 'ollama:nomic-embed-text')).toEqual([at('keyword', 'core', 1), at('hybrid', 'core', 2), at('hybrid', 'blind-1', 3)]);
        expect(floorsFor(all, ['keyword'], QWEN)).toEqual([at('keyword', 'core', 1)]);
      });

      it('holds a run to the floors of its embedder\'s key, and names that key when it is below one', async () => {
        sb.write(FLOORS, floors({ version: 1, updated: 'x', note: 'n', floors: { hybrid: { core: 99 }, 'hybrid@hash': { core: 3 } } }));
        expectPass(await sb.run(spec, [...ARGS, '--lane', 'hybrid', '--floors', FLOORS]));
        sb.write(FLOORS, floors({ version: 1, updated: 'x', note: 'n', floors: { hybrid: { core: 3 }, [`hybrid@${QWEN}`]: { core: 99 } } }));
        expectPass(await sb.run(spec, [...ARGS, '--lane', 'hybrid', '--floors', FLOORS]));
        const r = await sb.run(spec, [...ARGS, '--lane', 'hybrid', '--floors', FLOORS, '--floor', 'hybrid@hash:core=4']);
        expectFail(r);
        expect(r.err).toContain(`[rag-eval] FAIL ${SRC}: hybrid@hash holds 3/4 of core, below its floor of 4 (--floor)`);
      });

      it('is the nightly\'s dispatch default, the Makefile\'s NIGHTLY_EMBED, which a scheduled run takes', () => {
        const make = /^NIGHTLY_EMBED \?= *(\S+)$/m.exec(fs.readFileSync(path.join(REPO_ROOT, 'Makefile'), 'utf8'))?.[1];
        const nightly = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/rag-nightly.yml'), 'utf8');
        expect(make).toMatch(/^ollama:./);
        expect(/^ {6}embed:\n(?: {8}.*\n)*? {8}default: (\S+)$/m.exec(nightly)?.[1]).toBe(make);
        expect(nightly).toContain("sed -n 's/^NIGHTLY_EMBED ?= *//p' Makefile");
      });
    });
  });

  it('is a finding when the oracle is missing, not JSON or not its shape', async () => {
    for (const [text, needle] of [
      [null, 'is missing'],
      ['{ nope', 'is not valid JSON'],
      [oracle([{ q: 'Breaker', top: ['no-such-page'], set: 'core' }]), 'names "no-such-page", which is no page'],
      [oracle([{ q: 'Breaker', top: ['breaker'] }]), '`set` is not one of'],
    ] as const) {
      if (text === null) sb.rm(SRC);
      else sb.write(SRC, text);
      expectFail(await sb.run(spec, ARGS), needle);
    }
    sb.write(SRC, oracle(CASES));
  });

  it('refuses a store that is empty or of another embedder, and every bad argument', async () => {
    const other = fileStore(path.join(sb.dir, 'tmp/other.json'));
    await sync({ docs, store: other, embedder: { name: 'other', embed: hashEmbedder.embed }, batch: 64, dryRun: false });
    const cases: string[][] = [
      [],
      ['--store', 'file:tmp/empty.json'],
      ['--store', 'file:tmp/other.json'],
      ['--store', 'ftp:x'],
      [...ARGS, '--embed', 'cohere:embed-v4'],
      [...ARGS, '--top', '0'],
      [...ARGS, '--top', ' '],
      [...ARGS, '--lane', 'site'],
      [...ARGS, '--k', '-1'],
      [...ARGS, '--k', '2.5'],
      [...ARGS, '--aggregate', 'mean'],
      [...ARGS, '--strategy', 'vote'],
      [...ARGS, '--strategy', 'keyword-first', '--k', '3'],
      [...ARGS, '--strategy', 'rrf', '--weight', '2'],
      [...ARGS, '--weight', 'heavy'],
      [...ARGS, '--weight', ' '],
      [...ARGS, '--weight', '-1'],
      [...ARGS, '--threshold', '0.5'],
      [...ARGS, '--slot', '1.5'],
      [...ARGS, '--strategy', 'rrf', '--slot', '2'],
      ['--lane', 'vector'],
      [...ARGS, '--dry-run'],
    ];
    for (const argv of cases) expectMisuse(await sb.run(spec, argv));
    const r = await sb.run(spec, ['--store', 'file:tmp/other.json']);
    expect(r.err).toContain('holds other vectors; pass --embed other');
    expect((await sb.run(spec, [...ARGS, '--strategy', 'keyword-first', '--k', '3'])).err).toContain('keyword-first reads no k; it reads none');
    expect((await sb.run(spec, [...ARGS, '--weight', 'heavy'])).err).toContain('--weight heavy is not a number');
  });
});

describe('storedVectors', () => {
  it('refuses a store that records another build of the model than the live one, and reads one at the same build', async () => {
    const store = fileStore(path.join(sb.dir, 'tmp/build.json'));
    await store.reset('ollama:m');
    await store.setDigest('aaa');
    const live = (digest: string): Embedder => ({ name: 'ollama:m', embed: hashEmbedder.embed, digest: () => Promise.resolve(digest) });
    await expect(storedVectors('file:tmp/build.json', sb.dir, live('bbb'))).rejects.toThrow(
      '--store file:tmp/build.json holds ollama:m vectors of another build of the model (digest aaa, the live one bbb); resync it with make rag-sync',
    );
    expect(await storedVectors('file:tmp/build.json', sb.dir, live('aaa'))).toEqual([]);
  });
});

describe('rankCase', () => {
  it('ranks only the lanes asked for, and reports each one\'s milliseconds, the hybrid lane\'s counting the rankings it fuses', async () => {
    const session = new Session(new Corpus(sb.dir), parseArgs([]));
    const stored = await fileStore(path.join(sb.dir, STORE)).vectors();
    const ranker = { session, nodes: session.candidates(), stored, aggregate: 'best' as const, settings: settingsOf() };
    const heard = new Map<Lane, number>();
    const keyword = await rankCase(ranker, 'Breaker', null, ['keyword'], (lane, ms) => heard.set(lane, ms));
    expect(keyword.keyword[0]?.id).toBe('breaker');
    expect(keyword.vector).toEqual([]);
    expect(keyword.hybrid).toEqual([]);
    expect([...heard.keys()]).toEqual(['keyword']);
    heard.clear();
    const [query] = await hashEmbedder.embed(['Breaker'], 'query');
    const all = await rankCase(ranker, 'Breaker', query as number[], LANES, (lane, ms) => heard.set(lane, ms));
    expect(all.vector.length).toBeGreaterThan(0);
    expect(all.hybrid[0]?.id).toBe('breaker');
    expect([...heard.keys()]).toEqual(['keyword', 'vector', 'hybrid']);
    expect(heard.get('hybrid')).toBeGreaterThanOrEqual((heard.get('keyword') as number) + (heard.get('vector') as number) - 1e-9);
  });
});

describe('pageHits', () => {
  const row = (doc: string, kind: string): RagRow => ({ doc, path: `${doc}.md`, page: doc.split('/')[0] as string, title: 'T', kind, band: kind, group: kind, block: null, part: null, fact: null, element: null, tags: [], tokens: 1, sha256: 's', page_sha256: 'p' });
  const at = (doc: string, kind: string, vector: number[]): StoredVector => ({ id: doc, row: row(doc, kind), vector });
  const stored = [at('a/card', 'pattern', [0, 1]), at('b/card', 'theme', [1, 0]), at('b/usage', 'theme', [0.9, 0.1]), at('c/card', 'hazard', [0.5, 0.5])];

  it('lists each page once at its best document, in rank order, up to top', () => {
    expect(pageHits([1, 0], stored, DEFAULT_TOP)).toEqual([
      { id: 'b', kind: 'theme', band: 'theme' },
      { id: 'c', kind: 'hazard', band: 'hazard' },
      { id: 'a', kind: 'pattern', band: 'pattern' },
    ]);
    expect(pageHits([1, 0], stored, 2).map((h) => h.id)).toEqual(['b', 'c']);
  });

  it('keeps id order among ties', () => {
    expect(pageHits([0, 0], stored, 3).map((h) => h.id)).toEqual(['a', 'b', 'c']);
  });
});
