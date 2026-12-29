import { describe, expect, it } from 'vitest';

import { REPO_BLOB } from '../site/site-output.js';
import { normalizePath, rewriteTarget } from './link-target.js';

const routes = new Map([['docs/patterns/caching/alpha.md', '/patterns/caching/alpha.html']]);

const to = (target: string): string => rewriteTarget(target, 'docs/patterns/messaging', routes);

describe('a link of a page', () => {
  it('to a published page becomes its route, with the fragment kept', () => {
    expect(to('../caching/alpha.md')).toBe('/patterns/caching/alpha.html');
    expect(to('../caching/alpha.md#usage')).toBe('/patterns/caching/alpha.html#usage');
  });

  it('to any other file of the repository becomes its address on GitHub', () => {
    expect(to('../../../README.md#use')).toBe(`${REPO_BLOB}/README.md#use`);
  });

  it('stays as it is when it is an address, a fragment, a path from the root or empty', () => {
    for (const kept of ['https://example.com/a', 'mailto:a@example.com', '//example.com', '#usage', '/patterns.html', '']) expect(to(kept)).toBe(kept);
  });
});

describe('a path', () => {
  it('is read from its folder, and never climbs out of the repository', () => {
    expect(normalizePath('docs/a', './b//c.md')).toBe('docs/a/b/c.md');
    expect(normalizePath('docs', '../../../x.md')).toBe('x.md');
  });
});
