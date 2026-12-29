import { describe, expect, it } from 'vitest';

import type { SearchPage, SearchPayload } from '../../../../tools/src/lib/site-search';
import { groupsFor, kindOf, SHOWN } from './results';

const page = (title: string, over: Partial<SearchPage> = {}): SearchPage => ({
  route: `/patterns/${title.toLowerCase().replace(/ /g, '-')}.html`,
  title,
  kind: 'patterns',
  description: `About ${title}`,
  area: 'patterns',
  status: 'stable',
  tags: [],
  categories: ['Patterns', 'pattern'],
  ...over,
});
const payload = (over: Partial<SearchPayload> = {}): SearchPayload => ({
  pages: [],
  terms: [],
  tagLabels: {},
  ...over,
});
const hrefOf = (route: string): string => `/atlas${route}`;

describe('kindOf', () => {
  it('is the last shelf of a page when that is the word of a kind', () => {
    expect(kindOf(page('A'))).toBe('pattern');
    expect(kindOf(page('A', { categories: ['Patterns'] }))).toBeUndefined();
    expect(kindOf(page('A', { categories: [] }))).toBeUndefined();
  });
});

describe('groupsFor', () => {
  it('gives each page its address, purpose and kind', () => {
    const [pages] = groupsFor(
      'breaker',
      payload({ pages: [page('Circuit Breaker'), page('Retry')] }),
      hrefOf,
    );
    expect(pages?.label).toBe('Pages');
    expect(pages?.items).toEqual([
      {
        label: 'Circuit Breaker',
        href: '/atlas/patterns/circuit-breaker.html',
        icon: 'document',
        context: 'About Circuit Breaker',
        endText: 'pattern',
      },
    ]);
  });

  it('gives no end text to a page of no kind', () => {
    const stack = page('Stack', { categories: ['Stack'] });
    expect(groupsFor('stack', payload({ pages: [stack] }), hrefOf)[0]?.items[0]).not.toHaveProperty(
      'endText',
    );
  });

  it('gives a term its definition, with its name as the value to search for', () => {
    const term = {
      id: 'word-latency',
      term: 'latency',
      definition: 'How long one call takes.',
      aliases: [],
    };
    expect(groupsFor('latency', payload({ terms: [term] }), hrefOf)).toEqual([
      {
        label: 'Terms',
        items: [
          {
            label: 'latency',
            value: 'latency',
            icon: 'book_open',
            context: 'How long one call takes.',
          },
        ],
      },
    ]);
  });

  it('leaves out an empty group and shows a limited number of pages', () => {
    expect(groupsFor('nothing', payload(), hrefOf)).toEqual([]);
    const many = Array.from({ length: SHOWN + 5 }, (_, i) => page(`Cache ${String(i)}`));
    expect(groupsFor('cache', payload({ pages: many }), hrefOf)[0]?.items).toHaveLength(SHOWN);
  });
});
