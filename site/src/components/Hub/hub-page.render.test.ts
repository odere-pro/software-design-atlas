import { describe, expect, it } from 'vitest';

import { pages } from '../../lib/library';
import { renderComponent } from '../../lib/render-fixture';
import { to } from '../../site';
import HubPage from './HubPage.astro';

const render = (id: string, route: string): Promise<string> =>
  renderComponent(HubPage, { props: { id, route } });

describe('HubPage', () => {
  it('links each page of its area one time in the list, with the place for its mark', async () => {
    const html = await render('distributed-resilience', '/patterns/distributed/resilience.html');
    const own = pages.filter((page) => page.area === 'distributed-resilience');
    const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? '';
    for (const page of own) {
      expect(main.split(`href="${to(page.route)}"`), page.slug).toHaveLength(2);
      expect(main, page.slug).toContain(`data-row-mark="${page.slug}"`);
    }
    const signs = [...main.matchAll(/<span[^>]*data-mark="(read|practiced)"[^>]*>/g)];
    expect(signs.map((sign) => sign[1])).toEqual(own.flatMap(() => ['read', 'practiced']));
    for (const [sign] of signs) expect(sign).toMatch(/\shidden/);
  }, 30_000);

  it('shows how many pages of the area the reader read, as a bar with numbers', async () => {
    const html = await render('distributed-resilience', '/patterns/distributed/resilience.html');
    const own = pages.filter((page) => page.area === 'distributed-resilience');
    expect(html).toContain(`aria-valuetext="0 / ${String(own.length)} read"`);
    expect(html).toContain('0 practiced');
    expect(html).not.toContain('data-tally');
  }, 30_000);

  it('shows the same count in the card of each area inside an area', async () => {
    const html = await render('patterns', '/patterns.html');
    const cards = [...html.matchAll(/<article[\s\S]*?<\/article>/g)].map((found) => found[0]);
    expect(cards.length).toBeGreaterThan(2);
    for (const card of cards) expect(card).toMatch(/data-count-of="[^"]+"[\s\S]*0 \/ \d+ read/);
  }, 30_000);

  it('counts the read pages of each group that has a heading', async () => {
    const html = await render('distributed-resilience', '/patterns/distributed/resilience.html');
    const groups = [...html.matchAll(/<section[^>]*id="pages-\d+"[\s\S]*?<\/section>/g)];
    for (const [group] of groups) expect(group).toMatch(/<p[^>]*data-count-of="[^"]+"/);
  }, 30_000);

  it('links the areas inside an area', async () => {
    const html = await render('patterns', '/patterns.html');
    expect(html).toContain(`href="${to('/patterns/caching.html')}"`);
    expect(html).toContain('id="areas"');
  }, 30_000);

  it('has a filter only when its pages have more than two topics', async () => {
    const hubs = await Promise.all([
      render('themes-data', '/themes/data.html'),
      render('distributed-resilience', '/patterns/distributed/resilience.html'),
    ]);
    for (const html of hubs) {
      const topics = new Set([...html.matchAll(/data-values="([^"]+)"/g)].map((at) => at[1]));
      expect(html.includes('id="page-list"')).toBe(topics.size > 2);
    }
  }, 30_000);
});
