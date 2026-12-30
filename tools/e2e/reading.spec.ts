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
      await page.getByRole('banner').getByRole('button', { name: `Switch to ${other} mode` }).click();
      await expect(page.locator('html')).toHaveAttribute('data-mode', other);
      const after = await ink();
      expect(after).not.toBe(before);
      await atlas.visit(breaker.hub);
      expect(await ink()).toBe(after);
    });
  });
}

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

test('skip-link', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
});
