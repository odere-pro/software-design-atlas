import { beforeAll, describe, expect, it, vi } from 'vitest';

import { recordAt } from '../../lib/library';
import { renderComponent } from '../../lib/render-fixture';
import { base } from '../../site';
import KbPage from './KbPage.astro';

vi.mock('../PageBody/diagrams', () => ({
  DiagramCache: class {
    draw = async (): Promise<void> => {};
    get = () => ({ svg: '<svg data-drawn></svg>', css: '', style: 'diagram-1' });
    styles = () => new Map([['diagram-1', 'live-style']]);
  },
}));

const id = 'circuit-breaker';
let html = '';

beforeAll(async () => {
  vi.stubEnv('DEV', false);
  html = await renderComponent(KbPage, { props: { id } });
}, 60_000);

describe('KbPage', () => {
  it('has one h1 with the title, and a section for each block of the record', () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
    const sections = [...html.matchAll(/<section[^>]*\sid="([^"]+)"[^>]*><h2/g)].map(
      (found) => found[1],
    );
    expect(sections).toEqual(expect.arrayContaining(recordAt(id).blocks.map((block) => block.id)));
  });

  it('keeps every address of the record, so a link to a part of the page still lands', () => {
    const missing = Object.keys(recordAt(id).anchors).filter((at) => !html.includes(`id="${at}"`));
    expect(missing).toEqual([]);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((found) => found[1]);
    expect(ids.filter((at, i) => ids.indexOf(at) !== i)).toEqual([]);
  });

  it('lists the sections beside the page', () => {
    for (const block of recordAt(id).blocks) expect(html).toContain(`href="#${block.id}"`);
  });

  it('has the marks, the pages to read first, the mentions and the way on', () => {
    expect(html).toContain(`data-page-marks="${id}"`);
    expect(html).toContain('Read first');
    expect(html).toContain('id="mentioned-by"');
    expect(html).toMatch(/id="where-next"/);
    expect(html).toContain('data-read-end');
    expect(html).toContain(`href="${base}patterns/distributed/resilience/circuit-breaker.json"`);
  });

  it('draws its diagrams and links their styles', () => {
    expect(html).toContain('<svg data-drawn></svg>');
    expect(html).toContain(`${base}diagrams/diagram-1.css`);
  });

  it('has the styles of its diagrams inside it on the live server, which writes no style file', async () => {
    vi.stubEnv('DEV', true);
    const live = await renderComponent(KbPage, { props: { id } });
    expect(live).toContain('live-style');
    expect(live).not.toContain('diagrams/diagram-1.css');
  }, 60_000);

  it('counts the pages of a tour on the page of a theme', async () => {
    const theme = await renderComponent(KbPage, { props: { id: 'caching' } });
    expect(theme).toMatch(/data-tally="[^"]+ [^"]+"/);
    expect(html).not.toContain('data-tally');
  }, 60_000);
});
