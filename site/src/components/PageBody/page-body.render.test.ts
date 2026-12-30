import { describe, expect, it, vi } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';
import Fence from './Fence.astro';
import PageBody from './PageBody.astro';
import type { Fence as FenceFacts } from './page-body';
import { pageTree } from './page-tree';

vi.mock('./drawn', () => ({
  diagrams: { get: () => ({ svg: '<svg data-drawn></svg>', css: '', style: 's' }) },
}));

const fenceOf = (over: Partial<FenceFacts> = {}): FenceFacts => ({
  id: null,
  lang: 'ts',
  code: 'a < b',
  summary: '',
  caption: '',
  wide: false,
  ...over,
});
const render = (over: Partial<FenceFacts> = {}): Promise<string> =>
  renderComponent(Fence, {
    props: {
      node: {
        type: 'codeBlock',
        text: 'a < b',
        language: '',
        place: 'How it works',
        fence: fenceOf(over),
      },
    },
  });

describe('Fence', () => {
  it('shows a diagram as a figure with its id and caption, in a part the keyboard can scroll', async () => {
    const html = await render({ lang: 'mermaid', id: 'fig-1', caption: 'What moves?' });
    expect(html).toMatch(/<figure[^>]*id="fig-1"/);
    expect(html).toMatch(/<figcaption[^>]*>\s*What moves\?/);
    expect(html).toMatch(/<div[^>]*class="diagram"[^>]*tabindex="0"[^>]*aria-label="What moves\?"/);
    expect(html).toContain('<svg data-drawn></svg>');
  });

  it('gives a diagram with a caption a button that opens it large, and a button that closes it', async () => {
    const html = await render({ lang: 'mermaid', caption: 'What moves?' });
    expect(html).toMatch(/<button[^>]*data-part="open"[\s\S]*?Open the diagram large/);
    expect(html).toMatch(/<dialog[^>]*aria-label="What moves\?"[\s\S]*Close the large diagram/);
  });

  it('names a diagram with no caption by its section, and gives it no button', async () => {
    const html = await render({ lang: 'mermaid' });
    expect(html).toContain('aria-label="Diagram in How it works"');
    expect(html).not.toContain('<dialog');
  });

  it('shows a sketch as a figure with its summary and caption, and a button that copies it', async () => {
    const html = await render({ id: 'sketch-1', summary: 'The gate.', caption: 'It opens.' });
    expect(html).toMatch(/<figure[^>]*id="sketch-1"/);
    expect(html).toContain('The gate. It opens.');
    expect(html).toContain('a &lt; b');
    expect(html).toContain('<button');
    expect(html).toContain('<span class="ui-visually-hidden">The gate.</span>');
  });

  it('shows the language of a sketch and colours its words', async () => {
    const html = await render({ lang: 'typescript', code: 'const a = 1;', summary: 'The gate.' });
    expect(html).toMatch(/<span data-part="language">TypeScript<\/span>/);
    expect(html).toContain('<span data-code="name">const </span>');
  });

  it('shows plain code with its id and a button that copies it, and no figure', async () => {
    const html = await render({ id: 'code-1' });
    expect(html).not.toContain('<figure');
    expect(html).toContain('id="code-1"');
    expect(html).toContain('a &lt; b');
    expect(html).toContain('<button');
  });
});

describe('PageBody', () => {
  it('marks the knowledge region, and keeps each id and link of the text', async () => {
    const tree = pageTree(
      {
        text: '## Usage {#usage}\n\nSee [timeout](t.md). {#usage-1}\n\n```text\nx\n```',
        fences: [fenceOf()],
        tones: [],
      },
      (address) => `/atlas/${address}`,
    );
    const html = await renderComponent(PageBody, { props: { tree } });
    expect(html).toContain('data-kb-region="knowledge"');
    expect(html).toMatch(/<section[^>]*id="usage"[^>]*><h2/);
    expect(html).toContain('id="usage-1"');
    expect(html).toContain('href="/atlas/t.md"');
    expect(html).toContain('<pre');
  });

  it('draws a good group as a note with a tone, a long list with its names apart, and a table with a fixed header', async () => {
    const long = 'The text of this item is long enough to fill more than one line. '.repeat(3);
    const tree = pageTree(
      {
        text: [
          '## Examples {#examples}',
          `> [!NOTE]\n>\n> ### Good\n>\n> - **Heroku** — ${long}{#examples-good-1}`,
          '| A | B |\n|---|---|\n| one | two |',
        ].join('\n\n'),
        fences: [],
        tones: [{ label: 'Good', tone: 'good' }],
      },
      (address) => address,
    );
    const html = await renderComponent(PageBody, { props: { tree } });
    expect(html).toMatch(/class="ui-callout tone-good"[\s\S]*<span[^>]*>Good<\/span>/);
    expect(html).toContain('id="examples-good-1"');
    expect(html).toContain('<h3 id="good"><span class="ui-visually-hidden">Good</span></h3>');
    expect(html).toContain(
      '<strong class="lead">Heroku</strong><span class="lead-dash"> — </span>The text',
    );
    expect(html).toContain('data-ui-sticky-head');
  });
});
