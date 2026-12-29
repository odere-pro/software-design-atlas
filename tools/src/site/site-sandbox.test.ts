import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { spec as absenceGate } from '../gates/check-site-absence.js';
import { spec as filesGate } from '../gates/check-site-files.js';
import { spec as linksGate } from '../gates/check-site-links.js';
import { spec as parityGate } from '../gates/check-site-parity.js';
import { spec as ragGate } from '../gates/check-site-rag.js';
import { spec as seoGate } from '../gates/check-site-seo.js';
import { attrValue, jsonLdBlocks, metaContent, parseAttrs, tags } from '../lib/built-page.js';
import { expectFail, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { publicRoot } from './site-output.js';
import { buildSite, COPIED, postbuild, SANDBOX_CONFIG, siteSandbox, type SiteBuild } from './site-sandbox.js';

const PAGE = 'patterns/distributed/resilience/breaker';
const COMMITTED = '2021-03-04T05:06:07+02:00';
const BUILD_MS = 600_000;

let sb: Sandbox;
let build: SiteBuild;

function commitAt(date: string): void {
  const env = { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date };
  for (const args of [['add', '--', `docs/${PAGE}.md`], ['commit', '-q', '-m', 'the page']]) {
    const r = spawnSync('git', args, { cwd: sb.dir, env, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in the sandbox: ${r.stderr}`);
  }
}

function filesOf(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) out.set(path.relative(dir, path.join(entry.parentPath, entry.name)), fs.readFileSync(path.join(entry.parentPath, entry.name)));
  }
  return out;
}

const dist = (file: string): string => sb.read(`site/dist/${file}`);

const structuredData = (): Record<string, unknown> => JSON.parse(jsonLdBlocks(dist(`${PAGE}.html`))[0] as string) as Record<string, unknown>;

beforeAll(() => {
  sb = makeSandbox();
  siteSandbox(sb);
  sb.write(`docs/${PAGE}.md`, `${sb.read(`docs/${PAGE}.md`)}\n`);
  commitAt(COMMITTED);
  build = buildSite(sb);
  if (build.status !== 0) throw new Error(`the build failed (exit ${String(build.status)}):\n${build.output}`);
}, BUILD_MS);
afterAll(() => sb.cleanup());

describe('the sandbox', () => {
  it('holds a copy of what the build reads and a link to the packages, and changes one setting of Astro', () => {
    for (const p of COPIED) expect(sb.exists(p), p).toBe(true);
    expect(fs.lstatSync(path.join(sb.dir, 'node_modules')).isSymbolicLink()).toBe(true);
    expect(sb.read('site/astro.sandbox.ts')).toBe(SANDBOX_CONFIG);
  });
});

describe('a build of the site from the sources of this checkout', () => {
  it('publishes the pages, then the search file, the corpus and the folder pages, and leaves the checkout clean', () => {
    expect(build.steps.map((step) => step.name)).toEqual(['astro build', 'postbuild']);
    const said = (build.steps[1]?.output ?? '').split('\n').flatMap((line) => /^\[([\w-]+)\]/.exec(line)?.[1] ?? []);
    expect(said).toEqual(['site-publish', 'gen-search-index', 'site-rag-pass', 'site-folder-stubs']);
    expect(sb.git('status', '--porcelain').stdout).toBe('');
  });

  it.each([filesGate, parityGate, absenceGate, ragGate, seoGate].map((gate) => [gate.name, gate] as const))('passes %s', async (_name, gate) => {
    expectPass(await sb.run(gate));
  });

  it('has only the two dead links that the fixture page holds', async () => {
    const r = await sb.run(linksGate);
    expectFail(r);
    expect(r.err.split('\n')).toEqual([expect.stringContaining('docs/patterns/distributed/resilience/notes.txt is no file in this repository'), expect.stringContaining('patterns/nowhere.html does not exist')]);
  });

  it('puts each address, and each page of the sitemap, under the root the site is served from', () => {
    const own = `${publicRoot().href}${PAGE}.html`;
    const html = dist(`${PAGE}.html`);
    const canonical = [...tags(html)].find((t) => t.name === 'link' && attrValue(parseAttrs(t.source), 'rel') === 'canonical');
    expect(attrValue(parseAttrs(canonical?.source ?? ''), 'href')).toBe(own);
    expect(structuredData()['url']).toBe(own);
    const listed = [...dist('sitemap-0.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1] as string);
    expect(listed).toContain(own);
    expect(listed.filter((loc) => !loc.startsWith(publicRoot().href))).toEqual([]);
  });

  it('dates a page from the last commit of its file under docs/', () => {
    expect(structuredData()['dateModified']).toBe(COMMITTED);
  });

  it('gives the same bytes when the steps after Astro run a second time', () => {
    const before = filesOf(path.join(sb.dir, 'site/dist'));
    const again = postbuild(sb);
    expect(again.status, again.output).toBe(0);
    const after = filesOf(path.join(sb.dir, 'site/dist'));
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [file, bytes] of before) expect(after.get(file)?.equals(bytes), file).toBe(true);
  });
});

describe('a second build', () => {
  it('takes a changed tag to the head, the record, the manifest and the search file, and leaves out the date when there is no git', { timeout: BUILD_MS }, () => {
    const source = `docs/${PAGE}.md`;
    const was = metaContent(dist(`${PAGE}.html`), 'kb:tags') ?? '';
    const now = was.split(',').slice(0, 1);
    expect(was.split(',').length).toBeGreaterThan(1);
    sb.write(source, sb.read(source).replace(/^tags: .*$/m, `tags: [${now.join(', ')}]`));

    const second = buildSite(sb, { noVersionControl: true });
    expect(second.status, second.output).toBe(0);
    expect(metaContent(dist(`${PAGE}.html`), 'kb:tags')).toBe(now.join(','));
    for (const file of ['index.json', 'search-index.json']) {
      const { pages } = JSON.parse(dist(file)) as { pages: { route: string; tags: string[] }[] };
      expect(pages.find((page) => page.route === `/${PAGE}.html`)?.tags, file).toEqual(now);
    }
    expect((JSON.parse(dist(`${PAGE}.json`)) as { tags: string[] }).tags).toEqual(now);
    expect(structuredData()).not.toHaveProperty('dateModified');
  });
});

describe('a build that fails', () => {
  it('stops before the steps after Astro', { timeout: BUILD_MS }, () => {
    sb.write('site/src/pages/broken.astro', "---\nthrow new Error('a planted fault');\n---\n");
    const failed = buildSite(sb);
    expect(failed.status).not.toBe(0);
    expect(failed.steps.map((step) => step.name)).toEqual(['astro build']);
    expect(failed.output).toContain('a planted fault');
  });
});
