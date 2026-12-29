import { describe, expect, it } from 'vitest';

import { topAreas } from '../../lib/library';
import { renderComponent } from '../../lib/render-fixture';
import { base, to } from '../../site';
import HomePage from './HomePage.astro';
import NotFoundPage from './NotFoundPage.astro';

describe('HomePage', () => {
  it('links each area and has the parts that its script fills', async () => {
    const html = await renderComponent(HomePage);
    expect(html.match(/<h1/g)).toHaveLength(1);
    for (const area of topAreas) expect(html, area.id).toContain(`href="${to(area.route)}"`);
    for (const hook of [
      'data-open-search',
      'data-continue',
      'data-last',
      'data-tour',
      'data-tally',
    ])
      expect(html, hook).toContain(hook);
    expect(html.match(/ui-button[^"]*seal/g)?.length ?? 1).toBe(1);
  }, 30_000);
});

describe('NotFoundPage', () => {
  it('stays out of the search engines and links the home page and each area', async () => {
    const html = await renderComponent(NotFoundPage);
    expect(html).toContain('content="noindex, follow"');
    expect(html).toContain(`href="${base}"`);
    for (const area of topAreas) expect(html, area.id).toContain(`href="${to(area.route)}"`);
  }, 30_000);
});
