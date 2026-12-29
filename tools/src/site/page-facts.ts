import { readdirSync } from 'node:fs';
import path from 'node:path';

import {
  attrValue,
  elements,
  jsonLdBlocks,
  knowledgeRegion,
  metaContent,
  metaContents,
  parseAttrs,
  REGION,
  regions,
  stripTags,
  type Span,
} from '../lib/built-page.js';
import { isFolderStub } from '../lib/site-routes.js';

export const REQUIRED_META = ['kb:area', 'kb:owner'] as const;

export const PLACE_FACTS = [
  { key: 'kind', meta: 'kb:kind' },
  { key: 'band', meta: 'kb:band' },
  { key: 'group', meta: 'kb:group' },
] as const;

export type PagePlace = Readonly<Record<(typeof PLACE_FACTS)[number]['key'], string>>;

export interface Heading {
  readonly depth: number;
  readonly id: string;
  readonly text: string;
}

export interface PageFactsRead {
  readonly route: string;
  readonly title: string;
  readonly description: string;
  readonly area: string;
  readonly owner: string;
  readonly status: string;
  readonly tags: string[];
  readonly aliases: string[];
  readonly solves: string[];
  readonly place: PagePlace | null;
  readonly modified: string | null;
  readonly noindex: boolean;
  readonly headings: Heading[];
}

type Report = (what: string) => void;

const KIT_ID = /^ui-/;

const HEAD = 'site/src/layouts/Page.astro';

export function builtPages(dist: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith('.html') && !isFolderStub(path.relative(dist, file))) out.push(file);
    }
  };
  walk(dist);
  return out.sort();
}

export const routeOf = (dist: string, file: string): string => `/${path.relative(dist, file).split(path.sep).join('/')}`;

export function mainRegion(html: string): [number, number] | null {
  const main = elements(html, (name) => name === 'main')[0];
  return main?.closed === true ? [main.innerStart, main.innerEnd] : null;
}

export function pageRegion(html: string): [number, number] | null {
  return regions(html).length === 0 ? mainRegion(html) : knowledgeRegion(html);
}

const sectionId = (html: string, at: number): string => {
  const open = /<section\b((?:"[^"]*"|'[^']*'|[^>"'])*)>\s*$/.exec(html.slice(Math.max(0, at - 400), at));
  return open === null ? '' : (attrValue(parseAttrs(open[1] as string), 'id') ?? '');
};

export function headings(html: string, region: [number, number] | null): Heading[] {
  if (region === null) return [];
  const body = html.slice(region[0], region[1]);
  const out: Heading[] = [];
  for (const span of elements(body, (name) => /^h[2-4]$/.test(name))) {
    const tag = body.slice(span.start, span.innerStart);
    const text = stripTags(body.slice(span.innerStart, span.innerEnd));
    if (text === '') continue;
    const own = attrValue(parseAttrs(tag.slice(3, -1)), 'id');
    const id = own ?? sectionId(body, span.start);
    if (!KIT_ID.test(id)) out.push({ depth: Number(tag[2]), id, text });
  }
  return out;
}

function placeOf(html: string, report: Report): PagePlace | null {
  const stated = PLACE_FACTS.map((fact) => metaContent(html, fact.meta) || null);
  const absent = PLACE_FACTS.filter((_, i) => stated[i] === null);
  if (absent.length === 0) return { kind: stated[0] as string, band: stated[1] as string, group: stated[2] as string };
  if (absent.length < PLACE_FACTS.length) {
    report(
      `the head states part of a place, without ${absent.map((f) => f.meta).join(', ')}. A page of the knowledge base states ` +
        `${PLACE_FACTS.map((f) => f.meta).join(', ')} together and any other page none. ${HEAD} writes them`,
    );
  }
  return null;
}

function regionProblem(html: string, place: PagePlace | null): string | null {
  const found = regions(html);
  if (found.length > 1) return `${String(found.length)} elements carry ${REGION}. A page has one knowledge region`;
  if (found.length === 1) return (found[0] as Span).closed ? null : `the knowledge region (${REGION}) does not close`;
  return place === null ? null : `no element carries ${REGION}. site/src/components/PageBody writes it on the body of the page`;
}

function structuredData(html: string, report: Report): { title: string; modified: string | null } {
  const blocks = jsonLdBlocks(html);
  if (blocks.length > 1) report(`${String(blocks.length)} JSON-LD blocks. A page carries one`);
  if (blocks.length !== 1) return { title: '', modified: null };
  try {
    const data = JSON.parse(blocks[0] as string) as { headline?: unknown; dateModified?: unknown };
    return {
      title: typeof data.headline === 'string' ? data.headline : '',
      modified: typeof data.dateModified === 'string' ? data.dateModified : null,
    };
  } catch {
    report('the JSON-LD block is not valid JSON');
    return { title: '', modified: null };
  }
}

const elementTitle = (html: string): string => {
  const title = elements(html, (name) => name === 'title')[0];
  return title === undefined ? '' : stripTags(html.slice(title.innerStart, title.innerEnd));
};

export function readPageFacts(route: string, html: string, report: Report): PageFactsRead | null {
  let clean = true;
  const problem: Report = (what) => {
    clean = false;
    report(what);
  };
  const place = placeOf(html, problem);
  const region = regionProblem(html, place);
  if (region !== null) problem(region);
  const missing = REQUIRED_META.filter((name) => !metaContent(html, name));
  if (missing.length > 0) problem(`has no ${missing.join(', ')} in its head. ${HEAD} writes them from the facts of the page`);
  const data = structuredData(html, problem);
  if (!clean) return null;
  return {
    route,
    title: data.title === '' ? elementTitle(html) : data.title,
    description: metaContent(html, 'description') ?? '',
    area: metaContent(html, 'kb:area') as string,
    owner: metaContent(html, 'kb:owner') as string,
    status: metaContent(html, 'kb:status') || 'stable',
    tags: (metaContent(html, 'kb:tags') ?? '')
      .split(',')
      .map((tag) => tag.trim())
      .filter((tag) => tag !== ''),
    aliases: metaContents(html, 'kb:alias'),
    solves: metaContents(html, 'kb:solves'),
    place,
    modified: data.modified,
    noindex: /\bnoindex\b/i.test(metaContent(html, 'robots') ?? ''),
    headings: headings(html, pageRegion(html)),
  };
}
