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
      expect(main, page.slug).toContain(`data-mark-of="${page.slug}"`);
    }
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
