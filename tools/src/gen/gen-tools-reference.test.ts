/**
 * The tools reference page: rendered whole from the operation table, stamped,
 * its examples made on all three surfaces over the Atlas itself (reindex over
 * the record fixture), and never written when the surfaces disagree.
 */

import fs from 'node:fs';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { argProblem, cliLineOf, OPS, type OpName } from '../kb/ops.js';
import { REAL_TREE_TIMEOUT } from '../lib/fixtures.js';
import { fileStamp } from '../lib/generated.js';
import { expectFail, expectMisuse, expectPass, makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';

import { agreed, answersIn, EXAMPLES, FIX, GENERATOR, normalized, OUT, REINDEX_NOTE, render, SHOWN_LINES, shownAnswer, spec, SRC } from './gen-tools-reference.js';

describe('gen-tools-reference', () => {
  let sb: Sandbox;
  // The Atlas's pages and data, borrowed read-only; docs/reference stays the
  // sandbox's own, so the page the generator writes never lands in the tree.
  // An empty node_modules gives the sandbox its own disk cache
  // (tools/src/kb/disk-cache.ts): without one, find parses every page on
  // each surface of each run.
  beforeAll(() => {
    sb = makeSandbox();
    sb.linkRepo(...fs.readdirSync(`${REPO_ROOT}/docs`).filter((n) => n !== 'reference').map((n) => `docs/${n}`));
    sb.mkdir('docs/reference');
    sb.mkdir('node_modules');
  });
  afterAll(() => sb.cleanup());

  it('writes the page, then finds it fresh under --check; a second run changes no byte', async () => {
    const wrote = await sb.run(spec);
    expectPass(wrote);
    expect(wrote.out).toBe(`[tools-reference-fresh] wrote 1 of 1 file: ${OUT} (9 operations on 3 surfaces)`);
    const page = sb.read(OUT);
    expect(page).toContain(fileStamp(GENERATOR, SRC));
    const again = await sb.run(spec);
    expect(again.out).toBe(`[tools-reference-fresh] wrote 0 of 1 file: ${OUT} already matches ${SRC}`);
    expect(sb.read(OUT)).toBe(page);
    const check = await sb.run(spec, ['--check']);
    expectPass(check);
    expect(check.out).toBe(`[tools-reference-fresh] ${OUT} is in sync with ${SRC} (9 operations on 3 surfaces)`);
  }, REAL_TREE_TIMEOUT);

  it('fails a page whose recorded answer moved, naming the repair, and writes nothing', async () => {
    const edited = sb.read(OUT).replace('"lane": "keyword"', '"lane": "hybrid"');
    sb.write(OUT, edited);
    const r = await sb.run(spec, ['--check']);
    expectFail(r, FIX);
    expect(sb.read(OUT)).toBe(edited);
  }, REAL_TREE_TIMEOUT);

  it('leaves a page it did not stamp alone, and exits 2 on an unknown flag', async () => {
    sb.write(OUT, '# hand-written\n');
    const r = await sb.run(spec);
    expect(r.out).toBe(`[tools-reference-fresh] left ${OUT} alone: it does not carry this generator's stamp`);
    expect(sb.read(OUT)).toBe('# hand-written\n');
    expectMisuse(await sb.run(spec, ['--chekc']));
  }, REAL_TREE_TIMEOUT);
});

describe('the examples', () => {
  it('gives every operation one example its own schema takes', () => {
    expect(Object.keys(EXAMPLES)).toEqual(OPS.map((o) => o.name));
    for (const o of OPS) expect(argProblem(o, EXAMPLES[o.name]), o.name).toBeNull();
  });

  it('builds each example over the Atlas from the one kb.mjs <op> --help prints, and names a fixture page only for reindex', () => {
    for (const o of OPS) {
      if (o.name === 'reindex') continue;
      expect(EXAMPLES[o.name], o.name).toMatchObject(o.example);
    }
    expect(EXAMPLES.get).toMatchObject({ id: 'circuit-breaker' });
    expect(EXAMPLES.reindex).toEqual({ ids: ['breaker'], dry: true });
  });

  it('answers each example with the same bytes on the command line, over MCP and over HTTP, a reindex\'s seconds aside', async () => {
    const tmp = makeSandbox();
    try {
      const answers = await answersIn(REPO_ROOT, tmp.dir);
      expect([...answers.keys()]).toEqual(OPS.map((o) => o.name));
      for (const [op, a] of answers) {
        expect(a.cli.startsWith('exit '), `${op}: ${a.cli}`).toBe(false);
        expect(agreed(op, a), op).toEqual({ text: normalized(a.cli) });
      }
    } finally {
      tmp.cleanup();
    }
  }, REAL_TREE_TIMEOUT);

  it('names the surface that disagrees, and sets the clock\'s seconds to 0 before it compares', () => {
    const op: OpName = 'reindex';
    expect(agreed(op, { cli: '{"seconds": 0.3}', mcp: '{"seconds": 0.1}', http: '{"seconds": 1}' })).toEqual({ text: '{"seconds": 0}' });
    expect(agreed(op, { cli: '{"a": 1}', mcp: '{"a": 2}', http: '{"a": 1}' })).toEqual({ problem: `reindex: the MCP answer differs from kb.mjs's for ${JSON.stringify(EXAMPLES.reindex)}` });
    expect(agreed(op, { cli: '{"a": 1}', mcp: '{"a": 1}', http: 'HTTP 500: {}' })).toEqual({ problem: `reindex: the HTTP answer differs from kb.mjs's for ${JSON.stringify(EXAMPLES.reindex)}` });
  });
});

describe('the page', () => {
  it('shows an answer pretty-printed, cut to its first lines, with how many more and the hash of the whole', () => {
    const long = JSON.stringify({ items: Array.from({ length: 60 }, (_, i) => i) });
    const shown = shownAnswer(long);
    expect(shown[0]).toBe('```json');
    expect(shown.indexOf('```', 1)).toBe(SHOWN_LINES + 1);
    expect(shown.at(-1)).toMatch(/^… 24 more lines\. The whole answer, as each surface sends it, has the sha256 `[0-9a-f]{16}…`\.$/);
    expect(shownAnswer('{"a":1}').at(-1)).toMatch(/^The whole answer/);
    expect(shownAnswer('{"a":[1,2]}').at(-1)).not.toBe(shownAnswer('{"a":[1,3]}').at(-1));
  });

  it('gives every operation a section with its arguments, the call on three surfaces and its answer', () => {
    const page = render(new Map(OPS.map((o) => [o.name, '{"ok": true}'])));
    for (const o of OPS) {
      expect(page, o.name).toContain(`## ${o.name}: ${o.title}`);
      expect(page, o.name).toContain(`\`\`\`bash\n${cliLineOf(o, EXAMPLES[o.name])}\n\`\`\``);
      expect(page, o.name).toContain(`localhost:8787/tools/atlas_${o.name} -d '${JSON.stringify(EXAMPLES[o.name])}'`);
      expect(page, o.name).toContain(`"params":{"name":"atlas_${o.name}","arguments":${JSON.stringify(EXAMPLES[o.name])}}}' | make mcp`);
      for (const key of Object.keys(o.args)) expect(page, `${o.name} ${key}`).toContain(`| \`${key}\``);
    }
    expect(page).toContain('-H "authorization: Bearer $ATLAS_HTTP_TOKEN" localhost:8787/tools/atlas_reindex');
    expect(page.match(/fixture store, the record fixture/g)).toHaveLength(1);
    expect(page.indexOf(REINDEX_NOTE)).toBeGreaterThan(page.indexOf('### What reindex answers'));
    expect(page).not.toContain('Bearer $ATLAS_HTTP_TOKEN" localhost:8787/tools/atlas_find');
  });
});
