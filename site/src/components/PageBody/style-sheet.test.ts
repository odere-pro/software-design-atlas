import type { APIContext } from 'astro';
import { describe, expect, it, vi } from 'vitest';

import { GET, getStaticPaths } from '../../pages/diagrams/[style].css';

const { drawPages } = vi.hoisted(() => ({ drawPages: vi.fn(() => Promise.resolve()) }));
vi.mock('./drawn', () => ({
  drawPages,
  diagrams: { styles: () => new Map([['diagram-1', 'a{}']]) },
}));
vi.mock('../../lib/library', () => ({ corpus: { pages: [{ slug: 'a' }, { slug: 'b' }] } }));

describe('the style sheets of the diagrams', () => {
  it('draws the diagrams of every page first, then makes one file for each style', async () => {
    expect(await getStaticPaths()).toEqual([
      { params: { style: 'diagram-1' }, props: { css: 'a{}' } },
    ]);
    expect(drawPages).toHaveBeenCalledWith(['a', 'b']);
  });

  it('answers with the style as CSS', async () => {
    const answer = await GET({ props: { css: 'a{}' } } as unknown as APIContext<{ css: string }>);
    expect(answer.headers.get('content-type')).toBe('text/css');
    expect(await answer.text()).toBe('a{}');
  });
});
