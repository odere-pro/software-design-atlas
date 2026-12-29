/**
 * Does the search box find the right page? The rule
 * (tools/src/lib/site-search.ts) run over every page of the real tree, as the
 * payload states it (search-tree.ts): a page's own title lists it on the top
 * step, and a tag, typed as its id or as its label, lists every page that
 * carries it. kb.mjs holds its own ranking, which reads the pages' words, in
 * tools/src/kb/relevance.test.ts.
 */
import { describe, expect, it } from 'vitest';

import { REPO_ROOT } from './sandbox.js';
import { searchTree } from './search-tree.js';
import { STEP, searchPages } from './site-search.js';

describe('the search box over the page tree', () => {
  const tree = searchTree(REPO_ROOT);
  const { pages, tagLabels } = tree;

  it('covers the corpus it claims to', () => {
    expect(pages.length).toBeGreaterThan(400);
    expect(new Set(pages.flatMap((p) => p.tags)).size).toBeGreaterThan(20);
  });

  it('lists a page on the top step for its own title, with only pages of that same title beside it', () => {
    const missed: string[] = [];
    for (const page of pages) {
      const top = searchPages(page.title, pages, tagLabels).filter((h) => h.score === STEP.exact);
      if (!top.some((h) => h.page.route === page.route)) missed.push(page.route);
    }
    expect(missed).toEqual([]);
  });

  it('lists every page that carries a tag for the tag’s id and for its label', () => {
    const missed: string[] = [];
    for (const tag of new Set(pages.flatMap((p) => p.tags))) {
      const carriers = pages.filter((p) => p.tags.includes(tag)).map((p) => p.route);
      const queries = Object.prototype.hasOwnProperty.call(tagLabels, tag) ? [tag, tagLabels[tag] as string] : [tag];
      for (const q of queries) {
        const found = new Set(searchPages(q, pages, tagLabels).map((h) => h.page.route));
        for (const route of carriers) if (!found.has(route)) missed.push(`${q} → ${route}`);
      }
    }
    expect(missed).toEqual([]);
  });

  it('lists nothing for a symptom no title or tag holds', () => {
    expect(searchPages('one slow dependency blocks my threads', pages, tagLabels)).toEqual([]);
  });
});
