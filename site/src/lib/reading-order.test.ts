import { describe, expect, it, vi } from 'vitest';

import { readingOrder } from './reading-order';

vi.mock('./library', async () => {
  const { placedPages } = await import('../../../tools/src/lib/site-routes');
  const { structure } = await import('./structure-fixture');
  return { pages: placedPages(structure) };
});
vi.mock('./routes', () => ({ upOf: () => ({ href: '/patterns/caching.html', label: 'Caching' }) }));

describe('readingOrder', () => {
  const words = (route: string) => readingOrder(route).map(({ word, label }) => [word, label]);

  it('gives the next page first, then the page before and the hub', () => {
    expect(readingOrder('/patterns/caching/cdn.html')).toEqual([
      {
        word: 'Previous',
        rel: 'prev',
        route: '/patterns/caching/cache-aside.html',
        label: 'Cache-Aside',
      },
      { word: 'Up', rel: 'up', route: '/patterns/caching.html', label: 'Caching' },
    ]);
    expect(words('/patterns/caching/cache-aside.html')).toEqual([
      ['Next', 'CDN'],
      ['Up', 'Caching'],
    ]);
  });

  it('does not go from one area into another', () => {
    expect(words('/hazards/god-object.html')).toEqual([['Up', 'Caching']]);
  });

  it('gives no step for a route that is no page', () => {
    expect(readingOrder('/nowhere.html')).toEqual([]);
  });
});
