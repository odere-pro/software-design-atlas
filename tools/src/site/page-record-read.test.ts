import { describe, expect, it } from 'vitest';

import { expectedElements } from '../gates/check-site-parity.js';

import { readPageRecord, squeeze, type PageRecordRead, type ReadElement } from './page-record-read.js';
import { paritySite } from './parity-fixtures.js';
import { publicRoot } from './site-output.js';

const ROOT = new URL('https://x.test/kb/');

const NBSP = String.fromCodePoint(0xa0);

const page = (body: string, opening = '', head = ''): string =>
  `<!doctype html><html><head>${head}</head><body><main><article><h1>Title</h1>${opening}<article data-kb-region="knowledge">${body}</article></article></main></body></html>`;

function read(html: string): PageRecordRead {
  const got = readPageRecord(html, ROOT);
  if (got === null) throw new Error('the page has no region');
  return got;
}

const elementsOf = (body: string): Map<string, ReadElement> => new Map(read(page(body)).elements.map((e) => [e.id, e]));

const mark = (id: string): string => `<span id="${id}" tabindex="-1"></span>`;

describe('a page to read', () => {
  it('is null with no main, no h1 or no knowledge region', () => {
    expect(readPageRecord('<h1>T</h1><article data-kb-region></article>', ROOT)).toBeNull();
    expect(readPageRecord('<main><article data-kb-region></article></main>', ROOT)).toBeNull();
    expect(readPageRecord('<main><h1>T</h1></main>', ROOT)).toBeNull();
  });

  it('reads the six facts from the head, and null for each one the head does not state', () => {
    const head =
      '<link rel="icon" href="x"><link rel="canonical" href="https://x.test/kb/a/b.html"><meta name="kb:area" content="x"><meta name="kb:tags" content="t1,t2">' +
      '<meta name="kb:kind" content="pattern"><meta name="kb:band" content="b"><meta name="kb:group" content="g">';
    expect(read(page('', '', head)).facts).toEqual({ route: '/a/b.html', area: 'x', tags: 't1,t2', kind: 'pattern', band: 'b', group: 'g' });
    expect(read(page('')).facts).toEqual({ route: null, area: null, tags: null, kind: null, band: null, group: null });
  });

  it('keeps a canonical address of another site as it is, and reads one with no address as none', () => {
    expect(read(page('', '', '<link rel="canonical" href="https://y.test/a.html">')).facts.route).toBe('https://y.test/a.html');
    expect(read(page('', '', '<link rel="canonical">')).facts.route).toBeNull();
  });
});

describe('the words above the first block', () => {
  it('are the lead under the title and what the region holds before its first section', () => {
    const got = read(page('<p>Two.</p><section id="a"><p>In.</p></section><p>After.</p>', '<p>One.</p><div>Marks</div>'));
    expect(got.title).toBe('Title');
    expect(got.intro).toBe('One. Two.');
  });

  it('are the whole region of a page with no section, and no lead when another element follows the title', () => {
    expect(read(page('<p>All.</p>', '<div>Marks</div><p>Not a lead.</p>')).intro).toBe('All.');
  });

  it('take the lead below the menu of the sections, and none of the words of that menu', () => {
    const menu = '<details><summary>On this page</summary><nav aria-label="On this page: Title"><ul><li><a href="#a">Usage</a></li></ul></nav></details>';
    expect(read(page('<p>Two.</p>', `${menu}<p>One.</p>`)).intro).toBe('One. Two.');
  });
});

describe('the blocks', () => {
  it('are the sections of the region with an id, in order, each with every word it shows', () => {
    const got = read(
      page(
        '<section id="a"><h2>A</h2><p>One<b>two</b></p><p>Three</p><section id="inner"><p>Four</p></section></section><section><p>No id</p></section><section id="b"><table><caption>Hidden</caption><tr><td>x</td><td>y</td></tr></table></section>',
      ),
    );
    expect(got.blocks).toEqual([
      { id: 'a', text: 'A Onetwo Three Four' },
      { id: 'b', text: 'x y' },
    ]);
  });

  it('show nothing of a drawing, a button, a script or a text for screen readers only', () => {
    const body = '<section id="a"><svg><text>drawn</text></svg><button>Copy</button><script>x</script><p>Seen <span class="ui-visually-hidden">(opens in a new tab)</span></p><!-- note --></section>';
    expect(read(page(body)).blocks[0]?.text).toBe('Seen');
  });

  it('show nothing of the line that opens a fold or of the name of a language on a code block', () => {
    const body =
      '<section id="a"><details><summary><span>Show the code: 40 lines</span></summary><div><span data-part="language">TypeScript</span><pre><code>const a = 1;</code></pre></div></details><p>A <span data-part="other">language</span></p></section>';
    expect(read(page(body)).blocks[0]?.text).toBe('const a = 1; A language');
  });

  it('collapse the white space of HTML and keep a no-break space', () => {
    expect(squeeze(` a \n\t b${NBSP}c `)).toBe(`a b${NBSP}c`);
  });
});

describe('the elements', () => {
  it('are the ones with an id, in order, less the ids that the kit makes and what a drawing holds', () => {
    const got = read(page(`<section id="a"><h2 id="ui-1">A</h2><p>${mark('p')}x</p><svg id="s"><g id="g"></g></svg><h3 id="h">H</h3></section>`));
    expect(got.elements.map((e) => e.id)).toEqual(['a', 'p', 'h']);
  });

  it('take a marker for the element it opens: a paragraph, an item, a cell', () => {
    const at = elementsOf(`<section id="a"><p>${mark('p')}Words <a href="x">here</a></p><ul><li>${mark('li')}Item<ul><li>Nested</li></ul></li></ul></section>`);
    expect(at.get('p')).toMatchObject({ block: 'a', text: 'Words here' });
    expect(at.get('p')?.tags.at(-1)).toBe('p');
    expect(at.get('li')?.tags.at(-1)).toBe('li');
    expect(at.get('li')?.text).toBe('Item Nested');
  });

  it('read a row from its cells when the marker is in the first one', () => {
    const at = elementsOf(`<section id="a"><table><tbody><tr><td>${mark('r')}One</td><td>two <b>x</b></td></tr></tbody></table></section>`);
    expect(at.get('r')?.tags).toContain('tr');
    expect(at.get('r')?.text).toBe('One | two x');
  });

  it('take a marker before a list, a table or a quote for the element after it', () => {
    const at = elementsOf(`<section id="a">${mark('l')}<ol><li>One</li></ol>${mark('q')}\n<blockquote>Said</blockquote>${mark('w')}words</section>`);
    expect(at.get('l')).toMatchObject({ tags: ['ol', 'li'], text: 'One' });
    expect(at.get('q')?.tags[0]).toBe('blockquote');
    expect(at.get('w')?.tags.at(-1)).toBe('section');
  });

  it('have no block above the first section', () => {
    expect(elementsOf(`<p>${mark('p')}x</p>`).get('p')?.block).toBeNull();
  });
});

describe('the links', () => {
  it('are the ones of the relationships block, as routes of the site, in order', () => {
    const body = '<section id="a"><a href="/kb/no.html">x</a></section><section id="relationships"><ul><li><a href="/kb/b.html">B</a></li><li><a href="https://y.test/">Y</a><a>none</a></li></ul></section>';
    expect(read(page(body)).related).toEqual(['/b.html', 'https://y.test/']);
  });

  it('read the pages to read first from the items above the region, one for each item', () => {
    const opening = '<p>Lead</p><div><p>Read first <a href="/kb/x.html">x</a></p><ul><li><a href="/kb/b.html">B</a>: with <a href="/kb/c.html">C</a></li><li>none</li></ul></div>';
    expect(read(page('', opening)).requires).toEqual(['/b.html']);
  });

  it('read no page to read first from the menu of the sections', () => {
    const menu = '<details><summary>On this page</summary><nav><ul><li><a href="#a">Usage</a></li></ul></nav></details>';
    const opening = `${menu}<p>Lead</p><div><ul><li><a href="/kb/b.html">B</a></li></ul></div>`;
    expect(read(page('', opening)).requires).toEqual(['/b.html']);
  });
});

describe('a page of the fixture', () => {
  it('shows each element of its record, in order, with its words', () => {
    for (const record of paritySite().records) {
      const got = readPageRecord(paritySite().dist.get(record.route.slice(1)) as string, publicRoot()) as PageRecordRead;
      const want = expectedElements(record);
      expect(got.elements.map((e) => [e.id, e.block]), record.id).toEqual(want.map((e) => [e.id, e.block]));
      for (const [i, e] of got.elements.entries()) expect(e.text.startsWith(squeeze(want[i]?.text ?? '')), `${record.id}#${e.id}`).toBe(true);
    }
  });
});
