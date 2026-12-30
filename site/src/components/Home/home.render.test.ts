import { describe, expect, it } from 'vitest';

import { topAreas } from '../../lib/library';
import { renderComponent } from '../../lib/render-fixture';
import { base, to } from '../../site';
import HomePage from './HomePage.astro';
import NotFoundPage from './NotFoundPage.astro';

describe('HomePage', () => {
  it('links each area and has a count for each track', async () => {
    const html = await renderComponent(HomePage);
    expect(html.match(/<h1/g)).toHaveLength(1);
    for (const area of topAreas) expect(html, area.id).toContain(`href="${to(area.route)}"`);
    expect(html).toContain('data-tally');
    expect(html).not.toContain('data-last');
    expect(html.match(/<h2[^>]*>(?:<[^>]*>)*[^<]*[Ss]tart/g)).toBeNull();
  }, 30_000);
});

describe('NotFoundPage', () => {
  it('stays out of the search engines and links the home page and each area', async () => {
    const html = await renderComponent(NotFoundPage);
    expect(html).toContain('content="noindex, follow"');
    expect(html).toContain(`href="${base}"`);
    for (const area of topAreas) expect(html, area.id).toContain(`href="${to(area.route)}"`);
  }, 30_000);

  it('says what each area holds, so the page has more text of its own than of the bar', async () => {
    const html = await renderComponent(NotFoundPage);
    const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? '';
    const text = (part: string): number =>
      part
        .replace(/<script[\s\S]*?<\/script>/g, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ').length;
    expect(text(main) / text(html)).toBeGreaterThan(0.35);
  }, 30_000);
});
