import { describe, expect, it } from 'vitest';

import { absolute, base, HOME, root, slugOf, to } from './site';

describe('the addresses of the site', () => {
  it('puts each route under the base, and the home page at the base', () => {
    expect(to('/a/b.html')).toBe(`${base}a/b.html`);
    expect(to(HOME)).toBe(base);
  });

  it('gives the full address of a route', () => {
    expect(absolute('/a.html')).toBe(`${root.href}a.html`);
    expect(absolute(HOME)).toBe(root.href);
  });

  it('gives the path of the page file without its extension', () => {
    expect(slugOf('/a/b.html')).toBe('a/b');
  });
});
