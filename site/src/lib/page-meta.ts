import {
  AUTHOR_URL,
  CONTENT_LICENSE,
  SITE_NAME,
  SITE_OWNER,
  SOCIAL_IMAGE,
} from '../../../tools/src/site/site-output';
import { absolute } from '../site';
import type { TrailStep } from './routes';
import type { Status } from './site-types';

export interface PagePlace {
  readonly kind: string;
  readonly band: string;
  readonly group: string;
}

export interface PageFacts {
  readonly route: string;
  readonly title: string;
  readonly description: string;
  readonly area: string;
  readonly status: Status;
  readonly owner: string;
  readonly tags: readonly string[];
  readonly aliases: readonly string[];
  readonly solves: readonly string[];
  readonly modified: string | null;
  readonly place: PagePlace | null;
  readonly trail: readonly TrailStep[];
}

export function siteFacts(
  facts: Pick<PageFacts, 'route' | 'title' | 'description' | 'area' | 'tags' | 'trail'>,
): PageFacts {
  return {
    ...facts,
    status: 'stable',
    owner: SITE_OWNER,
    aliases: [],
    solves: [],
    modified: null,
    place: null,
  };
}

function person(owner: string): Record<string, unknown> {
  return { '@type': 'Person', name: owner, ...(owner === SITE_OWNER ? { url: AUTHOR_URL } : {}) };
}

function webPage(facts: PageFacts, url: string): Record<string, unknown> {
  const items = facts.trail.map((step, i) => ({
    '@type': 'ListItem',
    position: i + 1,
    name: step.label,
    item: step.href === null ? url : absolute(step.href),
  }));
  return {
    '@type': 'WebPage',
    '@id': url,
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: absolute('/index.html') },
    ...(items.length > 0
      ? { breadcrumb: { '@type': 'BreadcrumbList', itemListElement: items } }
      : {}),
  };
}

export function jsonLd(facts: PageFacts): Record<string, unknown> {
  const url = absolute(facts.route);
  const owner = person(facts.owner);
  return {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: facts.title,
    description: facts.description,
    ...(facts.aliases.length > 0 ? { alternateName: facts.aliases } : {}),
    ...(facts.tags.length > 0 ? { keywords: facts.tags.join(', ') } : {}),
    isPartOf: { '@type': 'Collection', name: facts.area },
    author: owner,
    publisher: owner,
    ...(facts.modified === null ? {} : { dateModified: facts.modified }),
    inLanguage: 'en',
    image: absolute(`/${SOCIAL_IMAGE.path}`),
    license: CONTENT_LICENSE,
    url,
    mainEntityOfPage: webPage(facts, url),
  };
}

export const jsonLdText = (facts: PageFacts): string =>
  JSON.stringify(jsonLd(facts)).replace(/</g, '\\u003c');

export function alternateLinks(facts: PageFacts): [type: string, route: string][] {
  if (facts.place === null) return [];
  const sibling = (extension: string): string => facts.route.replace(/\.html$/, extension);
  return [
    ['text/markdown', sibling('.md')],
    ['application/json', sibling('.json')],
  ];
}

export function metaTags(facts: PageFacts): [name: string, content: string][] {
  const { place } = facts;
  return [
    ['kb:area', facts.area],
    ['kb:status', facts.status],
    ['kb:owner', facts.owner],
    ['kb:tags', facts.tags.join(',')],
    ...(place === null
      ? []
      : ([
          ['kb:kind', place.kind],
          ['kb:band', place.band],
          ['kb:group', place.group],
        ] as [string, string][])),
    ...facts.aliases.map((alias): [string, string] => ['kb:alias', alias]),
    ...facts.solves.map((symptom): [string, string] => ['kb:solves', symptom]),
  ];
}
