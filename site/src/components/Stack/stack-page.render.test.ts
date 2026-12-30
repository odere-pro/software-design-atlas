import { beforeAll, describe, expect, it } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';
import { base } from '../../site';
import StackPage from './StackPage.astro';

let html = '';
beforeAll(async () => {
  html = await renderComponent(StackPage, { props: { title: 'Stack', route: '/map/stack.html' } });
}, 60_000);

describe('StackPage', () => {
  it('has a table with a caption and a header for each cloud', () => {
    expect(html).toContain('<table');
    expect(html).toContain('<caption');
    for (const cloud of ['AWS', 'Azure', 'Google Cloud']) expect(html).toContain(cloud);
    expect(html).toMatch(/<th[^>]*scope="col"/);
    expect(html).toMatch(/<th[^>]*scope="row"/);
  });

  it('has no row of dashes only, and keeps the anchor of a pattern with no product', () => {
    const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
      .map((found) => found[1] ?? '')
      .filter((row) => row.includes('<td'));
    expect(rows.length).toBeGreaterThan(50);
    const cells = (row: string): string[] =>
      [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((cell) =>
        (cell[1] ?? '').replace(/<[^>]+>/g, '').trim(),
      );
    expect(rows.filter((row) => cells(row).every((text) => text === '—'))).toEqual([]);
    expect(html).toContain('id="stack-singleton"');
    expect(html).toContain('id="stack-circuit-breaker"');
    expect(html).toContain('id="not-for-sale"');
  });

  it('keeps each link of a cell under the base of the site', () => {
    const local = [...html.matchAll(/<a[^>]*\shref="(\/[^"]*)"/g)].map((found) => found[1] ?? '');
    expect(local.length).toBeGreaterThan(100);
    expect(local.filter((href) => !href.startsWith(base))).toEqual([]);
  });
});
