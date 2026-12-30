import { describe, expect, it, vi } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';
import { base } from '../../site';
import SiteBar from './SiteBar.astro';

vi.mock('../../lib/library', () => ({
  topAreas: [
    { id: 'patterns', label: 'Patterns', route: '/patterns.html', description: 'd' },
    { id: 'hazards', label: 'Hazards', route: '/hazards.html', description: 'd' },
  ],
}));

const render = (route: string): Promise<string> => renderComponent(SiteBar, { props: { route } });

describe('SiteBar', () => {
  it('links the home page, each area and the marks, and marks the current one', async () => {
    const html = await render('/patterns.html');
    for (const path of ['', 'patterns.html', 'hazards.html', 'progress.html', 'marks.html'])
      expect(html, path).toContain(`href="${base}${path}"`);
    const current = html.match(/<a[^>]*aria-current="page"[^>]*>/g) ?? [];
    expect(current.length).toBeGreaterThan(0);
    for (const link of current) expect(link).toContain(`href="${base}patterns.html"`);
  });

  it('has the name of the site as the one link to the home page', async () => {
    const links = (await render('/patterns.html')).match(/<a[^>]*>/g) ?? [];
    expect(links.filter((link) => link.includes(`href="${base}"`))).toHaveLength(1);
    expect(await render('/index.html')).toMatch(/class="home-link"[^>]*aria-current="page"/);
  });

  it('marks no area on a page inside one', async () => {
    expect(await render('/patterns/a.html')).not.toContain('aria-current="page"');
  });

  it('has the search with the address of its index, and the switch of the mode', async () => {
    const html = await render('/patterns.html');
    expect(html).toContain(`data-index="${base}search-index.json"`);
    expect(html).toMatch(/data-ui-search-dialog/);
    expect(html).toMatch(/<button[^>]*aria-pressed[^>]*>[\s\S]*?Dark mode/);
  });
});
