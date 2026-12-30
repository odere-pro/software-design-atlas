import { describe, expect, it } from 'vitest';

import { topAreas } from '../../lib/library';
import { renderComponent } from '../../lib/render-fixture';
import { to } from '../../site';
import ProgressPage from './ProgressPage.astro';

describe('ProgressPage', () => {
  it('has the parts that its script fills, and a count for each area with pages', async () => {
    const html = await renderComponent(ProgressPage);
    expect(html.match(/<h1/g)).toHaveLength(1);
    for (const hook of ['data-progress', 'data-last', 'data-no-tours', 'data-tour', 'data-tally'])
      expect(html, hook).toContain(hook);
    expect(html).toContain(`href="${to(topAreas[0]?.route ?? '')}"`);
    expect(html).toContain('All pages:');
    expect(html.slice(html.indexOf('data-progress'))).not.toContain('From Pattern to Product');
    expect(html.match(/data-tally="([^"]*)"/)?.[1]?.split(' ')).toHaveLength(447);
  }, 30_000);
});
