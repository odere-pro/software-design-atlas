/**
 * The RAG benchmark over a fixture store: the record fixture's corpus synced
 * with the `hash` embedder into a file store and a SQLite store, a rag.json
 * and a small oracle the test writes. It proves the mechanics, not the
 * numbers: the report's shape and the summary line, each question embedded
 * alone in a warm-up pass and a measured one, the sync numbers recorded as
 * given, the budgets met, breached and not their shape, the `--cold` finds
 * through the real kb.mjs and through a stub that logs its calls or fails, and
 * the `--mcp` probe against a stub server the test writes (answering, exiting,
 * answering an error, silent, missing). Then the refusals, which write nothing (exit 2).
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { SRC } from '../gates/check-search-oracle.js';
import { Corpus } from '../kb/corpus.js';
import { writeRecordFixture } from '../lib/fixtures.js';
import { expectFail, expectMisuse, expectPass, makeSandbox, type Captured, type Sandbox } from '../lib/sandbox.js';
import { COLD_LANES, coldFindMs, DEFAULT_OUT, mcpRssMb, rssMbOf, setKbProgram, setMcpCommand, spec, spread, STEPS, type BenchReport } from './bench.js';
import { HASH_DIMS, hashEmbedder } from './embed.js';
import { ragOf } from './rag.js';
import { fileStore, sqliteStore } from './store.js';
import { sync, type TreeDoc } from './sync.js';

const ARGS = ['--store', 'file:tmp/rag.json'];
const RAG = { contract: 'kb-rag/1', pages: 9, documents: 42, fingerprint: 'f'.repeat(64) };
const CASES = [
  { q: 'Breaker', top: ['breaker'], set: 'core' },
  { q: 'Shortener', top: ['shortener'], set: 'core' },
  { q: 'Steady loop', kind: 'theme', n: 2, set: 'blind-1' },
  { q: 'Quick', top: ['storm'], set: 'blind-1' },
  { q: 'Storm', within: { storm: 1 }, via: 'cli', set: 'core' },
  { q: 'Validators', covers: { ids: ['validators', 'queues'], n: 2, min: 2 }, via: 'cli', set: 'core' },
];
const BUDGETS = 'docs/data/rag-budgets.json';
const SUMMARY = /^\[rag-bench\] keyword p95 \d+\.\d ms · embed p95 \d+\.\d · vector p95 \d+\.\d · hybrid p95 \d+\.\d · store \d+\.\d MB · \d+ vectors$/;
const STUB = `import fs from 'node:fs';
import readline from 'node:readline';
const [mode, log] = process.argv.slice(2);
if (mode === 'exit') process.exit(3);
process.stdout.write('not json\\n' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message' }) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  fs.appendFileSync(log, JSON.stringify({ method: m.method, store: process.env.ATLAS_RAG_STORE, embed: process.env.ATLAS_RAG_EMBED, q: m.params?.arguments?.q ?? null }) + '\\n');
  if (m.id === undefined || mode === 'silent') return;
  const reply = mode === 'error' && m.method === 'tools/call' ? { error: { code: -32602, message: 'nope' } } : { result: {} };
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...reply }) + '\\n');
});
`;
/** The oracle `--cold` is tried on: six questions of three words or more, among shorter ones. */
const LONG = ['the breaker opens', 'a shortener for links', 'steady loop of work', 'storm of many retries', 'validators check the input', 'breaker one too many'];
const COLD_CASES = ['Breaker', LONG[0], 'Steady loop', ...LONG.slice(1)].map((q) => ({ q, top: ['breaker'], set: 'core' }));
const COLD_CLAUSE = / · cold find keyword p50 \d+\.\d ms · hybrid p50 \d+\.\d ms$/;
/** A kb.mjs that logs its arguments, KB_ROOT and ATLAS_QUERY_CACHE; in COLD_STUB_MODE's mode it fails when its arguments hold COLD_STUB_ON. */
const KB_STUB = `import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.COLD_STUB_LOG, JSON.stringify({ args, root: process.env.KB_ROOT, kept: process.env.ATLAS_QUERY_CACHE }) + '\\n');
const mode = args.includes(process.env.COLD_STUB_ON) ? process.env.COLD_STUB_MODE : 'ok';
if (mode === 'exit') { console.error('kb.mjs: broken'); process.exit(3); }
if (mode === 'hang') setInterval(() => {}, 1000);
else {
  console.log(mode === 'none' ? 'no match for "x"' : '1 match(es). Next: kb.mjs get <id>');
  if (args.includes('--store')) console.log(mode === 'fallback' ? 'lane: keyword — fallback: no store' : 'lane: hybrid — store x');
}
`;

let sb: Sandbox;
let docs: TreeDoc[];
let stubPath: string;
let logPath: string;
const budgets = (data: unknown): void => void sb.write(BUDGETS, `${JSON.stringify(data)}\n`);
const report = (rel: string = DEFAULT_OUT): BenchReport => JSON.parse(sb.read(rel)) as BenchReport;
/** Point --mcp at the stub server in `mode`, with a fresh log of what it heard. */
const stub = (mode: string): (() => void) => {
  fs.rmSync(logPath, { force: true });
  return setMcpCommand({ command: process.execPath, args: [stubPath, mode, logPath] });
};
const heard = (): { method: string; store: string; embed: string; q: string | null }[] =>
  fs.readFileSync(logPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { method: string; store: string; embed: string; q: string | null });

beforeAll(async () => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
  const set = ragOf(new Corpus(sb.dir));
  docs = set.rows.map((row, i) => ({ row, body: set.docs[i]?.body as string }));
  await sync({ docs, store: fileStore(path.join(sb.dir, 'tmp/rag.json')), embedder: hashEmbedder, batch: 64, dryRun: false });
  await sync({ docs, store: sqliteStore(path.join(sb.dir, 'tmp/rag.sqlite')), embedder: hashEmbedder, batch: 64, dryRun: false });
  sb.write(SRC, `${JSON.stringify({ version: 1, updated: 'x', note: 'fixture', cases: CASES })}\n`);
  sb.write('site/dist/rag/rag.json', `${JSON.stringify(RAG)}\n`);
  stubPath = sb.write('tmp/stub-mcp.mjs', STUB);
  logPath = path.join(sb.dir, 'tmp/stub.log');
});
afterAll(() => sb.cleanup());
afterEach(() => {
  sb.rm(DEFAULT_OUT);
  sb.rm(BUDGETS);
});

describe('rag-bench', () => {
  it('writes the report to tmp/rag-bench.json and prints one summary line', async () => {
    const r = await sb.run(spec, ARGS);
    expectPass(r);
    expect(r.out).toMatch(SUMMARY);
    expect(r.out).toContain(`store 0.0 MB · ${String(docs.length)} vectors`);
    const rep = report();
    expect(Object.keys(rep)).toEqual(['version', 'measured', 'corpus', 'embedder', 'store', 'sync', 'latencyMs', 'cold', 'mcp']);
    expect(rep).toMatchObject({
      version: 1,
      corpus: { fingerprint: RAG.fingerprint, docs: RAG.documents },
      embedder: 'hash',
      store: { path: 'file:tmp/rag.json', bytes: 0, vectors: docs.length, dims: HASH_DIMS },
      sync: null,
      cold: null,
      mcp: null,
    });
    expect(Number.isNaN(Date.parse(rep.measured))).toBe(false);
    expect(Object.keys(rep.latencyMs)).toEqual([...STEPS]);
    for (const s of STEPS) {
      const { p50, p95, max } = rep.latencyMs[s];
      expect(0 <= p50 && p50 <= p95 && p95 <= max).toBe(true);
    }
  });

  it('embeds each question alone, as a query, in a warm-up pass and a measured pass', async () => {
    const spy = vi.spyOn(hashEmbedder, 'embed');
    expectPass(await sb.run(spec, ARGS));
    const once = CASES.map((c) => [[c.q], 'query']);
    expect(spy.mock.calls).toEqual([...once, ...once]);
    spy.mockRestore();
  });

  it('sizes a SQLite store by its file, and records the sync numbers as given, at --out and from --rag', async () => {
    sb.write('elsewhere/rag.json', `${JSON.stringify({ ...RAG, documents: 7 })}\n`);
    const r = await sb.run(spec, ['--store', 'sqlite:tmp/rag.sqlite', '--embed', 'hash', '--rag', 'elsewhere', '--out', 'tmp/b/out.json', '--sync-seconds', '12.5', '--sync-docs', '968']);
    expectPass(r);
    const rep = report('tmp/b/out.json');
    expect(rep.store.bytes).toBe(fs.statSync(path.join(sb.dir, 'tmp/rag.sqlite')).size);
    expect(rep.store.bytes).toBeGreaterThan(0);
    expect(rep.corpus.docs).toBe(7);
    expect(rep.sync).toEqual({ seconds: 12.5, docsPerSecond: 968 });
    expect(r.out).toContain(`store ${(rep.store.bytes / 1024 / 1024).toFixed(1)} MB`);
    expect(sb.exists(DEFAULT_OUT)).toBe(false);
  });

  it('reports no width for a store that records its embedder and holds no document', async () => {
    await fileStore(path.join(sb.dir, 'tmp/none.json')).reset('hash');
    const r = await sb.run(spec, ['--store', 'file:tmp/none.json']);
    expectPass(r);
    expect(r.out).toMatch(/· 0 vectors$/);
    expect(report().store).toEqual({ path: 'file:tmp/none.json', bytes: 0, vectors: 0, dims: 0 });
  });

  describe('with --budgets', () => {
    it('passes when every measurement is at or under its ceiling', async () => {
      budgets({ version: 1, updated: 'x', note: 'n', budgets: { latencyMs: { keyword: { p95: 60_000 }, hybrid: { p95: 60_000 } }, store: { bytes: 0, vectors: docs.length } } });
      const r = await sb.run(spec, [...ARGS, '--budgets', BUDGETS]);
      expectPass(r);
      expect(r.out).toMatch(SUMMARY);
    });

    it('is a finding for each measurement above its ceiling, and still writes the report', async () => {
      budgets({ version: 1, updated: 'x', note: 'n', budgets: { corpus: { docs: 1 }, store: { vectors: 1 } } });
      const r = await sb.run(spec, [...ARGS, '--budgets', BUDGETS]);
      expectFail(r);
      expect(r.out).toBe('');
      expect(r.err.split('\n').filter((l) => l.includes(' FAIL '))).toEqual([
        `[rag-bench] FAIL ${BUDGETS}: corpus.docs measured ${String(RAG.documents)}, above its ceiling of 1`,
        `[rag-bench] FAIL ${BUDGETS}: store.vectors measured ${String(docs.length)}, above its ceiling of 1`,
      ]);
      expect(report().store.vectors).toBe(docs.length);
    });

    it('notes a ceiling on a part the run did not measure', async () => {
      budgets({ version: 1, updated: 'x', note: 'n', budgets: { mcp: { rssMb: 1 }, sync: { seconds: 1 } } });
      const r = await sb.run(spec, [...ARGS, '--budgets', BUDGETS]);
      expectPass(r);
      expect(r.err).toContain('budgets.mcp.rssMb not judged: the run did not measure mcp; pass --mcp');
      expect(r.err).toMatch(/budgets\.sync\.seconds not judged: the run did not measure sync$/m);
    });

    it('is a finding against a budgets file that is not JSON or not its shape', async () => {
      for (const [text, needles] of [
        ['{ nope', [`FAIL ${BUDGETS}: is not valid JSON`]],
        ['[]\n', [`FAIL ${BUDGETS}: is not a JSON object`]],
        [JSON.stringify({ budgets: 3 }), ['lacks `version`', 'lacks `updated`', 'lacks `note`', '`budgets` is missing or is not an object']],
        [JSON.stringify({ version: 1, updated: 'x', note: 'n', budgets: { store: { bytes: -1, vectors: '9' }, latencyMs: { search: { p95: 1 } } } }), ['`budgets.store.bytes` is -1, not a number from 0', '`budgets.store.vectors` is "9"', '`budgets.latencyMs.search.p95` names no measurement the report holds']],
      ] as const) {
        sb.write(BUDGETS, text);
        const r = await sb.run(spec, [...ARGS, '--budgets', BUDGETS]);
        for (const needle of needles) expectFail(r, needle);
      }
    });
  });

  describe('with --cold', () => {
    const oracle = (cases: unknown): void => void sb.write(SRC, `${JSON.stringify({ version: 1, updated: 'x', note: 'fixture', cases })}\n`);
    const coldLog = (): string => path.join(sb.dir, 'tmp/cold.log');
    /** Run --cold through the stub, failing in `mode` on the runs whose arguments hold `on`. */
    const stubbed = async (mode: string, on: string, argv: readonly string[] = []): Promise<Captured> => {
      fs.rmSync(coldLog(), { force: true });
      vi.stubEnv('COLD_STUB_LOG', coldLog());
      vi.stubEnv('COLD_STUB_MODE', mode);
      vi.stubEnv('COLD_STUB_ON', on);
      const restore = setKbProgram(sb.write('tmp/stub-kb.mjs', KB_STUB));
      try {
        return await sb.run(spec, [...ARGS, '--cold', ...argv]);
      } finally {
        restore();
      }
    };
    const ran = (): { args: string[]; root: string }[] =>
      fs.readFileSync(coldLog(), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { args: string[]; root: string; kept: string });

    beforeAll(() => oracle(COLD_CASES));
    afterAll(() => oracle(CASES));
    afterEach(() => vi.unstubAllEnvs());

    it('times the real kb.mjs over the tree under test on both lanes, in the report and the summary', async () => {
      const r = await sb.run(spec, [...ARGS, '--cold']);
      expectPass(r);
      expect(r.out).toMatch(COLD_CLAUSE);
      expect(r.out.replace(COLD_CLAUSE, '')).toMatch(SUMMARY);
      const cold = report().cold as NonNullable<BenchReport['cold']>;
      expect(Object.keys(cold)).toEqual([...COLD_LANES]);
      for (const lane of COLD_LANES) {
        const { p50, p95, max } = cold[lane];
        expect(0 < p50 && p50 <= p95 && p95 <= max).toBe(true);
      }
    });

    it('asks the first five questions of three words or more, each lane after one untimed run, with no question kept', async () => {
      expectPass(await stubbed('ok', ''));
      const asked = [LONG[0], ...LONG.slice(0, 5)];
      expect(ran()).toEqual([
        ...asked.map((q) => ({ args: ['find', q, '--lane', 'keyword'], root: sb.dir, kept: 'off' })),
        ...asked.map((q) => ({ args: ['find', q, '--store', 'file:tmp/rag.json', '--embed', 'hash'], root: sb.dir, kept: 'off' })),
      ]);
    });

    it('holds a cold number to its ceiling', async () => {
      budgets({ version: 1, updated: 'x', note: 'n', budgets: { cold: { keyword: { p95: 60_000 }, hybrid: { p50: 60_000 } } } });
      expectPass(await stubbed('ok', '', ['--budgets', BUDGETS]));
      budgets({ version: 1, updated: 'x', note: 'n', budgets: { cold: { hybrid: { p50: 0 } } } });
      const r = await stubbed('ok', '', ['--budgets', BUDGETS]);
      expectFail(r, `cold.hybrid.p50 measured ${String(report().cold?.hybrid.p50)}, above its ceiling of 0`);
    });

    it('notes a ceiling on a cold number in a run without the flag', async () => {
      budgets({ version: 1, updated: 'x', note: 'n', budgets: { cold: { hybrid: { p50: 1 } } } });
      const r = await sb.run(spec, [...ARGS, '--budgets', BUDGETS]);
      expectPass(r);
      expect(r.out).toMatch(SUMMARY);
      expect(r.err).toContain('budgets.cold.hybrid.p50 not judged: the run did not measure cold; pass --cold');
    });

    it('is a finding naming the lane and the question when a find fails, and the report records no cold time', async () => {
      for (const [mode, on, needle] of [
        ['exit', LONG[2], `keyword lane, "${String(LONG[2])}": kb.mjs find exited (code 3, signal null): kb.mjs: broken`],
        ['none', LONG[0], `keyword lane, "${String(LONG[0])}": kb.mjs find printed no match`],
        ['exit', '--store', `hybrid lane, "${String(LONG[0])}": kb.mjs find exited (code 3, signal null): kb.mjs: broken`],
        ['fallback', '--store', `hybrid lane, "${String(LONG[0])}": kb.mjs find did not answer on the hybrid lane: lane: keyword — fallback: no store`],
      ] as const) {
        const r = await stubbed(mode, on as string);
        expectFail(r, `[rag-bench] FAIL: --cold: ${needle}`);
        expect(report().cold).toBeNull();
      }
    });

    it('stops a find that does not exit in time', () => {
      vi.stubEnv('COLD_STUB_LOG', coldLog());
      vi.stubEnv('COLD_STUB_MODE', 'hang');
      vi.stubEnv('COLD_STUB_ON', 'find');
      const restore = setKbProgram(sb.write('tmp/stub-kb.mjs', KB_STUB));
      try {
        expect(() => coldFindMs(sb.dir, 'keyword', 'q', [], 500)).toThrow(/^keyword lane, "q": .*ETIMEDOUT/);
      } finally {
        restore();
      }
    });

    it('is a finding when the oracle holds no question long enough', async () => {
      oracle(CASES);
      try {
        expectFail(await stubbed('ok', ''), '--cold: the oracle holds no question of 3 words or more');
      } finally {
        oracle(COLD_CASES);
      }
    });
  });

  describe('with --mcp', () => {
    it('starts the server on the run\'s store and embedder, initializes it, calls atlas_find five times and reports its memory', async () => {
      const restore = stub('ok');
      try {
        budgets({ version: 1, updated: 'x', note: 'n', budgets: { mcp: { rssMb: 0 } } });
        const r = await sb.run(spec, [...ARGS, '--mcp', '--budgets', BUDGETS]);
        const rss = report().mcp?.rssMb as number;
        expect(rss).toBeGreaterThan(0);
        expectFail(r, `mcp.rssMb measured ${String(rss)}, above its ceiling of 0`);
        const calls = heard();
        expect(calls.map((c) => c.method)).toEqual(['initialize', 'notifications/initialized', ...Array<string>(5).fill('tools/call')]);
        expect(calls.filter((c) => c.q !== null).map((c) => c.q)).toEqual(CASES.slice(0, 5).map((c) => c.q));
        expect(calls.every((c) => c.store === 'file:tmp/rag.json' && c.embed === 'hash')).toBe(true);
      } finally {
        restore();
      }
    });

    it('is a finding when the server exits or answers an error, and the report records no memory', async () => {
      for (const [mode, needle] of [
        ['exit', '[rag-bench] FAIL: --mcp: the MCP server exited (code 3, signal null) before it answered'],
        ['error', '[rag-bench] FAIL: --mcp: the MCP server answered an error: nope'],
      ] as const) {
        const restore = stub(mode);
        try {
          const r: Captured = await sb.run(spec, [...ARGS, '--mcp']);
          expectFail(r, needle);
          expect(report().mcp).toBeNull();
        } finally {
          restore();
        }
      }
    });

    it('rejects a request the server leaves unanswered, and a server that does not start', async () => {
      let restore = stub('silent');
      try {
        await expect(mcpRssMb(sb.dir, process.env, ['q'], 300)).rejects.toThrow('the MCP server left initialize unanswered for 300 ms');
      } finally {
        restore();
      }
      restore = setMcpCommand({ command: path.join(sb.dir, 'no-such-server'), args: [] });
      try {
        await expect(mcpRssMb(sb.dir, process.env, ['q'])).rejects.toThrow('ENOENT');
      } finally {
        restore();
      }
    });
  });

  it('is a finding when rag.json or the oracle is not its shape', async () => {
    sb.write('bad/rag.json', '{"fingerprint": 3}\n');
    expectFail(await sb.run(spec, [...ARGS, '--rag', 'bad']), 'FAIL bad/rag.json: needs a string `fingerprint` and a whole-number `documents`');
    sb.write('bad/rag.json', '{ nope');
    expectFail(await sb.run(spec, [...ARGS, '--rag', 'bad']), 'FAIL bad/rag.json: is not valid JSON');
    sb.write(SRC, '{ nope');
    try {
      expectFail(await sb.run(spec, ARGS), `FAIL ${SRC}: is not valid JSON`);
    } finally {
      sb.write(SRC, `${JSON.stringify({ version: 1, updated: 'x', note: 'fixture', cases: CASES })}\n`);
    }
  });

  it('refuses a missing or empty store, a --budgets or --rag naming nothing, and bad sync numbers, writing nothing', async () => {
    await sync({ docs, store: fileStore(path.join(sb.dir, 'tmp/other.json')), embedder: { name: 'other', embed: hashEmbedder.embed }, batch: 64, dryRun: false });
    const cases: [string[], string][] = [
      [[], '--store is required'],
      [['--store', 'file:tmp/empty.json'], 'holds no vectors'],
      [['--store', 'file:tmp/other.json'], 'holds other vectors; pass --embed other'],
      [[...ARGS, '--budgets', 'tmp/no-such.json'], '--budgets tmp/no-such.json names no file'],
      [[...ARGS, '--rag', 'tmp/nowhere'], '--rag tmp/nowhere holds no rag.json; write it with make rag'],
      [[...ARGS, '--sync-seconds', '3'], '--sync-seconds and --sync-docs go together'],
      [[...ARGS, '--sync-docs', '3'], '--sync-seconds and --sync-docs go together'],
      [[...ARGS, '--sync-seconds', 'soon', '--sync-docs', '3'], '--sync-seconds soon is not a number from 0'],
      [[...ARGS, '--sync-seconds', '3', '--sync-docs', ' '], '--sync-docs   is not a number from 0'],
      [[...ARGS, '--sync-seconds', '-1', '--sync-docs', '3'], 'is not a number from 0'],
      [[...ARGS, '--lane', 'keyword'], ''],
    ];
    for (const [argv, needle] of cases) {
      const r = await sb.run(spec, argv);
      expectMisuse(r);
      expect(r.err).toContain(needle);
      expect(sb.exists(DEFAULT_OUT)).toBe(false);
    }
  });

  it('prints its usage on --help', async () => {
    const r = await sb.run(spec, ['--help']);
    expectPass(r);
    expect(r.out).toBe(spec.usage);
  });
});

describe('spread', () => {
  it('reads p50, p95 and max by nearest rank, to a hundredth', () => {
    expect(spread(Array.from({ length: 20 }, (_, i) => 20 - i))).toEqual({ p50: 10, p95: 19, max: 20 });
    expect(spread([1.23456])).toEqual({ p50: 1.23, p95: 1.23, max: 1.23 });
    expect(spread([])).toEqual({ p50: 0, p95: 0, max: 0 });
  });
});

describe('rssMbOf', () => {
  it('reads a live process\'s resident set, and refuses a pid ps does not know', () => {
    expect(rssMbOf(process.pid)).toBeGreaterThan(0);
    expect(() => rssMbOf(2 ** 30)).toThrow(`ps reported no resident set for pid ${String(2 ** 30)}`);
  });
});
