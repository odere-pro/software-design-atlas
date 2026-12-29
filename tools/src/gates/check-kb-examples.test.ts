/**
 * The examples gate: pages whose examples and use cases echo their own prose
 * pass with a count, a page with neither block, a block that reads like
 * another page and a lead two pages share are each one finding naming the
 * page, an allowed pair passes only on its own two pages, a theme is never
 * read, and an unreadable structure file is named before any page is.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { expectFail, expectMisuse, expectPass, makeSandbox, REPO_ROOT, type Sandbox } from '../lib/sandbox.js';
import { ALLOWED_LEADS, allowed, blockOf, contentWords, measure, MIN_OVERLAP, spec } from './check-kb-examples.js';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  sb.write('docs/data/content-model.json', fs.readFileSync(path.join(REPO_ROOT, 'docs/data/content-model.json'), 'utf8'));
});
afterEach(() => sb.cleanup());

/** The prose every fixture page carries, so its blocks can echo it. */
const PROSE = 'Examples and use cases of a breaker: it trips after repeated failures and protects callers waiting on a slow dependency.';

/** A block of items, each `- **lead** — note`. */
const block = (heading: string, items: readonly (readonly [string, string])[]): string =>
  `## ${heading}\n<!--meta block=x-->\n\n${items.map(([lead, note]) => `- **${lead}** — ${note}`).join('\n')}\n\n`;

/** A page with its prose, the given blocks, and a closing relationships block. */
const page = (title: string, blocks: string, tail = '## How it relates\n\nNothing.\n'): string =>
  `---\ntitle: ${title}\n---\n\n# ${title}\n\n## What it is\n<!--meta block=description-->\n\n${PROSE}\n\n${blocks}${tail}`;

/** A page whose blocks only reuse its own prose words. */
const echo = (lead: string): string => block('Examples', [[lead, 'The breaker trips after repeated failures.']]);

/** Write the pages and a structure file listing them, in order, each as `[id, source, text]`. */
function tree(pages: readonly (readonly [string, string, string | null])[]): void {
  for (const [, source, text] of pages) if (text !== null) sb.write(source, text);
  const areas = pages.map(([id, source]) => ({ id: `area-${id}`, pages: [{ slug: id, source, route: `/${source.slice(5).replace(/\.md$/, '.html')}` }] }));
  sb.write('docs/data/site-structure.json', `${JSON.stringify({ version: 1, updated: '2026-11-06', note: 'n', areas }, null, 2)}\n`);
}

describe('check-kb-examples', () => {
  it('passes pages whose blocks echo their own prose, skips a theme and a missing file, and counts the pages read', async () => {
    tree([
      ['breaker', 'docs/patterns/resilience/breaker.md', page('Breaker', echo('A slow dependency'))],
      ['storm', 'docs/hazards/storm.md', page('Storm', block('Use cases', [['Callers waiting', 'Repeated failures from a slow dependency.']]))],
      ['steady', 'docs/themes/steady.md', page('Steady', '')],
      ['gone', 'docs/principles/gone.md', null],
      ['notes', 'docs/reference/notes.md', page('Notes', '')],
    ]);
    const r = await sb.run(spec);
    expectPass(r);
    expect(r.out).toBe('[kb-examples] 2 pages keep their examples and use cases on their own page (0 shared leads allowed by hand)');
  });

  it('fails a page with neither block, naming the page', async () => {
    tree([['breaker', 'docs/patterns/resilience/breaker.md', page('Breaker', '')]]);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err).toBe('[kb-examples] FAIL docs/patterns/resilience/breaker.md: breaker: has neither an examples nor a use-cases block');
  });

  it('fails blocks whose words barely appear in the rest of the page, on the line the first block starts', async () => {
    const off = block('Examples', [['Invoice totals', 'Ledger rows reconciled nightly against bank statements.']]);
    tree([['breaker', 'docs/patterns/resilience/breaker.md', page('Breaker', off)]]);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err).toBe(
      `[kb-examples] FAIL docs/patterns/resilience/breaker.md:12: breaker: 25% of the examples' and use cases' words appear in the rest of the page, under ${String(MIN_OVERLAP * 100)}%`,
    );
  });

  it('fails a lead two pages share, on the later page, naming both ids and both overlaps', async () => {
    tree([
      ['breaker', 'docs/patterns/resilience/breaker.md', page('Breaker', echo('A slow dependency'))],
      ['retry', 'docs/patterns/resilience/retry.md', page('Retry', echo('A SLOW dependency'))],
    ]);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err).toBe(
      '[kb-examples] FAIL docs/patterns/resilience/retry.md:15: retry: lead "a slow dependency" is also on breaker (docs/patterns/resilience/breaker.md) — overlap 100% here, 100% there',
    );
  });

  it('allows a listed lead on its own two pages in either order, and fails it on a third page', async () => {
    const { lead, pages } = ALLOWED_LEADS[4] as (typeof ALLOWED_LEADS)[number];
    const [a, b] = pages;
    tree([
      [b, `docs/principles/${b}.md`, page(b, echo(lead))],
      [a, `docs/principles/${a}.md`, page(a, echo(lead))],
    ]);
    const ok = await sb.run(spec);
    expectPass(ok);
    expect(ok.out).toContain('(1 shared leads allowed by hand)');

    tree([
      [a, `docs/principles/${a}.md`, page(a, echo(lead))],
      [b, `docs/principles/${b}.md`, page(b, echo(lead))],
      ['kiss', 'docs/principles/kiss.md', page('kiss', echo(lead))],
    ]);
    const r = await sb.run(spec);
    expectFail(r);
    expect(r.err.split('\n')).toEqual([
      `[kb-examples] FAIL docs/principles/kiss.md:15: kiss: lead "${lead}" is also on ${a} (docs/principles/${a}.md) — overlap 80% here, 80% there`,
      `[kb-examples] FAIL docs/principles/kiss.md:15: kiss: lead "${lead}" is also on ${b} (docs/principles/${b}.md) — overlap 80% here, 80% there`,
    ]);
  });

  it('lets a page repeat its own lead across its two blocks', async () => {
    const both = `${echo('A slow dependency')}${block('Use cases', [['A slow dependency', 'Callers waiting on repeated failures.']])}`;
    tree([['breaker', 'docs/patterns/resilience/breaker.md', page('Breaker', both)]]);
    expectPass(await sb.run(spec));
  });

  it('reads a block that ends the page', async () => {
    tree([['breaker', 'docs/patterns/resilience/breaker.md', page('Breaker', echo('A slow dependency'), '')]]);
    expectPass(await sb.run(spec));
  });

  it('names a structure file it cannot read, and reads no page', async () => {
    sb.write('docs/data/site-structure.json', '{ not json');
    const r = await sb.run(spec);
    expectFail(r, /^\[kb-examples\] FAIL: the pages cannot be listed: cannot read docs\/data\/site-structure\.json/);
  });

  it('throws on a content model it cannot make sense of, rather than passing', async () => {
    sb.write('docs/data/content-model.json', '{}\n');
    tree([]);
    await expect(sb.run(spec)).rejects.toThrow();
  });

  it('rejects an argument', async () => {
    tree([]);
    expectMisuse(await sb.run(spec, ['docs/patterns/x.md']));
  });
});

describe('the measures', () => {
  it('drops fences, short words and stop words from the content words', () => {
    expect([...contentWords('The Breaker trips\n```ts\nconst sketchOnly = 1;\n```\nwhen fails')]).toEqual(['breaker', 'trips', 'fails']);
  });

  it('finds a block up to the next heading or the end, with its line', () => {
    const md = 'x\n## Examples\na\n## Next\n## Use cases\nb\n';
    expect(blockOf(md, 'Examples')).toEqual({ text: '## Examples\na\n', line: 2 });
    expect(blockOf(md, 'Use cases')).toEqual({ text: '## Use cases\nb\n', line: 5 });
    expect(blockOf(md, 'Sketch')).toBeNull();
  });

  it('measures nothing on a page with neither block', () => {
    expect(measure('## What it is\nprose\n')).toBeNull();
  });

  it('matches an allowed pair in either order and only that pair', () => {
    expect(allowed('selling the last unit', 'race-condition', 'conditional-write')).toBe(true);
    expect(allowed('selling the last unit', 'conditional-write', 'race-condition')).toBe(true);
    expect(allowed('selling the last unit', 'race-condition', 'outbox')).toBe(false);
    expect(allowed('another lead', 'race-condition', 'conditional-write')).toBe(false);
  });
});
