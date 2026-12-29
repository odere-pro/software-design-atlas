import fs from 'node:fs';
import path from 'node:path';

import { contractSchemas, SCHEMA_BASES, SCHEMA_DIR, schemaUrl } from '../contract/contract.js';
import { attrValue, parseAttrs, tags } from '../lib/built-page.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { formatFinding } from '../lib/json-schema.js';
import { fromPageTree, isHubRoute, placedPages, type Structure } from '../lib/site-routes.js';
import type { SearchPayload } from '../lib/site-search.js';
import { RAG_DIR } from '../rag/rag.js';
import { SEARCH_INDEX } from '../site/gen-search-index.js';
import { builtPages, routeOf } from '../site/page-facts.js';
import { DIST, publicRoot, readStructure } from '../site/site-output.js';
import { markdownFiles, markdownRoute } from '../site/site-publish.js';
import { indexFieldsOf, OPENAPI_FILE, readContract, recordAddress, type Contract } from '../site/site-records.js';

export const SCHEMA_FINDINGS_SHOWN = 5;

export const DISCOVERY_TYPES: readonly string[] = ['text/markdown', 'application/json'];

const REBUILD = 'Run make site-build';

type Entry = Record<string, unknown>;

interface Site {
  readonly dist: string;
  readonly structure: Structure;
  readonly routes: ReadonlySet<string>;
  readonly shown: (route: string) => string;
}

export function readPayload(json: string): readonly string[] | null {
  try {
    const { pages } = JSON.parse(json) as Partial<SearchPayload>;
    return Array.isArray(pages) ? pages.map((page) => page.route) : null;
  } catch {
    return null;
  }
}

function jsonFiles(dist: string): string[] {
  return fs
    .readdirSync(dist, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.json'))
    .map((name) => `/${name.split(path.sep).join('/')}`)
    .sort();
}

function holds(ctx: GateContext, site: Site, route: string, want: string | Buffer, from: string): void {
  const file = path.join(site.dist, route);
  if (!fs.existsSync(file)) ctx.fail(site.shown(route), `is missing. The build writes it. ${REBUILD}`);
  else if (!fs.readFileSync(file).equals(Buffer.from(want))) ctx.fail(site.shown(route), `differs from ${from}. ${REBUILD}`);
}

function checkSearch(ctx: GateContext, site: Site): void {
  const route = `/${SEARCH_INDEX}`;
  const file = path.join(site.dist, route);
  if (!fs.existsSync(file)) {
    ctx.fail(site.shown(route), `is missing. The build writes it. ${REBUILD}`);
    return;
  }
  const listed = readPayload(fs.readFileSync(file, 'utf8'));
  if (listed === null) {
    ctx.fail(site.shown(route), 'is not a JSON object with a `pages` list. tools/src/site/gen-search-index.ts writes that shape');
    return;
  }
  const indexed = new Set(listed);
  for (const built of site.routes) {
    if (!isHubRoute(site.structure, built) && !indexed.has(built)) ctx.fail(site.shown(built), `is a built page that ${SEARCH_INDEX} does not list, so search cannot find it`);
  }
  for (const named of indexed) if (!site.routes.has(named)) ctx.fail(site.shown(route), `lists ${named}, and no such page was built`);
}

function checkMarkdown(ctx: GateContext, site: Site): Set<string> {
  const expected = new Set<string>();
  for (const row of placedPages(site.structure)) {
    if (!fromPageTree(row) || !site.routes.has(row.route)) continue;
    const route = markdownRoute(row.route);
    expected.add(route);
    const source = path.join(ctx.root, row.source);
    if (!fs.existsSync(source)) ctx.fail(site.shown(row.route), `its source ${row.source} is not in the repository`);
    else holds(ctx, site, route, fs.readFileSync(source), row.source);
  }
  for (const file of markdownFiles(site.dist)) {
    const route = routeOf(site.dist, file);
    if (!expected.has(route)) ctx.fail(site.shown(route), 'is a markdown file that no page of docs/ owns');
  }
  return expected;
}

function readIndex(ctx: GateContext, site: Site): Entry[] | null {
  const route = '/index.json';
  const file = path.join(site.dist, route);
  if (!fs.existsSync(file)) {
    ctx.fail(site.shown(route), `is missing. The build writes it. ${REBUILD}`);
    return null;
  }
  let index: unknown;
  try {
    index = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    ctx.fail(site.shown(route), `is not valid JSON: ${(e as Error).message}`);
    return null;
  }
  const schemas = contractSchemas(ctx.root, { closed: true });
  const id = schemaUrl(SCHEMA_BASES.index);
  if (!schemas.ids.includes(id)) {
    ctx.fail(`${SCHEMA_DIR}/${SCHEMA_BASES.index}.json`, 'is missing. index.json is held to it');
    return null;
  }
  const problems = schemas.validate(id, index).map(formatFinding);
  for (const problem of problems.slice(0, SCHEMA_FINDINGS_SHOWN)) ctx.fail(site.shown(route), `breaks ${SCHEMA_BASES.index}: ${problem}`);
  const more = problems.length - SCHEMA_FINDINGS_SHOWN;
  if (more > 0) ctx.fail(site.shown(route), `breaks ${SCHEMA_BASES.index} in ${String(more)} more place(s)`);
  return problems.length > 0 ? null : (index as { pages: Entry[] }).pages;
}

function checkIndex(ctx: GateContext, site: Site, contract: Contract, entries: readonly Entry[]): void {
  const at = site.shown('/index.json');
  const byRoute = new Map(entries.map((entry) => [entry['route'] as string, entry]));
  for (const page of contract.pages) {
    const entry = byRoute.get(page.route);
    if (entry === undefined) {
      ctx.fail(at, `has no entry for ${page.route}, a page of the knowledge base`);
      continue;
    }
    for (const [key, want] of Object.entries(indexFieldsOf(page))) {
      if (entry[key] !== want) ctx.fail(at, `${page.route}: ${key} is ${JSON.stringify(entry[key])}, and the record of the page says ${JSON.stringify(want)}`);
    }
  }
  const kb = new Set(contract.pages.map((page) => page.route));
  for (const [route, entry] of byRoute) {
    const named = Object.keys(indexFieldsOf(undefined)).filter((key) => entry[key] !== null);
    if (!kb.has(route) && named.length > 0) ctx.fail(at, `${route}: names ${named.join(', ')}, but it is no page of the knowledge base`);
  }
}

function checkStrays(ctx: GateContext, site: Site, contract: Contract, entries: readonly Entry[]): void {
  const known = new Set(['/index.json', '/graph.json', `/${OPENAPI_FILE}`, `/${SEARCH_INDEX}`, ...entries.map((entry) => entry['record'])]);
  const schemas = new Set(contract.schemas.map((schema) => `/schema/${schema.name}`));
  for (const route of jsonFiles(site.dist)) {
    if (known.has(route) || schemas.has(route) || route.startsWith(`/${RAG_DIR}/`)) continue;
    ctx.fail(site.shown(route), route.startsWith('/schema/') ? `is no file of ${SCHEMA_DIR}` : 'is a JSON file that no entry of index.json names as its record');
  }
}

function checkLlms(ctx: GateContext, site: Site, contract: Contract): void {
  holds(ctx, site, '/llms.txt', contract.llms, 'the text that tools/src/site/site-records.ts builds from the pages');
  holds(ctx, site, '/llms-full.txt', contract.llmsFull, 'the markdown of every page, each after its marker line');
  const targets = new Set([...contract.llms.matchAll(/\]\(([^)\s]+)\)/g)].map((link) => link[1] as string));
  for (const target of targets) if (!fs.existsSync(path.join(site.dist, target))) ctx.fail(site.shown('/llms.txt'), `links ${target}, and no such file was built`);
}

export function alternatesOf(html: string): string[] {
  const out: string[] = [];
  for (const tag of tags(html)) {
    if (tag.closing || tag.name !== 'link') continue;
    const attrs = parseAttrs(tag.source);
    const type = attrValue(attrs, 'type') ?? '';
    if (attrValue(attrs, 'rel') === 'alternate' && DISCOVERY_TYPES.includes(type)) out.push(`${type} ${attrValue(attrs, 'href') ?? ''}`);
  }
  return out;
}

function checkHeads(ctx: GateContext, site: Site, contract: Contract, markdown: ReadonlySet<string>): void {
  const base = publicRoot().pathname;
  const kb = new Set(contract.pages.map((page) => page.route));
  for (const route of site.routes) {
    const found = alternatesOf(fs.readFileSync(path.join(site.dist, route), 'utf8'));
    const wanted = [
      ...(markdown.has(markdownRoute(route)) ? [`text/markdown ${base}${markdownRoute(route).slice(1)}`] : []),
      ...(kb.has(route) ? [`application/json ${base}${recordAddress(route).slice(1)}`] : []),
    ];
    for (const link of wanted) if (!found.includes(link)) ctx.fail(site.shown(route), `its head has no alternate link \`${link}\`. site/src/layouts/Page.astro writes it`);
    for (const link of found) if (!wanted.includes(link)) ctx.fail(site.shown(route), `its head has the alternate link \`${link}\`, which is no file of this page`);
  }
}

export function checkContract(ctx: GateContext, site: Site, contract: Contract, markdown: ReadonlySet<string>): void {
  const entries = readIndex(ctx, site);
  for (const page of contract.pages) holds(ctx, site, page.record, page.json, `what \`kb.mjs record ${page.id}\` prints`);
  holds(ctx, site, '/graph.json', contract.graph, 'what `kb.mjs graph` prints');
  holds(ctx, site, `/${OPENAPI_FILE}`, contract.openapi, 'the OpenAPI document that `make http` serves');
  for (const schema of contract.schemas) holds(ctx, site, `/schema/${schema.name}`, schema.bytes, `${SCHEMA_DIR}/${schema.name}`);
  if (entries !== null) {
    checkIndex(ctx, site, contract, entries);
    checkStrays(ctx, site, contract, entries);
  }
  checkLlms(ctx, site, contract);
  checkHeads(ctx, site, contract, markdown);
}

export const spec: GateSpec = {
  name: 'site-files',
  usage: 'usage: check-site-files [--dist <dir>]',
  options: ['--dist'],
  run(ctx: GateContext): string {
    const arg = ctx.options.get('--dist') ?? DIST;
    const dist = path.resolve(ctx.root, arg);
    const files = arg !== '' && fs.existsSync(dist) && fs.statSync(dist).isDirectory() ? builtPages(dist) : [];
    if (files.length === 0) {
      ctx.failLine(`no built page under ${arg || "''"}. Build the site first: make site-build`);
      return '';
    }
    const site: Site = {
      dist,
      structure: readStructure(ctx.root),
      routes: new Set(files.map((file) => routeOf(dist, file))),
      shown: (route) => path.relative(ctx.root, path.join(dist, route)).split(path.sep).join('/'),
    };
    checkSearch(ctx, site);
    const markdown = checkMarkdown(ctx, site);
    const { contract, findings } = readContract(ctx.root);
    for (const finding of findings) ctx.fail(finding.file, finding.what);
    if (contract !== null) checkContract(ctx, site, contract, markdown);
    const machine =
      contract === null
        ? ''
        : `, and ${String(contract.pages.length)} records, index.json, graph.json, openapi.json, llms.txt, llms-full.txt and ${String(contract.schemas.length)} schemas match the knowledge base`;
    return `[site-files] ${String(files.length)} pages: search finds each one, ${String(markdown.size)} markdown sources match docs/${machine}`;
  },
};

main(spec, import.meta.url);
