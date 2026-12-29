import fs from 'node:fs';
import path from 'node:path';

import { frontmatterMany, listOf, type FmValue } from './frontmatter.js';
import { kindOfArea, pageCategories, type Synonyms } from './search-score.js';
import type { SearchPage } from './site-search.js';
import { areaChain, fromPageTree, placedPages, type Structure } from './site-routes.js';
import { readStructure } from '../site/site-output.js';

export const TAGS_FILE = 'docs/data/tags.json';
export const SYNONYMS_FILE = 'docs/data/search-synonyms.json';

export function categoriesFor(structure: Structure, area: string, source: string): string[] {
  const chain = areaChain(structure, area);
  const folder = source.startsWith('docs/') ? (source.split('/')[1] as string) : (chain[0] as { id: string }).id;
  return pageCategories(
    chain.map((a) => a.label),
    folder,
  );
}

export function readTagLabels(root: string): Record<string, string> {
  const file = path.join(root, TAGS_FILE);
  if (!fs.existsSync(file)) return {};
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { terms?: { id?: string; label?: string }[] };
  const out: Record<string, string> = {};
  for (const t of data.terms ?? []) if (typeof t.id === 'string' && typeof t.label === 'string' && t.label !== '') out[t.id] = t.label;
  return out;
}

export class SynonymsError extends Error {}

export function readSynonymTable(root: string): Synonyms {
  const file = path.join(root, SYNONYMS_FILE);
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new SynonymsError(`${file}: the synonyms file is missing or unreadable (${(e as Error).message})`);
  }
  const data = JSON.parse(text) as { curated?: Synonyms; expansions?: Synonyms };
  return { ...(data.expansions ?? {}), ...(data.curated ?? {}) };
}

export interface PageMeta {
  readonly id: string;
  readonly kind: string;
  readonly band: string;
}

export interface SearchTree {
  readonly pages: SearchPage[];
  readonly tagLabels: Record<string, string>;
  readonly meta: ReadonlyMap<string, PageMeta>;
}

const str = (v: FmValue | undefined): string => (typeof v === 'string' ? v : '');
const list = (v: FmValue | undefined): string[] => [...(listOf(v) ?? [])];

export function searchTree(root: string): SearchTree {
  const structure = readStructure(root);
  const placed = placedPages(structure)
    .filter(fromPageTree)
    .filter((p) => fs.existsSync(path.join(root, p.source)));
  const fm = frontmatterMany(
    root,
    placed.map((p) => p.source),
    { lists: true },
  );
  const meta = new Map<string, PageMeta>();
  const pages = placed.map((p): SearchPage => {
    const f = fm.get(p.source) as Record<string, FmValue>;
    const chain = areaChain(structure, p.area);
    const top = (chain[0] as { id: string }).id;
    const folder = p.source.split('/')[1] as string;
    const kind = kindOfArea(folder);
    meta.set(p.route, { id: p.slug, kind, band: kind === 'pattern' ? ((chain[1] as { id: string } | undefined)?.id ?? p.area) : kind });
    return {
      route: p.route,
      title: str(f['title']),
      kind: top,
      description: str(f['description']),
      area: p.area,
      status: str(f['status']),
      tags: list(f['tags']),
      categories: categoriesFor(structure, p.area, p.source),
    };
  });
  return {
    pages,
    tagLabels: readTagLabels(root),
    meta,
  };
}
