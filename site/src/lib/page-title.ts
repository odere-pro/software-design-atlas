import structureFile from '../../../docs/data/site-structure.json';
import { kindOfArea } from '../../../tools/src/lib/search-score';
import { fromPageTree, placedPages, type Structure } from '../../../tools/src/lib/site-routes';

import { SITE_NAME } from '../../../tools/src/site/site-output';
import { areaOfRoute, isHub, topAreaOf } from './routes';

const structure = structureFile as Structure;

export const MAX_TITLE = 60;

export const HOME_TAGLINE = 'design patterns and system design';

export const KIND_NOUN: Readonly<Record<string, string>> = {
  pattern: 'pattern',
  design: 'system design',
  hazard: 'anti-pattern',
  principle: 'principle',
  comparison: 'compared',
  capability: 'on AWS, Azure and Google Cloud',
};

export const PATTERN_HUB_NOUN = 'patterns';

export function nounOf(route: string | null, from: Structure = structure): string {
  if (route === null) return '';
  if (isHub(route, from)) {
    const area = areaOfRoute(route, from);
    return area !== undefined && topAreaOf(area, from) === 'patterns' ? PATTERN_HUB_NOUN : '';
  }
  const page = placedPages(from).find((p) => p.route === route && fromPageTree(p));
  const folder = page === undefined ? undefined : /^docs\/([^/]+)\//.exec(page.source)?.[1];
  return folder === undefined ? '' : (KIND_NOUN[kindOfArea(folder)] ?? '');
}

export function titleFor(route: string | null, title: string, from: Structure = structure): string {
  if (route === '/index.html') return `${title}: ${HOME_TAGLINE}`;
  const noun = nounOf(route, from);
  const named =
    noun === '' || title.toLowerCase().includes(noun.toLowerCase()) ? title : `${title} ${noun}`;
  const whole = `${named} · ${SITE_NAME}`;
  return named === title || whole.length <= MAX_TITLE ? whole : named;
}
