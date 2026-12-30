import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { builtPage, builtSite, BUILT, PAGE_CSS, PAGE_JS, SIDE_PRE_PAINT_SCRIPT } from '../site/site-fixtures.js';
import { readNoise, REVEAL, spec } from './check-site-absence.js';

const BASE = '/software-design-atlas/';
const STYLE = 'diagram-0123456789';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  builtSite(sb);
});
afterEach(() => sb.cleanup());

const HOME = BUILT[0] as (typeof BUILT)[number];
const ALPHA = BUILT.find((page) => page.title === 'Alpha') as (typeof BUILT)[number];

const noise = (body: string, page = HOME): readonly string[] => readNoise(builtPage({ ...page, body }), BASE).findings;

const inHead = (tag: string): readonly string[] => readNoise(builtPage(HOME).replace('</head>', `${tag}</head>`), BASE).findings;

describe('a page', () => {
  it('has nothing to report as the build writes it, and names the files it loads', () => {
    expect(readNoise(builtPage(ALPHA), BASE)).toEqual({ findings: [], assets: [PAGE_CSS, PAGE_JS] });
  });

  it('has no style element, no style attribute, no handler and no comment', () => {
    expect(noise('<style>a{}</style><p style="color:red" onclick="x()">x</p><!-- a note -->')).toEqual([
      'has a style element. A page takes its styles from files',
      '<p> has a style attribute. A style belongs to a stylesheet',
      '<p> has the inline handler onclick',
      'has the comment ` a note `',
    ]);
  });

  it('keeps the styles of a drawing, which its own markup holds', () => {
    expect(noise('<svg><rect style="fill:none"></rect></svg>')).toEqual([]);
  });

  it('has no inline script but the 2 scripts of the kit, the one that shows a filter and the JSON-LD block', () => {
    expect(noise('<script>track()</script>')).toEqual(['has an inline script: `track()`. Only the mode script and the column script of the kit, the script that shows the filter of a hub and the JSON-LD block are inline']);
    expect(noise(`<script>${SIDE_PRE_PAINT_SCRIPT}</script>`)).toEqual([]);
    expect(noise(`<script>${SIDE_PRE_PAINT_SCRIPT}<b>track()</script>`)).toHaveLength(1);
    expect(noise(`<script>track();${SIDE_PRE_PAINT_SCRIPT}</script>`)).toHaveLength(1);
    expect(noise(`<script>\n  ${REVEAL}\n</script>`)).toEqual([]);
    expect(noise(`<script>${REVEAL} track();</script>`)).toHaveLength(1);
  });

  it('loads scripts and styles from the build, and scripts as modules', () => {
    expect(inHead(`<script src="${BASE}_astro/x.js"></script>`)).toEqual([`loads ${BASE}_astro/x.js as a classic script. A module does not stop the first paint`]);
    expect(inHead('<script type="module" src="https://cdn.test/x.js"></script><link rel="stylesheet" href="/x.css"><link rel="stylesheet">')).toEqual([
      `loads the script https://cdn.test/x.js, which is no file of the build under ${BASE}_astro/ or ${BASE}diagrams/`,
      `links the stylesheet /x.css, which is no file of the build under ${BASE}_astro/ or ${BASE}diagrams/`,
      `links the stylesheet , which is no file of the build under ${BASE}_astro/ or ${BASE}diagrams/`,
    ]);
  });

  it('has one main element, and one knowledge region inside it when it is a page of the knowledge base', () => {
    expect(noise('</article></main><main>')).toEqual(['has 2 <main> elements. A page has one']);
    expect(noise('<div data-kb-region></div>')).toEqual(['has 1 element(s) with data-kb-region. A page of the knowledge base has one and any other page none']);
    const outside = builtPage(ALPHA).replace('<main id="main" tabindex="-1">', '<main></main><div>').replace('</main></body>', '</div></body>');
    expect(readNoise(outside, BASE).findings).toEqual(['has its knowledge region outside <main>']);
  });

  it('links the stylesheet of each diagram style it shows, and no other', () => {
    const link = `<link rel="stylesheet" href="${BASE}diagrams/${STYLE}.css">`;
    expect(noise(`<svg data-diagram="${STYLE}"></svg>`)).toEqual([`has a diagram of the style ${STYLE} and does not link ${BASE}diagrams/${STYLE}.css`]);
    expect(inHead(link)).toEqual([`links ${BASE}diagrams/${STYLE}.css and has no diagram of that style`]);
    expect(noise(`${link}<svg data-diagram="${STYLE}"></svg>`)).toEqual([]);
  });
});

describe('the gate', () => {
  it('passes a clean site', async () => {
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toBe('[site-absence] 7 pages: one knowledge region on each page of the knowledge base, no inline style, handler, comment or unknown script, and 2 assets that a page loads');
  });

  it('names a finding once for each page', async () => {
    sb.write('site/dist/index.html', builtPage({ ...HOME, body: '<!--x--><!--x-->' }));
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err).toBe('[site-absence] FAIL site/dist/index.html: has the comment `x`');
  });

  it('names a file that no page loads, one that a page loads and the build did not write, and follows an import', async () => {
    sb.write(`site/dist/${PAGE_JS}`, 'import"./part.abc.js";import("/software-design-atlas/_astro/lazy.js")');
    sb.write('site/dist/_astro/part.abc.js', '');
    sb.write('site/dist/_astro/lazy.js', '');
    sb.write('site/dist/_astro/old.js', '');
    sb.rm(`site/dist/${PAGE_CSS}`);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err.split('\n')).toEqual([
      `[site-absence] FAIL site/dist/${PAGE_CSS}: is loaded by a page and was not built`,
      '[site-absence] FAIL site/dist/_astro/old.js: is a file that no page loads',
    ]);
  });

  it('asks for a build when there is none, and is misused by an unknown flag', async () => {
    expectFail(await sb.run(spec, ['--dist', '']), "no built page under ''");
    expectFail(await sb.run(spec, ['--dist', 'none']), 'no built page under none. Build the site first: make site-build');
    expectMisuse(await sb.run(spec, ['--nope']));
  });
});
