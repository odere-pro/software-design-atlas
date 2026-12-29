import { describe, expect, it } from 'vitest';

import { root } from '../site';
import {
  alternateLinks,
  jsonLd,
  jsonLdText,
  metaTags,
  siteFacts,
  type PageFacts,
} from './page-meta';

const facts = (over: Partial<PageFacts> = {}): PageFacts => ({
  route: '/patterns/distributed/resilience/circuit-breaker.html',
  title: 'Circuit Breaker',
  description: 'Stops calling a service that is already failing',
  area: 'distributed-resilience',
  status: 'stable',
  owner: 'Oleksandr Derechei',
  tags: ['resilience', 'latency'],
  aliases: [],
  solves: [],
  modified: null,
  place: { kind: 'pattern', band: 'distributed', group: 'distributed-resilience' },
  trail: [
    { href: '/index.html', label: 'Home' },
    { href: '/patterns.html', label: 'Patterns' },
    { href: null, label: 'Circuit Breaker' },
  ],
  ...over,
});

describe('siteFacts', () => {
  it('makes a page of the site itself stable, with an owner and no place', () => {
    const made = siteFacts({
      route: '/marks.html',
      title: 'My marks',
      description: 'd',
      area: 'patterns',
      tags: [],
      trail: [],
    });
    expect(made).toMatchObject({ status: 'stable', place: null, modified: null });
    expect(made.owner).not.toBe('');
  });
});

describe('metaTags', () => {
  it('gives the facts, the place, then one element for each alias and symptom', () => {
    expect(
      metaTags(facts({ aliases: ['breaker', 'CB'], solves: ['one slow call, then another'] })),
    ).toEqual([
      ['kb:area', 'distributed-resilience'],
      ['kb:status', 'stable'],
      ['kb:owner', 'Oleksandr Derechei'],
      ['kb:tags', 'resilience,latency'],
      ['kb:kind', 'pattern'],
      ['kb:band', 'distributed'],
      ['kb:group', 'distributed-resilience'],
      ['kb:alias', 'breaker'],
      ['kb:alias', 'CB'],
      ['kb:solves', 'one slow call, then another'],
    ]);
  });

  it('states no place for a page that is no page of the knowledge base', () => {
    expect(metaTags(facts({ place: null })).map(([name]) => name)).toEqual([
      'kb:area',
      'kb:status',
      'kb:owner',
      'kb:tags',
    ]);
  });
});

describe('alternateLinks', () => {
  it('names the Markdown and the record beside a page of the knowledge base', () => {
    expect(alternateLinks(facts({ route: '/a/b.html' }))).toEqual([
      ['text/markdown', '/a/b.md'],
      ['application/json', '/a/b.json'],
    ]);
  });

  it('names nothing beside any other page', () => {
    expect(alternateLinks(facts({ place: null }))).toEqual([]);
  });
});

describe('jsonLd', () => {
  const url = `${root.href}patterns/distributed/resilience/circuit-breaker.html`;

  it('names the article, its address, language, picture and licence', () => {
    const ld = jsonLd(facts({ aliases: ['CB'] }));
    expect(Object.keys(ld).slice(0, 2)).toEqual(['@context', '@type']);
    expect(ld).toMatchObject({
      '@type': 'TechArticle',
      headline: 'Circuit Breaker',
      alternateName: ['CB'],
      keywords: 'resilience, latency',
      isPartOf: { '@type': 'Collection', name: 'distributed-resilience' },
      url,
      inLanguage: 'en',
      image: `${root.href}og.png`,
      license: 'https://creativecommons.org/licenses/by/4.0/',
    });
  });

  it('names the web page, its site and its trail, the page last', () => {
    expect(jsonLd(facts())['mainEntityOfPage']).toEqual({
      '@type': 'WebPage',
      '@id': url,
      isPartOf: { '@type': 'WebSite', name: 'Software Design Atlas', url: root.href },
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: root.href },
          { '@type': 'ListItem', position: 2, name: 'Patterns', item: `${root.href}patterns.html` },
          { '@type': 'ListItem', position: 3, name: 'Circuit Breaker', item: url },
        ],
      },
    });
  });

  it('leaves out a key that has nothing to say', () => {
    const ld = jsonLd(facts({ tags: [], trail: [] }));
    for (const key of ['keywords', 'alternateName', 'dateModified'])
      expect(ld).not.toHaveProperty(key);
    expect(ld['mainEntityOfPage']).not.toHaveProperty('breadcrumb');
    expect(jsonLd(facts({ modified: '2026-09-24' }))['dateModified']).toBe('2026-09-24');
  });

  it('gives the home page the root of the site as its address', () => {
    expect(jsonLd(facts({ route: '/index.html' }))['url']).toBe(root.href);
  });

  it('links the site of the project owner, and of no other person', () => {
    const ld = jsonLd(facts());
    expect(ld['author']).toMatchObject({ '@type': 'Person', url: 'https://odere-pro.github.io/' });
    expect(ld['publisher']).toEqual(ld['author']);
    expect(jsonLd(facts({ owner: 'Someone' }))['author']).toEqual({
      '@type': 'Person',
      name: 'Someone',
    });
  });

  it('writes no < in its text, so a closing script tag in a value cannot end the block', () => {
    const text = jsonLdText(facts({ description: 'a </script> b' }));
    expect(text).not.toContain('<');
    expect((JSON.parse(text) as { description: string }).description).toBe('a </script> b');
  });
});
