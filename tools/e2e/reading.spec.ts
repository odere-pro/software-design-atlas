import { breaker, expect, expectNoSidewaysScroll, test } from './fixtures.js';

const PAGES = [
  '/index.html',
  '/patterns.html',
  '/hazards.html',
  '/map/stack.html',
  '/marks.html',
  '/progress.html',
  '/comparisons/object-stores.html',
  '/designs/ad-click-aggregator.html',
  breaker.route,
];

const AFTER_BACK = 3;

for (const route of PAGES) {
  test(`no-sideways-scroll: ${route}`, async ({ page, atlas }) => {
    await atlas.visit(route);
    await expectNoSidewaysScroll(page);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`with a ${scheme} system`, () => {
    test.use({ colorScheme: scheme });

    test(`mode: ${scheme}`, async ({ page, atlas }) => {
      const other = scheme === 'light' ? 'dark' : 'light';
      const ink = (): Promise<string> => page.evaluate("getComputedStyle(document.querySelector('h1')).color");
      await atlas.visit(breaker.route);
      const before = await ink();
      await page.getByRole('button', { name: 'Dark mode' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-mode', other);
      const after = await ink();
      expect(after).not.toBe(before);
      await atlas.visit(breaker.hub);
      expect(await ink()).toBe(after);
    });
  });
}

test('read-progress', async ({ page, atlas }) => {
  const bar = page.getByRole('progressbar', { name: 'Part of the page read' });
  const read = (): Promise<number> =>
    page.evaluate('Math.round((100 * scrollY) / (document.documentElement.scrollHeight - innerHeight))');
  const shown = async (): Promise<number> => Number.parseInt((await bar.getAttribute('aria-valuetext')) ?? '', 10);
  const drift = async (): Promise<number> => Math.abs((await shown()) - (await read()));
  await atlas.visit(breaker.route);
  await expect(bar).toHaveAttribute('aria-valuetext', '0%');
  await page.locator('#tradeoffs').scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 600);
  await expect.poll(read).toBeGreaterThan(10);
  await expect.poll(drift).toBe(0);
  await atlas.visit(breaker.hub);
  await expect(bar).toHaveAttribute('aria-valuetext', '0%');
  await page.goBack();
  await expect.poll(read).toBeGreaterThan(10);
  await expect.poll(shown).toBeGreaterThan(10);
  await expect.poll(drift).toBeLessThanOrEqual(AFTER_BACK);
  await page.evaluate('scrollTo(0, document.documentElement.scrollHeight)');
  await expect(bar).toHaveAttribute('aria-valuetext', '100%');
});

test('without-storage', async ({ page, atlas }) => {
  await page.addInitScript("Object.defineProperty(window, 'localStorage', { get() { throw new Error('storage is off'); } })");
  await atlas.visit(breaker.route);
  const practiced = page.getByRole('main').getByRole('button', { name: 'Practiced' });
  await practiced.click();
  await expect(practiced).toHaveAttribute('aria-pressed', 'true');
});

test('copy-a-sketch', async ({ page, atlas, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await atlas.visit('/patterns/gof/structural/decorator.html');
  const sketch = page.locator('#sketch .ui-copy-button').first();
  await sketch.getByRole('button', { name: /^Copy/ }).click();
  const copied = await page.evaluate<string>('navigator.clipboard.readText()');
  expect(copied.length).toBeGreaterThan(40);
  await expect(sketch.locator('pre')).toContainText(copied.split('\n')[0] ?? '');
});

test('diagram', async ({ page, atlas }) => {
  await atlas.visit('/designs/ad-click-aggregator.html');
  const box = page.locator('.diagram').first();
  await box.scrollIntoViewIfNeeded();
  await expect(box.locator('svg')).toBeVisible();
  const size = await box.locator('svg text, svg .nodeLabel').first().evaluate((label) => label.getBoundingClientRect().height);
  expect(size).toBeGreaterThan(8);
  await box.focus();
  await expect(box).toBeFocused();
  await expectNoSidewaysScroll(page);
});

test('diagram-large', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  await page.getByRole('button', { name: 'Open the diagram large' }).first().click();
  const large = page.getByRole('dialog');
  await expect(large.getByRole('group')).toBeVisible();
  await large.getByRole('button', { name: 'Close the large diagram' }).click();
  await expect(large).toBeHidden();
  await expect(page.locator('#structure-fig-1').getByRole('group')).toBeVisible();
});

test('long-code', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  const code = page.locator('#sketch-variant-2 pre');
  await expect(code).toBeHidden();
  await page.locator('#sketch-variant-2 summary').click();
  await expect(code).toBeVisible();
  await atlas.visit(`${breaker.route}#sketch-variant-2`);
  await expect(code).toBeVisible();
});

test('summary-first', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  const summary = page.getByRole('list', { name: 'At a glance' });
  await expect(summary.getByRole('heading')).toHaveText(['Reach for it when', 'Avoid when']);
  await page.getByRole('link', { name: 'The reasons: When to use it' }).click();
  await expect(page.locator('#usage')).toBeInViewport();
});

test('skip-link', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
});
