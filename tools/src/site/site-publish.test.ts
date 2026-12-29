import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { writeAstroSite } from './parity-fixtures.js';
import { builtPage, builtSite, publishedUrl } from './site-fixtures.js';
import { manifestOrder, spec, type IndexEntry } from './site-publish.js';

const DIST = 'site/dist';
const ALPHA = '/patterns/caching/alpha.html';

interface Manifest {
  readonly contract: string;
  readonly generator: string;
  readonly pages: readonly IndexEntry[];
}

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
});
afterEach(() => sb.cleanup());

const manifest = (): Manifest => JSON.parse(sb.read(`${DIST}/index.json`)) as Manifest;

describe('publishing a tree with no knowledge base', () => {
  beforeEach(() => {
    builtSite(sb);
    sb.rm(`${DIST}/index.json`);
  });

  it('writes the manifest, home first and then in the order of the areas', async () => {
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toMatch(/^\[site-publish\] \d+ page\(s\) listed in index\.json, \d+ markdown source\(s\) copied, 0 unused asset\(s\) removed$/);
    const { contract, generator, pages } = manifest();
    expect(contract).toBe('kb-index/1');
    expect(generator).toBe('tools/src/site/site-publish.ts');
    expect(pages[0]?.route).toBe('/index.html');
    const alpha = pages.find((page) => page.route === ALPHA);
    expect(alpha).toMatchObject({ title: 'Alpha', area: 'caching', markdown: '/patterns/caching/alpha.md', record: null });
    expect(pages.find((page) => page.route === '/patterns.html')).not.toHaveProperty('markdown');
  });

  it('writes the same bytes on a second run', async () => {
    expectPass(await sb.run(spec));
    const first = sb.read(`${DIST}/index.json`);
    expectPass(await sb.run(spec));
    expect(sb.read(`${DIST}/index.json`)).toBe(first);
  });

  it('copies each source beside its page, and removes a markdown file that no page owns but not the corpus', async () => {
    sb.write(`${DIST}/patterns/caching/alpha.md`, 'old');
    sb.write(`${DIST}/patterns/caching/gone.md`, 'old');
    sb.write(`${DIST}/rag/x.md`, 'corpus');
    expectPass(await sb.run(spec, ['--quiet']));
    expect(sb.read(`${DIST}/patterns/caching/alpha.md`)).toContain('# Alpha');
    expect(sb.exists(`${DIST}/patterns/caching/gone.md`)).toBe(false);
    expect(sb.exists(`${DIST}/rag/x.md`)).toBe(true);
  });

  it('copies no source for a page that was not built', async () => {
    sb.rm(`${DIST}${ALPHA}`);
    sb.rm(`${DIST}/patterns/caching/alpha.md`);
    expectPass(await sb.run(spec));
    expect(sb.exists(`${DIST}/patterns/caching/alpha.md`)).toBe(false);
  });

  it('dates the sitemap, and removes an asset that no page loads', async () => {
    sb.write(`${DIST}${ALPHA}`, sb.read(`${DIST}${ALPHA}`).replace('"headline"', '"dateModified":"2026-12-01","headline"'));
    sb.write(`${DIST}/sitemap-0.xml`, `<urlset><url><loc>${publishedUrl(ALPHA).replace(/\.html$/, '')}</loc></url></urlset>`);
    sb.write(`${DIST}/_astro/old.js`, '');
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toContain('1 unused asset(s) removed');
    expect(sb.exists(`${DIST}/_astro/old.js`)).toBe(false);
    expect(sb.read(`${DIST}/sitemap-0.xml`)).toBe(`<urlset><url><loc>${publishedUrl(ALPHA)}</loc><lastmod>2026-12-01</lastmod></url></urlset>`);
  });

  it('fails on a page with a broken head, and writes nothing', async () => {
    sb.write(`${DIST}${ALPHA}`, builtPage({ route: ALPHA, title: 'Alpha', area: '', body: '' }));
    expectFail(await sb.run(spec), `site/dist${ALPHA}: has no kb:area in its head`);
    expect(sb.exists(`${DIST}/index.json`)).toBe(false);
  });

  it('fails when the source of a built page is gone', async () => {
    const source = manifestSource();
    sb.rm(source);
    expectFail(await sb.run(spec), `its source ${source} is not in the repository`);
    expect(sb.exists(`${DIST}/index.json`)).toBe(false);
  });

  it('fails with no built site, and reads another folder when asked', async () => {
    expectFail(await sb.run(spec, ['--dist', 'none']), 'no built page under none. Build the site first: make site-build');
    expectMisuse(await sb.run(spec, ['--nope']));
  });
});

function manifestSource(): string {
  const structure = JSON.parse(sb.read('docs/data/site-structure.json')) as { areas: { pages: { slug: string; source: string }[] }[] };
  return structure.areas.flatMap((area) => area.pages).find((page) => page.slug === 'alpha')?.source as string;
}

describe('publishing the knowledge base', () => {
  const BREAKER = '/patterns/distributed/resilience/breaker';
  beforeEach(() => writeAstroSite(sb));

  it('writes a record beside each page and the files that list them', async () => {
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toMatch(/12 record\(s\), graph\.json, openapi\.json, llms\.txt, llms-full\.txt and \d+ schema\(s\)/);
    for (const file of [`${BREAKER}.json`, '/graph.json', '/openapi.json', '/llms.txt', '/llms-full.txt', '/schema/kb-record-1.json']) expect(sb.exists(`${DIST}${file}`), file).toBe(true);
    expect(manifest().pages.find((page) => page.route === `${BREAKER}.html`)).toMatchObject({ id: 'breaker', record: `${BREAKER}.json` });
  });

  it('fails on a page that cannot have a record, and names its markdown', async () => {
    const source = 'docs/patterns/distributed/resilience/breaker.md';
    sb.write(source, sb.read(source).replace('<!-- relationships:end -->', ''));
    expectFail(await sb.run(spec), `${source}: its record cannot be built`);
    expect(sb.exists(`${DIST}/index.json`)).toBe(false);
  });

  it('fails when a page of the knowledge base was not built', async () => {
    sb.rm(`${DIST}${BREAKER}.html`);
    expectFail(await sb.run(spec), `site/dist${BREAKER}.html: no HTML was built for this page of the knowledge base`);
    expect(sb.exists(`${DIST}/graph.json`)).toBe(false);
  });
});

describe('the order of the manifest', () => {
  const entry = (route: string, area: string): IndexEntry => ({ route, area }) as IndexEntry;

  it('is home, then the areas as declared, then an area that no list names', () => {
    const pages = [entry('/z.html', 'other'), entry('/b/y.html', 'b'), entry('/b/x.html', 'b'), entry('/a/x.html', 'a'), entry('/index.html', 'b'), entry('/b/x.html', 'b')];
    expect(pages.sort(manifestOrder(['a', 'b'])).map((page) => page.route)).toEqual(['/index.html', '/a/x.html', '/b/x.html', '/b/x.html', '/b/y.html', '/z.html']);
  });
});
