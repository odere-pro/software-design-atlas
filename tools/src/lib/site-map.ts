import fs from 'node:fs';
import path from 'node:path';

import type { PhrasingContent, Root, TableRow } from 'mdast';
import rehypeStringify from 'rehype-stringify';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';

import { parseKb, readKb } from './kb-attrs.js';
import { resolveTarget } from './links.js';
import { productPattern } from './runs-as.js';
import { areaChain, fromPageTree, placedPages, type PlacedPage, type Structure, type StructureArea } from './site-routes.js';

export const STRUCTURE = 'docs/data/site-structure.json';
export const RELATIONS = 'docs/data/relations.json';
export const STACK = 'docs/data/stack.json';
export const PRODUCTS = 'docs/data/products.json';

export const PATTERNS = 'patterns';
export const CAPABILITIES = 'capabilities';
export const COMPARISONS = 'comparisons';

export interface Relation {
  readonly a: string;
  readonly verb: string;
  readonly b: string;
  readonly maps_a?: string;
}

function treePages(structure: Structure): (PlacedPage & { kind: StructureArea })[] {
  return placedPages(structure)
    .filter(fromPageTree)
    .map((p) => ({ ...p, kind: areaChain(structure, p.area)[0] as StructureArea }));
}

const readJson = <T>(root: string, rel: string): T => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')) as T;

export const SERVICE_COLUMNS: readonly { readonly provider: string; readonly label: string }[] = [
  { provider: 'aws', label: 'AWS' },
  { provider: 'azure', label: 'Azure' },
  { provider: 'google', label: 'Google Cloud' },
  { provider: 'oss', label: 'Open source' },
];

export const DASH = '—';

export interface StackNotes {
  readonly bands: Readonly<Record<string, string>>;
  readonly patterns: Readonly<Record<string, string>>;
}

export const NO_NOTES: StackNotes = { bands: {}, patterns: {} };

export interface StackLink {
  readonly title: string;
  readonly href: string;
}

export interface StackRow {
  readonly id: string;
  readonly pattern: StackLink;
  readonly state: 'mapped' | 'linked' | 'none' | 'gap';
  readonly reason?: string;
  readonly source?: StackLink & { readonly html: string };
  readonly cells: readonly string[];
  readonly compare: readonly (StackLink & { readonly criterion?: string })[];
}

export interface StackGroup {
  readonly label?: string;
  readonly rows: readonly StackRow[];
}

export interface StackBand {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly unbuyable?: string;
  readonly groups: readonly StackGroup[];
}

export interface StackData {
  readonly bands: readonly StackBand[];
  readonly patterns: number;
  readonly covered: number;
  readonly sold: number;
  readonly byNature: number;
  readonly open: number;
  readonly rows: number;
}

const childAreas = (structure: Structure, id: string): StructureArea[] => structure.areas.filter((a) => a.nestUnder === id);

export function patternBands(structure: Structure): StructureArea[] {
  const holds = (a: StructureArea): boolean => a.pages.length > 0 || childAreas(structure, a.id).some(holds);
  return childAreas(structure, PATTERNS).filter(holds);
}

export type Linkify = (html: string, provider: string) => string;

export function cellHtml(children: readonly PhrasingContent[], fromSource: string, routes: ReadonlyMap<string, string>): string {
  const clone = structuredClone(children) as PhrasingContent[];
  const walk = (nodes: readonly PhrasingContent[]): void => {
    for (const n of nodes) {
      if (n.type === 'link') {
        const resolved = resolveTarget(fromSource, n.url);
        const route = resolved === null ? undefined : routes.get(resolved);
        if (route !== undefined) n.url = `${route}${n.url.includes('#') ? n.url.slice(n.url.indexOf('#')) : ''}`;
      }
      if ('children' in n) walk(n.children as PhrasingContent[]);
    }
  };
  walk(clone);
  const root: Root = { type: 'root', children: [{ type: 'paragraph', children: clone }] };
  const processor = unified().use(remarkRehype).use(rehypeStringify);
  const html = processor.stringify(processor.runSync(root));
  return html.replace(/^<p>/, '').replace(/<\/p>$/, '');
}

export function tableRows(markdown: string): Map<string, PhrasingContent[][]> {
  const { tree } = parseKb(markdown);
  const out = new Map<string, PhrasingContent[][]>();
  const walk = (node: { type: string; children?: unknown[] }): void => {
    if (node.type === 'tableRow') {
      const id = readKb(node as TableRow)?.id;
      if (id !== undefined) out.set(id, (node as TableRow).children.map((c) => c.children));
      return;
    }
    for (const c of (node.children ?? []) as { type: string; children?: unknown[] }[]) walk(c);
  };
  walk(tree);
  return out;
}

export const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildStack(
  structure: Structure,
  relations: readonly Relation[],
  read: (source: string) => string,
  linkify: Linkify,
  notes: StackNotes = NO_NOTES,
): StackData {
  const pages = treePages(structure);
  const bySlug = new Map(pages.map((p) => [p.slug, p]));
  const routes = new Map(pages.map((p) => [p.source, p.route]));
  const rows = new Map<string, Map<string, PhrasingContent[][]>>();
  const rowsOf = (source: string): Map<string, PhrasingContent[][]> => {
    let hit = rows.get(source);
    if (hit === undefined) {
      hit = tableRows(read(source));
      rows.set(source, hit);
    }
    return hit;
  };

  const sources = new Map<string, { page: (typeof pages)[number]; maps?: string }[]>();
  for (const r of relations) {
    const src = bySlug.get(r.a);
    if (r.verb !== 'implements' || src === undefined || !bySlug.has(r.b)) continue;
    if (src.kind.id !== CAPABILITIES && src.kind.id !== COMPARISONS) continue;
    sources.set(r.b, [...(sources.get(r.b) ?? []), { page: src, ...(r.maps_a === undefined ? {} : { maps: r.maps_a }) }]);
  }
  const weight = (p: (typeof pages)[number]): number => (p.kind.id === CAPABILITIES ? 0 : 1) * pages.length + p.rank;
  for (const list of sources.values()) list.sort((x, y) => weight(x.page) - weight(y.page));

  const link = (p: (typeof pages)[number], fragment = ''): StackLink => ({ title: p.label, href: `${p.route}${fragment}` });
  let covered = 0;
  let sold = 0;
  let byNature = 0;
  let rowCount = 0;

  const rowsFor = (p: (typeof pages)[number], bandNote: boolean): StackRow[] => {
    const list = sources.get(p.slug) ?? [];
    const compare = list
      .filter((s) => s.page.kind.id === COMPARISONS)
      .map((s) => {
        const cells = s.maps === undefined ? undefined : rowsOf(s.page.source).get(s.maps);
        const criterion = cells?.[0] === undefined ? '' : cellHtml(cells[0], s.page.source, routes).replace(/<[^>]*>/g, '').trim();
        return criterion === '' ? link(s.page) : { ...link(s.page, `#${s.maps as string}`), criterion };
      });
    const caps = list.filter((s) => s.page.kind.id === CAPABILITIES);
    if (list.length > 0) covered += 1;
    const id = (i: number): string => `stack-${p.slug}${i === 0 ? '' : `-${i + 1}`}`;
    const reason = notes.patterns[p.slug];
    if (caps.length === 0) {
      rowCount += 1;
      const none = bandNote || reason !== undefined;
      if (none) byNature += 1;
      return [
        {
          id: id(0),
          pattern: link(p),
          state: none ? 'none' : 'gap',
          ...(reason === undefined ? {} : { reason }),
          cells: SERVICE_COLUMNS.map(() => DASH),
          compare,
        },
      ];
    }
    sold += 1;
    if (reason !== undefined) {
      throw new Error(
        `${STACK} says no cloud sells ${p.slug}, but ${caps.map((c) => c.page.slug).join(', ')} implements it — drop it from patterns there or retype that relation`,
      );
    }
    return caps.map((s, i) => {
      rowCount += 1;
      const cells = s.maps === undefined ? undefined : rowsOf(s.page.source).get(s.maps);
      const whole = link(s.page, '#mapping');
      if (cells === undefined || cells.length === 0) {
        return {
          id: id(i),
          pattern: link(p),
          state: 'linked',
          source: { ...whole, html: `all of ${escapeHtml(s.page.label)}` },
          cells: SERVICE_COLUMNS.map(() => `<a href="${whole.href}">${DASH}</a>`),
          compare: i === 0 ? compare : [],
        };
      }
      const html = (at: number): string => cellHtml(cells[at] as PhrasingContent[], s.page.source, routes);
      return {
        id: id(i),
        pattern: link(p),
        state: 'mapped',
        source: { ...link(s.page, `#${s.maps as string}`), html: html(0) },
        cells: SERVICE_COLUMNS.map((c, at) => (cells[at + 1] === undefined ? DASH : linkify(html(at + 1), c.provider))),
        compare: i === 0 ? compare : [],
      };
    });
  };

  const bands: StackBand[] = [];
  let patterns = 0;
  const listed = new Set<string>();
  const bandIds = new Set<string>();
  for (const band of patternBands(structure)) {
    bandIds.add(band.id);
    const note = notes.bands[band.id];
    const groupAreas = [band, ...childAreas(structure, band.id)];
    const subdivided = groupAreas.length > 1;
    const groups: StackGroup[] = [];
    for (const g of groupAreas) {
      const members = pages.filter((p) => p.area === g.id);
      if (members.length === 0) continue;
      patterns += members.length;
      for (const m of members) {
        listed.add(m.slug);
        if (note !== undefined && notes.patterns[m.slug] !== undefined) {
          throw new Error(`${STACK} gives ${m.slug} a reason of its own, but its band "${band.id}" already says none of its patterns is for sale — drop the pattern's entry`);
        }
      }
      const forSale = members.filter((m) => (sources.get(m.slug) ?? []).some((s) => s.page.kind.id === CAPABILITIES)).map((m) => m.slug);
      if (note !== undefined && forSale.length > 0) {
        throw new Error(`the stack index calls band "${band.id}" unbuyable, but a capability implements ${forSale.join(', ')} — drop the band from ${STACK} or retype that relation`);
      }
      const groupRows = members.flatMap((m) => rowsFor(m, note !== undefined));
      groups.push({ ...(subdivided && g !== band ? { label: g.label } : {}), rows: groupRows });
    }
    bands.push({
      id: band.id,
      label: band.label,
      description: band.hub.description,
      ...(note === undefined ? {} : { unbuyable: note }),
      groups,
    });
  }
  const strays = [
    ...Object.keys(notes.bands).filter((b) => !bandIds.has(b)).map((b) => `band "${b}"`),
    ...Object.keys(notes.patterns).filter((p) => !listed.has(p)).map((p) => `pattern "${p}"`),
  ];
  if (strays.length > 0) throw new Error(`${STACK} names ${strays.join(', ')}, which the stack index does not hold`);
  return { bands, patterns, covered, sold, byNature, open: patterns - sold - byNature, rows: rowCount };
}

const PROTECTED = /<a\b[^>]*>[\s\S]*?<\/a>|<code\b[^>]*>[\s\S]*?<\/code>|<[^>]+>/gi;

export function linkerOf(products: Readonly<Record<string, Readonly<Record<string, string>>>>): Linkify {
  const matchers = new Map<string, RegExp | null>();
  const matcherFor = (provider: string): RegExp | null => {
    if (!matchers.has(provider)) {
      matchers.set(provider, productPattern(Object.keys(products[provider] ?? {})));
    }
    return matchers.get(provider) as RegExp | null;
  };
  return (html, provider) => {
    const re = matcherFor(provider);
    if (re === null || html === '') return html;
    const table = products[provider] as Readonly<Record<string, string>>;
    const link = (text: string): string =>
      text.replace(re, (name) => `<a class="kb-product" href="${table[name] as string}" target="_blank" rel="noopener noreferrer">${name}</a>`);
    let out = '';
    let last = 0;
    for (const m of html.matchAll(PROTECTED)) {
      out += link(html.slice(last, m.index)) + m[0];
      last = m.index + m[0].length;
    }
    return out + link(html.slice(last));
  };
}

export async function productLinker(root: string): Promise<Linkify> {
  const data = JSON.parse(await fs.promises.readFile(path.join(root, PRODUCTS), 'utf8')) as { products?: Record<string, Record<string, string>> };
  return linkerOf(data.products ?? {});
}

export function readStackNotes(root: string): StackNotes {
  const file = path.join(root, STACK);
  if (!fs.existsSync(file)) return NO_NOTES;
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<StackNotes>;
  return { bands: data.bands ?? {}, patterns: data.patterns ?? {} };
}

export async function stackData(root: string): Promise<StackData> {
  return buildStack(
    readJson<Structure>(root, STRUCTURE),
    readJson<{ relations: Relation[] }>(root, RELATIONS).relations,
    (source) => fs.readFileSync(path.join(root, source), 'utf8'),
    await productLinker(root),
    readStackNotes(root),
  );
}
