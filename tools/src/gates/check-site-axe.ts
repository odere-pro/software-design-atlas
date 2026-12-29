import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { chromium } from 'playwright-core';

import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { browserRequired, REQUIRE_BROWSER } from '../lib/require-browser.js';
import { serveDist } from '../lib/serve-dist.js';
import { isFolderStub } from '../lib/site-routes.js';
import { DIST, publicRoot } from '../site/site-output.js';

export const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

export const MODES = ['light', 'dark'] as const;

export const VIEWPORT = { width: 1600, height: 900 };

export const TABS = Math.max(1, Math.min(4, os.availableParallelism() - 1));

export const WAIVERS: ReadonlyMap<string, ReadonlySet<string>> = new Map();

export const STATE_QUERY = 'circuit breaker';

export interface Viewport {
  width: number;
  height: number;
}

export interface State {
  name: string;
  viewport: Viewport;
  act: 'none' | 'search' | 'menu' | 'mark';
}

export const STATES: readonly State[] = [
  { name: 'search open', viewport: VIEWPORT, act: 'search' },
  { name: 'menu open at 390px', viewport: { width: 390, height: 844 }, act: 'menu' },
  { name: 'at rest at 390px', viewport: { width: 390, height: 844 }, act: 'none' },
  { name: 'at rest at 800px', viewport: { width: 800, height: 1024 }, act: 'none' },
  { name: 'marks pressed', viewport: VIEWPORT, act: 'mark' },
];

export const STATE_WAIVERS: ReadonlyMap<string, ReadonlySet<string>> = new Map();

const NAVIGATION_MS = 120_000;

export const INSTALL = 'make site-deps';

export interface AxeViolation {
  id: string;
  impact?: string | null;
  help: string;
  helpUrl: string;
  nodes: { target: unknown[]; failureSummary?: string }[];
}

export interface AxeResult {
  violations: AxeViolation[];
  incomplete: { id: string }[];
}

export function htmlPages(dir: string): string[] {
  const out: string[] = [];
  const walk = (at: string): void => {
    for (const name of fs.readdirSync(at).sort()) {
      const p = path.join(at, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.html') && !isFolderStub(path.relative(dir, p))) out.push(p);
    }
  };
  walk(dir);
  return out;
}

export function describe(v: AxeViolation, mode: string): string {
  const first = v.nodes[0];
  const more = v.nodes.length > 1 ? ` (+${v.nodes.length - 1} more)` : '';
  const where = first === undefined ? '' : ` at \`${first.target.map(String).join(' ')}\`${more}`;
  const why = (first?.failureSummary ?? '').split('\n').slice(1).join(' ').replace(/\s+/g, ' ').trim();
  return `${v.id} [${mode}, ${v.impact ?? 'unrated'}]: ${v.help}${where}${why === '' ? '' : ` — ${why}`} — ${v.helpUrl}`;
}

export function unwaived(violations: readonly AxeViolation[], waived: ReadonlySet<string>): AxeViolation[] {
  return violations.filter((v) => !waived.has(v.id));
}

export interface AxePage {
  open(url: string, axeSource: string): Promise<void>;
  setMode(mode: string): Promise<void>;
  runAxe(tags: readonly string[]): Promise<AxeResult>;
  setViewport(viewport: Viewport): Promise<void>;
  openSearch(query: string): Promise<boolean>;
  openMenu(): Promise<boolean>;
  pressMarks(): Promise<boolean>;
}

export interface AxeBrowser {
  newPage(viewport: { width: number; height: number }): Promise<AxePage>;
  close(): Promise<void>;
}

export type LaunchBrowser = () => Promise<AxeBrowser>;

export async function audit(
  ctx: GateContext,
  dist: string,
  address: string,
  pages: readonly string[],
  axeSource: string,
  launch: LaunchBrowser,
  tabs = TABS,
): Promise<string> {
  let browser: AxeBrowser;
  try {
    browser = await launch();
  } catch (err) {
    ctx.failLine(`could not launch Chromium — run ${INSTALL}. (${(err as Error).message.split('\n')[0] as string})`);
    return '';
  }

  let incomplete = 0;
  const found: [string, string][] = [];
  try {
    const queue = [...pages];
    const worker = async (): Promise<void> => {
      const tab = await browser.newPage(VIEWPORT);
      for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
        const rel = path.relative(dist, file).split(path.sep).join('/');
        const waived = WAIVERS.get(rel) ?? new Set<string>();
        await tab.open(`${address}${rel}`, axeSource);
        for (const mode of MODES) {
          await tab.setMode(mode);
          const result = await tab.runAxe(TAGS);
          incomplete += result.incomplete.length;
          for (const v of unwaived(result.violations, waived)) found.push([`${DIST}/${rel}`, describe(v, mode)]);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(tabs, pages.length) }, worker));
  } finally {
    await browser.close();
  }
  found.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (const [file, what] of found) ctx.fail(file, what);

  const waivedCount = [...WAIVERS.values()].reduce((n, s) => n + s.size, 0);
  return (
    `[site-axe] ${pages.length} page(s) × ${MODES.length} mode(s) clean against ${TAGS.join('/')} ` +
    `in Chromium at ${VIEWPORT.width}px (${incomplete} result(s) for a person to judge, ${waivedCount} waived)`
  );
}

export function statePages(dist: string, pages: readonly string[]): string[] {
  const rel = (f: string): string => path.relative(dist, f).split(path.sep).join('/');
  const home = pages.find((f) => rel(f) === 'index.html');
  const pattern = pages.find((f) => rel(f).startsWith('patterns/'));
  const hub = pages.find((f) => rel(f) === 'hazards.html');
  return [home, pattern, hub].filter((f): f is string => f !== undefined);
}

export async function auditStates(
  ctx: GateContext,
  dist: string,
  address: string,
  pages: readonly string[],
  axeSource: string,
  launch: LaunchBrowser,
): Promise<{ checked: number; skipped: number; incomplete: number }> {
  if (pages.length === 0) return { checked: 0, skipped: 0, incomplete: 0 };
  let browser: AxeBrowser;
  try {
    browser = await launch();
  } catch (err) {
    ctx.failLine(`could not launch Chromium — run ${INSTALL}. (${(err as Error).message.split('\n')[0] as string})`);
    return { checked: 0, skipped: 0, incomplete: 0 };
  }
  let checked = 0;
  let skipped = 0;
  let incomplete = 0;
  const found: [string, string][] = [];
  try {
    const tab = await browser.newPage(VIEWPORT);
    for (const file of pages) {
      const rel = path.relative(dist, file).split(path.sep).join('/');
      for (const state of STATES) {
        const waived = new Set([...(WAIVERS.get(rel) ?? []), ...(STATE_WAIVERS.get(state.name) ?? [])]);
        for (const mode of MODES) {
          await tab.setViewport(state.viewport);
          await tab.open(`${address}${rel}`, axeSource);
          const act = {
            none: () => Promise.resolve(true),
            search: () => tab.openSearch(STATE_QUERY),
            menu: () => tab.openMenu(),
            mark: () => tab.pressMarks(),
          };
          const reached = await act[state.act]();
          if (!reached) {
            skipped += 1;
            continue;
          }
          await tab.setMode(mode);
          const result = await tab.runAxe(TAGS);
          checked += 1;
          incomplete += result.incomplete.length;
          for (const v of unwaived(result.violations, waived)) found.push([`${DIST}/${rel}`, describe(v, `${mode}, ${state.name}`)]);
        }
      }
    }
  } finally {
    await browser.close();
  }
  for (const [file, what] of found) ctx.fail(file, what);
  return { checked, skipped, incomplete };
}

interface InPage {
  document: {
    documentElement: { dataset: Record<string, string> };
    getAnimations(): { finish(): void; effect: { getComputedTiming(): { endTime: number } } }[];
  };
  axe: { run(context: unknown, options: unknown): Promise<AxeResult> };
}

export const launchChromium: LaunchBrowser = async () => {
  const browser = await chromium.launch();
  return {
    close: async () => {
      await browser.close();
    },
    newPage: async (viewport) => {
      const page = await browser.newPage({ viewport });
      return {
        open: async (url, axeSource) => {
          await page.goto(url, { waitUntil: 'load', timeout: NAVIGATION_MS });
          await page.addScriptTag({ content: axeSource });
        },
        setMode: async (mode) => {
          await page.evaluate((m) => {
            (globalThis as unknown as InPage).document.documentElement.dataset['mode'] = m;
          }, mode);
        },
        setViewport: async (v) => {
          await page.setViewportSize(v);
        },
        openSearch: async (query) => {
          const opener = page.getByRole('button', { name: /^Search/ }).first();
          if ((await opener.count()) === 0) return false;
          await opener.click();
          const dialog = page.getByRole('dialog', { name: 'Search' });
          await dialog.getByRole('combobox').fill(query);
          await dialog.getByRole('option').first().waitFor();
          return true;
        },
        openMenu: async () => {
          const menu = page.getByRole('button', { name: 'List of areas' });
          if (!(await menu.isVisible())) return false;
          await menu.click();
          await page.getByRole('button', { name: 'List of areas', expanded: true }).waitFor();
          return true;
        },
        pressMarks: async () => {
          const toggles = page.locator('[data-page-marks] button[aria-pressed]');
          const n = await toggles.count();
          for (let i = 0; i < n; i += 1) {
            const toggle = toggles.nth(i);
            if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
          }
          return n > 0;
        },
        runAxe: async (tags) =>
          await page.evaluate(
            async (t) => {
              const { axe, document } = globalThis as unknown as InPage;
              for (const animation of document.getAnimations()) if (animation.effect.getComputedTiming().endTime !== Infinity) animation.finish();
              return await axe.run(document, { runOnly: { type: 'tag', values: t }, resultTypes: ['violations'] });
            },
            [...tags],
          ),
      };
    },
  };
};

export function browserInstalled(executable: () => string = () => chromium.executablePath()): boolean {
  try {
    return fs.existsSync(executable());
  } catch {
    return false;
  }
}

export async function run(ctx: GateContext, launch: LaunchBrowser, installed: boolean, required = false): Promise<string> {
  const dist = path.join(ctx.root, DIST);
  if (!fs.existsSync(dist)) {
    ctx.failLine(`no built site at ${DIST} — build it first: make site-build`);
    return '';
  }
  const pages = htmlPages(dist);
  if (pages.length === 0) {
    ctx.failLine(`no .html files under ${DIST} — build it first: make site-build`);
    return '';
  }
  if (!installed && required) {
    ctx.failLine(`no Chromium installed and ${REQUIRE_BROWSER}=1 — run ${INSTALL}, then this gate`);
    return '';
  }
  if (!installed) {
    return `[site-axe] skipped: no Chromium installed, so no page was opened — run ${INSTALL}, then this gate`;
  }
  const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  const served = await serveDist(dist, publicRoot().pathname);
  try {
    const summary = await audit(ctx, dist, served.address, pages, axeSource, launch);
    if (summary === '') return summary;
    const states = await auditStates(ctx, dist, served.address, statePages(dist, pages), axeSource, launch);
    const waived = [...STATE_WAIVERS.values()].reduce((n, w) => n + w.size, 0);
    return `${summary}; ${states.checked} page state(s) (${STATES.map((s) => s.name).join(', ')}) checked in both modes, ${states.skipped} left out for want of the control (${states.incomplete} result(s) for a person to judge, ${waived} waived)`;
  } finally {
    await served.close();
  }
}

export const spec: GateSpec = {
  name: 'site-axe',
  usage: 'usage: check-site-axe   (no arguments; reads site/dist; needs make site-deps)',
  async run(ctx: GateContext): Promise<string> {
    return await run(ctx, launchChromium, browserInstalled(), browserRequired());
  },
};

main(spec, import.meta.url);
