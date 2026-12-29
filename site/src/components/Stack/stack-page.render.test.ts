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

  it('keeps each link of a cell under the base of the site', () => {
    const local = [...html.matchAll(/<a[^>]*\shref="(\/[^"]*)"/g)].map((found) => found[1] ?? '');
    expect(local.length).toBeGreaterThan(100);
    expect(local.filter((href) => !href.startsWith(base))).toEqual([]);
  });
});
