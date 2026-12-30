import { breaker, expect, expectNoSidewaysScroll, pageAt, test, tracks } from './fixtures.js';

test('home-to-page', async ({ page, atlas }) => {
  await atlas.visit('/index.html');
  await atlas.follow(page.getByRole('main').getByRole('link', { name: 'Open Patterns' }));
  await atlas.follow(page.getByRole('main').getByRole('link', { name: 'Open Network' }));
  await atlas.follow(page.getByRole('main').getByRole('link', { name: 'Open Resilience' }));
  const landed = await atlas.follow(page.getByRole('main').getByRole('link', { name: breaker.title }));
  expect(landed.route).toBe(breaker.route);
});

test('start-here', async ({ page, atlas }) => {
  await atlas.visit('/index.html');
  for (const { label } of tracks) await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible();
  await atlas.follow(page.getByRole('main').getByRole('listitem').getByRole('link', { name: 'Scalability' }).first());
});

test('areas', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  const nav = await atlas.areas();
  await atlas.follow(nav.getByRole('link', { name: 'Case Studies' }));
  await expect(page.getByRole('main').getByRole('heading', { name: 'Areas' })).toBeVisible();
});

test('pages-in-the-area', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  if (atlas.narrow) {
    await atlas.follow(page.locator('#where-next a[rel=up]'));
    await atlas.follow(page.getByRole('main').getByRole('link', { name: 'Fallback', exact: true }));
    return;
  }
  const nav = page.getByRole('navigation', { name: 'Pages in Resilience' });
  await expect(nav.locator('[aria-current=page]')).toHaveText(breaker.title);
  await atlas.follow(nav.getByRole('link', { name: 'Fallback' }));
});

test('read-first', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  await atlas.follow(page.locator('.read-first').getByRole('link', { name: 'Timeout / Deadline' }));
});

test('mentioned-by', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  await atlas.follow(page.locator('#mentioned-by').getByRole('link').first());
});

test('where-next', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  const next = page.locator('#where-next');
  await atlas.follow(next.getByRole('link', { name: /^Next: / }));
  await atlas.follow(next.getByRole('link', { name: /^Previous: / }));
  await atlas.follow(next.locator('a[rel=up]'));
  expect(atlas.route()).toBe(breaker.hub);
});

test('page-as-data', async ({ page, atlas, request }) => {
  await atlas.visit(breaker.route);
  const next = page.locator('#where-next');
  const address = async (name: string): Promise<string> =>
    new URL((await next.getByRole('link', { name }).getAttribute('href')) ?? '', page.url()).href;
  expect(await (await request.get(await address('Markdown'))).text()).toContain(`title: ${breaker.title}`);
  expect(((await (await request.get(await address('JSON record'))).json()) as { id: string }).id).toBe(breaker.slug);
});

test('not-found', async ({ page, atlas }) => {
  await page.goto('patterns/no/such/page.html');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  await atlas.follow(page.getByRole('main').getByRole('link', { name: 'Themes' }));
});

test('stack', async ({ page, atlas }) => {
  await atlas.visit('/map/stack.html');
  const row = page.getByRole('row').filter({ has: page.locator('#stack-embeddings') });
  await expect(row).toContainText('Amazon Bedrock');
  await atlas.follow(row.getByRole('link', { name: 'Embeddings' }));
});

for (const [kind, id] of [
  ['a section', 'tradeoffs'],
  ['a list item', 'tradeoffs-con-2'],
] as const) {
  test(`deep-link: ${kind}`, async ({ page, atlas }) => {
    await atlas.visit(`${breaker.route}#${id}`);
    await expect(page.locator(`#${id}`)).toBeInViewport();
  });
}

test('outline', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  const outline = page.getByRole('navigation', { name: 'Sections of this page' });
  await outline.getByRole('link', { name: 'Trade-offs' }).click();
  await expect(page.locator('#tradeoffs')).toBeInViewport();
  expect(pageAt(atlas.route()).title).toBe(breaker.title);
});

test('outline-of-a-map', async ({ page, atlas }) => {
  const stack = pageAt('/map/stack.html');
  await atlas.visit(stack.route);
  const outline = await atlas.outline(stack.title);
  await outline.getByRole('link', { name: 'Not for sale' }).click();
  await expect(page.locator('#not-for-sale')).toBeInViewport();
  expect(atlas.route()).toBe(stack.route);
});

test('home-from-a-page', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  const home = await atlas.follow(page.getByRole('complementary', { name: 'Site navigation' }).getByRole('link', { name: 'Software Design Atlas' }));
  expect(home.route).toBe('/index.html');
});

test('collapse-a-column', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  const column = page.getByRole('complementary', { name: 'Site navigation' });
  const toggle = page.getByRole('button', { name: 'Site navigation', exact: true });
  if (atlas.narrow) {
    await expect(column).toBeVisible();
    await expect(toggle).toBeHidden();
    return;
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(column).toBeHidden();
  await expectNoSidewaysScroll(page);
  await atlas.visit(breaker.hub);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(column).toBeHidden();
  await toggle.click();
  await expect(column).toBeVisible();
});

test('resize-a-column', async ({ page, atlas }) => {
  await atlas.visit(breaker.route);
  const column = page.getByRole('complementary', { name: 'Site navigation' });
  if (atlas.narrow) {
    await expect(column).toBeVisible();
    await expect(page.getByRole('separator', { name: 'Site navigation' })).toBeHidden();
    return;
  }
  const width = async (): Promise<number> => Math.round((await column.boundingBox())?.width ?? 0);
  const before = await width();
  await page.getByRole('separator', { name: 'Site navigation' }).focus();
  for (let press = 0; press < 5; press += 1) await page.keyboard.press('ArrowRight');
  await expect.poll(width).toBeGreaterThan(before);
  const wider = await width();
  await atlas.visit(breaker.hub);
  expect(await width()).toBe(wider);
  await expectNoSidewaysScroll(page);
});
