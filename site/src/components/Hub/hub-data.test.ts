import { describe, expect, it, vi } from 'vitest';

import { hubData, hubIds, slugsUnder } from './hub-data';

vi.mock('../../lib/library', async () => {
  const { placedHubs, placedPages } = await import('../../../../tools/src/lib/site-routes');
  const { structure } = await import('../../lib/structure-fixture');
  return {
    structure,
    hubs: placedHubs(structure),
    pages: placedPages(structure),
    corpus: {
      meta: (slug: string) => ({
        title: slug.toUpperCase(),
        essence: `About ${slug}`,
        status: 'stable',
        tags: slug === 'god-object' ? ['latency'] : ['latency', 'caching'],
      }),
    },
  };
});

describe('slugsUnder', () => {
  it('counts the pages of an area and of each area inside it', () => {
    expect(slugsUnder('patterns')).toEqual(['cache-aside', 'cdn']);
    expect(slugsUnder('hazards')).toEqual(['god-object']);
    expect(slugsUnder('nowhere')).toEqual([]);
  });
});

describe('hubData', () => {
  it('gives the areas inside an area with their pages', () => {
    const { children, groups } = hubData('patterns');
    expect(children).toEqual([
      {
        label: 'Caching',
        route: '/patterns/caching.html',
        description: 'd',
        slugs: ['cache-aside', 'cdn'],
      },
    ]);
    expect(groups).toEqual([]);
  });

  it('gives each page its facts and groups the pages by the topic they share', () => {
    const { groups } = hubData('caching');
    expect(groups).toHaveLength(1);
    expect(groups[0]?.topic).not.toBeNull();
    expect(groups[0]?.entries[0]).toMatchObject({
      id: 'cache-aside',
      route: '/patterns/caching/cache-aside.html',
      title: 'CACHE-ASIDE',
      description: 'About cache-aside',
    });
    expect(hubData('hazards').groups[0]?.entries[0]).not.toHaveProperty('topic');
  });

  it('stops for an area that the structure file does not hold', () => {
    expect(() => hubData('nowhere')).toThrow('no area nowhere');
  });
});

describe('hubIds', () => {
  it('names each area that has a hub and at least one page', () => {
    expect(hubIds()).toEqual(['patterns', 'caching', 'hazards']);
  });
});
