import { Corpus } from '../../../tools/src/kb/corpus';
import { recordOf, type PageRecord } from '../../../tools/src/kb/record';
import { linkPage, navOf, placedHubs, placedPages } from '../../../tools/src/lib/site-routes';
import { linkResolver } from '../../../tools/src/rag/rag';
import { PUBLIC_ROOT, readStructure } from '../../../tools/src/site/site-output';
import { base } from '../site';
import { repoRoot } from './repo-root';

export const repo = repoRoot();

export const corpus = new Corpus(repo);

export const structure = readStructure(repo);

export const hubs = placedHubs(structure);

export const pages = placedPages(structure);

export const recordAt = (id: string): PageRecord => recordOf(corpus, id);

export function resolverFor(id: string): (address: string) => string {
  const resolve = linkResolver(corpus, corpus.need(id));
  return (address) => {
    const { url } = resolve(address);
    return url.startsWith(PUBLIC_ROOT) ? `${base}${url.slice(PUBLIC_ROOT.length)}` : url;
  };
}

export interface TopArea {
  readonly id: string;
  readonly label: string;
  readonly route: string;
  readonly description: string;
}

export const topAreas: readonly TopArea[] = structure.areas
  .filter((area) => area.nestUnder === undefined && navOf(area) !== 'none')
  .map((area) => ({
    id: area.id,
    label: area.label,
    route:
      (navOf(area) === 'link'
        ? linkPage(structure, area.id)?.route
        : hubs.find((hub) => hub.area === area.id)?.route) ?? '',
    description: area.hub.description,
  }));
