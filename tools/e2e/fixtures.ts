import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test as base, type Locator, type Page } from '@playwright/test';

import { judgeConsole, type ExpectedConsole } from '../src/lib/e2e-console.js';

export { expect };

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../../..');

const readJson = <T>(rel: string): T => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')) as T;

export interface ListedPage {
  readonly route: string;
  readonly title: string;
}

const listed = new Map(
  readJson<{ pages: ListedPage[] }>('site/dist/index.json').pages.map((page) => [page.route, page]),
);

export function pageAt(route: string): ListedPage {
  const page = listed.get(route);
  if (page === undefined) throw new Error(`site/dist/index.json lists no page at ${route}: run make site-build`);
  return page;
}

export const tracks = readJson<{ tracks: { label: string }[] }>('docs/data/tracks.json').tracks;

export const breaker = {
  route: '/patterns/distributed/resilience/circuit-breaker.html',
  slug: 'circuit-breaker',
  title: 'Circuit Breaker',
  hub: '/patterns/distributed/resilience.html',
} as const;

export const PHONE_WIDTH = 880;

export const OUTLINE_WIDTH = 1266;

const EXPECTED_CONSOLE: readonly ExpectedConsole[] = [
  {
    name: 'missing page',
    match: /status of 404/,
    flows: ['not-found'],
    reason: 'the flow opens an address that the site does not have',
  },
  {
    name: 'blocked search file',
    match: /Failed to load resource/,
    flows: ['search-without-its-file'],
    reason: 'the flow blocks the search file',
  },
];

interface Moves {
  readonly narrow: boolean;
  readonly outlineColumn: boolean;
  visit(route: string): Promise<void>;
  route(): string;
  follow(link: Locator): Promise<ListedPage>;
  areas(): Promise<Locator>;
  search(text: string): Promise<Locator>;
  outline(title: string): Promise<Locator>;
}

export const test = base.extend<{ atlas: Moves; consoleGuard: undefined }>({
  consoleGuard: [
    async ({ page }, use, info) => {
      const messages: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') messages.push(message.text());
      });
      page.on('pageerror', (error) => messages.push(String(error)));
      await use(undefined);
      const { unexpected, missing } = judgeConsole(info.title, messages, EXPECTED_CONSOLE);
      expect(unexpected, `console errors in the flow "${info.title}"`).toEqual([]);
      expect(missing, `errors that the flow "${info.title}" does not print`).toEqual([]);
    },
    { auto: true },
  ],
  atlas: async ({ page, baseURL }, use, info) => {
    const root = new URL(baseURL as string);
    const routeOf = (address: string): string => `/${new URL(address).pathname.slice(root.pathname.length) || 'index.html'}`;
    const width = info.project.use.viewport?.width ?? 1600;
    const narrow = width < PHONE_WIDTH;
    const outlineColumn = width >= OUTLINE_WIDTH;
    await use({
      narrow,
      outlineColumn,
      visit: async (route) => {
        await page.goto(new URL(route.slice(1), root).href);
      },
      route: () => routeOf(page.url()),
      follow: async (link) => {
        const target = pageAt(routeOf(new URL((await link.getAttribute('href')) ?? '', page.url()).href));
        await link.click();
        await expect.poll(() => routeOf(page.url())).toBe(target.route);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(target.title);
        return target;
      },
      areas: async () => {
        const button = page.getByRole('button', { name: 'List of areas', exact: true });
        if (narrow) await button.click();
        return page.getByRole('navigation', { name: 'Areas' });
      },
      search: async (text) => {
        await page.getByRole('button', { name: 'Search', exact: true }).click();
        await page.getByRole('combobox', { name: 'Search by page name or tag' }).fill(text);
        return page.getByRole('option');
      },
      outline: async (title) => {
        if (outlineColumn) return page.getByRole('navigation', { name: 'Sections of this page' });
        await page.getByRole('main').locator('summary').filter({ hasText: 'On this page' }).click();
        return page.getByRole('navigation', { name: `On this page: ${title}` });
      },
    });
  },
});

export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const { content, screen } = await page.evaluate(() => {
    const root = (globalThis as unknown as { document: { documentElement: { scrollWidth: number; clientWidth: number } } }).document
      .documentElement;
    return { content: root.scrollWidth, screen: root.clientWidth };
  });
  expect(content).toBeLessThanOrEqual(screen);
}
