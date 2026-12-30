import { parseMarkdown, type BlockNode } from '@odere-pro/ui-components-kit-markdown';
import { describe, expect, it } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';
import { MARKDOWN_TEXTS } from '../../texts';
import BodyTable from './BodyTable.astro';
import Group from './Group.astro';
import Strong from './Strong.astro';

const first = (text: string): BlockNode => {
  const node = parseMarkdown(text, { resolve: (address) => `/atlas/${address}` }).children[0];
  if (node === undefined) throw new Error('the text has no block');
  return node;
};
const table = (text: string): Promise<string> =>
  renderComponent(BodyTable, { props: { node: first(text), texts: MARKDOWN_TEXTS } });
const row = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
const tableOf = (columns: number, cell = 'one'): string =>
  [
    row(Array.from({ length: columns }, (_, i) => `H${String(i)}`)),
    row(Array.from({ length: columns }, () => '---')),
    row(Array.from({ length: columns }, () => cell)),
  ].join('\n');

describe('Group', () => {
  const node = { type: 'callout', icon: 'check', label: 'Good', children: [] };

  it('shows a good group as a note with its word, an icon and a tone', async () => {
    const html = await renderComponent(Group, {
      props: { node: { ...node, tone: 'good' } },
      slots: { default: '<p>The text.</p>' },
    });
    expect(html).toMatch(/<div[^>]*class="ui-callout tone-good"[^>]*role="note"/);
    expect(html).toMatch(/<svg[\s\S]*<span[^>]*>Good<\/span>/);
    expect(html).toContain('<p>The text.</p>');
    expect(html).not.toContain('<h3');
  });

  it('keeps the heading of the group for a link and for a screen reader', async () => {
    const html = await renderComponent(Group, {
      props: { node: { ...node, tone: 'good', anchor: 'good' } },
      slots: { default: '<p>The text.</p>' },
    });
    expect(html).toMatch(
      /<\/p>\s*<h3 id="good"><span class="ui-visually-hidden">Good<\/span><\/h3>\s*<p>The text\.<\/p>/,
    );
  });

  it('shows a note with no tone as the plain note of the kit', async () => {
    const html = await renderComponent(Group, { props: { node } });
    expect(html).toContain('class="ui-callout"');
    expect(html).not.toContain('tone-');
  });
});

describe('Strong', () => {
  const node = { type: 'strong', children: [] };

  it('sets the lead of an item apart and keeps its dash in the text', async () => {
    const html = await renderComponent(Strong, {
      props: { node: { ...node, lead: true } },
      slots: { default: 'Heroku' },
    });
    expect(html).toContain(
      '<strong class="lead">Heroku</strong><span class="lead-dash"> — </span>',
    );
  });

  it('shows other bold words as they are', async () => {
    const html = await renderComponent(Strong, { props: { node }, slots: { default: 'must' } });
    expect(html.trim()).toBe('<strong>must</strong>');
  });
});

describe('BodyTable', () => {
  it('keeps the header in view for a table that fits, and names each row', async () => {
    const html = await table(tableOf(3));
    expect(html).toContain('data-ui-sticky-head');
    expect(html).not.toContain('wide-table');
    expect(html).toMatch(/<th scope="col"[^>]*>\s*H0\s*<\/th>/);
    expect(html).toMatch(/<th scope="row"[^>]*data-short[^>]*>\s*one\s*<\/th>/);
    expect(html).toMatch(/<td[^>]*data-short[^>]*>\s*one\s*<\/td>/);
    expect(html).toContain('Table');
  });

  it('gives a table of 5 columns its own class and no fixed header', async () => {
    const html = await table(tableOf(5));
    expect(html).toContain('class="ui-table wide-table"');
    expect(html).not.toContain('data-ui-sticky-head');
  });

  it('lets a long cell wrap', async () => {
    const html = await table(tableOf(2, 'A long text that is not short enough for one line.'));
    expect(html).not.toMatch(/<td[^>]*data-short/);
  });

  it('draws the id of a row, a link, code and bold words in a cell', async () => {
    const html = await table(
      [
        row(['Name', 'Fact', '']),
        row(['---', '--:', '---']),
        row(['<a id="r-1"></a>[Heroku](heroku.md)', '`12`', '**fast** and *small*, ~~old~~']),
        row(['[Out](https://example.com/)', '3', 'line<br>break']),
      ].join('\n'),
    );
    expect(html).toMatch(/<span id="r-1" tabindex="-1"><\/span>/);
    expect(html).toContain('href="/atlas/heroku.md"');
    expect(html).toContain('<code>12</code>');
    expect(html).toMatch(/<strong>fast<\/strong> and <em>small<\/em>, <del>old<\/del>/);
    expect(html).toContain('(opens in a new tab)');
    expect(html).toMatch(/line<br\s*\/?>break/);
    expect(html).toMatch(/<td>\s*<\/td>/);
    expect(html).toMatch(/<th scope="col" data-num[^>]*>\s*Fact/);
  });

  it('stops the build for a cell with a part that it does not draw', async () => {
    await expect(
      table(row(['A']) + '\n' + row(['---']) + '\n' + row(['![x](x.png)'])),
    ).rejects.toThrow(/a cell of a table holds "inlineFigure"/);
  });
});
