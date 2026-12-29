import fs from 'node:fs';
import path from 'node:path';

import { FILE_STAMP } from './generated.js';
import { MARKER_PATTERN } from './kb-attrs.js';
import { linkTargets, resolveTarget } from './links.js';
import { areaChain, fromPageTree, placedPages, type Structure } from './site-routes.js';

export const LIST_BLOCKS: readonly string[] = ['siblings'];

export interface MentionPage {
  readonly slug: string;
  readonly route: string;
  readonly source: string;
  readonly title: string;
  readonly kind: string;
  readonly kindLabel: string;
}

export type Mentions = ReadonlyMap<string, readonly MentionPage[]>;

export function bodyOf(text: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return m === null ? text : text.slice(m[0].length);
}

export function renderedFromData(body: string): boolean {
  return body.split('\n').some((line) => FILE_STAMP.test(line) && / from docs\/data\/\S+\. Do not edit/.test(line));
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

const CODE_SPAN = /(`+)(?!`)[^]*?[^`]\1(?!`)|(`+)(?!`)\2(?!`)/g;

const BLOCK_FACT = /^<!--meta\b[^>]*\bblock=([a-z]+(?:-[a-z]+)*)/;

export function proseTargets(body: string): string[] {
  const out: string[] = [];
  let marked: string | null = null;
  let block: string | null = null;
  let fence: string | null = null;
  for (const line of body.split('\n')) {
    const f = FENCE.exec(line);
    if (fence !== null) {
      if (f !== null && (f[1] as string)[0] === fence[0] && (f[1] as string).length >= fence.length && line.trim() === f[0].trim()) fence = null;
      continue;
    }
    if (f !== null) {
      fence = f[1] as string;
      continue;
    }
    const m = MARKER_PATTERN.exec(line.trim());
    if (m !== null) {
      if (m[2] === 'start' && marked === null) marked = m[1] as string;
      else if (m[2] === 'end' && marked === m[1]) marked = null;
      continue;
    }
    if (/^#{1,2} /.test(line)) block = null;
    const fact = BLOCK_FACT.exec(line.trim());
    if (fact !== null) block = fact[1] as string;
    if (marked !== null || (block !== null && LIST_BLOCKS.includes(block))) continue;
    out.push(...linkTargets(line.replace(CODE_SPAN, '')));
  }
  return out;
}

export function mentionsIndex(
  pages: readonly MentionPage[],
  bodyFor: (page: MentionPage) => string,
  declared: (a: string, b: string) => boolean,
): Map<string, MentionPage[]> {
  const bySource = new Map(pages.map((p) => [p.source, p]));
  const out = new Map<string, MentionPage[]>();
  for (const from of pages) {
    const seen = new Set<string>();
    for (const target of proseTargets(bodyFor(from))) {
      const resolved = resolveTarget(from.source, target);
      const to = resolved === null ? undefined : bySource.get(resolved);
      if (to === undefined || to.slug === from.slug || seen.has(to.slug) || declared(from.slug, to.slug)) continue;
      seen.add(to.slug);
      out.set(to.route, [...(out.get(to.route) ?? []), from]);
    }
  }
  const byTitle = (a: MentionPage, b: MentionPage): number => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0);
  for (const list of out.values()) list.sort(byTitle);
  return out;
}

export function declaredPairs(
  relations: readonly { a: string; b: string }[],
  tours: readonly { id: string; stages: readonly string[] }[],
  slugOfRoute: ReadonlyMap<string, string>,
): (a: string, b: string) => boolean {
  const pairs = new Set<string>();
  const add = (x: string, y: string): void => {
    pairs.add(`${x}\u0000${y}`);
    pairs.add(`${y}\u0000${x}`);
  };
  for (const r of relations) add(r.a, r.b);
  for (const t of tours) {
    for (const stage of t.stages) {
      const slug = slugOfRoute.get(stage);
      if (slug !== undefined) add(t.id, slug);
    }
  }
  return (a, b) => pairs.has(`${a}\u0000${b}`);
}

export function mentionPages(structure: Structure): MentionPage[] {
  return placedPages(structure)
    .filter(fromPageTree)
    .map((p) => {
      const top = areaChain(structure, p.area)[0] as { id: string; label: string };
      return { slug: p.slug, route: p.route, source: p.source, title: p.label, kind: top.id, kindLabel: top.label };
    });
}

const cache = new Map<string, Map<string, MentionPage[]>>();

export function loadMentions(root: string): Map<string, MentionPage[]> {
  const hit = cache.get(root);
  if (hit !== undefined) return hit;
  const json = <T>(rel: string): T => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')) as T;
  const optional = <T>(rel: string, none: T): T => (fs.existsSync(path.join(root, rel)) ? json<T>(rel) : none);
  const structure = json<Structure>('docs/data/site-structure.json');
  const relations = optional<{ relations: { a: string; b: string }[] }>('docs/data/relations.json', { relations: [] }).relations;
  const tours = optional<{ profiles: { id: string; stages: string[] }[] }>('docs/data/learning-paths.json', { profiles: [] }).profiles;
  const pages = mentionPages(structure);
  const declared = declaredPairs(relations, tours, new Map(pages.map((p) => [p.route, p.slug])));
  const index = mentionsIndex(
    pages,
    (p) => {
      const body = bodyOf(fs.readFileSync(path.join(root, p.source), 'utf8'));
      return renderedFromData(body) ? '' : body;
    },
    declared,
  );
  cache.set(root, index);
  return index;
}
