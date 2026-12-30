import fs from 'node:fs';

import type { Page } from '@playwright/test';

import { breaker, expect, test } from './fixtures.js';

const button = (page: Page, name: string) => page.getByRole('main').getByRole('button', { name, exact: true });
const rowMark = (page: Page) => page.locator(`[data-row-mark=${breaker.slug}] [data-mark]:visible`);

test('favourite', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  const star = button(page, 'Favourite');
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await star.click();
  await page.reload();
  await expect(star).toHaveAttribute('aria-pressed', 'false');
});

test('practiced', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  await button(page, 'Practiced').click();
  await atlas.visit(breaker.hub);
  await expect(rowMark(page)).toHaveText('Practiced');
  await expect(page.getByRole('progressbar', { name: /^Your progress/ })).toHaveAttribute('aria-valuetext', '1 / 16 read');
  await expect(page.getByRole('main')).toContainText('1 / 16 read');
  await expect(page.getByRole('main')).toContainText('1 practiced');
});

test('read-at-the-end', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  await page.locator('#where-next').scrollIntoViewIfNeeded();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('kb-read-v1'))).toContain(breaker.slug);
  await atlas.visit(breaker.hub);
  await expect(rowMark(page)).toHaveText('Read');
});

test('continue', async ({ page, atlas }) => {
  await atlas.visit('/progress.html');
  await expect(page.locator('[data-last]')).toBeHidden();
  await atlas.visit(breaker.route);
  await atlas.visit('/progress.html');
  await atlas.follow(page.locator('[data-last]').getByRole('link'));
});

test('filter', async ({ page, atlas }) => {
  await atlas.visit('/hazards.html');
  const rows = page.locator('#page-list > li:visible');
  await expect(rows).toHaveCount(45);
  await button(page, 'Caching').click();
  await expect(rows).toHaveCount(3);
  await button(page, 'All').click();
  await expect(rows).toHaveCount(45);
});

test('marks-page', async ({ page, atlas }, info) => {
  await atlas.visit(breaker.route);
  await button(page, 'Practiced').click();
  await atlas.visit('/marks.html');
  const practiced = page.locator('#practiced').getByRole('listitem');
  await expect(practiced).toContainText(breaker.title);

  const saved = page.waitForEvent('download');
  await button(page, 'Export the marks').click();
  const file = info.outputPath('marks.json');
  await (await saved).saveAs(file);
  expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ version: 2, practiced: { [breaker.slug]: true } });

  await button(page, 'Clear all the marks').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(practiced).toContainText(breaker.title);
  await button(page, 'Clear all the marks').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clear all the marks' }).click();
  await expect(practiced).toHaveText('You practiced no page yet.');

  await page.getByLabel('Import marks').setInputFiles(file);
  await expect(practiced).toContainText(breaker.title);
});

test('marks-of-a-missing-page', async ({ page, atlas }) => {
  await atlas.visit('/index.html');
  await page.evaluate(() => localStorage.setItem('kb-read-v1', '{"old-page":true}'));
  await atlas.visit('/marks.html');
  await button(page, 'Remove old-page').click();
  await expect(page.getByRole('heading', { name: 'No longer in the site' })).toBeHidden();
});

test('marks-in-two-tabs', async ({ page, atlas, context }) => {
  await atlas.visit(breaker.hub);
  const mark = rowMark(page);
  await expect(mark).toHaveCount(0);
  const other = await context.newPage();
  await other.goto(new URL(breaker.route.slice(1), new URL('.', new URL('../../', page.url()))).href);
  await button(other, 'Practiced').click();
  await expect(mark).toHaveText('Practiced');
});
