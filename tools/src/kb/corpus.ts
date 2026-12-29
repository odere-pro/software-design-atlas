import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isObject } from '../lib/data-json.js';
import { frontmatterMany, listOf, type FmValue } from '../lib/frontmatter.js';
import { placeOf, type AreaRef } from '../lib/kb-place.js';
import { relationGroups, type RelationsFile, type Verbs } from '../lib/render-relations.js';
import { pageCategories } from '../lib/search-score.js';

import { DiskCache } from './disk-cache.js';
import { parsePage, proseLinks, type PageDoc } from './page.js';

export const REPO = path.resolve(fileURLToPath(import.meta.url), '../../../..');

export const DATA = {
  structure: 'docs/data/site-structure.json',
  model: 'docs/data/content-model.json',
  relations: 'docs/data/relations.json',
  paths: 'docs/data/learning-paths.json',
  tags: 'docs/data/tags.json',
} as const;

export const KIND_SEQ = ['pattern', 'hazard', 'theme', 'principle', 'design', 'capability', 'comparison'] as const;

export class KbError extends Error {}

export class KbUsageError extends KbError {}

export function editsBetween(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const swap = (row[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1);
      next.push(Math.min(swap, (row[j] as number) + 1, (next[j - 1] as number) + 1));
    }
    row = next;
  }
  return row[b.length] as number;
}

export const idOf = (words: string): string => words.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export interface Kind {
  readonly id: string;
  readonly folder: string;
  readonly blocks: readonly string[];
  readonly optional: readonly string[];
  readonly headings?: Readonly<Record<string, string>>;
}

export interface ContentModel {
  readonly kinds: readonly Kind[];
  readonly verbs: Verbs;
  readonly relOrder: readonly string[];
  readonly sketchLangs: readonly string[];
  readonly sketchOnly: Readonly<Record<string, { readonly kind: string; readonly area: string }>>;
  readonly groups: Readonly<Record<string, { readonly fact: string; readonly values: readonly string[] }>>;
}

export interface Profile {
  readonly id: string;
  readonly label: string;
  readonly stages: readonly string[];
}

export interface PathNote {
  readonly role: string;
  readonly tour: string;
  readonly fluency: string;
  readonly heading?: string;
}

export interface Paths {
  readonly profiles: readonly Profile[];
  readonly notes: Readonly<Record<string, Readonly<Record<string, PathNote>>>>;
}

export interface Page {
  readonly slug: string;
  readonly route: string;
  readonly path: string;
  readonly source: string;
  readonly area: string;
  readonly areaChain: readonly AreaRef[];
  readonly kind: string;
  readonly band: string;
  readonly group: string;
  readonly categories: readonly string[];
}

export interface Meta {
  readonly title: string;
  readonly essence: string;
  readonly area: string;
  readonly status: string;
  readonly owner: string;
  readonly aliases: readonly string[];
  readonly tags: readonly string[];
  readonly solves: readonly string[];
  readonly asks: readonly string[];
  readonly favourite: boolean;
}

export interface ThemeRef {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly href: string;
}

interface Area {
  readonly id: string;
  readonly label?: string;
  readonly nestUnder?: string;
  readonly pages: readonly { readonly slug: string; readonly source: string; readonly route: string }[];
}

export function readJsonFile(root: string, rel: string): Record<string, unknown> {
  const abs = path.join(root, rel);
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    throw new KbError(`cannot read ${rel}: ${(e as Error).message}`);
  }
  if (!isObject(parsed)) throw new KbError(`${rel} is not a JSON object`);
  return parsed;
}

export function readModel(root: string): ContentModel {
  const m = readJsonFile(root, DATA.model) as {
    kinds: Kind[];
    relations: { verbs: { id: string; label: string; inverse: string }[]; order: string[] };
    sketchLangs: { id: string; only?: { kind: string; area: string } }[];
    groups: Record<string, { fact: string; values: string[] }>;
  };
  const verbs: Record<string, { label: string; inverse: string; symmetric?: boolean }> = {};
  for (const v of m.relations.verbs) verbs[v.id] = { label: v.label, inverse: v.inverse, ...(v.inverse === v.id ? { symmetric: true } : {}) };
  return {
    kinds: m.kinds,
    verbs,
    relOrder: m.relations.order.map((id) => (verbs[id] as { label: string }).label),
    sketchLangs: m.sketchLangs.map((l) => l.id),
    sketchOnly: Object.fromEntries(m.sketchLangs.flatMap((l) => (l.only === undefined ? [] : [[l.id, l.only]]))),
    groups: m.groups,
  };
}

export function readPages(root: string, model: ContentModel): Page[] {
  const raw = readJsonFile(root, DATA.structure)['areas'];
  const areas = (Array.isArray(raw) ? raw : []) as Area[];
  const out: Page[] = [];
  for (const a of areas) {
    for (const p of a.pages ?? []) {
      const place = placeOf({ areas }, model.kinds, { area: a.id, source: p.source });
      if (place === null) continue;
      out.push({
        slug: p.slug,
        route: p.route,
        path: p.route.replace(/^\//, ''),
        source: p.source,
        ...place,
        categories: pageCategories(
          place.areaChain.map((c) => c.label),
          place.kind,
        ),
      });
    }
  }
  return out;
}

export interface OtherRow {
  readonly source: string;
  readonly route: string;
  readonly area: string;
}

export function readOtherRows(root: string, model: ContentModel): OtherRow[] {
  const raw = readJsonFile(root, DATA.structure)['areas'];
  const areas = (Array.isArray(raw) ? raw : []) as Area[];
  const folders = new Set(model.kinds.map((k) => k.folder));
  return areas.flatMap((a) =>
    (a.pages ?? []).filter((p) => !(p.source.startsWith('docs/') && folders.has(p.source.split('/')[1] as string))).map((p) => ({ source: p.source, route: p.route, area: a.id })),
  );
}

function asList(v: FmValue | undefined): string[] {
  const l = listOf(v);
  if (l !== null) return [...l];
  return typeof v === 'string' && v !== '' ? [v] : [];
}

export function metaOf(fm: Readonly<Record<string, FmValue>>): Meta {
  const s = (k: string): string => {
    const v = fm[k];
    return typeof v === 'string' ? v : '';
  };
  return {
    title: s('title'),
    essence: s('description'),
    area: s('area'),
    status: s('status'),
    owner: s('owner'),
    aliases: asList(fm['aliases']),
    tags: asList(fm['tags']),
    solves: asList(fm['solves']),
    asks: asList(fm['asks']),
    favourite: s('favourite') === 'true',
  };
}

export class Corpus {
  readonly root: string;
  #model?: ContentModel;
  #pages?: Page[];
  #bySlug?: Map<string, Page>;
  #fm?: Map<string, Readonly<Record<string, FmValue>>>;
  #meta?: Map<string, Meta>;
  #relations?: RelationsFile;
  #paths?: Paths;
  #themes?: Map<string, ThemeRef[]>;
  readonly #bodies = new Map<string, string>();
  readonly #cache = new Map<string, unknown>();
  #disk?: DiskCache;

  constructor(root: string) {
    this.root = root;
  }

  derived<T>(slug: string, facet: string, make: () => T): T {
    this.#disk ??= new DiskCache(this.root);
    return this.#disk.get(this.text(slug), facet, make);
  }

  saveDerived(): void {
    this.#disk?.save();
  }

  cached<T>(key: string, make: () => T): T {
    if (this.#cache.has(key)) return this.#cache.get(key) as T;
    const v = make();
    this.#cache.set(key, v);
    return v;
  }

  get model(): ContentModel {
    return (this.#model ??= readModel(this.root));
  }

  get pages(): readonly Page[] {
    return (this.#pages ??= readPages(this.root, this.model));
  }

  get listing(): readonly Page[] {
    const rank = (k: string): number => (KIND_SEQ as readonly string[]).indexOf(k);
    return [...this.pages].sort((a, b) => rank(a.kind) - rank(b.kind));
  }

  get otherRows(): readonly OtherRow[] {
    return this.cached('otherRows', () => readOtherRows(this.root, this.model));
  }

  page(slug: string): Page | undefined {
    this.#bySlug ??= new Map(this.pages.map((p) => [p.slug, p]));
    return this.#bySlug.get(slug);
  }

  near(slug: string): readonly string[] {
    const ids = this.pages.map((p) => p.slug);
    const typo = Math.min(2, Math.floor(slug.length / 4));
    const names = (k: string): string[] => [this.meta(k).title, ...this.meta(k).aliases].map(idOf);
    return [
      ...new Set([
        ...ids.filter((k) => k.includes(slug)),
        ...ids.filter((k) => Math.abs(k.length - slug.length) <= typo && editsBetween(k, slug) <= typo),
        ...ids.filter((k) => names(k).includes(slug)),
        ...ids.filter((k) => k.length >= 4 && `-${slug}-`.includes(`-${k}-`)),
      ]),
    ].slice(0, 5);
  }

  need(slug: string | undefined): Page {
    if (slug === undefined) throw new KbUsageError('unknown id: (none given)');
    const p = this.page(slug);
    if (p !== undefined) return p;
    const near = this.near(slug);
    throw new KbError(`unknown id: ${slug}${near.length > 0 ? `\ndid you mean: ${near.join(', ')}` : ''}`);
  }

  frontmatter(slug: string): Readonly<Record<string, FmValue>> {
    if (this.#fm === undefined) {
      const sources = this.pages.map((p) => p.source).filter((s) => fs.existsSync(path.join(this.root, s)));
      const fm = sources.length === 0 ? new Map<string, Record<string, FmValue>>() : frontmatterMany(this.root, sources, { lists: true });
      this.#fm = new Map(this.pages.map((p) => [p.slug, fm.get(p.source) ?? {}]));
    }
    return this.#fm.get(slug) ?? {};
  }

  meta(slug: string): Meta {
    this.#meta ??= new Map(this.pages.map((p) => [p.slug, metaOf(this.frontmatter(p.slug))]));
    return this.#meta.get(slug) ?? metaOf({});
  }

  text(slug: string): string {
    const cached = this.#bodies.get(slug);
    if (cached !== undefined) return cached;
    const p = this.need(slug);
    let t: string;
    try {
      t = fs.readFileSync(path.join(this.root, p.source), 'utf8');
    } catch {
      throw new KbError(`${slug}: cannot read ${p.source}`);
    }
    this.#bodies.set(slug, t);
    return t;
  }

  doc(slug: string): PageDoc {
    return this.cached(`doc:${slug}`, () => parsePage(this.text(slug)));
  }

  digest(slug: string): string {
    const p = this.need(slug);
    try {
      return createHash('sha256').update(fs.readFileSync(path.join(this.root, p.source))).digest('hex');
    } catch {
      throw new KbError(`${slug}: cannot read ${p.source}`);
    }
  }

  linkTarget(fromSource: string, url: string): Page | undefined {
    const bare = (url.split('#')[0] as string).split('?')[0] as string;
    if (/^[a-z]+:|^\/\//i.test(bare)) return undefined;
    if (bare.startsWith('/')) return this.byRoute(bare);
    if (!bare.endsWith('.md')) return undefined;
    const source = path.posix.normalize(path.posix.join(path.posix.dirname(fromSource), bare));
    return this.pages.find((p) => p.source === source);
  }

  mentions(slug: string): string[] {
    return this.cached(`mentions:${slug}`, () => {
      const page = this.need(slug);
      const declared = new Set<string>([
        ...relationGroups(slug, this.relations, this.model.verbs, this.model.relOrder).flatMap((g) => g.sides.map((s) => s.to)),
        ...this.themesOf(slug).map((t) => t.id),
        ...this.membersOf(slug).map((m) => m.id),
      ]);
      const out: string[] = [];
      for (const url of this.derived(slug, 'links', () => proseLinks(this.doc(slug)))) {
        if (!url.split('#')[0]?.endsWith('.md')) continue;
        const t = this.linkTarget(page.source, url)?.slug;
        if (t === undefined || t === slug || declared.has(t) || out.includes(t)) continue;
        out.push(t);
      }
      return out;
    });
  }

  get relations(): RelationsFile {
    return (this.#relations ??= readJsonFile(this.root, DATA.relations) as unknown as RelationsFile);
  }

  get paths(): Paths {
    return (this.#paths ??= readJsonFile(this.root, DATA.paths) as unknown as Paths);
  }

  byRoute(route: string): Page | undefined {
    return this.pages.find((p) => p.route === route);
  }

  themesOf(slug: string): readonly ThemeRef[] {
    if (this.#themes === undefined) {
      this.#themes = new Map();
      for (const prof of this.paths.profiles) {
        const theme = this.page(prof.id);
        if (theme === undefined) continue;
        for (const route of prof.stages) {
          const member = this.byRoute(route);
          if (member === undefined) continue;
          const list = this.#themes.get(member.slug) ?? [];
          list.push({ id: prof.id, name: this.meta(prof.id).title, role: this.paths.notes[route]?.[prof.id]?.role ?? '', href: theme.path });
          this.#themes.set(member.slug, list);
        }
      }
    }
    return this.#themes.get(slug) ?? [];
  }

  membersOf(slug: string): { readonly id: string; readonly role: string }[] {
    const prof = this.paths.profiles.find((p) => p.id === slug);
    if (prof === undefined) return [];
    return prof.stages.map((route) => ({
      id: this.byRoute(route)?.slug ?? route,
      role: this.paths.notes[route]?.[slug]?.role ?? '',
    }));
  }
}

export function rootFrom(env: NodeJS.ProcessEnv): string {
  const r = env['KB_ROOT'];
  return r !== undefined && r !== '' ? path.resolve(r) : REPO;
}
