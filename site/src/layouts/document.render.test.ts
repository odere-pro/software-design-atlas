import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PageFacts } from '../lib/page-meta';
import { renderComponent } from '../lib/render-fixture';
import { absolute, base } from '../site';
import Document from './Document.astro';

afterEach(() => {
  vi.unstubAllEnvs();
});

const facts: PageFacts = {
  route: '/patterns/distributed/resilience/circuit-breaker.html',
  title: 'Circuit Breaker',
  description: 'Stops calling a service that fails.',
  area: 'distributed-resilience',
  status: 'stable',
  owner: 'o',
  tags: ['resilience'],
  aliases: [],
  solves: [],
  modified: null,
  place: { kind: 'pattern', band: 'distributed', group: 'distributed-resilience' },
  trail: [],
};
const render = (props: Record<string, unknown> = {}, slots: Record<string, string> = {}) =>
  renderComponent(Document, {
    props: { facts, ...props },
    slots: { default: '<p>Body</p>', ...slots },
  });

describe('Document', () => {
  it('gives the page its language, title, description, address and data files', async () => {
    const html = await render();
    expect(html).toMatch(/<html[^>]*lang="en"/);
    expect(html).toContain('<title>Circuit Breaker pattern · Software Design Atlas</title>');
    expect(html).toContain(
      '<meta name="description" content="Stops calling a service that fails."',
    );
    expect(html).toContain(`<link rel="canonical" href="${absolute(facts.route)}"`);
    expect(html).toContain(
      `type="text/markdown" href="${base}patterns/distributed/resilience/circuit-breaker.md"`,
    );
    expect(html).toContain('<meta name="kb:kind" content="pattern"');
    expect(html).toContain('type="application/ld+json" data-kb="page"');
  });

  it('has the footer with the licence outside the main part', async () => {
    const html = await render();
    expect(html.indexOf('<footer')).toBeGreaterThan(html.indexOf('</main>'));
  });

  it('has the glass look only when the page asks for it', async () => {
    expect(await render()).not.toMatch(/class="[^"]*glass/);
    expect(await render({ glass: true })).toMatch(/class="[^"]*atlas glass/);
  });

  it('has one h1, the body in the main part and the navigation of the site beside it', async () => {
    const html = await render();
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html.match(/<main/g)).toHaveLength(1);
    expect(html).toMatch(/<main[\s\S]*<h1>Circuit Breaker<\/h1>[\s\S]*<p>Body<\/p>[\s\S]*<\/main>/);
    expect(html).toContain('Skip to the content');
    expect(html).toMatch(/<aside[^>]*aria-label="Site navigation"[^>]*data-slot="left"/);
    expect(html).not.toContain('data-slot="top"');
    expect(html).toContain('List of areas');
    expect(html).toContain('List of pages in Resilience');
    expect(html).toMatch(/aria-current="page"[^>]*>\s*(?:<[^>]+>\s*)*Circuit Breaker/);
  });

  it('lets the reader collapse and resize each side column, and sets the saved widths before the paint', async () => {
    const html = await render({}, { right: '<p>Sections</p>' });
    expect(html).toContain('data-ui-side-controls');
    expect(html).toContain('data-part="left-handle"');
    expect(html).toContain('data-part="right-handle"');
    const head = html.slice(0, html.indexOf('</head>'));
    expect(head).toContain("localStorage.getItem('odere-pro-mode')");
    expect(head).toContain("localStorage.getItem('odere-pro-'+k)");
  });

  it('has the search window at the end of the main part, where a collapsed column does not hide it', async () => {
    const html = await render();
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
    expect(main).toContain('data-ui-search-dialog');
    expect(main.indexOf('data-ui-search-dialog')).toBeGreaterThan(main.indexOf('<p>Body</p>'));
    const opener = /data-ui-search-open="([^"]*)"/.exec(html)?.[1];
    expect(main).toContain(`id="${String(opener)}"`);
  });

  it('has a right part only when the page fills it', async () => {
    const plain = await render();
    expect(plain).not.toContain('On this page');
    expect(plain).not.toContain('data-slot="right"');
    const html = await render({}, { right: '<p>Sections</p>' });
    expect(html).toMatch(/<aside[^>]*aria-label="On this page"[^>]*data-slot="right"/);
    expect(html).toContain('<p>Sections</p>');
    expect(html).not.toContain('data-ui-right-wide-only');
    expect(html).not.toContain('<details');
  });

  it('draws the outline 2 times from the list of the page: a column for a wide screen, a menu for a narrow one', async () => {
    const outline = [
      { id: 'what-it-is', label: 'What it is' },
      { id: 'tradeoffs', label: 'Trade-offs' },
    ];
    const html = await render({ outline }, { right: '<p>Old outline</p>' });
    expect(html).toContain('data-ui-right-wide-only');
    expect(html).not.toContain('Old outline');
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
    const right = html.slice(html.indexOf('data-slot="right"'));
    for (const part of [main, right])
      for (const { id, label } of outline) {
        expect(part).toContain(`href="#${id}"`);
        expect(part).toContain(label);
      }
    expect(main).toMatch(/<nav[^>]*aria-label="On this page: Circuit Breaker"/);
    expect(main.indexOf('On this page: Circuit Breaker')).toBeLessThan(main.indexOf('<p>Body</p>'));
    expect(right).toMatch(/<nav[^>]*aria-label="Sections of this page"/);
  });

  it('draws no outline from a list of fewer than 2 sections', async () => {
    const html = await render({ outline: [{ id: 'only', label: 'Only' }] });
    expect(html).not.toContain('data-slot="right"');
    expect(html).not.toContain('href="#only"');
  });

  it('gives a landing page the large title with its opening sentence, and no kicker', async () => {
    const html = await render({ landing: 'All of it, linked.', kicker: 'Patterns' });
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html.match(/<main/g)).toHaveLength(1);
    expect(html).toMatch(/<h1[^>]*>Circuit Breaker<\/h1>/);
    expect(html).toContain('All of it, linked.');
    expect(html).toContain('data-tall-mesh');
    expect(html).toMatch(/<div data-slot="content">[\s\S]*<p>Body<\/p>/);
    expect(html).not.toContain('ui-doc-layout');
    expect(html).not.toMatch(/>\s*Patterns\s*<\/p>/);
    expect(html).toContain('data-ui-side-controls');
    expect(html.indexOf('<footer')).toBeGreaterThan(html.indexOf('</main>'));
  });

  it('links the style sheet of each diagram on the page', async () => {
    vi.stubEnv('DEV', false);
    expect(await render({ diagramStyles: ['diagram-1'] })).toContain(
      `<link rel="stylesheet" href="${base}diagrams/diagram-1.css"`,
    );
  });

  it('keeps a hidden page out of the search engines and gives it no canonical address', async () => {
    const html = await render({ hidden: true });
    expect(html).toContain('content="noindex, follow"');
    expect(html).not.toContain('rel="canonical"');
  });
});
