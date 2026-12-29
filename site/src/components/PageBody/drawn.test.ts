import { beforeEach, describe, expect, it, vi } from 'vitest';

import { bodyOf, drawPages, stylesOf } from './drawn';

const recordAt = vi.hoisted(() => vi.fn());
const draw = vi.hoisted(() => vi.fn());

vi.mock('../../lib/library', () => ({
  repo: '/repo',
  recordAt,
  resolverFor: () => (address: string) => `/atlas/${address.replace(/\.md$/, '.html')}`,
}));
vi.mock('./diagrams', () => ({
  DiagramCache: class {
    draw = draw;
    get = (code: string) => ({ style: code.includes('two') ? 'style-b' : 'style-a' });
  },
}));

const code = (lang: string, text: string) => ({
  type: 'code',
  id: null,
  fp: null,
  lang,
  code: text,
});

const CLICKS =
  'flowchart LR\n  a --> b\n  click a "x.md" "Open x"\n  click b href "y.md"\n  a["click z"]';

beforeEach(() => {
  recordAt.mockReset().mockReturnValue({
    blocks: [],
    intro: [
      code('mermaid', CLICKS),
      code('mermaid', 'two'),
      code('mermaid', 'two again'),
      code('ts', 'click a "x.md"'),
    ],
  });
});

describe('bodyOf', () => {
  it('points the links of a diagram at the pages of the site, and changes no other code', () => {
    const [diagram, , , sketch] = bodyOf('links').fences;
    expect(diagram?.code).toBe(
      'flowchart LR\n  a --> b\n  click a "/atlas/x.html" "Open x"\n  click b href "/atlas/y.html"\n  a["click z"]',
    );
    expect(sketch?.code).toBe('click a "x.md"');
  });

  it('builds the body of a page one time', () => {
    expect(bodyOf('once')).toBe(bodyOf('once'));
    expect(recordAt).toHaveBeenCalledTimes(1);
  });
});

describe('drawPages and stylesOf', () => {
  it('draws the diagrams of all the pages in one call', async () => {
    draw.mockResolvedValue(undefined);
    await drawPages(['p', 'q']);
    expect(draw).toHaveBeenCalledTimes(1);
    expect((draw.mock.calls[0]?.[0] as string[]).length).toBe(6);
  });

  it('names each style of a page one time', () => {
    expect(stylesOf('styles')).toEqual(['style-a', 'style-b']);
  });
});
