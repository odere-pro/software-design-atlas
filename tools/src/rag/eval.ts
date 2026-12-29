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

export const DEFAULT_TOP = 10;

const STORE_EXAMPLE = 'sqlite:tmp/rag.sqlite';

export const LANES = ['keyword', 'vector', 'hybrid'] as const;

export type Lane = (typeof LANES)[number];

export interface Ranker {
  readonly session: Session;
  readonly nodes: ReturnType<Session['candidates']>;
  readonly stored: readonly StoredVector[];
  readonly aggregate: Aggregation;
  readonly settings: Settings;
  readonly reranker?: Reranker | null;
}

export type CaseRanking = Record<Lane, readonly Hit[]>;

export async function rankCase(ranker: Ranker, q: string, query: readonly number[] | null, lanes: readonly Lane[], onTime?: (lane: Lane, ms: number) => void): Promise<CaseRanking> {
  const text = queryText(q).score;
  const fuse = lanes.includes('hybrid');
  const at = new Map<LaneStep, number>();
  const t0 = performance.now();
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

export async function rerankPages<T extends { readonly id: string }>(reranker: Reranker, q: string, pages: readonly T[], session: Session, nodes: ReturnType<Session['candidates']>): Promise<readonly T[]> {
  const card = (p: T): string => cardOf(session.corpus, nodes.find((n) => n.id === p.id) as (typeof nodes)[number]);
  return (await rerank(reranker, q, pages, card)).pages;
}

export function rerankerArg(options: ReadonlyMap<string, string>): Reranker | null {
  const name = options.get('--rerank');
  return name === undefined ? null : rerankerOf(name);
}

export const hybridName = (settings: Settings, reranker: Reranker | null): string => `hybrid (${describe(settings)}${reranker === null ? '' : `, reranked by ${reranker.name}`})`;

const hitOf = ({ id, kind, band }: RankedPage): Hit => ({ id, kind, band });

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

export function pageHits(query: readonly number[], stored: readonly StoredVector[], top: number): Hit[] {
  return vectorRanking(query, stored, 'best').slice(0, top);
}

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

interface Tally {
  held: number;
  cli: number;
  hybrid: number;
  sets: Map<OracleSet, number>;
}

export interface Floor {
  readonly lane: Lane;
  readonly set: OracleSet;
  readonly n: number;
  readonly from: string;
  readonly embed?: string;
}

const keyOf = (f: { lane: Lane; embed?: string }): string => (f.embed === undefined ? f.lane : `${f.lane}@${f.embed}`);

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

export function floorsFor(floors: readonly Floor[], lanes: readonly Lane[], embed: string): Floor[] {
  const own = new Set(floors.filter((f) => f.embed === embed).map((f) => f.lane));
  return floors.filter((f) => lanes.includes(f.lane) && f.embed === (own.has(f.lane) ? embed : undefined));
}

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

function floorArg(value: string): Floor {
  const m = /^([^=]+):([^:=]+)=(\d+)$/.exec(value);
  if (m === null) throw new UsageError(`--floor ${value} is not <lane>:<set>=<n>, as in --floor hybrid:blind-1=14`);
  const { lane, set, embed } = laneAndSet(m[1] as string, m[2] as string, `--floor ${value}`);
  return { lane, set, n: Number(m[3]), from: '--floor', ...(embed === undefined ? {} : { embed }) };
}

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
