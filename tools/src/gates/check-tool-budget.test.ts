/**
 * The tool budget gate (tools/src/gates/check-tool-budget.ts) over the kb
 * record fixture: a pass with a shape for every tool, a call over a planted
 * tiny ceiling, a call the knowledge base refuses and a refusal measured as
 * an answer, a tool no shape names, the tool that writes measured on a dry
 * run against a store outside the tree, the paths past each ceiling and at a
 * `take` that matches nothing, and misuse for a budgets file that is missing
 * or not its shape, for a writing shape that is not dry and for a path that
 * writes.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeRecordFixture } from '../lib/fixtures.js';
import { expectFail, expectMisuse, expectPass, makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { Atlas, listedTool, TOOLS, type Tool } from '../mcp/server.js';
import { BUDGETS_FILE, budgetsOf, spec } from './check-tool-budget.js';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  writeRecordFixture(sb.dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  sb.cleanup();
});

const HEAD = { version: 1, updated: '2026-11-08', note: 'The fixture budgets.' };

/** A path over the fixture page: its usage block, then a check of the citation that block ends with. */
const CITED = {
  name: 'cited',
  over: 'pages',
  steps: [
    { tool: 'atlas_get', args: { block: 'usage' }, value: 'id' },
    { tool: 'atlas_resolve', args: {}, take: { cite: '^([a-z0-9-]+#[a-z0-9-]+(?:@[0-9a-f]{8})?)$' } },
  ],
  chars: 5000,
  refusals: 0,
};

/** A budgets file over the fixture: one question, one page, one band, one document, one citation and one path, with these shapes. */
const budgets = (shapes: readonly Record<string, unknown>[], lists: Record<string, unknown> = {}): string =>
  `${JSON.stringify({ ...HEAD, queries: ['threads hang dependency'], pages: ['breaker'], bands: ['distributed'], docs: ['breaker/card'], cites: ['breaker#usage'], paths: [CITED], toolsList: 20000, ...lists, shapes }, null, 2)}\n`;

/** A shape for every tool, each ceiling far over what the fixture answers. */
const ROOMY = [
  { name: 'find-8', tool: 'atlas_find', args: { limit: 8 }, over: 'queries', ceiling: 2500 },
  { name: 'brief', tool: 'atlas_brief', args: {}, over: 'queries', ceiling: 4000 },
  { name: 'get-explain', tool: 'atlas_get', args: { block: 'explain' }, over: 'pages', ceiling: 2500 },
  { name: 'record', tool: 'atlas_record', args: { block: 'tradeoffs' }, over: 'pages', ceiling: 100000 },
  { name: 'related', tool: 'atlas_related', args: {}, over: 'pages', ceiling: 3000 },
  { name: 'resolve', tool: 'atlas_resolve', args: {}, over: 'cites', ceiling: 3000 },
  { name: 'doc', tool: 'atlas_doc', args: {}, over: 'docs', ceiling: 10000 },
  { name: 'ls-band', tool: 'atlas_ls', args: {}, over: 'bands', ceiling: 3000 },
  { name: 'ls-all', tool: 'atlas_ls', args: {}, over: 'none', ceiling: 10000 },
  { name: 'reindex-dry', tool: 'atlas_reindex', args: { dry: true }, over: 'none', ceiling: 1000 },
];

describe('check-tool-budget', () => {
  it('passes a fixture whose every answer is inside its ceiling, naming the largest share', async () => {
    sb.write(BUDGETS_FILE, budgets(ROOMY));
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toMatch(/^\[tool-budget\] 10 calls over 10 call shapes are inside their ceilings; the largest share is \d+%, .*; 1 runs of 1 paths are inside theirs; tools\/list is [\d,]+ of 20,000$/m);
    // The dry reindex wrote nothing to the tree: no corpus, no store, no lock.
    expect(sb.exists('site/dist/rag')).toBe(false);
    expect(sb.exists('tmp')).toBe(false);
  });

  it('exits 2 on a shape of the tool that writes without dry: true', async () => {
    sb.write(BUDGETS_FILE, budgets([...ROOMY.filter((s) => s.tool !== 'atlas_reindex'), { name: 'reindex', tool: 'atlas_reindex', args: {}, over: 'none', ceiling: 1000 }]));
    const r = await sb.run(spec);
    expectMisuse(r);
    expect(r.err).toContain('docs/data/tool-budgets.json: reindex calls atlas_reindex, which writes, without "dry": true');
  });

  it('names a call over `none` without a value, and fills nothing', async () => {
    sb.write(BUDGETS_FILE, budgets([...ROOMY.filter((s) => s.name !== 'ls-all'), { name: 'ls-all', tool: 'atlas_ls', args: {}, over: 'none', ceiling: 10 }]));
    const call = vi.spyOn(Atlas.prototype, 'call');
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err.trim().split('\n')).toEqual([expect.stringMatching(/^\[tool-budget\] FAIL docs\/data\/tool-budgets\.json: atlas_ls \(ls-all\) answers [\d,]+ characters, over its ceiling of 10$/)]);
    expect(call).toHaveBeenCalledWith({ name: 'atlas_ls', arguments: {} });
  });

  it('fails a tools/list longer than its ceiling, reindex counted though the gate has no store', async () => {
    const length = JSON.stringify({ tools: TOOLS.map(listedTool) }).length;
    sb.write(BUDGETS_FILE, budgets(ROOMY, { toolsList: length }));
    expectPass(await sb.run(spec));
    sb.write(BUDGETS_FILE, budgets(ROOMY, { toolsList: length - 1 }));
    expectFail(await sb.run(spec), `[tool-budget] FAIL docs/data/tool-budgets.json: tools/list is ${length.toLocaleString('en-US')} characters, over its ceiling of ${(length - 1).toLocaleString('en-US')}; shorten a tool's description in tools/src/kb/ops.ts`);
  });

  it('fails a tool no shape names', async () => {
    sb.write(BUDGETS_FILE, budgets(ROOMY.filter((s) => s.tool !== 'atlas_doc' && s.tool !== 'atlas_resolve')));
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err.trim().split('\n')).toEqual([
      '[tool-budget] FAIL docs/data/tool-budgets.json: atlas_resolve has no call shape: add one, measured, so its answers have a ceiling',
      '[tool-budget] FAIL docs/data/tool-budgets.json: atlas_doc has no call shape: add one, measured, so its answers have a ceiling',
    ]);
  });

  it('measures a refusal as the answer where the shape says so, and fails it otherwise', async () => {
    const page = { name: 'get-page', tool: 'atlas_get', args: {}, over: 'pages', ceiling: 2000 };
    const others = ROOMY.filter((s) => s.tool !== 'atlas_get');
    vi.spyOn((TOOLS.find((t) => t.name === 'atlas_get') as Tool).op, 'call').mockResolvedValue({ content: [{ type: 'text', text: 'breaker is too long; ask for one block' }], isError: true });
    const paths = [{ ...CITED, steps: [{ tool: 'atlas_related', args: {}, value: 'id' }] }];
    sb.write(BUDGETS_FILE, budgets([...others, { ...page, measureRefusal: true }], { paths }));
    expectPass(await sb.run(spec));
    sb.write(BUDGETS_FILE, budgets([...others, page], { paths }));
    expectFail(await sb.run(spec), '[tool-budget] FAIL docs/data/tool-budgets.json: atlas_get (get-page) for id "breaker" was refused: breaker is too long; ask for one block');
  });

  it('calls atlas_find on the keyword lane whatever the shape asks', async () => {
    sb.write(BUDGETS_FILE, budgets([...ROOMY.filter((s) => s.tool !== 'atlas_find'), { name: 'hybrid', tool: 'atlas_find', args: { lane: 'hybrid' }, over: 'queries', ceiling: 2500 }]));
    const call = vi.spyOn(Atlas.prototype, 'call');
    expectPass(await sb.run(spec));
    expect(call).toHaveBeenCalledWith({ name: 'atlas_find', arguments: { lane: 'keyword', q: 'threads hang dependency' } });
  });

  it('fails a call over a planted tiny ceiling, naming the tool, the shape, the value and both numbers', async () => {
    sb.write(BUDGETS_FILE, budgets([...ROOMY, { name: 'tiny', tool: 'atlas_get', args: { block: 'explain' }, over: 'pages', ceiling: 10 }]));
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.out).toBe('');
    expect(r.err.trim().split('\n')).toEqual([
      expect.stringMatching(/^\[tool-budget\] FAIL docs\/data\/tool-budgets\.json: atlas_get \(tiny\) for id "breaker" answers [\d,]+ characters, over its ceiling of 10$/),
    ]);
  });

  it('fails a call the knowledge base refuses, since a page that is gone measures nothing', async () => {
    sb.write(BUDGETS_FILE, budgets([{ name: 'related', tool: 'atlas_related', args: {}, over: 'pages', ceiling: 3000 }], { pages: ['gone'] }));
    const r = await sb.run(spec);
    expectFail(r, '[tool-budget] FAIL docs/data/tool-budgets.json: atlas_related (related) for id "gone" was refused: unknown id: gone');
    expect(r.err).toContain('has no call shape');
  });

  describe('the paths', () => {
    const withPath = (path: Record<string, unknown>): string => budgets(ROOMY, { paths: [{ ...CITED, ...path }] });

    it('adds up every answer of a run, the first step taking the fixture value and the next one reading the answer before it', async () => {
      sb.write(BUDGETS_FILE, withPath({ chars: 10 }));
      const call = vi.spyOn(Atlas.prototype, 'call');
      const r = await sb.run(spec);
      expectFail(r);
      const usage = await new Atlas(sb.dir).call({ name: 'atlas_get', arguments: { id: 'breaker', block: 'usage' } });
      const cite = /^(breaker#\S+)$/m.exec((usage.content[0] as { text: string }).text)?.[1] as string;
      expect(call).toHaveBeenCalledWith({ name: 'atlas_resolve', arguments: { cite } });
      const checked = await new Atlas(sb.dir).call({ name: 'atlas_resolve', arguments: { cite } });
      const sum = [usage, checked].reduce((n, x) => n + (x.content[0] as { text: string }).text.length, 0).toLocaleString('en-US');
      expect(r.err.trim()).toBe(`[tool-budget] FAIL docs/data/tool-budgets.json: path cited for id "breaker" costs ${sum} characters over 2 calls, past its ceiling of 10`);
    });

    it('counts refusals, and runs once with no value over `none`', async () => {
      const steps = [{ tool: 'atlas_get', args: { id: 'gone' } }, { tool: 'atlas_find', args: { q: 'breaker' } }];
      sb.write(BUDGETS_FILE, withPath({ over: 'none', steps, refusals: 1 }));
      expectPass(await sb.run(spec));
      sb.write(BUDGETS_FILE, withPath({ over: 'none', steps }));
      const r = await sb.run(spec);
      expectFail(r);
      expect(r.err.trim()).toBe('[tool-budget] FAIL docs/data/tool-budgets.json: path cited is refused 1 times, past its ceiling of 0');
    });

    it('fails a step whose `take` matches nothing in the answer before it, and stops the run there', async () => {
      sb.write(BUDGETS_FILE, withPath({ steps: [CITED.steps[0], { tool: 'atlas_resolve', args: {}, take: { cite: '^nothing (x)$' } }] }));
      const call = vi.spyOn(Atlas.prototype, 'call');
      const r = await sb.run(spec);
      expectFail(r);
      expect(r.err.trim()).toBe('[tool-budget] FAIL docs/data/tool-budgets.json: path cited for id "breaker", step 2 (atlas_resolve) finds no "cite" in the answer before it, by /^nothing (x)$/');
      // The one atlas_resolve call is the shape's own.
      expect(call.mock.calls.filter(([p]) => (p as { name: string }).name === 'atlas_resolve')).toHaveLength(1);
    });

    it('exits 2 on a path that calls a tool that writes, and on one whose arguments do not fit', async () => {
      sb.write(BUDGETS_FILE, withPath({ steps: [{ tool: 'atlas_reindex', args: { dry: true } }] }));
      const writes = await sb.run(spec);
      expectMisuse(writes);
      expect(writes.err).toContain('path cited for id "breaker", step 1 (atlas_reindex) calls a tool that writes');
      sb.write(BUDGETS_FILE, withPath({ steps: [{ tool: 'atlas_get', args: { nope: 1 }, value: 'id' }] }));
      const misfit = await sb.run(spec);
      expectMisuse(misfit);
      expect(misfit.err).toContain('path cited for id "breaker", step 1 (atlas_get) does not fit the tool: atlas_get:');
    });
  });

  it('exits 2 when the budgets file is missing', async () => {
    const r = await sb.run(spec);
    expectMisuse(r);
    expect(r.err).toContain('[tool-budget] docs/data/tool-budgets.json is missing');
  });

  it('exits 2 on a call shape whose arguments the tool refuses, and on an unknown flag', async () => {
    sb.write(BUDGETS_FILE, budgets([{ name: 'wide', tool: 'atlas_find', args: { limit: 999 }, over: 'queries', ceiling: 2500 }]));
    const r = await sb.run(spec);
    expectMisuse(r);
    expect(r.err).toContain('docs/data/tool-budgets.json: atlas_find (wide) for q "threads hang dependency" does not fit the tool: atlas_find:');
    expectMisuse(await sb.run(spec, ['--nope']));
  });

  it('exits 2 on a budgets file that is not its shape, naming what is wrong', async () => {
    const shape = { name: 'x', tool: 'atlas_ls', args: {}, over: 'bands', ceiling: 1 };
    const cases: [string, string][] = [
      ['{', 'is not valid JSON'],
      ['[]', 'is not a JSON object'],
      ['null', 'is not a JSON object'],
      ['5', 'is not a JSON object'],
      [budgets([shape], { queries: 'q' }), '"queries" is not a list of one or more non-empty strings'],
      [budgets([shape], { pages: [] }), '"pages" is not a list of one or more non-empty strings'],
      [budgets([shape], { bands: [''] }), '"bands" is not a list of one or more non-empty strings'],
      [budgets([shape], { bands: [3] }), '"bands" is not a list of one or more non-empty strings'],
      [budgets([]), '"shapes" is not a list of one or more call shapes'],
      [JSON.stringify({ ...HEAD, queries: ['q'], pages: ['p'], bands: ['b'], docs: ['p/card'], cites: ['p#usage'], shapes: {}, paths: [CITED] }), '"shapes" is not a list of one or more call shapes'],
      [budgets(['x' as unknown as Record<string, unknown>]), 'shapes[0] has no "name"'],
      [budgets([{ ...shape, name: '' }]), 'shapes[0] has no "name"'],
      [budgets([{ ...shape, name: 3 }]), 'shapes[0] has no "name"'],
      [budgets([{ ...shape, tool: 'atlas_nope' }]), 'shapes[0] (x): "tool" is not one of atlas_find,'],
      [budgets([{ ...shape, tool: 3 }]), 'shapes[0] (x): "tool" is not one of'],
      [budgets([{ ...shape, args: [] }]), 'shapes[0] (x): "args" is not an object'],
      [budgets([shape], { docs: [] }), '"docs" is not a list of one or more non-empty strings'],
      [budgets([shape], { cites: undefined }), '"cites" is not a list of one or more non-empty strings'],
      [budgets([{ ...shape, over: 'tags' }]), 'shapes[0] (x): "over" is not one of none, queries, pages, bands, docs, cites'],
      [budgets([{ ...shape, over: 'toString' }]), 'shapes[0] (x): "over" is not one of'],
      [budgets([{ ...shape, measureRefusal: 'yes' }]), 'shapes[0] (x): "measureRefusal" is not true or false'],
      [budgets([{ ...shape, over: 3 }]), 'shapes[0] (x): "over" is not one of'],
      [budgets([{ ...shape, ceiling: '1' }]), 'shapes[0] (x): "ceiling" is not a whole number of characters from 1'],
      [budgets([{ ...shape, ceiling: 0 }]), 'shapes[0] (x): "ceiling" is not a whole number'],
      [budgets([shape, { ...shape, ceiling: 1.5 }]), 'shapes[1] (x): "ceiling" is not a whole number'],
      [budgets([shape], { paths: undefined }), '"paths" is not a list of one or more call paths'],
      [budgets([shape], { paths: [] }), '"paths" is not a list of one or more call paths'],
      [budgets([shape], { paths: ['x'] }), 'paths[0] has no "name"'],
      [budgets([shape], { paths: [{ ...CITED, name: '' }] }), 'paths[0] has no "name"'],
      [budgets([shape], { paths: [{ ...CITED, over: 'tags' }] }), 'paths[0] (cited): "over" is not one of none, queries,'],
      [budgets([shape], { paths: [{ ...CITED, chars: 0 }] }), 'paths[0] (cited): "chars" is not a whole number of characters from 1'],
      [budgets([shape], { paths: [CITED, { ...CITED, refusals: -1 }] }), 'paths[1] (cited): "refusals" is not a whole number from 0'],
      [budgets([shape], { paths: [{ ...CITED, steps: [] }] }), 'paths[0] (cited): "steps" is not a list of one or more calls'],
      [budgets([shape], { paths: [{ ...CITED, steps: [{ tool: 'atlas_nope', args: {} }] }] }), 'paths[0] (cited) steps[0]: "tool" is not one of atlas_find,'],
      [budgets([shape], { toolsList: 0 }), '"toolsList" is not a whole number of characters from 1'],
      [budgets([shape], { paths: [{ ...CITED, steps: [{ tool: 'atlas_ls' }] }] }), 'paths[0] (cited) steps[0]: "args" is not an object'],
      [budgets([shape], { paths: [{ ...CITED, steps: [{ tool: 'atlas_ls', args: {}, value: '' }] }] }), 'steps[0]: "value" is not the name of an argument'],
      [budgets([shape], { paths: [{ ...CITED, steps: [CITED.steps[1]] }] }), 'steps[0]: "take" reads the answer before it, and the first step has none'],
      [budgets([shape], { paths: [{ ...CITED, steps: [CITED.steps[0], { tool: 'atlas_ls', args: {}, take: { kind: '(' } }] }] }), 'steps[1]: "take" is not an object of regular expressions'],
      [budgets([shape], { paths: [{ ...CITED, steps: [CITED.steps[0], { tool: 'atlas_ls', args: {}, take: { kind: 3 } }] }] }), 'steps[1]: "take" is not an object of regular expressions'],
    ];
    for (const [text, why] of cases) expect(budgetsOf(text), text).toEqual(expect.stringContaining(why));
    sb.write(BUDGETS_FILE, '{');
    const r = await sb.run(spec);
    expectMisuse(r);
    expect(r.err).toContain('[tool-budget] docs/data/tool-budgets.json is not valid JSON');
  });

  it('lets a crash in the server propagate, since a gate that crashed did not pass', async () => {
    sb.write(BUDGETS_FILE, budgets(ROOMY));
    vi.spyOn(Atlas.prototype, 'call').mockRejectedValueOnce(new Error('boom'));
    await expect(sb.run(spec)).rejects.toThrow('boom');
  });
});
