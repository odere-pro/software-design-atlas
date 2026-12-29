/**
 * The golden eval: rank metrics for each retrieval lane over the golden set,
 * docs/data/search-golden.json, and a paired comparison of two runs, so a
 * change to retrieval is proved by more than a count of cases. A measurement:
 * it exits 0 whatever the figures.
 *
 *     node_modules/.bin/tsx tools/src/rag/golden.ts [--store sqlite:tmp/rag.sqlite] [--embed hash|ollama:<model>|openai-compatible:<model>] [--lane keyword|vector|hybrid] [--split tune|holdout|all] [--oracle] [--strategy rrf|weighted|keyword-first|confidence-gated] [--k 10] [--weight 0.95] [--threshold 1.1] [--slot 2] [--aggregate best|top3] [--rerank ollama:<model>] [--top 10] [--out <file>] [--against <file>]
 *
 * The lanes, their settings and `--store`, `--embed` and `--top` are
 * rag-eval's (eval.ts), and each case is ranked by `rankLanes`, the pipeline
 * the live lanes run. Every lane runs unless `--lane` names one; the keyword
 * lane alone needs no store. `--rerank` names the model that reads the hybrid
 * lane's first pages after it (rerank.ts); its name is on that lane's line and
 * in the run record, and ATLAS_RAG_RERANK is not read.
 *
 * `--split` picks the half of the golden set to run: `tune`, the default, is
 * the half a change may be tuned on; `holdout` is measured once per change and
 * never tuned on, so it runs only when named, and no line this program prints
 * quotes a holdout query. A case marked `retired` is not measured. `--oracle` adds the search oracle's cases, each set
 * a group of its own, with every page a case names graded as an answer; a
 * case that names only a kind or a band has no page to rank and is left out.
 *
 * One summary line per lane and group, over the first `--top` pages:
 *
 *     [rag-golden] <lane> <group>: <n> cases, hit@1 62.3%, hit@3 78.7%, hit@10 91.8%, MRR 0.716, nDCG@10 0.742, block@3 31/61; no-answer 2/4 return nothing
 *
 * hit@k is the share of cases with a page that answers the query (graded 2 or
 * 3) in the first k; MRR is the mean of one over that page's rank; nDCG weighs
 * every graded page by its grade and rank (metrics.ts). `block@3` counts the
 * cases whose `block` names a page ranked in the first three whose cited
 * document, the vector lane's best for the page, is cut from that block; the
 * keyword lane cites no document and prints no such figure. The `no-answer`
 * clause counts the `none` cases a lane answers with no page at all. A case of
 * the tune half or the oracle whose first answer is not in the first three is
 * a note on stderr, `[rag-golden] MISS <lane> <id> "<q>" → <what>`.
 *
 * `--out` writes the run as JSON, `{contract, embedder, hybrid, top, cases:
 * [{id, group, lanes: {<lane>: {rank, ndcg, block?, returned?}}}]}`: per case
 * and lane, the rank of the first answer (0 when it is not in the first
 * `--top`), the nDCG, whether the answering block is cited, and for a `none`
 * case how many pages came back. `--against` reads such a file and adds one
 * line per lane and group both runs hold, the cases paired by id:
 *
 *     [rag-golden] <lane> <group> against <file>: <n> cases paired, hit@1 +4 -1 (p 0.375), hit@3 +6 -0 (p 0.031), MRR +0.058 [+0.012, +0.104] (p 0.014), nDCG@10 +0.049 [+0.008, +0.091] (p 0.021)
 *
 * a sign test on each hit, and for MRR and nDCG the mean difference, its 95%
 * bootstrap interval and a permutation test's p-value, printed as `p <0.001`
 * when it is under that. A difference whose interval holds zero is not shown
 * to be a gain.
 *
 * A golden file that is missing or not its shape is a finding, exit 1. A store
 * that is empty or of another embedder, an `--against` that names no run
 * record or one measured at another `--top`, or an argument that is wrong is
 * misuse, exit 2.
 */

import fs from 'node:fs';
import path from 'node:path';

import type { OracleCase } from '../gates/check-search-oracle.js';
import { parseArgs } from '../kb/args.js';
import { Session } from '../kb/cli.js';
import { Corpus } from '../kb/corpus.js';
import { isObject } from '../lib/data-json.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { BEST, GOLDEN_SRC, goldenShapeFindings, SPLITS, type GoldenCase } from '../lib/search-golden.js';
import { embedderOf } from './embed.js';
import { DEFAULT_TOP, hybridName, hybridSettings, LANES, oracleCases, rerankerArg, rerankPages, storedVectors, type Lane } from './eval.js';
import { AGGREGATIONS, DEFAULT_AGGREGATION, describe, queryText, type Aggregation } from './hybrid.js';
import { rankLanes } from './lanes.js';
import { bootstrapInterval, firstRelevant, mean, ndcgAt, permutationP, RELEVANT, signTest, type Grades } from './metrics.js';
import { embedArgOf, OFFLINE_EMBED, oneOf, storeArgOf, wholeOf } from './setup.js';
import type { StoredVector } from './store.js';

/** The `--store` value a missing one's message shows. */
const STORE_EXAMPLE = 'sqlite:tmp/rag.sqlite';

/** The ranks a hit is counted at; one deeper than `--top` is not printed. */
export const HIT_AT = [1, 3, 10] as const;

/** How deep the answering page may rank for its cited block to count, and for a case not to be a MISS: the oracle's window. */
export const WINDOW = 3;

/** What a run record says it is. */
export const RUN_CONTRACT = 'rag-golden-run/1';

/** The `--split` words: a half of the golden set, or both. */
const SPLIT_WORDS = [...SPLITS, 'all'] as const;

/** A case as this eval ranks it, from the golden set or the oracle. */
export interface EvalCase {
  readonly id: string;
  readonly q: string;
  /** The line the case is counted on: its split, or its oracle set. */
  readonly group: string;
  readonly answers: Grades;
  /** `<page>#<block>`, when the case names the block that answers. */
  readonly block?: string;
  /** A query no page answers. */
  readonly none: boolean;
  /** Whether a line may quote the query: false for the holdout half. */
  readonly quotable: boolean;
}

/** What one lane did with one case. */
export interface Measure {
  /** The rank of the first page that answers, 0 when none is in the first `--top`. */
  readonly rank: number;
  readonly ndcg: number;
  /** Whether the answering page is in the window and cites the answering block; absent when the case names no block or the lane cites none. */
  readonly block?: boolean;
  /** For a `none` case, how many pages the lane returned. */
  readonly returned?: number;
}

/** One case of a run record. */
export interface RunCase {
  readonly id: string;
  readonly group: string;
  readonly lanes: Partial<Record<Lane, Measure>>;
}

/** A run as `--out` writes it. */
export interface RunRecord {
  readonly contract: typeof RUN_CONTRACT;
  readonly embedder: string;
  readonly hybrid: string;
  readonly top: number;
  readonly cases: readonly RunCase[];
}

/** A golden case as the eval ranks it. */
export function caseOfGolden(c: GoldenCase): EvalCase {
  return { id: c.id, q: c.q, group: c.split, answers: c.answers, none: c.form === 'none', quotable: c.split !== 'holdout', ...(c.block === undefined ? {} : { block: c.block }) };
}

/**
 * An oracle case as the eval ranks it, the `i`th of the file: the pages its
 * `top` and `within` name graded best, the pages its `covers` names graded as
 * answers. Null for a case that names only a kind or a band.
 */
export function caseOfOracle(c: OracleCase, i: number): EvalCase | null {
  const answers: Record<string, number> = {};
  for (const id of c.covers?.ids ?? []) answers[id] = RELEVANT;
  for (const id of [...(c.top ?? []), ...Object.keys(c.within ?? {})]) answers[id] = BEST;
  if (Object.keys(answers).length === 0) return null;
  return { id: `o${String(i + 1).padStart(3, '0')}`, q: c.q, group: c.set, answers, none: false, quotable: true };
}

/**
 * One lane's ranking of one case, measured over its first `top` pages.
 * `cited`, when given, is the block of the document the lane cites for a
 * page, null when it cites none.
 */
export function measure(ranking: readonly string[], c: EvalCase, top: number, cited?: (page: string) => string | null): Measure {
  const first = ranking.slice(0, top);
  if (c.none) return { rank: 0, ndcg: 0, returned: first.length };
  const base = { rank: firstRelevant(first, c.answers), ndcg: ndcgAt(first, c.answers, top) };
  if (c.block === undefined || cited === undefined) return base;
  const hash = c.block.indexOf('#');
  const page = c.block.slice(0, hash);
  const at = first.indexOf(page) + 1;
  return { ...base, block: at >= 1 && at <= WINDOW && cited(page) === c.block.slice(hash + 1) };
}

const percent = (x: number): string => `${(100 * x).toFixed(1)}%`;
const signed = (x: number): string => `${x < 0 ? '-' : '+'}${Math.abs(x).toFixed(3)}`;
const hit = (m: Measure, k: number): boolean => m.rank >= 1 && m.rank <= k;
const reciprocal = (m: Measure): number => (m.rank === 0 ? 0 : 1 / m.rank);
/** A p-value as a line prints it: three decimals, and `<0.001` under that, since a resampled p is never 0. */
const pOf = (p: number): string => (p < 0.001 ? 'p <0.001' : `p ${p.toFixed(3)}`);

/** The figures of one lane over one group's measures, as the summary line prints them after the lane and group. */
export function summarise(measures: readonly Measure[], top: number): string {
  const asked = measures.filter((m) => m.returned === undefined);
  const none = measures.filter((m) => m.returned !== undefined);
  const parts = [`${String(asked.length)} cases`];
  if (asked.length > 0) {
    for (const k of HIT_AT.filter((k) => k <= top)) parts.push(`hit@${String(k)} ${percent(mean(asked.map((m) => (hit(m, k) ? 1 : 0))))}`);
    parts.push(`MRR ${mean(asked.map(reciprocal)).toFixed(3)}`, `nDCG@${String(top)} ${mean(asked.map((m) => m.ndcg)).toFixed(3)}`);
    const blocks = asked.filter((m) => m.block !== undefined);
    if (blocks.length > 0) parts.push(`block@${String(WINDOW)} ${String(blocks.filter((m) => m.block).length)}/${String(blocks.length)}`);
  }
  const silent = none.length === 0 ? '' : `; no-answer ${String(none.filter((m) => m.returned === 0).length)}/${String(none.length)} return nothing`;
  return `${parts.join(', ')}${silent}`;
}

/**
 * Two runs' measures of the same cases, `was` then `now` in one order, as the
 * comparison line prints them after the lane, group and file: a sign test on
 * each hit, and the mean difference in MRR and nDCG with its interval and
 * p-value.
 */
export function compare(was: readonly Measure[], now: readonly Measure[], top: number): string {
  const parts = [`${String(now.length)} cases paired`];
  for (const k of HIT_AT.filter((k) => k <= Math.min(top, WINDOW))) {
    const t = signTest(was.map((m) => hit(m, k)), now.map((m) => hit(m, k)));
    parts.push(`hit@${String(k)} +${String(t.gained)} -${String(t.lost)} (${pOf(t.p)})`);
  }
  const moved = (name: string, of: (m: Measure) => number): string => {
    const diffs = now.map((m, i) => of(m) - of(was[i] as Measure));
    const [low, high] = bootstrapInterval(diffs);
    return `${name} ${signed(mean(diffs))} [${signed(low)}, ${signed(high)}] (${pOf(permutationP(diffs))})`;
  };
  parts.push(moved('MRR', reciprocal), moved(`nDCG@${String(top)}`, (m) => m.ndcg));
  return parts.join(', ');
}

/** The golden set's cases, checked against the pages `session` knows; null after a finding against the file. */
function goldenCases(ctx: GateContext, session: Session): GoldenCase[] | null {
  const src = path.join(ctx.root, GOLDEN_SRC);
  if (!fs.existsSync(src)) {
    ctx.fail(GOLDEN_SRC, 'is missing — it holds the cases to measure (restore it from git)');
    return null;
  }
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(src, 'utf8'));
  } catch {
    ctx.fail(GOLDEN_SRC, 'is not valid JSON');
    return null;
  }
  const blocksOf = (page: string): ReadonlySet<string> => new Set(Object.keys(session.blocks(session.corpus.need(page))));
  for (const what of goldenShapeFindings(data, new Set(session.candidates().map((n) => n.id)), blocksOf)) ctx.fail(GOLDEN_SRC, what);
  return ctx.findings > 0 ? null : (data as { cases: GoldenCase[] }).cases;
}

/**
 * The run record `--against` names. A UsageError when it names no file or a
 * file this program did not write, and when the record was measured over
 * another depth than `top`: the same rankings cut at two depths differ, and
 * the difference would read as a gain or a loss.
 */
function runRecord(root: string, given: string, top: number): RunRecord {
  const abs = path.resolve(root, given);
  if (!fs.existsSync(abs)) throw new UsageError(`--against ${given} names no file`);
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch {
    data = null;
  }
  const cases = isObject(data) && data['contract'] === RUN_CONTRACT ? data['cases'] : undefined;
  const whole = Array.isArray(cases) && Number.isInteger((data as Record<string, unknown>)['top']) && cases.every((c) => isObject(c) && typeof c['id'] === 'string' && isObject(c['lanes']));
  if (!whole) throw new UsageError(`--against ${given} is not a run record; write one with --out`);
  const record = data as unknown as RunRecord;
  if (record.top !== top) throw new UsageError(`--against ${given} was measured over the first ${String(record.top)} pages and this run over the first ${String(top)}; pass --top ${String(record.top)}`);
  return record;
}

export const spec: GateSpec = {
  name: 'rag-golden',
  usage:
    'usage: rag-golden [--store file:<path>|sqlite:<path>] [--embed hash|ollama:<model>|openai-compatible:<model>] [--lane keyword|vector|hybrid] [--split tune|holdout|all] [--oracle] [--strategy rrf|weighted|keyword-first|confidence-gated] [--k 10] [--weight 0.95] [--threshold 1.1] [--slot 2] [--aggregate best|top3] [--rerank ollama:<model>] [--top 10] [--out <file>] [--against <file>]',
  flags: ['--oracle'],
  options: ['--store', '--embed', '--top', '--lane', '--split', '--strategy', '--k', '--weight', '--threshold', '--slot', '--aggregate', '--rerank', '--out', '--against'],
  async run(ctx: GateContext): Promise<string> {
    const lanes = oneOf('--lane', ctx.options.get('--lane'), LANES, LANES);
    const split = oneOf('--split', ctx.options.get('--split'), SPLIT_WORDS, ['tune'])[0] as (typeof SPLIT_WORDS)[number];
    const top = wholeOf('--top', ctx.options.get('--top'), DEFAULT_TOP, 1);
    const embedder = embedderOf(embedArgOf(ctx.options, { fallback: OFFLINE_EMBED }));
    const settings = hybridSettings(ctx.options, embedder.name);
    const aggregation = oneOf<Aggregation>('--aggregate', ctx.options.get('--aggregate'), AGGREGATIONS, [DEFAULT_AGGREGATION])[0] as Aggregation;
    const against = ctx.options.get('--against');
    const before = against === undefined ? null : runRecord(ctx.root, against, top);
    const vectors = lanes.some((l) => l !== 'keyword');

    let stored: StoredVector[] = [];
    if (vectors) {
      const storeArg = storeArgOf(ctx.options, { example: STORE_EXAMPLE, hint: 'only --lane keyword runs without one' });
      stored = await storedVectors(storeArg, ctx.root, embedder);
      // A store that records its embedder and holds no document would rank nothing and print every figure as zero.
      if (stored.length === 0) throw new UsageError(`--store ${storeArg} holds no vectors; fill it with make rag-sync`);
    }

    const session = new Session(new Corpus(ctx.root), parseArgs([]));
    const golden = goldenCases(ctx, session);
    const oracle = ctx.flags.has('--oracle') ? oracleCases(ctx, session) : [];
    if (golden === null || oracle === null) return '';
    const cases = [
      ...golden.filter((c) => c.retired === undefined && (split === 'all' || c.split === split)).map(caseOfGolden),
      ...oracle.flatMap((c, i) => caseOfOracle(c, i) ?? []),
    ];

    const nodes = session.candidates();
    const reranker = rerankerArg(ctx.options);
    const blockOf = new Map(stored.map((s) => [s.row.doc, s.row.block]));
    const queries = vectors ? await embedder.embed(cases.map((c) => queryText(c.q).embed), 'query') : [];
    const run: RunCase[] = [];
    for (const [i, c] of cases.entries()) {
      const ranked = await rankLanes({
        search: (t, n, limit) => session.search(t, n, limit),
        nodes,
        text: queryText(c.q).score,
        query: vectors ? (queries[i] as number[]) : null,
        stored,
        settings,
        aggregation,
        fuse: lanes.includes('hybrid'),
      });
      const fused = ranked.hybrid?.pages ?? [];
      const hybrid = reranker === null ? fused : await rerankPages(reranker, c.q, fused, session, nodes);
      const best = new Map(ranked.vector.map((p) => [p.id, blockOf.get(p.best.doc) ?? null]));
      const cited = (page: string): string | null => best.get(page) ?? null;
      const rankings: Record<Lane, readonly string[]> = {
        keyword: ranked.scored.map((s) => s.n.id),
        vector: ranked.vector.map((p) => p.id),
        hybrid: hybrid.map((p) => p.id),
      };
      const measured: Partial<Record<Lane, Measure>> = {};
      for (const lane of lanes) {
        const m = measure(rankings[lane], c, top, lane === 'keyword' ? undefined : cited);
        measured[lane] = m;
        if (c.quotable && !c.none && !hit(m, WINDOW)) {
          const where = m.rank === 0 ? `no answer in the first ${String(top)}` : `the first answer at ${String(m.rank)}`;
          ctx.note(`MISS ${lane} ${c.id} "${c.q}" → ${where} (${rankings[lane].slice(0, WINDOW).join(', ') || 'nothing'})`);
        }
      }
      run.push({ id: c.id, group: c.group, lanes: measured });
    }

    const out = ctx.options.get('--out');
    if (out !== undefined) {
      const abs = path.resolve(ctx.root, out);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const record: RunRecord = { contract: RUN_CONTRACT, embedder: embedder.name, hybrid: reranker === null ? describe(settings) : `${describe(settings)}, reranked by ${reranker.name}`, top, cases: run };
      fs.writeFileSync(abs, `${JSON.stringify(record, null, 1)}\n`);
    }

    const groups = [...new Set(run.map((r) => r.group))];
    const was = new Map((before?.cases ?? []).map((r) => [r.id, r]));
    const lines: string[] = [];
    for (const lane of lanes) {
      const name = lane === 'hybrid' ? hybridName(settings, reranker) : lane;
      for (const group of groups) {
        const mine = run.filter((r) => r.group === group);
        lines.push(`[rag-golden] ${name} ${group}: ${summarise(mine.map((r) => r.lanes[lane] as Measure), top)}`);
        if (before === null) continue;
        const asked = mine.filter((r) => (r.lanes[lane] as Measure).returned === undefined);
        const pairs = asked.flatMap((r) => {
          const then = was.get(r.id)?.lanes[lane];
          return then === undefined ? [] : [[then, r.lanes[lane] as Measure] as const];
        });
        if (asked.length === 0) continue;
        if (pairs.length === 0) ctx.note(`--against ${against as string} holds no ${lane} case of ${group}`);
        else lines.push(`[rag-golden] ${name} ${group} against ${against as string}: ${compare(pairs.map((p) => p[0]), pairs.map((p) => p[1]), top)}`);
      }
    }
    return lines.join('\n');
  },
};

main(spec, import.meta.url);
