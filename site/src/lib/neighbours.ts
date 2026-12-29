import { to } from '../site';
import { hubs, pages, structure } from './library';
import { areaOfRoute } from './routes';

export interface Neighbours {
  readonly label: string;
  readonly items: { label: string; href: string; current?: boolean }[];
}

export function neighboursOf(route: string): Neighbours | null {
  const area = areaOfRoute(route, structure);
  const label = structure.areas.find(({ id }) => id === area)?.label;
  const hub = hubs.find((placed) => placed.area === area);
  if (label === undefined || hub === undefined) return null;
  const nested = structure.areas
    .filter(({ nestUnder }) => nestUnder === area)
    .flatMap((child) => {
      const placed = hubs.find((candidate) => candidate.area === child.id);
      return placed === undefined ? [] : [{ label: child.label, route: placed.route }];
    });
  const own = pages.filter((page) => page.area === area);
  return {
    label,
    items: [{ label: 'Overview', route: hub.route }, ...nested, ...own].map((item) => ({
      label: item.label,
      href: to(item.route),
      ...(item.route === route ? { current: true } : {}),
    })),
  };
}
