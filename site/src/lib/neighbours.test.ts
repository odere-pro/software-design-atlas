import { describe, expect, it, vi } from 'vitest';

import { neighboursOf } from './neighbours';

vi.mock('./library', async () => {
  const { placedHubs, placedPages } = await import('../../../tools/src/lib/site-routes');
  const { structure } = await import('./structure-fixture');
  return { structure, hubs: placedHubs(structure), pages: placedPages(structure) };
});
vi.mock('../site', () => ({ to: (route: string) => `/atlas${route}` }));

describe('neighboursOf', () => {
  it('lists the hub of the area and its pages, with the current page marked', () => {
    expect(neighboursOf('/patterns/caching/cdn.html')).toEqual({
      label: 'Caching',
      items: [
        { label: 'Overview', href: '/atlas/patterns/caching.html' },
        { label: 'Cache-Aside', href: '/atlas/patterns/caching/cache-aside.html' },
        { label: 'CDN', href: '/atlas/patterns/caching/cdn.html', current: true },
      ],
    });
  });

  it('lists the areas inside an area before its pages', () => {
    expect(neighboursOf('/patterns.html')?.items).toEqual([
      { label: 'Overview', href: '/atlas/patterns.html', current: true },
      { label: 'Caching', href: '/atlas/patterns/caching.html' },
    ]);
  });

  it('has none for the home page, an unknown page and an area with no hub', () => {
    expect(neighboursOf('/index.html')).toBeNull();
    expect(neighboursOf('/nowhere.html')).toBeNull();
    expect(neighboursOf('/map/stack.html')).toBeNull();
  });
});
