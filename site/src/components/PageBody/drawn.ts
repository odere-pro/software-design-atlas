import path from 'node:path';

import { recordAt, repo, resolverFor } from '../../lib/library';
import { DiagramCache } from './diagrams';
import { pageBody, type PageBody } from './page-body';

export const diagrams = new DiagramCache(path.join(repo, 'site/.astro/diagrams'));

const CLICK = /^(\s*click\s+\S+\s+(?:href\s+)?")([^"]+)(")/gm;

const bodies = new Map<string, PageBody>();

export function bodyOf(id: string): PageBody {
  const held = bodies.get(id);
  if (held !== undefined) return held;
  const resolve = resolverFor(id);
  const body = pageBody(recordAt(id));
  const made = {
    text: body.text,
    fences: body.fences.map((fence) =>
      fence.lang === 'mermaid'
        ? {
            ...fence,
            code: fence.code.replace(
              CLICK,
              (_, before: string, href: string, after: string) =>
                `${before}${resolve(href)}${after}`,
            ),
          }
        : fence,
    ),
  };
  bodies.set(id, made);
  return made;
}

const codesOf = (body: PageBody): string[] =>
  body.fences.filter((fence) => fence.lang === 'mermaid').map((fence) => fence.code);

export const drawPages = (ids: readonly string[]): Promise<void> =>
  diagrams.draw(ids.flatMap((id) => codesOf(bodyOf(id))));

export const stylesOf = (id: string): string[] => [
  ...new Set(codesOf(bodyOf(id)).map((code) => diagrams.get(code).style)),
];
