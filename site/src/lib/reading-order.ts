import { pages } from './library';
import { upOf } from './routes';

export interface Step {
  readonly word: string;
  readonly rel: 'prev' | 'next' | 'up';
  readonly route: string;
  readonly label: string;
}

export function readingOrder(route: string): Step[] {
  const at = pages.findIndex((page) => page.route === route);
  const page = pages[at];
  if (page === undefined) return [];
  const sameArea = (other: (typeof pages)[number] | undefined): boolean =>
    other !== undefined && other.area === page.area;
  const previous = pages[at - 1];
  const next = pages[at + 1];
  const up = upOf(page.area, route);
  return [
    ...(next !== undefined && sameArea(next)
      ? [{ word: 'Next', rel: 'next' as const, route: next.route, label: next.label }]
      : []),
    ...(previous !== undefined && sameArea(previous)
      ? [{ word: 'Previous', rel: 'prev' as const, route: previous.route, label: previous.label }]
      : []),
    ...(up === null ? [] : [{ word: 'Up', rel: 'up' as const, route: up.href, label: up.label }]),
  ];
}
