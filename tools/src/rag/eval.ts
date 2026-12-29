/**
 * The RAG recall eval: how many cases of the search oracle,
 * docs/data/search-oracle.json, each retrieval lane answers, in all and per
 * set. With no floor it is a measurement and exits 0 whatever the counts, with
 * a line per case a lane misses; with floors it is the rag-eval gate, and a
 * lane holding fewer cases of a set than its floor is a finding.
 *
 *     node_modules/.bin/tsx tools/src/rag/eval.ts --store sqlite:tmp/rag.sqlite [--embed hash|ollama:<model>|openai-compatible:<model>] [--lane keyword|vector|hybrid] [--strategy rrf|weighted|keyword-first|confidence-gated] [--k 10] [--weight 0.95] [--threshold 1.1] [--slot 2] [--aggregate best|top3] [--rerank ollama:<model>] [--top 10] [--floor <lane>:<set>=<n> ...] [--floors docs/data/rag-floors.json]
 *
 * Three lanes, each a ranking of pages for a case's query:
 *
 *   keyword  the scorer kb.mjs `find` runs (`Session.search`, over `rankItems`
 *            in tools/src/lib/search-score.ts), every page it matches
 *   vector   the query embedded, as a query, with the store's own embedder,
 *            every stored document ranked by cosine and read as pages
 *            (`vectorRanking` in hybrid.ts, `--aggregate` picking how a
 *            page's documents score it)
 *   hybrid   the two combined by `--strategy` (`hybridRanking` in hybrid.ts,
 *            confidence-gated when none is named), each strategy at its
 *            measured setting unless `--k` (the fusion constant), `--weight`
 *            (the keyword lane's weight in fusion), `--threshold` (the
 *            keyword margin the gate trusts) or `--slot` (the rank the gate
 *            gives a case study the scorer damped, 0 for none) moves it; a
 *            knob the strategy does not read is misuse. With `--rerank`, the
 *            model it names then reads the first pages and may move one to
 *            rank 1 (rerank.ts)
 *
 * Every lane runs unless `--lane` names one; the keyword lane alone needs no
 * store. `--embed` must name the embedder the store records, `hash` or a
 * `<scheme>:<model>` value from embed.ts; a store of other vectors is misuse.
 * The first `--top` pages of a ranking go to `judge`, the judgement
 * check-search-oracle.ts passes on the search box and kb.mjs `find`. Cases
 * with `via: cli` are long descriptions only `find` must answer, counted apart
 * among the oracle's own; cases with `via: hybrid` are paraphrases the keyword
 * lane is not expected to hold, which only this eval judges, counted apart
 * from the rest. One summary line per lane, the lanes in `LANES` order:
 *
 *     [rag-eval] <lane>: N/total cases hold (a/b of them via cli), h/p via hybrid; by set: core 41/41, paraphrase 16/16, blind-1 15/20, …
 *
 * the `via hybrid` clause only when the oracle holds a `hybrid` case, the
 * `by set` clause listing, in `SETS` order, every set the oracle holds a case
 * of, and the hybrid lane's name followed by its settings, as in `hybrid
 * (confidence-gated, k=10, weight=0.95, threshold=1.1, slot=2)`. The sets
 * share the lane's line, not a line of their own, so the registered gate's
 * one-lane run keeps the contract's one summary line. A miss is a
 * note on stderr, `[rag-eval] MISS <lane> "<q>" → <what>`. An oracle file that
 * is missing or not its shape is a finding, exit 1: there is nothing to
 * measure.
 *
 * A floor is the fewest cases of one set a lane must hold. `--floors` reads
 * them from a file shaped `{version, updated, note, floors: {<lane>: {<set>:
 * n}}}`, docs/data/rag-floors.json in the repo, and each `--floor
 * <lane>:<set>=<n>` adds one, replacing the file's floor for the same lane and
 * set. Only the floors of the lanes that run are judged, so the registered
 * gate's `--lane keyword` run needs no store while the file also holds the
 * hybrid lane's floors for the nightly run. The hybrid lane's key may carry
 * the embedder, `hybrid@<embedder>` (as in hybrid@ollama:qwen3-embedding:4b):
 * a run with that embedder is judged by those floors instead of plain
 * `hybrid`'s, and a run with any other by plain `hybrid`'s; no other lane
 * takes the suffix. A count below its floor is a
 * finding against the oracle, exit 1. A floor naming a lane or set that does
 * not exist, a `--floor` not of its shape, or a `--floors` path that names no
 * file is misuse, exit 2; a floors file that is not JSON or not its shape is a
 * finding against that file.
 */

import fs from 'node:fs';
import path from 'node:path';

import { judge, SETS, shapeFindings, SRC, type Hit, type OracleCase, type OracleSet } from '../gates/check-search-oracle.js';
import { parseArgs } from '../kb/args.js';
import { Session } from '../kb/cli.js';
import { Corpus } from '../kb/corpus.js';
import { isObject } from '../lib/data-json.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { embedderOf, type Embedder } from './embed.js';
import { AGGREGATIONS, DEFAULT_AGGREGATION, DEFAULT_STRATEGY, describe, queryText, settingsOf, STRATEGIES, vectorRanking, type Aggregation, type RankedPage, type Settings, type Strategy } from './hybrid.js';
import { rankLanes, type LaneStep } from './lanes.js';
import { checkRecorded, embedArgOf, numberOf, OFFLINE_EMBED, oneOf, storeArgOf, wholeOf } from './setup.js';
import { cardOf, rerank, rerankerOf, type Reranker } from './rerank.js';
import { openStore, type StoredVector } from './store.js';

/** How many pages each case is judged on: the deepest rank a case of the oracle names. */
export const DEFAULT_TOP = 10;

/** The `--store` value a missing one's message shows: the published store's shape. */
const STORE_EXAMPLE = 'sqlite:tmp/rag.sqlite';

/** The lanes, in the order the summary prints them. */
export const LANES = ['keyword', 'vector', 'hybrid'] as const;

export type Lane = (typeof LANES)[number];

/** What ranks one case on every lane: the keyword session and its pages, the stored vectors, and the vector and hybrid lanes' settings. */
export interface Ranker {
  readonly session: Session;
  readonly nodes: ReturnType<Session['candidates']>;
  readonly stored: readonly StoredVector[];
  readonly aggregate: Aggregation;
  readonly settings: Settings;
  /** What reads the hybrid ranking's first pages after it, when `--rerank` names a model (rerank.ts). */
  readonly reranker?: Reranker | null;
}

/** One case's ranking on each lane; a lane that did not run is empty. */
export type CaseRanking = Record<Lane, readonly Hit[]>;

/**
 * One case ranked on `lanes`: the keyword lane always, since the hybrid lane
 * fuses it; the vector lane when `query`, the case's question already
 * embedded, is given; the hybrid lane only when `lanes` names it. `onTime`,
 * when given, hears each lane's milliseconds as it finishes, the hybrid lane's
 * counting the keyword and vector rankings it fuses, so a benchmark times the
 * same code the eval judges. The embedding is the caller's, and is not timed
 * here.
 */
export async function rankCase(ranker: Ranker, q: string, query: readonly number[] | null, lanes: readonly Lane[], onTime?: (lane: Lane, ms: number) => void): Promise<CaseRanking> {
  // queryText: the case as typed goes to the embedder, the lower-cased text to the scorer, as atlas_find does.
  const text = queryText(q).score;
  const fuse = lanes.includes('hybrid');
  const at = new Map<LaneStep, number>();
  const t0 = performance.now();
  // The eval's vector lane ranks every stored page, so no `candidates` is passed.
  const ranked = await rankLanes({
    search: (t, nodes, limit) => ranker.session.search(t, nodes, limit),
    nodes: ranker.nodes,
    text,
    query,
    stored: ranker.stored,
    settings: ranker.settings,
    aggregation: ranker.aggregate,
    fuse,
    onStep: (step) => at.set(step, performance.now()),
  });
  const t1 = at.get('keyword') as number;
  onTime?.('keyword', t1 - t0);
  if (query !== null) onTime?.('vector', (at.get('vector') as number) - t1);
  if (fuse) onTime?.('hybrid', (at.get('hybrid') as number) - t0);
  const { reranker } = ranker;
  const fused = ranked.hybrid === null ? [] : ranked.hybrid.pages;
  const hybrid = reranker === null || reranker === undefined ? fused : await rerankPages(reranker, q, fused, ranker.session, ranker.nodes);
  return {
    keyword: ranked.scored.map((s): Hit => ({ id: s.n.id, kind: s.n.kind, band: s.n.band })),
    vector: ranked.vector.map(hitOf),
    hybrid: hybrid.map(hitOf),
  };
}

/** `pages` as `reranker` leaves them for `q`, each page worded for it from the session's corpus and `nodes`. */
export async function rerankPages<T extends { readonly id: string }>(reranker: Reranker, q: string, pages: readonly T[], session: Session, nodes: ReturnType<Session['candidates']>): Promise<readonly T[]> {
  const card = (p: T): string => cardOf(session.corpus, nodes.find((n) => n.id === p.id) as (typeof nodes)[number]);
  return (await rerank(reranker, q, pages, card)).pages;
}

/** The reranker `--rerank` names, or null without one. ATLAS_RAG_RERANK does not count: a measurement says what it measured. */
export function rerankerArg(options: ReadonlyMap<string, string>): Reranker | null {
  const name = options.get('--rerank');
  return name === undefined ? null : rerankerOf(name);
}

/** The hybrid lane as a summary line names it: its settings, and the reranker after them when one ran. */
export const hybridName = (settings: Settings, reranker: Reranker | null): string => `hybrid (${describe(settings)}${reranker === null ? '' : `, reranked by ${reranker.name}`})`;

/** A ranked page as the oracle judges it: its id, kind and band, without the document a vector page carries. */
const hitOf = ({ id, kind, band }: RankedPage): Hit => ({ id, kind, band });

/**
 * The stored vectors a `--store` value names, checked against `embedder`: a
 * store with no vectors, or vectors of another embedder, is a UsageError, and
 * so is one whose recorded model digest is not the live model's. The
 * store is closed before this returns.
 */
export async function storedVectors(storeArg: string, root: string, embedder: Embedder): Promise<StoredVector[]> {
  const store = openStore(storeArg, root);
  try {
    const checked = await checkRecorded(store, embedder);
    if (!checked.ok) {
      if (checked.kind === 'empty') throw new UsageError(`--store ${storeArg} holds no vectors; fill it with make rag-sync`);
      if (checked.kind === 'embedder') throw new UsageError(`--store ${storeArg} holds ${checked.recorded} vectors; pass --embed ${checked.recorded}`);
      throw new UsageError(`--store ${storeArg} holds ${embedder.name} vectors of another build of the model (digest ${checked.recorded}, the live one ${checked.live}); resync it with make rag-sync`);
    }
    return await store.vectors();
  } finally {
    await store.close();
  }
}

/**
 * The search oracle's cases, checked against the pages `session` knows; null
 * after a finding against the oracle file, which is missing, not JSON or not
 * its shape.
 */
export function oracleCases(ctx: GateContext, session: Session): OracleCase[] | null {
  const src = path.join(ctx.root, SRC);
  if (!fs.existsSync(src)) {
    ctx.fail(SRC, 'is missing — it lists the queries to measure (restore it from git)');
    return null;
  }
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(src, 'utf8'));
  } catch {
    ctx.fail(SRC, 'is not valid JSON');
    return null;
  }
  for (const what of shapeFindings(data, new Set(session.candidates().map((n) => n.id)))) ctx.fail(SRC, what);
  return ctx.findings > 0 ? null : (data as { cases: OracleCase[] }).cases;
}

/** The pages the stored documents rank for a query vector: each page once, at its best document, the first `top`. */
export function pageHits(query: readonly number[], stored: readonly StoredVector[], top: number): Hit[] {
  return vectorRanking(query, stored, 'best').slice(0, top);
}

/** The hybrid lane's settings over `embedder` from `--strategy`, `--k`, `--weight`, `--threshold` and `--slot`; a RangeError from settingsOf is misuse. */
export function hybridSettings(options: ReadonlyMap<string, string>, embedder: string): Settings {
  const strategy = oneOf<Strategy>('--strategy', options.get('--strategy'), STRATEGIES, [DEFAULT_STRATEGY])[0] as Strategy;
  const k = options.has('--k') ? wholeOf('--k', options.get('--k'), 0, 0) : undefined;
  const slot = options.has('--slot') ? wholeOf('--slot', options.get('--slot'), 0, 0) : undefined;
  const given = { k, weight: numberOf('--weight', options.get('--weight')), threshold: numberOf('--threshold', options.get('--threshold')), slot };
  try {
    return settingsOf(strategy, given, embedder);
  } catch (e) {
    throw new UsageError((e as RangeError).message);
  }
}

/** What one lane held: the oracle's own cases, those via cli among them, the hybrid paraphrases, and the cases of each set. */
interface Tally {
  held: number;
  cli: number;
  hybrid: number;
  sets: Map<OracleSet, number>;
}

/** The fewest cases of one set a lane must hold, and where the floor was given, for the finding. */
export interface Floor {
  readonly lane: Lane;
  readonly set: OracleSet;
  readonly n: number;
  readonly from: string;
  /** The embedder a `hybrid@<embedder>` key names; absent on a plain lane key. */
  readonly embed?: string;
}

/** A floor's lane key as the floors file spells it: the lane, then `@<embedder>` when it carries one. */
const keyOf = (f: { lane: Lane; embed?: string }): string => (f.embed === undefined ? f.lane : `${f.lane}@${f.embed}`);

/**
 * A lane key and a set by name. The key is a lane, or `hybrid@<embedder>`:
 * split at the first `@`, since an embedder name holds colons of its own,
 * and the suffix must be an embedder `--embed` takes. A UsageError naming the
 * list when the lane or set is not one, when a lane other than hybrid carries
 * a suffix, and when the suffix names no embedder.
 */
export function laneAndSet(key: string, set: string, where: string): { lane: Lane; set: OracleSet; embed?: string } {
  const at = key.indexOf('@');
  const lane = at < 0 ? key : key.slice(0, at);
  if (!(LANES as readonly string[]).includes(lane)) throw new UsageError(`${where} names the lane ${lane}, not one of ${LANES.join(', ')}`);
  if (!(SETS as readonly string[]).includes(set)) throw new UsageError(`${where} names the set ${set}, not one of ${SETS.join(', ')}`);
  if (at < 0) return { lane: lane as Lane, set: set as OracleSet };
  if (lane !== 'hybrid') throw new UsageError(`${where} gives the ${lane} lane an embedder, ${key}; only hybrid@<embedder> takes one`);
  let embed: string;
  try {
    embed = embedderOf(key.slice(at + 1), {}).name;
  } catch (e) {
    throw new UsageError(`${where} names the lane ${key}, whose suffix is no embedder: ${(e as Error).message}`);
  }
  return { lane: 'hybrid', set: set as OracleSet, embed };
}

/**
 * The floors that judge a run of `lanes` with the embedder named `embed`:
 * for each lane, its `@<embed>` floors when there are any, else its plain
 * ones; a floor of another embedder never judges.
 */
export function floorsFor(floors: readonly Floor[], lanes: readonly Lane[], embed: string): Floor[] {
  const own = new Set(floors.filter((f) => f.embed === embed).map((f) => f.lane));
  return floors.filter((f) => lanes.includes(f.lane) && f.embed === (own.has(f.lane) ? embed : undefined));
}

/**
 * The floors a `--floors` file holds, in file order. A path that names no file
 * and a lane or set that does not exist are misuse; anything else wrong with
 * the file is a finding against it, and yields no floor.
 */
function floorsFile(ctx: GateContext, given: string): Floor[] {
  const abs = path.resolve(ctx.root, given);
  if (!fs.existsSync(abs)) throw new UsageError(`--floors ${given} names no file`);
  const rel = path.relative(ctx.root, abs);
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch {
    ctx.fail(rel, 'is not valid JSON');
    return [];
  }
  if (!isObject(data)) {
    ctx.fail(rel, 'is not a JSON object');
    return [];
  }
  for (const key of ['version', 'updated', 'note']) if (data[key] === undefined) ctx.fail(rel, `lacks \`${key}\``);
  const floors = data['floors'];
  if (!isObject(floors)) {
    ctx.fail(rel, '`floors` is missing or is not an object of lane → set → count');
    return [];
  }
  const out: Floor[] = [];
  for (const [laneName, sets] of Object.entries(floors)) {
    if (!isObject(sets)) {
      ctx.fail(rel, `\`floors.${laneName}\` is not an object of set → count`);
      continue;
    }
    for (const [setName, n] of Object.entries(sets)) {
      const { lane, set, embed } = laneAndSet(laneName, setName, `--floors ${given}`);
      if (!Number.isInteger(n) || (n as number) < 0) ctx.fail(rel, `\`floors.${laneName}.${set}\` is ${JSON.stringify(n)}, not a whole number from 0`);
      else out.push({ lane, set, n: n as number, from: rel, ...(embed === undefined ? {} : { embed }) });
    }
  }
  return out;
}

/** One `--floor <lane>:<set>=<n>`, the lane key split from the set at its last colon; a UsageError when it is not that shape or names no lane or set. */
function floorArg(value: string): Floor {
  const m = /^([^=]+):([^:=]+)=(\d+)$/.exec(value);
  if (m === null) throw new UsageError(`--floor ${value} is not <lane>:<set>=<n>, as in --floor hybrid:blind-1=14`);
  const { lane, set, embed } = laneAndSet(m[1] as string, m[2] as string, `--floor ${value}`);
  return { lane, set, n: Number(m[3]), from: '--floor', ...(embed === undefined ? {} : { embed }) };
}

/** Every floor the run is held to: the file's, then each `--floor`, a later one replacing an earlier for the same lane and set. */
function floorsOf(ctx: GateContext): Floor[] {
  const file = ctx.options.get('--floors');
  const all = [...(file === undefined ? [] : floorsFile(ctx, file)), ...(ctx.values.get('--floor') ?? []).map(floorArg)];
  return [...new Map(all.map((f) => [`${keyOf(f)}:${f.set}`, f])).values()];
}

export const spec: GateSpec = {
  name: 'rag-eval',
  usage:
    'usage: rag-eval --store file:<path>|sqlite:<path> [--embed hash|ollama:<model>|openai-compatible:<model>] [--lane keyword|vector|hybrid] [--strategy rrf|weighted|keyword-first|confidence-gated] [--k 10] [--weight 0.95] [--threshold 1.1] [--slot 2] [--aggregate best|top3] [--rerank ollama:<model>] [--top 10] [--floor <lane>:<set>=<n> ...] [--floors docs/data/rag-floors.json]',
  options: ['--store', '--embed', '--top', '--lane', '--strategy', '--k', '--weight', '--threshold', '--slot', '--aggregate', '--rerank', '--floor', '--floors'],
  async run(ctx: GateContext): Promise<string> {
    const lanes = oneOf('--lane', ctx.options.get('--lane'), LANES, LANES);
    const top = wholeOf('--top', ctx.options.get('--top'), DEFAULT_TOP, 1);
    const embedder = embedderOf(embedArgOf(ctx.options, { fallback: OFFLINE_EMBED }));
    const settings = hybridSettings(ctx.options, embedder.name);
    const aggregate = oneOf<Aggregation>('--aggregate', ctx.options.get('--aggregate'), AGGREGATIONS, [DEFAULT_AGGREGATION])[0] as Aggregation;
    const vectors = lanes.some((l) => l !== 'keyword');
    const floors = floorsOf(ctx);
    if (ctx.findings > 0) return '';

    let stored: StoredVector[] = [];
    if (vectors) {
      const storeArg = storeArgOf(ctx.options, { example: STORE_EXAMPLE, hint: 'only --lane keyword runs without one' });
      stored = await storedVectors(storeArg, ctx.root, embedder);
    }

    const session = new Session(new Corpus(ctx.root), parseArgs([]));
    const cases = oracleCases(ctx, session);
    if (cases === null) return '';

    const reranker = rerankerArg(ctx.options);
    const ranker: Ranker = { session, nodes: session.candidates(), stored, aggregate, settings, reranker };
    const queries = vectors ? await embedder.embed(cases.map((c) => queryText(c.q).embed), 'query') : [];
    const tally = new Map<Lane, Tally>(lanes.map((l) => [l, { held: 0, cli: 0, hybrid: 0, sets: new Map() }]));
    for (const [i, c] of cases.entries()) {
      const ranking = await rankCase(ranker, c.q, vectors ? (queries[i] as number[]) : null, lanes);
      for (const lane of lanes) {
        const misses = judge(c, ranking[lane].slice(0, top));
        const t = tally.get(lane) as Tally;
        if (misses.length === 0) {
          t.sets.set(c.set, (t.sets.get(c.set) ?? 0) + 1);
          if (c.via === 'hybrid') t.hybrid += 1;
          else {
            t.held += 1;
            if (c.via === 'cli') t.cli += 1;
          }
        }
        for (const what of misses) ctx.note(`MISS ${lane} "${c.q}" → ${what}`);
      }
    }
    const own = cases.filter((c) => c.via !== 'hybrid');
    const cli = own.filter((c) => c.via === 'cli').length;
    const paraphrases = cases.length - own.length;
    const sizes = new Map(SETS.map((set) => [set, cases.filter((c) => c.set === set).length]));
    for (const f of floorsFor(floors, lanes, embedder.name)) {
      const held = (tally.get(f.lane) as Tally).sets.get(f.set) ?? 0;
      if (held < f.n) {
        ctx.fail(SRC, `${keyOf(f)} holds ${String(held)}/${String(sizes.get(f.set))} of ${f.set}, below its floor of ${String(f.n)} (${f.from}); the MISS lines name the cases it lost`);
      }
    }
    return lanes
      .map((lane) => {
        const t = tally.get(lane) as Tally;
        const via = paraphrases === 0 ? '' : `, ${String(t.hybrid)}/${String(paraphrases)} via hybrid`;
        const name = lane === 'hybrid' ? hybridName(settings, reranker) : lane;
        const bySet = SETS.filter((set) => (sizes.get(set) as number) > 0).map((set) => `${set} ${String(t.sets.get(set) ?? 0)}/${String(sizes.get(set))}`);
        return `[rag-eval] ${name}: ${String(t.held)}/${String(own.length)} cases hold (${String(t.cli)}/${String(cli)} of them via cli)${via}; by set: ${bySet.join(', ')}`;
      })
      .join('\n');
  },
};

main(spec, import.meta.url);
