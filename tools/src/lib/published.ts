import fs from 'node:fs';
import path from 'node:path';

export const STRUCTURE = 'docs/data/site-structure.json';

export const TYPES_FILE = 'site/src/lib/types.ts';

export function tupleLiteral(text: string, name: string): string[] | null {
  const decl = new RegExp(String.raw`(?:export\s+)?const\s+${name}\s*(?::[^=]*)?=\s*\[`);
  const m = decl.exec(text);
  if (m === null) return null;
  const piece = /(\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)|'([^'\n]*)'|"([^"\n]*)"|(,)|(\])/y;
  piece.lastIndex = m.index + m[0].length;
  const out: string[] = [];
  let wantId = true;
  for (;;) {
    const t = piece.exec(text);
    if (t === null) return null;
    if (t[1] !== undefined) continue;
    if (t[5] !== undefined) return out;
    if (t[4] !== undefined) {
      if (wantId) return null;
      wantId = true;
    } else {
      if (!wantId) return null;
      out.push((t[2] ?? t[3]) as string);
      wantId = false;
    }
  }
}

export interface StructureHub {
  description: string;
  intro: string;
  tags: string[];
}

export const GENERATED = 'generated';

export interface StructurePage {
  slug: string;
  label: string;
  source: string;
  route?: string;
}

export interface StructureArea {
  id: string;
  label: string;
  nav?: 'link' | 'none';
  nestUnder?: string;
  generated?: string;
  hub: StructureHub;
  pages: StructurePage[];
}

export function structure(root: string): StructureArea[] {
  const raw = JSON.parse(fs.readFileSync(path.join(root, STRUCTURE), 'utf8')) as { areas?: unknown };
  if (!Array.isArray(raw.areas)) throw new Error('has no `areas` list');
  return raw.areas as StructureArea[];
}

export const areaRoute = (id: string): string => `/${id}/`;

export const pageRoute = (area: string, page: Pick<StructurePage, 'slug' | 'route'>): string =>
  page.route ?? `/${area}/${page.slug}/`;
