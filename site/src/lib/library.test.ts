import { describe, expect, it } from 'vitest';

import { base } from '../site';
import { corpus, resolverFor, topAreas } from './library';

describe('resolverFor', () => {
  const resolve = resolverFor('circuit-breaker');

  it('points a link between pages at the page under the base of the site', () => {
    const route = corpus.need('timeout-deadline').route;
    expect(resolve('timeout-deadline.md')).toBe(`${base}${route.slice(1)}`);
    expect(resolve('timeout-deadline.md#usage')).toBe(`${base}${route.slice(1)}#usage`);
  });

  it('leaves an address outside the site alone', () => {
    expect(resolve('https://example.com/a')).toBe('https://example.com/a');
  });
});

describe('topAreas', () => {
  it('gives each top area a label, a purpose and a page of its own', () => {
    expect(topAreas.map(({ id }) => id)).toEqual(expect.arrayContaining(['patterns', 'designs']));
    for (const area of topAreas) {
      expect(area.route, area.id).toMatch(/^\/.+\.html$/);
      expect(area.label, area.id).not.toBe('');
      expect(area.description, area.id).not.toBe('');
    }
    expect(new Set(topAreas.map(({ route }) => route)).size).toBe(topAreas.length);
  });
});
