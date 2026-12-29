import fs from 'node:fs';
import path from 'node:path';

import { placedPages, type Structure } from '../../../tools/src/lib/site-routes';
import { repoRoot, STRUCTURE_FILE } from './repo-root';

export interface Profile {
  id: string;
  label: string;
  stages: readonly string[];
}

export interface Tour {
  id: string;
  label: string;
  route: string;
  slugs: string[];
}

const THEME_FOLDER = '/themes/';

export function slugOfRoute(route: string): string {
  return (route.split('/').pop() as string).replace(/\.html$/, '');
}

export function toursOf(profiles: readonly Profile[], structure: Structure): Tour[] {
  const themes = new Map(
    placedPages(structure)
      .filter((p) => p.route.startsWith(THEME_FOLDER))
      .map((p) => [slugOfRoute(p.route), p.route]),
  );
  const out: Tour[] = [];
  for (const p of profiles) {
    const route = themes.get(p.id);
    if (route === undefined) continue;
    out.push({
      id: p.id,
      label: p.label,
      route,
      slugs: [...new Set(p.stages.map(slugOfRoute))],
    });
  }
  return out;
}

export function tourAt(tours: readonly Tour[], route: string | null): Tour | undefined {
  return route === null ? undefined : tours.find((t) => t.route === route);
}

export const LEARNING_PATHS = 'docs/data/learning-paths.json';

export function readTours(root: string = repoRoot()): Tour[] {
  const file = path.join(root, LEARNING_PATHS);
  if (!fs.existsSync(file)) return [];
  const { profiles } = JSON.parse(fs.readFileSync(file, 'utf8')) as { profiles: Profile[] };
  const structure = JSON.parse(
    fs.readFileSync(path.join(root, STRUCTURE_FILE), 'utf8'),
  ) as Structure;
  return toursOf(profiles, structure);
}
