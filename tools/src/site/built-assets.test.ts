import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { pageAssets, pruneAssets, reachable, shippedAssets } from './built-assets.js';

let sb: Sandbox;
let dist: string;
beforeEach(() => {
  sb = makeSandbox();
  dist = path.join(sb.dir, 'dist');
});
afterEach(() => sb.cleanup());

function ship(files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) sb.write(`dist/${file}`, text);
}

describe('the assets of a page', () => {
  it('are the scripts and stylesheets of the build that it names', () => {
    const html = '<link href="/atlas/_astro/a.css"><script src="/atlas/_astro/b.js"></script><link href="/atlas/diagrams/diagram-0a1.css"><img src="/atlas/og.png"><a href="/other/_astro/c.js"></a>';
    expect(pageAssets(html, '/atlas/')).toEqual(['_astro/a.css', '_astro/b.js', 'diagrams/diagram-0a1.css']);
  });
});

describe('the assets of the build', () => {
  it('are none in a build with no asset folder', () => {
    sb.mkdir('dist');
    expect(shippedAssets(dist)).toEqual([]);
  });

  it('reach the files that they import, and stop at one that was not built', () => {
    ship({
      '_astro/a.js': 'import{x}from"./b.js";import("/atlas/_astro/c.js");',
      '_astro/b.js': 'import "./a.js"; const s = "./gone.js";',
      '_astro/c.js': '',
      '_astro/d.js': '',
      '_astro/a.css': '@import url(e.css);',
      '_astro/e.css': '',
    });
    expect([...reachable(dist, ['_astro/a.js', '_astro/a.css'])].sort()).toEqual(['_astro/a.css', '_astro/a.js', '_astro/b.js', '_astro/c.js', '_astro/e.css']);
  });

  it('lose each file that no page reaches, and nothing else', () => {
    ship({ '_astro/a.js': '', '_astro/old.js': '', '_astro/font.woff2': '', 'diagrams/diagram-0a.css': '', 'diagrams/diagram-0b.css': '' });
    expect(pruneAssets(dist, ['_astro/a.js', 'diagrams/diagram-0a.css'])).toEqual(['_astro/old.js', 'diagrams/diagram-0b.css']);
    expect(shippedAssets(dist)).toEqual(['_astro/a.js', 'diagrams/diagram-0a.css']);
    expect(sb.exists('dist/_astro/font.woff2')).toBe(true);
  });
});
