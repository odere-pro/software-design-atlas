import { navOf, placedPages, type Structure } from '../../../tools/src/lib/site-routes';
import { topAreaOf } from './routes';

const NOUNS: Readonly<Record<string, readonly [singular: string, plural: string]>> = {
  patterns: ['pattern', 'patterns'],
  hazards: ['hazard', 'hazards'],
  designs: ['case study', 'case studies'],
  themes: ['theme', 'themes'],
  principles: ['principle', 'principles'],
  capabilities: ['capability', 'capabilities'],
  comparisons: ['comparison', 'comparisons'],
};

export function countOf(area: string, n: number): string {
  const [one, many] = NOUNS[area] ?? ['page', 'pages'];
  return `${String(n)} ${n === 1 ? one : many}`;
}

export function countLine(structure: Structure, area: string): string | null {
  const top = structure.areas.find((a) => a.id === area);
  if (top === undefined || navOf(top) === 'link') return null;
  const n = placedPages(structure).filter((p) => topAreaOf(p.area, structure) === area).length;
  return n === 0 ? null : countOf(area, n);
}
