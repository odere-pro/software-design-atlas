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

  it('has one h1, the body in the main part and the pages of the area beside it', async () => {
    const html = await render();
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toMatch(/<main[\s\S]*<p>Body<\/p>[\s\S]*<\/main>/);
    expect(html).toContain('Skip to the content');
    expect(html).toContain('List of pages in Resilience');
    expect(html).toMatch(/aria-current="page"[^>]*>\s*(?:<[^>]+>\s*)*Circuit Breaker/);
  });

  it('has a right part only when the page fills it', async () => {
    expect(await render()).not.toContain('On this page');
    const html = await render({}, { right: '<p>Sections</p>' });
    expect(html).toContain('On this page');
    expect(html).toContain('<p>Sections</p>');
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
