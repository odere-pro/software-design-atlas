import fs from 'node:fs';
import path from 'node:path';

import { needDataObject } from '../lib/data-json.js';
import type { Block, Emitted } from '../lib/generated.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { pageFacts, pageRefs, STRUCTURE, structureRows } from '../lib/page-refs.js';
import { RELATIONS_SRC, type PageRef } from '../lib/render-relations.js';
import { FLUENCY_BLOCK, LEARNING_PATHS_SRC, renderFluency, renderTour, TOUR_BLOCK, type LearningPaths, type RunsAs } from '../lib/render-tours.js';
import { rowProducts, runsAsNames, wildNames } from '../lib/runs-as.js';
import { holdsMarker, writePages } from './blocks.js';

export { FIX } from './blocks.js';

export const LEARNING_PATHS = LEARNING_PATHS_SRC;
export const RELATIONS = RELATIONS_SRC;
export const PRODUCTS = 'docs/data/products.json';
export const NAME = 'tours-fresh';
export const PATHS_GATE = 'make gate G=check-learning-paths';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

export const spec: GateSpec = {
  name: NAME,
  usage: 'usage: gen-tours [--check]   (--check exits 1 if any tour or fluency block is stale)',
  flags: ['--check'],
  run(ctx: GateContext): string {
    const why = 'every tour and fluency block is rendered from it';
    const lp = needDataObject(ctx, LEARNING_PATHS, why);
    const structure = needDataObject(ctx, STRUCTURE, why);
    if (lp === null || structure === null) return '';
    const sr = structureRows(structure);
    if (sr === null) ctx.fail(STRUCTURE, 'has no areas list, so no page is published');
    const profiles = lp['profiles'];
    if (!Array.isArray(profiles)) ctx.fail(LEARNING_PATHS, 'has no profiles list');
    if (lp['notes'] !== undefined && !isObj(lp['notes'])) ctx.fail(LEARNING_PATHS, 'notes is not an object keyed by route');
    if (sr === null || !Array.isArray(profiles) || ctx.findings > 0) return '';

    const routes = new Set(sr.rows.map((r) => r.route));
    const slugs = new Set(sr.rows.map((r) => r.slug));
    const ids = new Set<string>();
    const staged = new Set<string>();
    (profiles as unknown[]).forEach((p, n) => {
      const bad = (what: string): void => ctx.fail(LEARNING_PATHS, `profiles[${n}] ${what} — run: ${PATHS_GATE}`);
      if (!isObj(p) || !isText(p['id']) || !Array.isArray(p['stages'])) {
        bad('lacks an id or a stages list');
        return;
      }
      if (!slugs.has(p['id'])) bad(`is named ${p['id']}, which is no published page — its tour renders on that page`);
      ids.add(p['id']);
      for (const s of p['stages'] as unknown[]) {
        if (typeof s === 'string' && routes.has(s)) staged.add(s);
        else bad(`stages ${JSON.stringify(s)}, which is no published route`);
      }
    });
    for (const row of sr.rows) {
      if (!ids.has(row.slug) && holdsMarker(ctx.root, row.source, TOUR_BLOCK)) {
        ctx.fail(row.source, `holds a tour block, but no profile in ${LEARNING_PATHS} is named ${row.slug} — run: ${PATHS_GATE}`);
      }
    }
    if (ctx.findings > 0) return '';

    const refs = pageRefs(ctx, sr.rows, pageFacts(ctx.root, sr.rows));
    if (refs === null) return '';
    const file: LearningPaths = { ...(lp as unknown as LearningPaths), notes: (lp['notes'] ?? {}) as LearningPaths['notes'] };
    const runsAs = runsAsOf(ctx, staged, refs.byRoute, refs.bySlug);
    if (runsAs === null) return '';
    const pages: { source: string; blocks: Block[] }[] = [];
    for (const row of sr.rows) {
      const blocks: Block[] = [];
      if (ids.has(row.slug)) blocks.push({ name: TOUR_BLOCK, lines: renderTour(row.slug, file, { pages: refs.byRoute, runsAs }) });
      if (staged.has(row.route) || holdsMarker(ctx.root, row.source, FLUENCY_BLOCK)) {
        blocks.push({ name: FLUENCY_BLOCK, lines: renderFluency(row.route, file, { pages: refs.byRoute }) });
      }
      if (blocks.length > 0) pages.push({ source: row.source, blocks });
    }

    const results: Emitted[] = writePages(ctx, pages);
    if (ctx.flags.has('--check')) return `[${NAME}] ${String(results.length)} pages' tour and fluency blocks are in sync with ${LEARNING_PATHS}`;
    const wrote = results.filter((r) => r === 'wrote').length;
    return `[${NAME}] wrote ${String(wrote)} of ${String(results.length)} pages' tour and fluency blocks from ${LEARNING_PATHS}`;
  },
};

const folderOf = (ref: PageRef): string => ref.source.split('/')[1] ?? '';

function runsAsOf(
  ctx: GateContext,
  staged: ReadonlySet<string>,
  byRoute: ReadonlyMap<string, PageRef>,
  bySlug: ReadonlyMap<string, PageRef>,
): Map<string, RunsAs> | null {
  const why = 'every tour stage names what it runs as from it';
  const read = (rel: string): Record<string, unknown> | null =>
    fs.existsSync(path.join(ctx.root, rel)) ? needDataObject(ctx, rel, why) : {};
  const rel = read(RELATIONS);
  const prod = read(PRODUCTS);
  if (rel === null || prod === null) return null;
  const columns = Array.isArray(prod['columns']) ? (prod['columns'] as unknown[]).filter((c): c is string => typeof c === 'string') : [];
  const products = isObj(prod['products']) ? prod['products'] : {};
  const registry: Record<string, string[]> = {};
  for (const c of columns) registry[c] = isObj(products[c]) ? Object.keys(products[c]) : [];

  const texts = new Map<string, string>();
  const text = (ref: PageRef): string => {
    let t = texts.get(ref.source);
    if (t === undefined) {
      const abs = path.join(ctx.root, ref.source);
      t = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
      texts.set(ref.source, t);
    }
    return t;
  };

  const out = new Map<string, RunsAs>();
  const edges = Array.isArray(rel['relations']) ? (rel['relations'] as unknown[]).filter(isObj) : [];
  for (const route of staged) {
    const member = byRoute.get(route);
    if (member === undefined || out.has(member.slug)) continue;
    const productNames: string[] = [];
    for (const e of edges) {
      if (e['verb'] !== 'implements' || e['b'] !== member.slug || !isText(e['a']) || !isText(e['maps_a'])) continue;
      const by = bySlug.get(e['a']);
      if (by !== undefined && folderOf(by) === 'capabilities') productNames.push(...rowProducts(text(by), e['maps_a'], columns, registry));
    }
    out.set(member.slug, { names: runsAsNames(wildNames(text(member)), productNames) });
  }
  return out;
}

main(spec, import.meta.url);
