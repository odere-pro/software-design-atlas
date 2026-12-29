/**
 * The folder stubs: a hub's folder address leads to the hub, from disk and from
 * a server.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { spec, stubFor } from './site-folder-stubs.js';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
});
afterEach(() => sb.cleanup());

const hub = { description: 'd', intro: 'i', tags: [] };
const STRUCTURE = {
  version: 1,
  updated: '2026-01-01',
  note: 'n',
  areas: [
    { id: 'patterns', label: 'Patterns', hub, pages: [] },
    { id: 'patterns-net', label: 'Net & <more>', nestUnder: 'patterns', hub, pages: [] },
    { id: 'flat', label: 'Flat', hub, pages: [] },
  ],
};

describe('site-folder-stubs', () => {
  it('writes a stub for each hub with a folder of its name, and for no other', async () => {
    sb.write('docs/data/site-structure.json', JSON.stringify(STRUCTURE));
    sb.write('site/dist/patterns.html', 'hub');
    sb.write('site/dist/patterns/net.html', 'hub');
    sb.write('site/dist/patterns/net/one.html', 'page');
    sb.write('site/dist/flat.html', 'hub');
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toBe('[site-folder-stubs] 2 hub folder(s) lead to their hub');
    expect(sb.read('site/dist/patterns/index.html')).toContain('content="0; url=../patterns.html"');
    expect(sb.read('site/dist/patterns/net/index.html')).toContain('<a href="../net.html">Net &amp; &lt;more&gt;</a>');
    expect(sb.exists('site/dist/flat/index.html')).toBe(false);
  });

  it('names the hub as canonical and keeps itself out of search', () => {
    const html = stubFor('/a/b.html', 'B', new URL('https://x.test/kb/'));
    expect(html).toContain('<link rel="canonical" href="https://x.test/kb/a/b.html">');
    expect(html).toContain('<meta name="robots" content="noindex">');
  });

  it('asks for a build when there is none, and refuses an unknown flag', async () => {
    expectFail(await sb.run(spec), 'build it first');
    expectMisuse(await sb.run(spec, ['--nope']));
  });
});
