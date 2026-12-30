import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { attrValue, parseAttrs, tags } from '../lib/built-page.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { isFolderStub, isHubRoute } from '../lib/site-routes.js';
import { SEARCH_INDEX } from '../site/gen-search-index.js';
import { DIST, publicRoot, readStructure } from '../site/site-output.js';

export const BUDGETS = {
  pageHtml: { raw: 218_000, gzip: 64_500 },
  hubRaw: 40_500,
  cssPerPage: 154_600,
  payload: { raw: 355_500, gzip: 56_200 },
  manifest: { raw: 1_766_000, gzip: 172_000 },
  record: { raw: 175_500, gzip: 26_000 },
  graph: { raw: 2_331_000, gzip: 304_000 },
  llms: { raw: 69_500, gzip: 24_700 },
  llmsFull: { raw: 9_620_000, gzip: 2_905_000 },
  firstRenderGzip: 80_500,
  requests: 20,
} as const;

const gzipSize = (b: Uint8Array | string): number => zlib.gzipSync(b, { level: 9 }).length;
const n = (v: number): string => v.toLocaleString('en-US');

export function biggestPart(html: string): string {
  const sum = (re: RegExp): [number, number] => {
    let bytes = 0;
    let count = 0;
    for (const m of html.matchAll(re)) {
      bytes += Buffer.byteLength(m[0]);
      count += 1;
    }
    return [bytes, count];
  };
  const [svg, svgs] = sum(/<svg\b[\s\S]*?<\/svg\s*>/gi);
  const [style, styles] = sum(/<style\b[\s\S]*?<\/style\s*>/gi);
  const [script, scripts] = sum(/<script\b(?![^>]*\bsrc=)[\s\S]*?<\/script\s*>/gi);
  const [nav, navs] = sum(/<nav\b[\s\S]*?<\/nav\s*>/gi);
  const [table, tables] = sum(/<table\b[\s\S]*?<\/table\s*>/gi);
  const parts: [number, string][] = [
    [svg, `inline diagrams and icons, ${n(svg)} bytes in ${n(svgs)} svg element(s), ${n(style)} of them in ${n(styles)} style block(s)`],
    [script, `inline scripts, ${n(script)} bytes in ${n(scripts)} element(s)`],
    [nav, `navigation, ${n(nav)} bytes in ${n(navs)} nav element(s)`],
    [table, `tables, ${n(table)} bytes in ${n(tables)} table(s)`],
  ];
  parts.sort((a, b) => b[0] - a[0]);
  const top = parts[0] as [number, string];
  return top[0] * 10 < Buffer.byteLength(html) ? 'the page text itself' : top[1];
}

export function biggestField(pages: readonly Record<string, unknown>[]): string {
  const bytes = new Map<string, number>();
  for (const p of pages) for (const [k, v] of Object.entries(p)) bytes.set(k, (bytes.get(k) ?? 0) + Buffer.byteLength(JSON.stringify(v)));
  const top = [...bytes.entries()].sort((a, b) => b[1] - a[1])[0];
  return top === undefined ? 'nothing' : `the "${top[0]}" field, ${n(top[1])} bytes over ${n(pages.length)} page(s)`;
}

export function biggestKey(text: string): string {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return 'nothing';
  }
  const fields = typeof doc === 'object' && doc !== null ? Object.entries(doc) : [];
  const top = fields.map(([k, v]) => [k, Buffer.byteLength(JSON.stringify(v))] as const).sort((a, b) => b[1] - a[1])[0];
  return top === undefined ? 'nothing' : `the "${top[0]}" key, ${n(top[1])} bytes`;
}

const phrase = (names: readonly string[]): string => `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] as string}`;

export interface Loads {
  blockingCss: string[];
  printCss: string[];
  syncScripts: string[];
  otherScripts: string[];
  icons: string[];
}

export function loadsOf(html: string): Loads {
  const out: Loads = { blockingCss: [], printCss: [], syncScripts: [], otherScripts: [], icons: [] };
  const local = (u: string | undefined): string | null => (u === undefined || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(u) ? null : u.replace(/[?#].*$/, ''));
  for (const t of tags(html)) {
    if (t.closing) continue;
    const attrs = parseAttrs(t.source);
    if (t.name === 'script') {
      const src = local(attrValue(attrs, 'src'));
      if (src === null) continue;
      const sync = attrs.every((a) => !['defer', 'async'].includes(a.name)) && (attrValue(attrs, 'type') ?? '').trim().toLowerCase() !== 'module';
      (sync ? out.syncScripts : out.otherScripts).push(src);
    } else if (t.name === 'link') {
      const rel = (attrValue(attrs, 'rel') ?? '').toLowerCase().split(/\s+/);
      const href = local(attrValue(attrs, 'href'));
      if (href === null) continue;
      if (rel.includes('stylesheet')) {
        if ((attrValue(attrs, 'media') ?? '').trim().toLowerCase() === 'print') out.printCss.push(href);
        else out.blockingCss.push(href);
      } else if (rel.includes('icon')) {
        out.icons.push(href);
      }
    }
  }
  return out;
}

function htmlFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.html') && !isFolderStub(path.relative(dir, p))) out.push(p);
    }
  };
  walk(dir);
  return out;
}

export const spec: GateSpec = {
  name: 'site-budget',
  usage: 'usage: check-site-budget [--dist <dir>]',
  options: ['--dist'],
  run(ctx: GateContext): string {
    const abs = path.resolve(ctx.root, ctx.options.get('--dist') ?? DIST);
    if (!fs.existsSync(abs)) throw new UsageError(`no built site at ${path.relative(ctx.root, abs) || '.'} — build it first: make site-build`);
    const pages = htmlFiles(abs);
    if (pages.length === 0) throw new UsageError(`no .html files under ${path.relative(ctx.root, abs) || '.'} — build it first: make site-build`);
    const shown = (p: string): string => path.relative(ctx.root, p).split(path.sep).join('/');
    const structure = readStructure(ctx.root);

    const fileBudget = (file: string | null, name: string, limit: { raw: number; gzip: number }, contributor: (text: string) => string): void => {
      if (file === null) {
        ctx.fail(shown(path.join(abs, name)), 'is missing — the build writes it (make site-build)');
        return;
      }
      const buf = fs.readFileSync(file);
      const raw = buf.length;
      const gz = gzipSize(buf);
      if (raw > limit.raw) ctx.fail(shown(file), `is ${n(raw)} bytes, over its budget of ${n(limit.raw)}; biggest part: ${contributor(buf.toString('utf8'))}`);
      if (gz > limit.gzip) ctx.fail(shown(file), `is ${n(gz)} bytes gzipped, over its budget of ${n(limit.gzip)}; biggest part: ${contributor(buf.toString('utf8'))}`);
    };
    const jsonPages = (text: string): Record<string, unknown>[] => {
      try {
        return (JSON.parse(text) as { pages?: Record<string, unknown>[] }).pages ?? [];
      } catch {
        return [];
      }
    };
    const present = (rel: string): string | null => (fs.existsSync(path.join(abs, rel)) ? path.join(abs, rel) : null);
    const manifest = path.join(abs, 'index.json');
    fileBudget(fs.existsSync(manifest) ? manifest : null, 'index.json', BUDGETS.manifest, (t) => biggestField(jsonPages(t)));

    fileBudget(present(SEARCH_INDEX), SEARCH_INDEX, BUDGETS.payload, (t) => biggestField(jsonPages(t)));
    const records = (fs.existsSync(manifest) ? jsonPages(fs.readFileSync(manifest, 'utf8')) : []).flatMap((p) => (typeof p['record'] === 'string' ? [p['record'].replace(/^\//, '')] : []));
    if (records.length > 0) {
      fileBudget(present('graph.json'), 'graph.json', BUDGETS.graph, biggestKey);
      fileBudget(present('llms.txt'), 'llms.txt', BUDGETS.llms, () => 'one line for each page of the knowledge base');
      fileBudget(present('llms-full.txt'), 'llms-full.txt', BUDGETS.llmsFull, () => 'the markdown of every page, copied whole');
      for (const record of records) fileBudget(present(record), record, BUDGETS.record, biggestKey);
    }

    const base = publicRoot().pathname;
    const target = (page: string, ref: string): string => (ref.startsWith(base) ? path.join(abs, ref.slice(base.length)) : path.join(path.dirname(page), ref));
    const sizeOf = new Map<string, { raw: number; gz: number }>();
    const asset = (page: string, ref: string): { raw: number; gz: number } | null => {
      const file = target(page, ref);
      const hit = sizeOf.get(file);
      if (hit !== undefined) return hit;
      if (!fs.existsSync(file)) return null;
      const buf = fs.readFileSync(file);
      const sized = { raw: buf.length, gz: gzipSize(buf) };
      sizeOf.set(file, sized);
      return sized;
    };

    for (const file of pages) {
      const rel = shown(file);
      const route = `/${path.relative(abs, file).split(path.sep).join('/')}`;
      const buf = fs.readFileSync(file);
      const html = buf.toString('utf8');
      const raw = buf.length;
      const gz = gzipSize(buf);
      const hub = isHubRoute(structure, route);

      if (raw > BUDGETS.pageHtml.raw) ctx.fail(rel, `is ${n(raw)} bytes, over the page budget of ${n(BUDGETS.pageHtml.raw)}; biggest part: ${biggestPart(html)}`);
      if (gz > BUDGETS.pageHtml.gzip) ctx.fail(rel, `is ${n(gz)} bytes gzipped, over the page budget of ${n(BUDGETS.pageHtml.gzip)}; biggest part: ${biggestPart(html)}`);
      if (hub && raw > BUDGETS.hubRaw) ctx.fail(rel, `is ${n(raw)} bytes, over the hub budget of ${n(BUDGETS.hubRaw)}; biggest part: ${biggestPart(html)}`);

      const loads = loadsOf(html);
      let css = 0;
      let blocking = gz;
      const parts: [string, number][] = [['its HTML', gz]];
      for (const ref of loads.blockingCss) {
        const a = asset(file, ref);
        if (a === null) continue;
        css += a.raw;
        blocking += a.gz;
        parts.push([ref, a.gz]);
      }
      for (const ref of loads.syncScripts) {
        const a = asset(file, ref);
        if (a === null) continue;
        blocking += a.gz;
        parts.push([ref, a.gz]);
      }
      if (css > BUDGETS.cssPerPage) {
        ctx.fail(rel, `loads ${n(css)} bytes of blocking stylesheets, over the budget of ${n(BUDGETS.cssPerPage)}; biggest: ${loads.blockingCss.slice().sort((a, b) => (asset(file, b)?.raw ?? 0) - (asset(file, a)?.raw ?? 0))[0] ?? 'none'}`);
      }
      if (blocking > BUDGETS.firstRenderGzip) {
        const top = parts.sort((a, b) => b[1] - a[1])[0] as [string, number];
        ctx.fail(rel, `needs ${n(blocking)} bytes gzipped before its first render, over the budget of ${n(BUDGETS.firstRenderGzip)}; biggest: ${top[0]}, ${n(top[1])}`);
      }
      const requested = new Set([...loads.blockingCss, ...loads.printCss, ...loads.syncScripts, ...loads.otherScripts, ...loads.icons].map((ref) => target(file, ref)));
      const requests = requested.size + 1;
      if (requests > BUDGETS.requests) {
        ctx.fail(rel, `asks for ${n(requests)} files (itself, ${n(loads.blockingCss.length + loads.printCss.length)} stylesheet(s), ${n(loads.syncScripts.length + loads.otherScripts.length)} script(s), ${n(loads.icons.length)} icon), over the budget of ${n(BUDGETS.requests)}`);
      }
    }
    const measured = ['the search payload', 'the manifest', ...(records.length === 0 ? [] : [`${n(records.length)} records`, 'the graph', 'the llms files'])];
    return `[site-budget] ${n(pages.length)} pages, ${phrase(measured)} are inside their budgets`;
  },
};

main(spec, import.meta.url);
