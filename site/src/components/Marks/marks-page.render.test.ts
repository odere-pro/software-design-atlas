import { describe, expect, it } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';
import { base } from '../../site';
import MarksPage from './MarksPage.astro';

describe('MarksPage', () => {
  it('has each part that its script fills or listens to', async () => {
    const html = await renderComponent(MarksPage);
    expect(html).toContain(`data-marks="${base}search-index.json"`);
    for (const name of ['progress', 'favourites', 'practiced', 'read', 'suggested', 'gone'])
      expect(html, name).toMatch(new RegExp(`data-marks-list="${name}"[^>]*data-empty`));
    for (const hook of [
      'data-marks-export',
      'data-marks-message',
      'template data-marks-row',
      'template data-marks-gone',
      'data-marks-remove',
      'id="clear-marks"',
      'data-ui-dialog-open="clear-marks"',
    ])
      expect(html, hook).toContain(hook);
    expect(html).toMatch(/<input[^>]*type="file"/);
    expect(html).toMatch(/<section[^>]*id="gone"[^>]*hidden/);
  }, 30_000);
});
