import fs from 'node:fs';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SCHEMA_DIR } from '../contract/contract.js';
import { expectFail, expectMisuse, expectPass, makeSandbox, type Captured, type Sandbox } from '../lib/sandbox.js';
import { spec as searchPass } from '../site/gen-search-index.js';
import { writeAstroSite } from '../site/parity-fixtures.js';
import { builtSite } from '../site/site-fixtures.js';
import { spec as publishPass } from '../site/site-publish.js';
import { spec as ragPass } from '../site/site-rag.js';
import { alternatesOf, readPayload, SCHEMA_FINDINGS_SHOWN, spec } from './check-site-files.js';
import { REAL_TREE_TIMEOUT } from '../lib/fixtures.js';

let base: Sandbox;
let sb: Sandbox;

beforeAll(async () => {
  base = makeSandbox();
  writeAstroSite(base);
  expectPass(await base.run(publishPass));
  expectPass(await base.run(searchPass));
  expectPass(await base.run(ragPass));
}, REAL_TREE_TIMEOUT);
afterAll(() => base.cleanup());

beforeEach(() => {
  sb = makeSandbox();
  fs.cpSync(base.dir, sb.dir, { recursive: true, filter: (src) => path.basename(src) !== '.git' });
});
afterEach(() => sb.cleanup());

const DIST = 'site/dist';
const PAGE = `${DIST}/patterns/distributed/resilience/breaker`;
const found = (r: Captured): string[] => r.err.split('\n').map((line) => line.replace('[site-files] FAIL ', ''));

function edit(file: string, from: string | RegExp, to: string): void {
  const text = sb.read(file);
  const next = text.replace(from, to);
  expect(next, file).not.toBe(text);
  sb.write(file, next);
}

async function only(...lines: string[]): Promise<void> {
  const r = await sb.run(spec);
  expectFail(r);
  expect(found(r)).toEqual(lines);
}

describe('the files that machines read', () => {
  it('pass when the build wrote each one from the knowledge base', async () => {
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toMatch(/^\[site-files\] 14 pages: search finds each one, 13 markdown sources match docs\/, and 12 records, index\.json, graph\.json, openapi\.json, llms\.txt, llms-full\.txt and \d+ schemas match the knowledge base$/);
  });

  it('pass in a tree with no knowledge base, which has no records', async () => {
    const plain = makeSandbox();
    try {
      builtSite(plain);
      const r = await plain.run(spec);
      expectPass(r);
      expect(r.out).toBe('[site-files] 7 pages: search finds each one, 3 markdown sources match docs/');
    } finally {
      plain.cleanup();
    }
  });
});

describe('the search file', () => {
  it('is named when it is missing, or is no list of pages', async () => {
    sb.rm(`${DIST}/search-index.json`);
    await only(`${DIST}/search-index.json: is missing. The build writes it. Run make site-build`);
    sb.write(`${DIST}/search-index.json`, '{}');
    await only(`${DIST}/search-index.json: is not a JSON object with a \`pages\` list. tools/src/site/gen-search-index.ts writes that shape`);
    expect(readPayload('{ nope')).toBeNull();
  });

  it('is named with each page it leaves out and each page that was not built', async () => {
    edit(`${DIST}/search-index.json`, '"/hazards/storm.html"', '"/hazards/gone.html"');
    await only(
      `${DIST}/hazards/storm.html: is a built page that search-index.json does not list, so search cannot find it`,
      `${DIST}/search-index.json: lists /hazards/gone.html, and no such page was built`,
    );
  });
});

describe('the markdown beside a page', () => {
  it('is named when it is missing, changed or owned by no page', async () => {
    sb.rm(`${PAGE}.md`);
    sb.write(`${DIST}/hazards/storm.md`, 'changed\n');
    sb.write(`${DIST}/extra.md`, 'x\n');
    await only(
      `${PAGE}.md: is missing. The build writes it. Run make site-build`,
      `${DIST}/hazards/storm.md: differs from docs/hazards/storm.md. Run make site-build`,
      `${DIST}/extra.md: is a markdown file that no page of docs/ owns`,
      `${DIST}/llms.txt: links patterns/distributed/resilience/breaker.md, and no such file was built`,
    );
  });

  it('is named with its page when the source is gone from docs/', async () => {
    const structure = JSON.parse(sb.read('docs/data/site-structure.json')) as { areas: { pages: { source: string }[] }[] };
    const row = structure.areas.flatMap((area) => area.pages).find((page) => page.source.endsWith('notes.md')) as { source: string };
    sb.rm(row.source);
    expectFail(await sb.run(spec), `${DIST}/reference/notes.html: its source ${row.source} is not in the repository`);
  });
});

describe('index.json', () => {
  it('is named when it is missing or is no JSON', async () => {
    sb.rm(`${DIST}/index.json`);
    await only(`${DIST}/index.json: is missing. The build writes it. Run make site-build`, `${DIST}/llms.txt: links index.json, and no such file was built`);
    sb.write(`${DIST}/index.json`, '{ nope');
    const r = await sb.run(spec);
    expect(found(r)).toHaveLength(1);
    expect(found(r)[0]).toMatch(/^site\/dist\/index\.json: is not valid JSON: /);
  });

  it('is held to its closed schema, and the findings past the limit are counted', async () => {
    const index = JSON.parse(sb.read(`${DIST}/index.json`)) as { pages: Record<string, unknown>[] };
    for (const entry of index.pages.slice(0, SCHEMA_FINDINGS_SHOWN + 2)) entry['extra'] = 1;
    sb.write(`${DIST}/index.json`, JSON.stringify(index));
    const r = await sb.run(spec);
    expect(found(r)).toHaveLength(SCHEMA_FINDINGS_SHOWN + 1);
    expect(found(r)[0]).toMatch(/breaks kb-index-1: .*"extra"/);
    expect(found(r).at(-1)).toBe(`${DIST}/index.json: breaks kb-index-1 in 2 more place(s)`);
  });

  it('is named when its schema is not in the repository', async () => {
    sb.rm(`${SCHEMA_DIR}/kb-index-1.json`);
    expectFail(await sb.run(spec), `${SCHEMA_DIR}/kb-index-1.json: is missing. index.json is held to it`);
  });

  it('is named with an entry that differs from its record, one that is absent and one that takes facts it does not have', async () => {
    const index = JSON.parse(sb.read(`${DIST}/index.json`)) as { pages: Record<string, unknown>[] };
    const at = (route: string): Record<string, unknown> => index.pages.find((entry) => entry['route'] === route) as Record<string, unknown>;
    at('/patterns/distributed/resilience/breaker.html')['band'] = 'other';
    at('/reference/notes.html')['band'] = 'other';
    index.pages = index.pages.filter((entry) => entry['route'] !== '/hazards/storm.html');
    sb.write(`${DIST}/index.json`, JSON.stringify(index));
    await only(
      `${DIST}/index.json: /patterns/distributed/resilience/breaker.html: band is "other", and the record of the page says "distributed"`,
      `${DIST}/index.json: has no entry for /hazards/storm.html, a page of the knowledge base`,
      `${DIST}/index.json: /reference/notes.html: names band, but it is no page of the knowledge base`,
      `${DIST}/hazards/storm.json: is a JSON file that no entry of index.json names as its record`,
    );
  });
});

describe('the files of the retrieval contract', () => {
  it('are named when one is missing or changed', async () => {
    sb.rm(`${DIST}/graph.json`);
    sb.write(`${PAGE}.json`, '{}\n');
    sb.write(`${DIST}/openapi.json`, '{}\n');
    sb.write(`${DIST}/schema/kb-index-1.json`, '{}\n');
    await only(
      `${PAGE}.json: differs from what \`kb.mjs record breaker\` prints. Run make site-build`,
      `${DIST}/graph.json: is missing. The build writes it. Run make site-build`,
      `${DIST}/openapi.json: differs from the OpenAPI document that \`make http\` serves. Run make site-build`,
      `${DIST}/schema/kb-index-1.json: differs from ${SCHEMA_DIR}/kb-index-1.json. Run make site-build`,
      `${DIST}/llms.txt: links graph.json, and no such file was built`,
    );
  });

  it('are the only JSON files: a stray one is named, and the corpus of the RAG gate is not', async () => {
    sb.write(`${DIST}/old.json`, '{}');
    sb.write(`${DIST}/schema/old.json`, '{}');
    sb.write(`${DIST}/rag/rag.json`, '{}');
    await only(
      `${DIST}/old.json: is a JSON file that no entry of index.json names as its record`,
      `${DIST}/schema/old.json: is no file of ${SCHEMA_DIR}`,
    );
  });

  it('are linked from llms.txt, and each link opens a file', async () => {
    sb.write(`${DIST}/llms-full.txt`, 'x');
    sb.rm(`${DIST}/hazards/storm.md`);
    const r = await sb.run(spec);
    expectFail(r, `${DIST}/llms-full.txt: differs from the markdown of every page, each after its marker line`);
    expectFail(r, /site\/dist\/llms\.txt: links \S*hazards\/storm\.md, and no such file was built/);
  });

  it('are named when the knowledge base itself cannot be read', async () => {
    sb.rm('docs/hazards/storm.md');
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err).toContain('storm');
  });
});

describe('the alternate links of a head', () => {
  it('are the markdown and the record of the page itself', async () => {
    edit(`${PAGE}.html`, 'breaker.md"', 'retry.md"');
    edit(`${DIST}/reference/notes.html`, '</head>', '<link rel="alternate" type="application/json" href="/software-design-atlas/x.json"></head>');
    const at = '/software-design-atlas/patterns/distributed/resilience';
    await only(
      `${PAGE}.html: its head has no alternate link \`text/markdown ${at}/breaker.md\`. site/src/layouts/Page.astro writes it`,
      `${PAGE}.html: its head has the alternate link \`text/markdown ${at}/retry.md\`, which is no file of this page`,
      `${DIST}/reference/notes.html: its head has the alternate link \`application/json /software-design-atlas/x.json\`, which is no file of this page`,
    );
  });

  it('are read from link elements of the two types only', () => {
    expect(alternatesOf('<link rel="alternate" type="application/rss+xml" href="r"><link rel="icon" href="i"><link rel="alternate" href="n"><link rel="alternate" type="text/markdown">')).toEqual(['text/markdown ']);
  });
});

describe('the command', () => {
  it('asks for a build when there is none, and reads another folder with --dist', async () => {
    expectFail(await sb.run(spec, ['--dist', '']), "no built page under ''. Build the site first: make site-build");
    fs.renameSync(path.join(sb.dir, DIST), path.join(sb.dir, 'out'));
    expectFail(await sb.run(spec), 'no built page under site/dist');
    expectPass(await sb.run(spec, ['--dist', 'out']));
    expectMisuse(await sb.run(spec, ['--nope']));
  });
});
