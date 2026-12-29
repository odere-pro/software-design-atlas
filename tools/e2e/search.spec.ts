import { breaker, expect, test } from './fixtures.js';

test('search', async ({ page, atlas }) => {
  await atlas.visit('/index.html');
  const results = await atlas.search('circuit breaker');
  await expect(results.first()).toContainText(breaker.title);
  await expect(results.first()).toContainText('pattern');
  await results.first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(breaker.title);
});

test('search-by-tag', async ({ atlas }) => {
  await atlas.visit(breaker.hub);
  const results = await atlas.search('caching');
  await expect(results.filter({ hasText: 'Cache-Aside' })).toBeVisible();
});

test('search-a-term', async ({ page, atlas }) => {
  await atlas.visit('/index.html');
  const results = await atlas.search('fan-out');
  await expect(results.first()).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText(/Results: \d+/);
});

test('search-with-the-keyboard', async ({ page, atlas }) => {
  await atlas.visit('/index.html');
  await page.keyboard.press('ControlOrMeta+k');
  const field = page.getByRole('combobox', { name: 'Search by page name or tag' });
  await expect(field).toBeFocused();
  await page.keyboard.type('bulkhead');
  await expect(page.getByRole('option').first()).toContainText('Bulkhead');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bulkhead');
});

test('search-closes-with-escape', async ({ page, atlas }) => {
  await atlas.visit('/index.html');
  await page.getByRole('button', { name: 'Search the Atlas' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('search-without-a-match', async ({ page, atlas }) => {
  await atlas.visit('/index.html');
  const results = await atlas.search('qqxzv wkjzq');
  await expect(page.getByRole('dialog')).toContainText('Type a name');
  await expect(results).toHaveCount(0);
});

test('search-without-its-file', async ({ page, atlas }) => {
  await page.route('**/search-index.json', (route) => route.abort());
  await atlas.visit('/index.html');
  await atlas.search('cache');
  await expect(page.getByRole('dialog')).toContainText('The search did not load. Try again.');
  await page.unroute('**/search-index.json');
  await page.getByRole('combobox', { name: 'Search by page name or tag' }).fill('caching');
  await expect(page.getByRole('option').first()).toBeVisible();
});
