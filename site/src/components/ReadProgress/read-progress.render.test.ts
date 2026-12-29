// @vitest-environment node
/** The reading-progress bar: chrome a machine reader skips and a screen reader never hears. */
import { describe, expect, it } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';

import ReadProgress from './ReadProgress.astro';

describe('ReadProgress', () => {
  it('is one empty element, skip-marked and hidden from the accessibility tree', async () => {
    const html = (await renderComponent(ReadProgress)).trim();
    expect(html).toBe('<div class="kb-read-progress" data-kb-skip aria-hidden="true"></div>');
  });
});
