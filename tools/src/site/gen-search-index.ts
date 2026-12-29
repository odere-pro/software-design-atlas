import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { frontmatterMany } from '../lib/frontmatter.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { categoriesFor, readTagLabels } from '../lib/search-tree.js';
import type { SearchPage, SearchPayload, SearchTerm } from '../lib/site-search.js';
import { areaChain, isHubRoute, placedPages, type Structure } from '../lib/site-routes.js';
import { loadCards } from '../lib/site-prerequisites.js';
import { readStructure } from './site-output.js';

export const GLOSSARY = 'docs/data/glossary.json';

export const SEARCH_INDEX = 'search-index.json';

interface ManifestPage {
  route: string;
  title: string;
  description: string;
  area: string;
  status?: string;
  tags: string[];
}

export function termsFrom(json: string): SearchTerm[] {
  const parsed = JSON.parse(json) as { terms?: { id?: string; term?: string; definition?: string; aliases?: string[] }[] };
  return (parsed.terms ?? [])
    .filter((t) => t.id && t.term && t.definition)
    .map((t) => ({
      id: t.id as string,
      term: t.term as string,
      definition: t.definition as string,
      aliases: Array.isArray(t.aliases) ? t.aliases : [],
    }));
}

export function kindOf(structure: Structure, area: string): string | null {
  try {
    return (areaChain(structure, area)[0] as { id: string }).id;
  } catch {
    return null;
  }
}

export const render = (pages: SearchPage[], terms: SearchTerm[], tagLabels: Record<string, string> = {}): string =>
  `${JSON.stringify({ pages, terms, tagLabels } satisfies SearchPayload)}\n`;

export const spec: GateSpec = {
  name: 'gen-search-index',
  usage: 'usage: gen-search-index [--dist <dir>] [--quiet]',
  flags: ['--quiet'],
  options: ['--dist'],
  run(ctx: GateContext): string {
    const dist = path.resolve(ctx.root, ctx.options.get('--dist') ?? path.join('site', 'dist'));
    const shown = path.relative(ctx.root, dist) || '.';
    const manifestFile = path.join(dist, 'index.json');
    if (!existsSync(manifestFile)) {
      throw new UsageError(
        `${shown}/index.json is missing — tools/src/site/site-publish.ts writes it after the build. Build the site: make site-build`,
      );
    }
    const entries = (JSON.parse(readFileSync(manifestFile, 'utf8')) as { pages?: ManifestPage[] }).pages ?? [];
    if (entries.length === 0) {
      ctx.fail(`${shown}/index.json`, 'lists no pages');
      return '';
    }

    const structure = readStructure(ctx.root);
    const cards = loadCards(ctx.root);
    const sources = new Map<string, string>(structure.areas.every((a) => Array.isArray(a.pages)) ? placedPages(structure).map((p) => [p.route, p.source]) : []);
    const readable = [...new Set(sources.values())].filter((s) => s !== '' && existsSync(path.join(ctx.root, s)));
    const facts = readable.length === 0 ? new Map<string, Record<string, string>>() : frontmatterMany(ctx.root, readable);
    const pages: SearchPage[] = [];
    for (const entry of entries) {
      if (isHubRoute(structure, entry.route)) continue;
      const file = path.join(dist, entry.route);
      if (!existsSync(file)) {
        ctx.fail(`${shown}/index.json`, `lists ${entry.route}, and no such page was built`);
        continue;
      }
      if (entry.status === undefined || entry.status === '') {
        ctx.fail(`${shown}/index.json`, `${entry.route} has no status — the manifest copies it from the page's kb:status meta; rebuild the site: make site-build`);
        continue;
      }
      const kind = kindOf(structure, entry.area);
      if (kind === null) {
        ctx.fail(`${shown}/index.json`, `${entry.route} is filed under area '${entry.area}', which docs/data/site-structure.json does not hold`);
        continue;
      }
      const card = cards.get(entry.route);
      const categories = categoriesFor(structure, entry.area, sources.get(entry.route) ?? '');
      pages.push({
        route: entry.route,
        title: entry.title,
        kind,
        description: entry.description,
        area: entry.area,
        status: entry.status,
        tags: entry.tags,
        categories,
        ...(card === undefined ? {} : { requires: card.requires.map((l) => l.route), related: card.related.map((l) => l.route) }),
        ...(facts.get(sources.get(entry.route) ?? '')?.['favourite'] === 'true' ? { favourite: true as const } : {}),
      });
    }

    let terms: SearchTerm[] = [];
    const glossary = path.join(ctx.root, GLOSSARY);
    if (!existsSync(glossary)) {
      ctx.fail(GLOSSARY, 'is missing — the search box defines its terms from it; restore the file from git');
    } else {
      try {
        terms = termsFrom(readFileSync(glossary, 'utf8'));
      } catch (err) {
        ctx.fail(GLOSSARY, `is not valid JSON: ${(err as Error).message}`);
      }
    }
    if (ctx.findings > 0) return '';

    const out = path.join(dist, SEARCH_INDEX);
    writeFileSync(out, render(pages, terms, readTagLabels(ctx.root)));
    const bytes = statSync(out).size;
    if (ctx.flags.has('--quiet')) return '';
    return `[gen-search-index] ${pages.length} pages, ${terms.length} terms, ${bytes} bytes`;
  },
};

main(spec, import.meta.url);
