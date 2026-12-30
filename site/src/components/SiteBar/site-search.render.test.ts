import { describe, expect, it } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';
import { base } from '../../site';
import { SEARCH_ID } from './results';
import SiteSearch from './SiteSearch.astro';

describe('SiteSearch', () => {
  it('is the search window with the address of its index and no button of its own', async () => {
    const html = await renderComponent(SiteSearch, {});
    expect(html).toMatch(new RegExp(`<div[^>]*data-ui-search-dialog[^>]*id="${SEARCH_ID}"`));
    expect(html).toContain(`data-index="${base}search-index.json"`);
    expect(html).toContain('<dialog');
    expect(html).not.toContain('data-ui-search-open');
  });

  it('has no link of its own, so the main part of a hub has only the links of the hub', async () => {
    expect(await renderComponent(SiteSearch, {})).not.toContain('<a ');
  });
});
