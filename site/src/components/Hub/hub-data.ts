import tagFile from '../../../../docs/data/tags.json';
import type { StructureArea } from '../../../../tools/src/lib/site-routes';
import { corpus, hubs, pages, structure } from '../../lib/library';
import { groupByTopic, type Entry, type Group } from './hub-groups';

export interface ChildArea {
  readonly label: string;
  readonly route: string;
  readonly description: string;
  readonly slugs: readonly string[];
}

export interface Hub {
  readonly area: StructureArea;
  readonly children: readonly ChildArea[];
  readonly groups: readonly Group[];
}

const topics = new Map<string, string>(
  tagFile.terms.flatMap((term) =>
    term.facet === 'topic' ? [[term.id, 'label' in term ? String(term.label) : term.id]] : [],
  ),
);

export function slugsUnder(id: string): string[] {
  return [
    ...pages.filter((page) => page.area === id).map((page) => page.slug),
    ...structure.areas
      .filter((area) => area.nestUnder === id)
      .flatMap((area) => slugsUnder(area.id)),
  ];
}

function entryOf(slug: string, route: string): Entry {
  const meta = corpus.meta(slug);
  const topic = meta.tags.map((tag) => topics.get(tag)).find((label) => label !== undefined);
  return {
    id: slug,
    route,
    title: meta.title,
    description: meta.essence,
    status: meta.status,
    ...(topic === undefined ? {} : { topic }),
  };
}

export function hubData(id: string): Hub {
  const area = structure.areas.find((candidate) => candidate.id === id);
  if (area === undefined) throw new Error(`no area ${id} in the structure file`);
  const children = structure.areas
    .filter((child) => child.nestUnder === id)
    .flatMap((child) => {
      const slugs = slugsUnder(child.id);
      const route = hubs.find((hub) => hub.area === child.id)?.route;
      return route === undefined || slugs.length === 0
        ? []
        : [{ label: child.label, route, description: child.hub.description, slugs }];
    });
  const own = pages.filter((page) => page.area === id);
  return {
    area,
    children,
    groups: groupByTopic(own.map(({ slug, route }) => entryOf(slug, route))),
  };
}

export const hubIds = (): string[] =>
  hubs
    .map((hub) => hub.area)
    .filter((id) => {
      const area = structure.areas.find((candidate) => candidate.id === id);
      return area?.generated === undefined && slugsUnder(id).length > 0 && id !== 'reference';
    });
