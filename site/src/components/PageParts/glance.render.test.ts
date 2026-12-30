import { describe, expect, it } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';
import Glance from './Glance.astro';

const glance = {
  block: 'usage',
  title: 'When to use it',
  when: {
    label: 'Reach for it when',
    points: ['You call a remote service', 'Calls hold a thread'],
  },
  avoid: { label: 'Avoid when', points: ['The call is local'] },
};

describe('Glance', () => {
  it('shows the cases to use and to avoid as two cards, each with a word of its own', async () => {
    const html = await renderComponent(Glance, { props: { glance } });
    expect(html).toMatch(/<ul[^>]*aria-label="At a glance"/);
    expect(html.match(/<article/g)).toHaveLength(2);
    expect(html).toMatch(/<h2[^>]*>Reach for it when<\/h2>/);
    expect(html).toMatch(/<h2[^>]*>Avoid when<\/h2>/);
    expect(html).toContain('Good fit');
    expect(html).toContain('Poor fit');
    for (const point of [...glance.when.points, ...glance.avoid.points])
      expect(html).toContain(point);
  });

  it('links to the block with the reasons, outside each list item', async () => {
    const html = await renderComponent(Glance, { props: { glance } });
    expect(html).toMatch(/<a[^>]*href="#usage"[^>]*>[\s\S]*The reasons: When to use it/);
    const items = [...html.matchAll(/<li[\s\S]*?<\/li>/g)].map((found) => found[0]);
    expect(items.length).toBeGreaterThan(0);
    expect(html.slice(html.lastIndexOf('</ul>'))).toContain('href="#usage"');
    expect(html.slice(0, html.lastIndexOf('</ul>'))).not.toContain('<a ');
  });
});
