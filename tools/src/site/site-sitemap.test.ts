import { describe, expect, it } from 'vitest';

import { publicSitemap, routeOfPublic, type SitemapFacts } from './site-sitemap.js';

const ROOT = new URL('https://example.org/atlas/');
const map = (...urls: string[]): string => `<urlset>${urls.map((url) => `<url><loc>${url}</loc></url>`).join('')}</urlset>`;
const facts = (entries: Record<string, Partial<SitemapFacts>>): Map<string, SitemapFacts> =>
  new Map(Object.entries(entries).map(([route, fact]) => [route, { modified: null, noindex: false, ...fact }]));

describe('the route of a public address', () => {
  it.each([
    ['https://example.org/atlas/', '/index.html'],
    ['https://example.org/atlas/patterns/a.html', '/patterns/a.html'],
    ['https://elsewhere.org/a.html', null],
  ])('%s is %s', (url, route) => {
    expect(routeOfPublic(url, ROOT)).toBe(route);
  });
});

describe('the sitemap', () => {
  it('names each page by the address of its file', () => {
    const xml = map('https://example.org/atlas', 'https://example.org/atlas/patterns/a', 'https://example.org/atlas/b.html', 'https://example.org/atlas/c/', 'https://elsewhere.org/d');
    expect(publicSitemap(xml, ROOT, new Map())).toBe(
      map('https://example.org/atlas/', 'https://example.org/atlas/patterns/a.html', 'https://example.org/atlas/b.html', 'https://example.org/atlas/c/', 'https://elsewhere.org/d'),
    );
  });

  it('leaves out a page that asks not to be indexed', () => {
    expect(publicSitemap(map('https://example.org/atlas/404', 'https://example.org/atlas/a'), ROOT, facts({ '/404.html': { noindex: true }, '/a.html': {} }))).toBe(
      map('https://example.org/atlas/a.html'),
    );
  });

  it('gives a page its date one time', () => {
    const dated = publicSitemap(map('https://example.org/atlas/a'), ROOT, facts({ '/a.html': { modified: '2026-12-01' } }));
    expect(dated).toBe('<urlset><url><loc>https://example.org/atlas/a.html</loc><lastmod>2026-12-01</lastmod></url></urlset>');
    expect(publicSitemap(dated, ROOT, facts({ '/a.html': { modified: '2026-12-02' } }))).toBe(dated);
  });

  it('keeps an entry with no address as it is', () => {
    expect(publicSitemap('<urlset><url></url></urlset>', ROOT, new Map())).toBe('<urlset><url></url></urlset>');
  });
});
