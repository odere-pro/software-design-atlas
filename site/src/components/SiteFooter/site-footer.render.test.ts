import { describe, expect, it } from 'vitest';

import { CONTENT_LICENSE, REPO_BLOB, SITE_NAME } from '../../../../tools/src/site/site-output';
import { renderComponent } from '../../lib/render-fixture';
import SiteFooter from './SiteFooter.astro';

describe('SiteFooter', () => {
  it('gives the credit and links the licence of the pages and of the code', async () => {
    const html = await renderComponent(SiteFooter);
    expect(html).toContain(`${SITE_NAME} by`);
    expect(html).toContain(`href="${CONTENT_LICENSE}"`);
    expect(html).toContain(`href="${REPO_BLOB}/LICENSE"`);
  });
});
