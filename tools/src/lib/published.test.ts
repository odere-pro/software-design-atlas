import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  areaRoute,
  pageRoute,
  STRUCTURE,
  structure,
  tupleLiteral,
} from './published.js';
import { makeSandbox, type Sandbox } from './sandbox.js';

const hub = { description: 'd', intro: 'i', tags: ['caching', 'latency'] };
const FILE = {
  version: 1,
  updated: '2026-09-24',
  note: 'n',
  areas: [
    {
      id: 'patterns',
      label: 'Patterns',
      hub,
      pages: [
        { slug: 'cache-aside', label: 'Cache-Aside', source: 'docs/patterns/cache-aside.md', route: '/patterns/caching/cache-aside.html' },
        { slug: 'home-tour', label: 'Tour', source: 'docs/tour.md' },
      ],
    },
    { id: 'map', label: 'Map', nav: 'link', generated: 'gen-map', hub, pages: [{ slug: 'stack', label: 'Stack', source: 'generated' }] },
    {
      id: 'reference',
      label: 'Reference',
      nav: 'none',
      hub,
      pages: [{ slug: 'glossary', label: 'Glossary', source: 'docs/reference/glossary.md' }],
    },
  ],
};

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  sb.write(STRUCTURE, JSON.stringify(FILE));
});
afterEach(() => sb.cleanup());

describe('structure', () => {
  it('reads the areas of the measured tree', () => {
    expect(structure(sb.dir).map((a) => a.id)).toEqual(['patterns', 'map', 'reference']);
  });

  it('throws on a file with no areas list, and on malformed JSON', () => {
    sb.write(STRUCTURE, '{"sections": []}');
    expect(() => structure(sb.dir)).toThrow('has no `areas` list');
    sb.write(STRUCTURE, '{ nope');
    expect(() => structure(sb.dir)).toThrow();
  });
});

describe('routes', () => {
  it('gives an area /<id>/ and a row its own route, else /<area>/<slug>/', () => {
    expect(areaRoute('map')).toBe('/map/');
    expect(pageRoute('patterns', { slug: 'x' })).toBe('/patterns/x/');
    expect(pageRoute('patterns', { slug: 'x', route: '/p/x.html' })).toBe('/p/x.html');
  });
});

describe('tupleLiteral', () => {
  it('reads a flat tuple, either quote, with or without a type annotation', () => {
    expect(tupleLiteral(`export const TAGS = ['a', "b"] as const;`, 'TAGS')).toEqual(['a', 'b']);
    expect(tupleLiteral(`const AREAS: readonly string[] = [\n  'x',\n  'y',\n];`, 'AREAS')).toEqual(['x', 'y']);
    expect(tupleLiteral(`export const TAGS = [];`, 'TAGS')).toEqual([]);
  });

  it('answers null when the declaration is not there in that shape', () => {
    expect(tupleLiteral(`export const TAGS = new Set(['a']);`, 'TAGS')).toBeNull();
    expect(tupleLiteral(`export const OTHER = ['a'];`, 'TAGS')).toBeNull();
  });

  it('does not count a member commented out, in either comment form', () => {
    expect(tupleLiteral(`export const TAGS = [\n  'a',\n  // 'edge',\n  'b',\n] as const;`, 'TAGS')).toEqual(['a', 'b']);
    expect(tupleLiteral(`export const TAGS = ['a', /* 'edge', */ 'b'];`, 'TAGS')).toEqual(['a', 'b']);
    expect(tupleLiteral(`export const TAGS = ['a', /* 'b',\n  'c', */];`, 'TAGS')).toEqual(['a']);
  });

  it('reads an apostrophe, a quote or a bracket inside a comment as comment text', () => {
    const text = `export const AREAS = [\n  // the band's leaf areas\n  'caching',\n  // see "x" and [y]\n  'messaging',\n];`;
    expect(tupleLiteral(text, 'AREAS')).toEqual(['caching', 'messaging']);
  });

  it('answers null for a body that is not one flat list of quoted ids', () => {
    for (const text of [
      `export const TAGS = [['a', 'b'], 'c'];`,
      `export const TAGS = [...BASE, 'c'];`,
      `export const TAGS = ['a', b];`,
      `export const TAGS = ['a' 'b'];`,
      `export const TAGS = [, 'a'];`,
      `export const TAGS = ['a',, 'b'];`,
      `export const TAGS = ['a', 'b'`,
      `export const TAGS = ['a', /* never closed ];`,
    ]) {
      expect(tupleLiteral(text, 'TAGS'), text).toBeNull();
    }
  });
});
