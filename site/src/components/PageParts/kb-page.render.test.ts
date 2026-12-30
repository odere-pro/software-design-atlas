import { beforeAll, describe, expect, it, vi } from 'vitest';

import { recordAt } from '../../lib/library';
import { renderComponent } from '../../lib/render-fixture';
import { base } from '../../site';
import Connections from './Connections.astro';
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

  it('lists the sections 2 times: beside the page, and in a menu above the text for a narrow screen', () => {
    for (const block of recordAt(id).blocks) {
      expect(html.split(`href="#${block.id}"`).length, block.id).toBeGreaterThan(2);
    }
    expect(html).toContain('aria-label="Sections of this page"');
    const menu = html.indexOf('aria-label="On this page: Circuit Breaker"');
    expect(menu).toBeGreaterThan(-1);
    expect(menu).toBeLessThan(html.indexOf('id="description"'));
  });

  it('has the marks, the pages to read first, the mentions and the way on', () => {
    expect(html).toContain(`data-page-marks="${id}"`);
    expect(html).toContain('Read first');
    expect(html).toContain('id="mentioned-by"');
    expect(html).toMatch(/id="where-next"/);
    expect(html).toContain('data-read-end');
    expect(html).toContain(`href="${base}patterns/distributed/resilience/circuit-breaker.json"`);
  });

  it('ends with a control to the page before and the page after in the area', async () => {
    const second = await renderComponent(KbPage, { props: { id: 'fallback' } });
    const end = /<nav[^>]*aria-label="After: Fallback"[\s\S]*?<\/nav>/.exec(second)?.[0] ?? '';
    expect(end).toMatch(
      /<a[^>]*circuit-breaker\.html"[^>]*data-part="previous"[^>]*>(?:<svg[\s\S]*?<\/svg>)?Previous: Circuit Breaker/,
    );
    expect(end).toMatch(/<a[^>]*data-part="next"[^>]*>Next: [^<]+<svg/);
    expect(second).toMatch(/Up: <a[^>]*rel="up"/);
    expect(html).toMatch(/aria-label="After: Circuit Breaker"/);
    expect(html).not.toContain('data-part="previous"');
  }, 60_000);

  it('has no such control on a page with no page before and no page after', async () => {
    const alone = await renderComponent(Connections, {
      props: { record: { ...recordAt(id), route: '/no/such/page.html' } },
    });
    expect(alone).not.toContain('aria-label="After: ');
    expect(alone).toContain('id="where-next"');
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
    expect(theme).toMatch(
      /<div[^>]*class="ui-progress-bar read-count"[^>]*data-count-of="[^"]+ [^"]+"/,
    );
    expect(theme).toMatch(/<label[^>]*>This tour<\/label>/);
    expect(html).not.toContain('data-count-of');
  }, 60_000);

  it('shows the cases to use and to avoid right under the opening, before the marks', () => {
    const usage = recordAt(id).blocks.find((block) => block.id === 'usage');
    expect(usage).toBeDefined();
    const glance = html.indexOf('class="glance"');
    expect(glance).toBeGreaterThan(html.indexOf('class="ui-lead opening"'));
    expect(glance).toBeLessThan(html.indexOf(`data-page-marks="${id}"`));
    expect(html).toContain('Good fit');
    expect(html).toContain('href="#usage"');
  });

  it('shows no such summary on a page with no cases to use and to avoid', async () => {
    const hazard = await renderComponent(KbPage, { props: { id: 'retry-storm' } });
    expect(hazard).not.toContain('class="glance"');
  }, 60_000);

  it('gives each mark button an icon and keeps its pressed state', () => {
    const marks = /data-page-marks[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
    expect(marks.match(/<button[^>]*aria-pressed="(?:true|false)"[^>]*>\s*<svg/g)).toHaveLength(2);
  });
});
