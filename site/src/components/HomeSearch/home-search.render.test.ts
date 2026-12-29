// @vitest-environment node
/**
 * The home page's search prompt: the button carries Search's open hook and the
 * name it fills in, and the search box lists the page of that name first. The
 * `node` docblock is the one every render test needs (see
 * ../SectionHub/section-hub.render.test.ts).
 */
import { describe, expect, it } from 'vitest';

import { searchTree } from '../../../../tools/src/lib/search-tree';
import { searchPages } from '../../../../tools/src/lib/site-search';
import { renderComponent } from '../../lib/render-fixture';
import { repoRoot } from '../../lib/repo-root';

import HomeSearch from './HomeSearch.astro';

const EXAMPLE = 'circuit breaker';

describe('HomeSearch', () => {
  it('renders one button that opens the dialog with the example name', async () => {
    const html = await renderComponent(HomeSearch, {});
    expect(html).toContain('data-kb-search-open');
    expect(html).toContain(`data-kb-search-prefill="${EXAMPLE}"`);
    expect(html).toContain(`“${EXAMPLE}”`);
    expect(html).toContain('by page name or by tag');
    expect(html).not.toContain('data-kb-skip');
  });

  it('offers a different example when given one', async () => {
    const html = await renderComponent(HomeSearch, { props: { example: 'cache' } });
    expect(html).toContain('data-kb-search-prefill="cache"');
  });

  it('is an example the corpus answers: the page of that name is the first result', () => {
    const tree = searchTree(repoRoot());
    const top = searchPages(EXAMPLE, tree.pages, tree.tagLabels)[0]?.page;
    expect(top?.title).toBe('Circuit Breaker');
  });
});
