import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { CONTRACTS, SCHEMA_BASES, schemaUrl } from '../contract/contract.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { fromPageTree, placedPages, type Structure } from '../lib/site-routes.js';
import { RAG_DIR } from '../rag/rag.js';
import { pageAssets, pruneAssets } from './built-assets.js';
import { builtPages, readPageFacts, routeOf, type Heading, type PageFactsRead } from './page-facts.js';
import { DIST, publicRoot, readStructure } from './site-output.js';
import { indexFieldsOf, readContract, writeContract, type Contract, type IndexFields } from './site-records.js';
import { publicSitemap } from './site-sitemap.js';

export const PROGRAM = 'tools/src/site/site-publish.ts';

export interface IndexEntry extends IndexFields {
  readonly route: string;
  readonly title: string;
  readonly description: string;
  readonly area: string;
  readonly owner: string;
  readonly status: string;
  readonly tags: readonly string[];
  readonly aliases: readonly string[];
  readonly solves: readonly string[];
  readonly headings: readonly Heading[];
  readonly markdown?: string;
}

export interface SourcesCopied {
  readonly copied: string[];
  readonly missing: { readonly route: string; readonly source: string }[];
  readonly pruned: string[];
}

export function manifestOrder(areas: readonly string[]): (a: IndexEntry, b: IndexEntry) => number {
  const rank = (entry: IndexEntry): number => {
    if (entry.route === '/index.html') return -1;
    const at = areas.indexOf(entry.area);
    return at < 0 ? areas.length : at;
  };
  return (a, b) => rank(a) - rank(b) || (a.route < b.route ? -1 : a.route > b.route ? 1 : 0);
}

export const markdownRoute = (route: string): string => route.replace(/\.html$/, '.md');

export function markdownFiles(dist: string): string[] {
  const out: string[] = [];
  const corpus = path.join(dist, RAG_DIR);
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (file !== corpus) walk(file);
      } else if (entry.name.endsWith('.md')) out.push(file);
    }
  };
  walk(dist);
  return out.sort();
}

export function copySources(root: string, dist: string, structure: Structure): SourcesCopied {
  const copied: string[] = [];
  const missing: { route: string; source: string }[] = [];
  for (const row of placedPages(structure)) {
    if (!fromPageTree(row) || !existsSync(path.join(dist, row.route))) continue;
    const source = path.join(root, row.source);
    if (!existsSync(source)) {
      missing.push({ route: row.route, source: row.source });
      continue;
    }
    const route = markdownRoute(row.route);
    writeFileSync(path.join(dist, route), readFileSync(source));
    copied.push(route);
  }
  const keep = new Set(copied);
  const pruned = markdownFiles(dist).filter((file) => !keep.has(routeOf(dist, file)));
  for (const file of pruned) rmSync(file);
  return { copied, missing, pruned: pruned.map((file) => routeOf(dist, file)) };
}

export function indexEntry(page: PageFactsRead, fields: IndexFields, shipped: ReadonlySet<string>): IndexEntry {
  const markdown = markdownRoute(page.route);
  return {
    route: page.route,
    title: page.title,
    description: page.description,
    area: page.area,
    owner: page.owner,
    status: page.status,
    tags: page.tags,
    aliases: page.aliases,
    solves: page.solves,
    ...fields,
    headings: page.headings,
    ...(shipped.has(markdown) ? { markdown } : {}),
  };
}

const manifestText = (pages: readonly IndexEntry[]): string =>
  `${JSON.stringify({ $schema: schemaUrl(SCHEMA_BASES.index), contract: CONTRACTS.index, generator: PROGRAM, pages }, null, 2)}\n`;

function writeSitemaps(dist: string, pages: readonly PageFactsRead[]): void {
  const facts = new Map(pages.map((page) => [page.route, page]));
  for (const name of readdirSync(dist)) {
    if (!/^sitemap.*\.xml$/.test(name)) continue;
    const file = path.join(dist, name);
    writeFileSync(file, publicSitemap(readFileSync(file, 'utf8'), publicRoot(), facts));
  }
}

interface Built {
  readonly pages: readonly PageFactsRead[];
  readonly assets: ReadonlySet<string>;
}

function readBuilt(ctx: GateContext, dist: string, shown: string): Built | null {
  const files = existsSync(dist) ? builtPages(dist) : [];
  if (files.length === 0) {
    ctx.failLine(`no built page under ${shown}. Build the site first: make site-build`);
    return null;
  }
  const pages: PageFactsRead[] = [];
  const assets = new Set<string>();
  const base = publicRoot().pathname;
  for (const file of files) {
    const route = routeOf(dist, file);
    const html = readFileSync(file, 'utf8');
    for (const asset of pageAssets(html, base)) assets.add(asset);
    const page = readPageFacts(route, html, (what) => ctx.fail(`${shown}${route}`, what));
    if (page !== null) pages.push(page);
  }
  return { pages, assets };
}

function readKnowledge(ctx: GateContext, shown: string, pages: readonly PageFactsRead[]): Contract | null {
  const { contract, findings } = readContract(ctx.root);
  for (const finding of findings) ctx.fail(finding.file, finding.what);
  const built = new Set(pages.map((page) => page.route));
  for (const page of contract?.pages ?? []) {
    if (!built.has(page.route)) {
      ctx.fail(`${shown}${page.route}`, `no HTML was built for this page of the knowledge base (${page.source}), so its record has no page beside it`);
    }
  }
  return contract;
}

export const spec: GateSpec = {
  name: 'site-publish',
  usage: 'usage: site-publish [--dist <dir>] [--quiet]',
  flags: ['--quiet'],
  options: ['--dist'],
  run(ctx: GateContext): string {
    const dist = path.resolve(ctx.root, ctx.options.get('--dist') ?? DIST);
    const shown = path.relative(ctx.root, dist) || '.';
    const built = readBuilt(ctx, dist, shown);
    if (built === null || ctx.findings > 0) return '';
    const { pages, assets } = built;
    const contract = readKnowledge(ctx, shown, pages);
    if (ctx.findings > 0) return '';

    const structure = readStructure(ctx.root);
    const sources = copySources(ctx.root, dist, structure);
    for (const row of sources.missing) ctx.fail(`${shown}${row.route}`, `its source ${row.source} is not in the repository`);
    if (sources.missing.length > 0) return '';

    const kb = new Map((contract?.pages ?? []).map((page) => [page.route, page]));
    const shipped = new Set(sources.copied);
    const entries = pages
      .map((page) => indexEntry(page, indexFieldsOf(kb.get(page.route)), shipped))
      .sort(manifestOrder(structure.areas.map((area) => area.id)));
    if (contract !== null) writeContract(dist, contract);
    writeFileSync(path.join(dist, 'index.json'), manifestText(entries));
    writeSitemaps(dist, pages);
    const pruned = pruneAssets(dist, assets);

    if (ctx.flags.has('--quiet')) return '';
    const machine = contract === null ? '' : `, ${String(contract.pages.length)} record(s), graph.json, openapi.json, llms.txt, llms-full.txt and ${String(contract.schemas.length)} schema(s)`;
    return `[${ctx.name}] ${String(entries.length)} page(s) listed in index.json, ${String(sources.copied.length)} markdown source(s) copied${machine}, ${String(pruned.length)} unused asset(s) removed`;
  },
};

main(spec, import.meta.url);
