// @vitest-environment node
/**
 * The Read toggle: unpressed until the store says otherwise. The `node`
 * docblock is the one every render test needs (see
 * ../SectionHub/section-hub.render.test.ts).
 */
import { expect, it } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';

import ReadState from './ReadState.astro';

it('renders an unpressed toggle that names its page and says when it presses itself', async () => {
  const html = await renderComponent(ReadState, { props: { slug: 'bulkhead', name: 'Bulkhead' } });
  expect(html).toContain('data-kb-read="bulkhead"');
  expect(html).toContain('aria-pressed="false"');
  expect(html).toContain('aria-label="Read: Bulkhead"');
  expect(html).toContain('when you reach the end of the page');
});
