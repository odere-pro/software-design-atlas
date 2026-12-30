import { describe, expect, it, vi } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';
import { base } from '../../site';
import { SEARCH_ID } from './results';
import SiteBar from './SiteBar.astro';

vi.mock('../../lib/library', () => ({
  topAreas: [
    { id: 'patterns', label: 'Patterns', route: '/patterns.html', description: 'd' },
    { id: 'hazards', label: 'Hazards', route: '/hazards.html', description: 'd' },
  ],
}));

vi.mock('../../lib/neighbours', () => ({
  neighboursOf: (route: string) =>
    route.startsWith('/patterns')
      ? {
          label: 'Patterns',
          items: ['/patterns.html', '/patterns/a.html'].map((item) => ({
            label: item,
            href: item,
            ...(item === route ? { current: true } : {}),
          })),
        }
      : null,
}));

const render = (route: string): Promise<string> => renderComponent(SiteBar, { props: { route } });

const navOf = (html: string, label: string): string =>
  new RegExp(`<nav[^>]*aria-label="${label}"[\\s\\S]*?</nav>`).exec(html)?.[0] ?? '';

describe('SiteBar', () => {
  it('links the home page, each area, the progress and the marks, and marks the current one', async () => {
    const areas = navOf(await render('/patterns.html'), 'Areas');
    for (const path of ['patterns.html', 'hazards.html', 'progress.html', 'marks.html'])
      expect(areas, path).toContain(`href="${base}${path}"`);
    const current = areas.match(/<a[^>]*aria-current="page"[^>]*>/g) ?? [];
    expect(current).toHaveLength(1);
    expect(current[0]).toContain(`href="${base}patterns.html"`);
  });

  it('has the name of the site as the one link to the home page', async () => {
    const html = await render('/patterns.html');
    const links = html.match(/<a[^>]*>/g) ?? [];
    expect(links.filter((link) => link.includes(`href="${base}"`))).toHaveLength(1);
    expect(html).toMatch(
      /class="home-link"[^>]*>\s*<span class="home-lead">Software Design <\/span>Atlas/,
    );
    expect(html).not.toMatch(/class="home-link"[^>]*aria-current/);
    expect(await render('/index.html')).toMatch(/class="home-link"[^>]*aria-current="page"/);
  });

  it('marks no area on a page inside one, and marks that page in the list of its area', async () => {
    const html = await render('/patterns/a.html');
    expect(navOf(html, 'Areas')).not.toContain('aria-current="page"');
    const pages = navOf(html, 'Pages in Patterns');
    expect(pages).toContain('data-side-pages');
    expect(pages).toContain('List of pages in Patterns');
    expect(pages).toMatch(/href="\/patterns\/a\.html"[^>]*aria-current="page"/);
  });

  it('has no list of pages on a page outside each area', async () => {
    const html = await render('/marks.html');
    expect(html).not.toContain('data-side-pages');
    expect(html).toContain('data-side-foot');
  });

  it('opens the search window of the page from a button of the column and one of the phone bar', async () => {
    const html = await render('/patterns.html');
    const openers = html.match(/<button[^>]*data-ui-search-open="[^"]*"[^>]*>/g) ?? [];
    expect(openers).toHaveLength(2);
    for (const opener of openers) {
      expect(opener).toContain(`data-ui-search-open="${SEARCH_ID}"`);
      expect(opener).toContain('aria-haspopup="dialog"');
    }
    expect(html).not.toContain('data-ui-search-dialog');
  });

  it('shows how much of the page is read, and has a switch of the mode for each width', async () => {
    const html = await render('/patterns.html');
    expect(html).toMatch(/<progress[^>]*>/);
    expect(html).toContain('Part of the page read');
    expect(html).toMatch(/data-ui-progress[^>]*data-text="\{percent\}%"/);
    expect(html.match(/<button[^>]*aria-pressed[^>]*>\s*Dark mode/g)).toHaveLength(2);
  });
});
