/**
 * A diagram's own tools: the zoom buttons and their floor, the keyboard pan,
 * and fullscreen with its way back out.
 *
 * The page is the one fixtures.ts picks for a diagram wider than a phone
 * column; the figure under test is its first.
 */

import type { Locator, Page } from '@playwright/test';

import { expect, site, test } from './fixtures.js';

/** What the in-page callbacks below read; tools/ has no DOM types. */
interface Doc {
  document: { fullscreenElement: unknown; activeElement: unknown };
}

/** The scale the stage is drawn at: the first number of its computed matrix. */
const scaleOf = (stage: Locator): Promise<number> =>
  stage.evaluate((el) => {
    const g = globalThis as unknown as { getComputedStyle(e: unknown): { transform: string } };
    const m = /^matrix\(([^,]+),/.exec(g.getComputedStyle(el).transform);
    return m === null ? 1 : Number(m[1]);
  });

const fullscreenOn = (page: Page): Promise<boolean> =>
  page.evaluate(() => (globalThis as unknown as Doc).document.fullscreenElement !== null);

test('diagram-tools', async ({ page, kb }) => {
  await kb.visit(site.wideFigure.route);
  const figure = page.locator('figure[data-kb-diagram]').first();
  await figure.scrollIntoViewIfNeeded();
  const stage = figure.locator('[data-kb-diagram-stage]');
  // The stage eases between scales; a computed transform read mid-ease is the old one.
  await page.addStyleTag({ content: '[data-kb-diagram-stage] { transition: none !important; }' });
  const svg = figure.getByRole('document').first();
  await expect(svg).toBeVisible();

  // Zoom in: one step is a quarter more, and the drawing grows with it.
  const start = await scaleOf(stage);
  const before = (await svg.boundingBox())?.width ?? 0;
  await figure.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(() => scaleOf(stage), { message: 'zoom in raises the scale' }).toBeGreaterThan(start);
  expect((await svg.boundingBox())?.width ?? 0, 'the drawing is wider after zooming in').toBeGreaterThan(before);

  // Zoom out until the button has nothing left to give: the scale stops at its floor and stays there.
  const out = figure.getByRole('button', { name: 'Zoom out' });
  let floor = await scaleOf(stage);
  for (let presses = 0; presses < 30; presses += 1) {
    await out.click();
    const now = await scaleOf(stage);
    if (now === floor) break;
    floor = now;
  }
  expect(floor, 'zooming out stops above zero').toBeGreaterThan(0.3);
  expect(floor, 'zooming out reached a floor below the starting scale').toBeLessThan(start);
  await out.click();
  expect(await scaleOf(stage), 'one more press at the floor changes nothing').toBe(floor);

  // The keyboard pans the focused figure: the arrow brings the right-hand side into view.
  await figure.getByRole('button', { name: 'Zoom in' }).click();
  await figure.getByRole('button', { name: 'Zoom in' }).click();
  const canvas = figure.getByRole('group', { name: /^Diagram\./ });
  await canvas.focus();
  await expect(canvas).toBeFocused();
  const left = (await svg.boundingBox())?.x ?? 0;
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await svg.boundingBox())?.x ?? left, { message: 'ArrowRight moves the drawing left' }).toBeLessThan(left);
});

test('diagram-fullscreen', async ({ page, kb }) => {
  await kb.visit(site.wideFigure.route);
  const figure = page.locator('figure[data-kb-diagram]').first();
  await figure.scrollIntoViewIfNeeded();
  const full = figure.getByRole('button', { name: 'Fullscreen' });
  const supported = await full.isVisible();
  test.skip(!supported, 'this browser draws no fullscreen button: it has no Fullscreen API');

  await full.click();
  await expect.poll(() => fullscreenOn(page), { message: 'the figure goes fullscreen' }).toBe(true);
  await expect(figure.getByRole('button', { name: 'Exit fullscreen' }), 'the button names the way out').toBeVisible();

  // Escape leaves fullscreen in the browser's own chrome, which a headless Chromium
  // driven over its debugging protocol does not have: the key reaches the page and
  // nothing acts on it. The browser's Escape ends fullscreen with this same call, and
  // the figure's `fullscreenchange` handler (the label, the refit) is what runs after it.
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const d = (globalThis as unknown as { document: { fullscreenElement: unknown; exitFullscreen(): Promise<void> } }).document;
    if (d.fullscreenElement !== null) await d.exitFullscreen();
  });
  await expect.poll(() => fullscreenOn(page), { message: 'fullscreen ends' }).toBe(false);
  await expect(figure.getByRole('button', { name: 'Fullscreen' })).toBeVisible();
  await expect(full, 'focus is back on the trigger').toBeFocused();
});

/** The smallest a diagram's label may be drawn, in px: the floor diagram-tools.client.ts holds. */
const LABEL_FLOOR = 11;

/**
 * One page per kind of diagram, and the two themes: a label's size comes from
 * the drawing's scale, and its box from the font the build measured with, so
 * both are read off the page the browser drew.
 */
const DRAWN = {
  flowchart: '/patterns/distributed/resilience/circuit-breaker.html',
  sequence: '/patterns/caching/cache-aside.html',
  class: '/patterns/gof/creational/singleton.html',
  state: '/patterns/distributed/coordination/leader-election.html',
} as const;

for (const [kind, route] of Object.entries(DRAWN)) {
  test(`diagram-legible: ${kind}`, async ({ page, kb }) => {
    await kb.visit(site.at(route).route);
    for (const theme of ['light', 'dark'] as const) {
      await kb.pickTheme(theme);
      const read = await page.locator('figure[data-kb-diagram]').evaluateAll((figures, floor) => {
        interface Box { left: number; right: number; top: number; bottom: number; width: number }
        interface El {
          textContent: string | null;
          getBoundingClientRect(): Box;
          querySelector(s: string): El | null;
          querySelectorAll(s: string): Iterable<El>;
          viewBox: { baseVal: { width: number } };
        }
        const style = (globalThis as unknown as { getComputedStyle(e: El): { fontSize: string } }).getComputedStyle;
        const small: string[] = [];
        const spilled: string[] = [];
        let labels = 0;
        for (const figure of figures as unknown as El[]) {
          const svg = figure.querySelector('[data-kb-diagram-stage] svg');
          if (svg === null) continue;
          const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
          for (const label of svg.querySelectorAll('.nodeLabel, .messageText, text.actor, .edgeLabel p')) {
            const text = (label.textContent ?? '').trim();
            if (text === '') continue;
            labels += 1;
            const px = parseFloat(style(label).fontSize) * scale;
            if (px < floor - 0.05) small.push(`${text}: ${px.toFixed(1)}px`);
          }
          for (const node of svg.querySelectorAll('g.node')) {
            const shape = node.querySelector('rect, polygon, circle, path');
            const label = node.querySelector('.nodeLabel');
            if (shape === null || label === null) continue;
            const s = shape.getBoundingClientRect();
            const l = label.getBoundingClientRect();
            if (l.width > 0 && (l.left < s.left - 1 || l.right > s.right + 1)) spilled.push((label.textContent ?? '').trim());
          }
        }
        return { labels, small, spilled };
      }, LABEL_FLOOR);
      expect(read.labels, `${route} draws labels`).toBeGreaterThan(0);
      expect(read.small, `labels under ${LABEL_FLOOR}px in the ${theme} theme`).toEqual([]);
      expect(read.spilled, `labels wider than their node in the ${theme} theme`).toEqual([]);
    }
  });
}
