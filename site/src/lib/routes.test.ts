import { describe, expect, it } from 'vitest';

import type { Structure } from '../../../tools/src/lib/site-routes';
import { areaOfRoute, crumbsOf, isHub, isTool, topAreaOf, trailOf, upOf } from './routes';

const hub = { description: 'd', intro: 'i', tags: [] };
const tiny: Structure = {
  areas: [
    { id: 'patterns', label: 'Patterns', hub, pages: [] },
    { id: 'caching', label: 'Caching', nestUnder: 'patterns', hub, pages: [] },
  ],
};

describe('trailOf', () => {
  it('lists every hub above a page, outermost first', () => {
    expect(trailOf('caching', '/patterns/caching/cache-aside.html', tiny)).toEqual([
      { href: '/patterns.html', label: 'Patterns' },
      { href: '/patterns/caching.html', label: 'Caching' },
    ]);
  });

  it('leaves a hub off its own trail', () => {
    expect(trailOf('caching', '/patterns/caching.html', tiny)).toEqual([
      { href: '/patterns.html', label: 'Patterns' },
    ]);
  });

  it('adds no crumb for an area with no placed hub, so a link area’s page has no trail', () => {
    const navs: Structure = {
      areas: [
        ...tiny.areas,
        {
          id: 'map',
          label: 'Map',
          nav: 'link',
          hub,
          pages: [{ slug: 'stack', label: 'S', source: 'generated', route: '/map/stack.html' }],
        },
      ],
    };
    expect(trailOf('map', '/map/stack.html', navs)).toEqual([]);
    expect(upOf('map', '/map/stack.html', navs)).toEqual({ href: '/index.html', label: 'Home' });
  });

  it('gives an area the file does not hold no trail', () => {
    expect(trailOf('nowhere', '/x.html', tiny)).toEqual([]);
  });

  it('reads the real structure file by default', () => {
    expect(trailOf('distributed-resilience', null)[0]).toEqual({
      href: '/patterns.html',
      label: 'Patterns',
    });
  });

  it('names each hub by its area label', () => {
    expect(trailOf('caching', null, tiny)[0]?.label).toBe('Patterns');
  });
});

describe('crumbsOf', () => {
  it('reads Home, every hub above the page, then the page with no link', () => {
    expect(crumbsOf('caching', '/patterns/caching/cache-aside.html', 'Cache-Aside', tiny)).toEqual([
      { href: '/index.html', label: 'Home' },
      { href: '/patterns.html', label: 'Patterns' },
      { href: '/patterns/caching.html', label: 'Caching' },
      { href: null, label: 'Cache-Aside' },
    ]);
  });

  it('gives the home page, the not-found page and a path that is no page no trail', () => {
    expect(crumbsOf('patterns', '/index.html', 'Home', tiny)).toEqual([]);
    expect(crumbsOf('patterns', '/404.html', 'Page not found', tiny)).toEqual([]);
    expect(crumbsOf('patterns', null, 'Nowhere', tiny)).toEqual([]);
  });

  it('reads Home › My marks for the marks page, a tool outside the tree', () => {
    expect(crumbsOf('patterns', '/marks.html', 'My marks', tiny)).toEqual([
      { href: '/index.html', label: 'Home' },
      { href: null, label: 'My marks' },
    ]);
  });

  it('reads the real structure file by default', () => {
    expect(crumbsOf('distributed-resilience', '/x.html', 'X')[1]).toEqual({
      href: '/patterns.html',
      label: 'Patterns',
    });
  });
});

describe('upOf', () => {
  it('goes from a page to its own hub, from a hub to the one above, and from a top hub home', () => {
    expect(upOf('caching', '/patterns/caching/cache-aside.html', tiny)).toEqual({
      href: '/patterns/caching.html',
      label: 'Caching',
    });
    expect(upOf('caching', '/patterns/caching.html', tiny)).toEqual({
      href: '/patterns.html',
      label: 'Patterns',
    });
    expect(upOf('patterns', '/patterns.html', tiny)).toEqual({
      href: '/index.html',
      label: 'Home',
    });
  });

  it('gives the home page, and a path that is no page, no up', () => {
    expect(upOf('patterns', '/index.html', tiny)).toBeNull();
    expect(upOf('patterns', null, tiny)).toBeNull();
  });
});

describe('the kind of a route', () => {
  it('names the outermost area an area nests under, itself for a top one', () => {
    expect(topAreaOf('caching', tiny)).toBe('patterns');
    expect(topAreaOf('patterns', tiny)).toBe('patterns');
    expect(topAreaOf('nowhere', tiny)).toBeUndefined();
  });

  it('knows a hub from a page', () => {
    expect(isHub('/patterns/caching.html', tiny)).toBe(true);
    expect(isHub('/patterns/caching/cache-aside.html', tiny)).toBe(false);
    expect(isHub(null, tiny)).toBe(false);
  });
});

describe('the tool pages', () => {
  it('knows the marks page and the not-found page as tools, and no page of the tree', () => {
    expect(isTool('/marks.html')).toBe(true);
    expect(isTool('/404.html')).toBe(true);
    expect(isTool('/patterns.html')).toBe(false);
    expect(isTool(null)).toBe(false);
  });

  it('has no trail above a tool page, so its way up is the home page', () => {
    expect(trailOf('patterns', '/marks.html', tiny)).toEqual([]);
    expect(upOf('patterns', '/marks.html', tiny)).toEqual({ href: '/index.html', label: 'Home' });
    expect(trailOf('patterns', '/patterns/a.html', tiny)).toHaveLength(1);
  });
});

describe('the area of a route', () => {
  const hub = { description: 'd', intro: 'i', tags: [] };
  const small: Structure = {
    areas: [
      { id: 'patterns', label: 'Patterns', hub, pages: [] },
      {
        id: 'caching',
        label: 'Caching',
        nestUnder: 'patterns',
        hub,
        pages: [{ slug: 'a', label: 'A', source: 'docs/patterns/caching/a.md' }],
      },
    ],
  };

  it('reads a page to its own area and a hub to the area it stands for', () => {
    expect(areaOfRoute('/patterns/caching/a.html', small)).toBe('caching');
    expect(areaOfRoute('/patterns/caching.html', small)).toBe('caching');
    expect(areaOfRoute('/index.html', small)).toBeUndefined();
    expect(areaOfRoute('/marks.html', small)).toBeUndefined();
  });
});
