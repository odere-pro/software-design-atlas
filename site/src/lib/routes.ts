import structureFile from '../../../docs/data/site-structure.json';
import {
  areaChain,
  placedHubs,
  placedPages,
  type Structure,
} from '../../../tools/src/lib/site-routes';

const structure = structureFile as Structure;

export const NOT_FOUND = '/404.html';

export const MARKS = '/marks.html';

export const PROGRESS = '/progress.html';

export const TOOL_ROUTES: readonly string[] = [MARKS, PROGRESS, NOT_FOUND];

export function isTool(route: string | null): boolean {
  return route !== null && TOOL_ROUTES.includes(route);
}

export interface Crumb {
  href: string;
  label: string;
}

export function trailOf(area: string, route: string | null, from: Structure = structure): Crumb[] {
  if (!from.areas.some((a) => a.id === area) || isTool(route)) return [];
  const hubs = new Map(placedHubs(from).map((h) => [h.area, h.route]));
  return areaChain(from, area)
    .filter((a) => hubs.has(a.id))
    .map((a) => ({ href: hubs.get(a.id) as string, label: a.label }))
    .filter((c) => c.href !== route);
}

export interface TrailStep {
  href: string | null;
  label: string;
}

export function crumbsOf(
  area: string,
  route: string | null,
  title: string,
  from: Structure = structure,
): TrailStep[] {
  if (route === null || route === '/index.html' || route === NOT_FOUND) return [];
  return [
    { href: '/index.html', label: 'Home' },
    ...trailOf(area, route, from),
    { href: null, label: title },
  ];
}

export function upOf(
  area: string,
  route: string | null,
  from: Structure = structure,
): Crumb | null {
  if (route === null || route === '/index.html') return null;
  const trail = trailOf(area, route, from);
  return trail[trail.length - 1] ?? { href: '/index.html', label: 'Home' };
}

export function topAreaOf(area: string, from: Structure = structure): string | undefined {
  return from.areas.some((a) => a.id === area) ? areaChain(from, area)[0]?.id : undefined;
}

export function isHub(route: string | null, from: Structure = structure): boolean {
  return route !== null && placedHubs(from).some((h) => h.route === route);
}

export function areaOfRoute(route: string, from: Structure = structure): string | undefined {
  const hub = placedHubs(from).find((h) => h.route === route);
  return hub?.area ?? placedPages(from).find((p) => p.route === route)?.area;
}
