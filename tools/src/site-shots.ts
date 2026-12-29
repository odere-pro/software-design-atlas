import fs from 'node:fs';
import path from 'node:path';

import { chromium } from 'playwright-core';

import { main, UsageError, type GateContext, type GateSpec } from './lib/gate.js';
import { serveDist } from './lib/serve-dist.js';
import { DIST, publicRoot } from './site/site-output.js';

export const PAGES: readonly { name: string; route: string; template: string; why: string }[] = [
  { name: 'home', route: 'index.html', template: 'splash', why: 'the start of the site, with cards and no side column' },
  { name: 'hub', route: 'patterns/caching.html', template: 'hub', why: 'an area hub: its list and its filter at every width' },
  {
    name: 'page',
    route: 'patterns/distributed/resilience/circuit-breaker.html',
    template: 'pattern',
    why: 'a deep page with diagrams, code and a full outline',
  },
  {
    name: 'polarity',
    route: 'patterns/gof/creational/singleton.html',
    template: 'pattern',
    why: 'a pattern page whose trade-offs are two lists',
  },
  {
    name: 'design',
    route: 'designs/bitly.html',
    template: 'design',
    why: 'a case study: the requirements, the board diagram and the deep dives in one long reading column',
  },
  {
    name: 'comparison',
    route: 'comparisons/object-stores.html',
    template: 'comparison',
    why: 'a wide table that scrolls inside its column',
  },
  {
    name: 'stack',
    route: 'map/stack.html',
    template: 'map',
    why: 'the pattern-to-product index: wide tables under band headings',
  },
];

export const WIDTHS: readonly { name: string; width: number; height: number }[] = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 900, height: 1024 },
  { name: 'laptop', width: 1280, height: 900 },
  { name: 'desktop', width: 1600, height: 900 },
];

export const MODES = ['light', 'dark'] as const;

export const shotName = (width: string, page: string, mode: string): string =>
  `${width}-${page}-${mode}.png`;

export function matrix(): string[] {
  return WIDTHS.flatMap((w) =>
    PAGES.flatMap((p) => MODES.map((t) => shotName(w.name, p.name, t))),
  );
}

export interface ShotPage {
  goto(url: string, opts: { waitUntil: 'load' }): Promise<unknown>;
  evaluate(fn: (t: string) => void, arg: string): Promise<unknown>;
  screenshot(opts: { path: string }): Promise<unknown>;
  close(): Promise<unknown>;
}

export interface ShotBrowser {
  newPage(opts: { viewport: { width: number; height: number } }): Promise<ShotPage>;
  close(): Promise<unknown>;
}

export type Launch = () => Promise<ShotBrowser>;

export async function shoot(address: string, target: string, launch: Launch): Promise<number> {
  const browser = await launch();
  let written = 0;
  try {
    for (const w of WIDTHS) {
      const page = await browser.newPage({ viewport: { width: w.width, height: w.height } });
      for (const p of PAGES) {
        await page.goto(new URL(p.route, address).href, { waitUntil: 'load' });
        for (const mode of MODES) {
          await page.evaluate((t) => {
            (
              globalThis as unknown as {
                document: { documentElement: { dataset: Record<string, string> } };
              }
            ).document.documentElement.dataset.mode = t;
          }, mode);
          await page.screenshot({
            path: path.join(target, shotName(w.name, p.name, mode)),
          });
          written += 1;
        }
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  return written;
}

export async function shots(ctx: GateContext, launch: Launch): Promise<string> {
  const out = ctx.options.get('--out');
  if (out === undefined) throw new UsageError('--out is required — say where the images go');
  const dist = path.join(ctx.root, DIST);
  if (!fs.existsSync(dist)) {
    throw new UsageError(`${DIST} does not exist — build the site first: make site-build`);
  }
  const target = path.resolve(out);
  if (!path.relative(ctx.root, target).startsWith('..')) {
    throw new UsageError(
      `${target} is inside the repository — screenshots are evidence for a record, not a committed ` +
        'baseline. Write them somewhere else (make site-shots OUT=/tmp/kb-shots)',
    );
  }
  fs.mkdirSync(target, { recursive: true });
  const site = await serveDist(dist, publicRoot().pathname);
  let written: number;
  try {
    written = await shoot(site.address, target, launch);
  } finally {
    await site.close();
  }
  return `[site-shots] wrote ${written} screenshot(s) to ${target} — ${PAGES.length} page(s) × ${WIDTHS.length} width(s) × ${MODES.length} mode(s)`;
}

export const spec: GateSpec = {
  name: 'site-shots',
  usage: 'usage: site-shots --out <dir>   (needs a built site/dist and make site-deps)',
  options: ['--out'],
  async run(ctx: GateContext): Promise<string> {
    return await shots(ctx, async () => await chromium.launch());
  },
};

main(spec, import.meta.url);
