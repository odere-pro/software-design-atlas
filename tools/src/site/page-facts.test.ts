import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { builtPages, headings, mainRegion, pageRegion, readPageFacts, routeOf, type PageFactsRead } from './page-facts.js';
import { builtPage, type BuiltPage } from './site-fixtures.js';

const ROUTE = '/patterns/caching/alpha.html';

const PAGE: BuiltPage = {
  route: ROUTE,
  title: 'Alpha',
  area: 'caching',
  place: { kind: 'pattern', band: 'caching', group: 'caching' },
  body: '<section id="description"><h2>What it is</h2><p>Alpha.</p></section>',
};

function read(html: string): { page: PageFactsRead | null; problems: string[] } {
  const problems: string[] = [];
  return { page: readPageFacts(ROUTE, html, (what) => problems.push(what)), problems };
}

describe('the facts of a built page', () => {
  it('come from its head, its data block and its headings', () => {
    const { page, problems } = read(builtPage({ ...PAGE, aliases: ['First'], solves: ['It is slow'], tags: 'caching, performance,' }));
    expect(problems).toEqual([]);
    expect(page).toEqual({
      route: ROUTE,
      title: 'Alpha',
      description: 'What Alpha does',
      area: 'caching',
      owner: 'Test Owner',
      status: 'stable',
      tags: ['caching', 'performance'],
      aliases: ['First'],
      solves: ['It is slow'],
      place: { kind: 'pattern', band: 'caching', group: 'caching' },
      modified: null,
      noindex: false,
      headings: [{ depth: 2, id: 'description', text: 'What it is' }],
    });
  });

  it('take the defaults of a page that states only its area and its owner', () => {
    const html = '<html><head><title>Bare</title><meta name="kb:area" content="a"><meta name="kb:owner" content="o"><meta name="robots" content="noindex"></head><body></body></html>';
    expect(read(html).page).toMatchObject({ title: 'Bare', description: '', status: 'stable', tags: [], place: null, noindex: true, headings: [] });
    expect(read(html.replace('<title>Bare</title>', '')).page?.title).toBe('');
  });

  it('take the title and the date from the data block', () => {
    const dated = builtPage(PAGE).replace('"headline":"Alpha"', '"headline":"Alpha two","dateModified":"2026-12-01"');
    expect(read(dated).page).toMatchObject({ title: 'Alpha two', modified: '2026-12-01' });
    const untitled = builtPage(PAGE).replace('"headline":"Alpha"', '"headline":1,"dateModified":2');
    expect(read(untitled).page).toMatchObject({ title: 'Alpha · KB', modified: null });
  });

  it.each([
    ['states part of its place', (html: string) => html.replace(/<meta name="kb:band"[^>]*>/, ''), 'the head states part of a place, without kb:band.'],
    ['has two knowledge regions', (html: string) => html.replace('</main>', '<div data-kb-region="knowledge"></div></main>'), '2 elements carry data-kb-region.'],
    ['has a region that does not close', (html: string) => html.replace(/<\/article><\/article>.*$/s, ''), 'the knowledge region (data-kb-region) does not close'],
    ['has a place and no region', (html: string) => html.replace(' data-kb-region="knowledge"', ''), 'no element carries data-kb-region.'],
    ['names no owner', (html: string) => html.replace(/<meta name="kb:owner"[^>]*>/, ''), 'has no kb:owner in its head.'],
    ['has two data blocks', (html: string) => html.replace('</head>', '<script type="application/ld+json">{}</script></head>'), '2 JSON-LD blocks.'],
    ['has a data block that does not parse', (html: string) => html.replace('{"@context"', '{@context'), 'the JSON-LD block is not valid JSON'],
  ])('are refused when the page %s', (_what, change, message) => {
    const { page, problems } = read(change(builtPage(PAGE)));
    expect(page).toBeNull();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(message);
  });
});

describe('the headings of a region', () => {
  const list = (body: string): unknown => headings(body, [0, body.length]);

  it('keep their own id, or the id of the section that they open', () => {
    expect(list('<section class="x" id="a"><h2>A</h2></section><h3 id="b">B <em>b</em></h3>')).toEqual([
      { depth: 2, id: 'a', text: 'A' },
      { depth: 3, id: 'b', text: 'B b' },
    ]);
    expect(list('<section><h2>A</h2></section>')).toEqual([{ depth: 2, id: '', text: 'A' }]);
    expect(list('<p>x</p><h2>A</h2>')).toEqual([{ depth: 2, id: '', text: 'A' }]);
  });

  it('leave out an empty heading, a heading of the kit, and each one with no region', () => {
    expect(list('<h2 id="a"></h2><h2 id="ui-toc-1">On this page</h2><h1 id="t">T</h1>')).toEqual([]);
    expect(headings('<h2 id="a">A</h2>', null)).toEqual([]);
  });
});

describe('the regions of a page', () => {
  it('are the knowledge of the page, or its main element when it has none', () => {
    const knowledge = '<main><p>x</p><article data-kb-region="knowledge">K</article></main>';
    const slice = (html: string, at: [number, number] | null): string | null => (at === null ? null : html.slice(...at));
    expect(slice(knowledge, pageRegion(knowledge))).toBe('K');
    expect(slice('<main>M</main>', pageRegion('<main>M</main>'))).toBe('M');
    expect(mainRegion('<main>M')).toBeNull();
    expect(mainRegion('<p>x</p>')).toBeNull();
  });
});

describe('the built pages of a folder', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  it('are each HTML file but the folder stubs, in order, with their routes', () => {
    for (const file of ['b.html', 'a/x.html', 'a/index.html', 'index.html', 'a/x.json']) sb.write(`dist/${file}`, '');
    const dist = `${sb.dir}/dist`;
    expect(builtPages(dist).map((file) => routeOf(dist, file))).toEqual(['/a/x.html', '/b.html', '/index.html']);
  });
});
