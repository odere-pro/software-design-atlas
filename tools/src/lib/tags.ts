import fs from 'node:fs';
import path from 'node:path';

export const TAG_LIST = 'docs/data/tags.json';

export const FACETS = ['topic', 'skill', 'language'] as const;
export type Facet = (typeof FACETS)[number];

export const CLASSES = ['page', 'exercise'] as const;
export type PageClass = (typeof CLASSES)[number];

export const COUNTS: Readonly<Record<PageClass, { readonly min: number; readonly max: number }>> = {
  page: { min: 2, max: 5 },
  exercise: { min: 3, max: 5 },
};

export const EXERCISES = 'docs/exercises/';

export interface Term {
  id?: unknown;
  facet?: unknown;
  label?: unknown;
  definition?: unknown;
  applies?: unknown;
  owner?: unknown;
}

export interface TagList {
  facets?: unknown;
  terms?: unknown;
}

export function parseTagList(text: string): TagList | null {
  try {
    const data = JSON.parse(text) as unknown;
    return data !== null && typeof data === 'object' && !Array.isArray(data) ? (data as TagList) : null;
  } catch {
    return null;
  }
}

export function loadTagList(root: string): TagList {
  const abs = path.join(root, TAG_LIST);
  if (!fs.existsSync(abs)) throw new Error(`${TAG_LIST}: missing`);
  const data = parseTagList(fs.readFileSync(abs, 'utf8'));
  if (data === null) throw new Error(`${TAG_LIST}: is not a JSON object`);
  return data;
}

export function termsOf(data: TagList): Term[] {
  return Array.isArray(data.terms) ? (data.terms as Term[]) : [];
}

export function facetById(data: TagList): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of termsOf(data)) {
    if (typeof t.id === 'string' && typeof t.facet === 'string') m.set(t.id, t.facet);
  }
  return m;
}

export function labelById(data: TagList): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of termsOf(data)) {
    if (typeof t.id !== 'string') continue;
    m.set(t.id, typeof t.label === 'string' && t.label !== '' ? t.label : t.id);
  }
  return m;
}

export function facetRank(facet: string | undefined): number {
  const i = (FACETS as readonly string[]).indexOf(facet ?? '');
  return i < 0 ? FACETS.length : i;
}

export function topicOf(tags: readonly string[], facet: ReadonlyMap<string, string>): string | undefined {
  return tags.find((t) => facet.get(t) === 'topic');
}
