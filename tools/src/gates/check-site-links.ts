import fs from 'node:fs';
import path from 'node:path';

import { attrValue, parseAttrs, tags, type Attr } from '../lib/built-page.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { isFolderStub, isHubRoute, navOf, placedHubs, placedPages, type Structure } from '../lib/site-routes.js';
import { mainRegion } from '../site/page-facts.js';
import { DIST, publicRoot, readStructure, REPO_BLOB } from '../site/site-output.js';

export const LEARNING_PATHS = 'docs/data/learning-paths.json';

const LINK_ATTRS = new Set(['href', 'xlink:href', 'src']);

const NOT_FOUND = '404.html';

const HOME = 'index.html';

export function isExternal(url: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url) || /^(?:https?|mailto|tel|data|javascript):/i.test(url) || url.startsWith('//');
}

export function repoFileOf(url: string): string | null {
  if (!url.startsWith(`${REPO_BLOB}/`)) return null;
  const { target } = splitUrl(url.slice(REPO_BLOB.length + 1));
  return fragmentId(target);
}

export function resolveFromRoot(dir: string, rel: string): string | null {
  const out: string[] = [];
  for (const seg of `${dir}/${rel}`.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return out.join('/');
}

export type Target = { readonly file: string } | { readonly problem: string };

export function siteTarget(dir: string, target: string, base: string): Target {
  if (target.startsWith('/')) {
    if (!target.startsWith(base)) return { problem: `is outside the base path ${base} of the site. Write it with \`to()\` of site/src/site.ts` };
    const rest = target.slice(base.length);
    return { file: resolveFromRoot('', rest === '' || rest.endsWith('/') ? `${rest}index.html` : rest) ?? 'index.html' };
  }
  const file = resolveFromRoot(dir, target);
  return file === null ? { problem: 'climbs out of the site root' } : { file };
}

export function routeToPage(route: string): string {
  const trimmed = route.replace(/^\/+/, '').replace(/\/+$/, '');
  if (trimmed === '') return 'index.html';
  return trimmed.endsWith('.html') ? trimmed : `${trimmed}.html`;
}

const CODE = new Set(['pre', 'code', 'script']);

export interface PageLinks {
  readonly anchors: ReadonlySet<string>;
  readonly urls: readonly string[];
}

export function readLinks(html: string): PageLinks {
  const anchors = new Set<string>();
  const urls: string[] = [];
  const seen = new Set<string>();
  let inCode = 0;
  for (const t of tags(html)) {
    if (CODE.has(t.name) && !t.selfClosing) {
      inCode = Math.max(0, inCode + (t.closing ? -1 : 1));
      if (t.closing) continue;
    }
    if (t.closing) continue;
    const attrs: Attr[] = parseAttrs(t.source);
    for (const a of attrs) {
      if (a.value === null) continue;
      if ((a.name === 'id' || a.name === 'name') && inCode === 0) anchors.add(a.value);
      if (LINK_ATTRS.has(a.name) && !seen.has(a.value)) {
        seen.add(a.value);
        urls.push(a.value);
      }
    }
  }
  return { anchors, urls };
}

export function hubBody(html: string): string {
  const main = mainRegion(html);
  return main === null ? '' : html.slice(main[0], main[1]);
}

export function hubRuns(body: string): string[] {
  const cuts = [0];
  let group: string | undefined;
  for (const t of tags(body)) {
    if (t.closing) continue;
    const topic = t.name === 'li' ? attrValue(parseAttrs(t.source), 'data-values') : undefined;
    if (t.name === 'h2' || (topic !== undefined && topic !== group)) cuts.push(t.start);
    group = topic ?? group;
  }
  cuts.push(body.length);
  const runs: string[] = [];
  for (let i = 0; i + 1 < cuts.length; i += 1) {
    const run = body.slice(cuts[i] as number, cuts[i + 1] as number);
    if (run !== '') runs.push(run);
  }
  return runs;
}

export function rankedPages(
  run: string,
  dir: string,
  area: string,
  placed: ReadonlyMap<string, { readonly area: string; readonly rank: number }>,
  base: string,
): { page: string; rank: number }[] {
  const ranked: { page: string; rank: number }[] = [];
  for (const url of readLinks(run).urls) {
    const { target } = splitUrl(url);
    if (target === '' || isExternal(url)) continue;
    const found = siteTarget(dir, target, base);
    const r = 'file' in found ? found.file : '';
    const row = placed.get(r);
    if (row === undefined || row.area !== area || ranked.some((x) => x.page === r)) continue;
    ranked.push({ page: r, rank: row.rank });
  }
  return ranked;
}

export function outOfOrder(ranked: readonly { page: string; rank: number }[]): [string, string] | null {
  for (let i = 1; i < ranked.length; i += 1) {
    const a = ranked[i - 1] as { page: string; rank: number };
    const b = ranked[i] as { page: string; rank: number };
    if (b.rank < a.rank) return [a.page, b.page];
  }
  return null;
}

export function fragmentId(frag: string): string {
  try {
    return decodeURIComponent(frag);
  } catch {
    return frag;
  }
}

export function splitUrl(url: string): { target: string; frag: string } {
  const hash = url.indexOf('#');
  const frag = hash >= 0 ? url.slice(hash + 1) : '';
  let target = hash >= 0 ? url.slice(0, hash) : url;
  const q = target.indexOf('?');
  if (q >= 0) target = target.slice(0, q);
  return { target, frag };
}

function walk(dir: string): { files: string[]; dirs: string[] } {
  const files: string[] = [];
  const dirs: string[] = [''];
  const go = (rel: string): void => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const child = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        dirs.push(child);
        go(child);
      } else if (e.name.endsWith('.html') && !isFolderStub(child)) files.push(child);
    }
  };
  go('');
  return { files: files.sort(), dirs: dirs.sort() };
}

interface Profile {
  id?: unknown;
  stages?: unknown;
}

export const spec: GateSpec = {
  name: 'site-links',
  usage: 'usage: check-site-links [--dist <dir>]',
  options: ['--dist'],
  run(ctx: GateContext): string {
    const arg = (ctx.options.get('--dist') ?? DIST).replace(/\/+$/, '');
    const dist = path.resolve(ctx.root, arg);
    if (arg === '' || !fs.existsSync(dist) || !fs.statSync(dist).isDirectory()) {
      ctx.failLine(`no built site at ${arg || "''"} — build it first: make site-build`);
      return '';
    }
    const { files: pages, dirs } = walk(dist);
    if (pages.length === 0) {
      ctx.failLine(`no .html files under ${arg} — build it first: make site-build`);
      return '';
    }
    const shown = path.relative(ctx.root, dist).split(path.sep).join('/') || '.';
    const at = (rel: string): string => (shown === '.' ? rel : `${shown}/${rel}`);

    const cache = new Map<string, { html: string; links: PageLinks }>();
    const page = (rel: string): { html: string; links: PageLinks } => {
      let got = cache.get(rel);
      if (got === undefined) {
        const html = fs.readFileSync(path.join(dist, rel), 'utf8');
        got = { html, links: readLinks(html) };
        cache.set(rel, got);
      }
      return got;
    };
    const read = (rel: string): PageLinks => page(rel).links;
    const base = publicRoot().pathname;
    const isFile = (rel: string): boolean => {
      const p = path.join(dist, rel);
      return fs.existsSync(p) && fs.statSync(p).isFile();
    };

    let links = 0;
    let repoLinks = 0;
    for (const rel of pages) {
      const dir = path.posix.dirname(rel);
      for (const url of read(rel).urls) {
        const repoFile = repoFileOf(url);
        if (repoFile !== null) {
          repoLinks += 1;
          const p = path.join(ctx.root, repoFile);
          if (repoFile === '' || !fs.existsSync(p) || !fs.statSync(p).isFile()) {
            ctx.fail(at(rel), `link '${url}' → ${repoFile || 'the repository root'} is no file in this repository — fix the link in the page under docs/ and rebuild`);
          }
          continue;
        }
        if (url === '' || isExternal(url)) continue;
        links += 1;
        const { target, frag } = splitUrl(url);
        let resolved = rel;
        if (target !== '') {
          const found = siteTarget(dir, target, base);
          if ('problem' in found) {
            ctx.fail(at(rel), `link '${url}' ${found.problem}`);
            continue;
          }
          if (!isFile(found.file)) {
            const what = fs.existsSync(path.join(dist, found.file)) ? 'is a folder, not a page' : 'does not exist';
            ctx.fail(at(rel), `link '${url}' → ${found.file} ${what}`);
            continue;
          }
          resolved = found.file;
        }
        if (frag === '' || !resolved.endsWith('.html')) continue;
        if (!read(resolved).anchors.has(fragmentId(frag))) {
          ctx.fail(at(rel), `link '${url}' → ${resolved} has no element with id '${frag}'`);
        }
      }
    }

    let structure: Structure = { areas: [] };
    let structureRead = true;
    try {
      structure = readStructure(ctx.root);
    } catch {
      structureRead = false;
    }
    const linkRows = new Set(
      placedPages(structure)
        .filter((p) => structure.areas.some((a) => a.id === p.area && navOf(a) === 'link'))
        .map((p) => p.route.slice(1)),
    );
    for (const d of dirs) {
      const inFolder = pages.filter((p) => path.posix.dirname(p) === (d === '' ? '.' : d));
      if (inFolder.length === 0 || inFolder.every((p) => linkRows.has(p))) continue;
      const hub = d === '' ? HOME : `${d}.html`;
      if (!isFile(hub)) ctx.fail(d === '' ? shown : at(d), `is a folder of pages with no hub page ${at(hub)}`);
    }

    if (!structureRead) ctx.fail('docs/data/site-structure.json', 'is not readable JSON — which pages are hubs is its answer');
    const hubs = pages.filter((rel) => isHubRoute(structure, `/${rel}`));
    const inBody = (rel: string, html: string): Set<string> => {
      const held = new Set<string>();
      for (const url of readLinks(html).urls) {
        const { target } = splitUrl(url);
        if (target === '' || isExternal(url)) continue;
        const found = siteTarget(path.posix.dirname(rel), target, base);
        if ('file' in found && found.file !== rel && found.file.endsWith('.html') && isFile(found.file)) held.add(found.file);
      }
      return held;
    };
    const coverage = new Map<string, number>();
    const cover = (held: Iterable<string>): void => {
      for (const p of held) coverage.set(p, (coverage.get(p) ?? 0) + 1);
    };
    for (const hub of hubs) cover(inBody(hub, hubBody(page(hub).html)));
    const nested = new Set(structure.areas.filter((a) => a.nestUnder !== undefined).map((a) => a.id));
    const placed = new Map(placedPages(structure).map((p) => [p.route.replace(/^\//, ''), p]));
    const areaOfHub = new Map(placedHubs(structure).map((h) => [h.route.replace(/^\//, ''), h.area]));
    if (isFile(HOME)) {
      const isTop = (p: string): boolean => linkRows.has(p) || (areaOfHub.has(p) && !nested.has(areaOfHub.get(p) as string));
      const home = page(HOME).html;
      cover([...inBody(HOME, hubBody(home))].filter(isTop));
      cover([...inBody(HOME, home)].filter((p) => !placed.has(p) && !areaOfHub.has(p)));
    }
    for (const rel of pages) {
      if (rel === HOME || rel === NOT_FOUND) continue;
      const n = coverage.get(rel) ?? 0;
      if (n === 0) ctx.fail(at(rel), 'is linked from no hub, so a reader of the hubs does not find it');
      else if (n > 1) ctx.fail(at(rel), `is linked from ${n} hubs. Each page belongs to one hub`);
    }

    let ordered = 0;
    for (const hub of hubs) {
      const area = areaOfHub.get(hub);
      if (area === undefined) continue;
      ordered += 1;
      const dir = path.posix.dirname(hub);
      for (const run of hubRuns(hubBody(page(hub).html))) {
        const pair = outOfOrder(rankedPages(run, dir, area, placed, base));
        if (pair !== null) {
          ctx.fail(
            at(hub),
            `lists ${pair[0]} before ${pair[1]} in one group, against the reading order of docs/data/site-structure.json. ` +
              'site/src/components/Hub/hub-groups.ts orders each group. Rebuild with make site-build',
          );
        }
      }
    }

    let stages = 0;
    const file = path.join(ctx.root, LEARNING_PATHS);
    if (fs.existsSync(file)) {
      let profiles: Profile[] = [];
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { profiles?: unknown };
        if (!Array.isArray(parsed.profiles)) throw new Error('no profiles list');
        profiles = parsed.profiles as Profile[];
      } catch {
        ctx.fail(LEARNING_PATHS, 'is not readable — no JSON object with a profiles list, so no stage can be checked');
      }
      const built = new Set(pages);
      for (const p of profiles) {
        const id = typeof p.id === 'string' ? p.id : '?';
        for (const route of Array.isArray(p.stages) ? p.stages : []) {
          if (typeof route !== 'string') continue;
          stages += 1;
          const page = routeToPage(route);
          if (!built.has(page)) ctx.fail(LEARNING_PATHS, `profile "${id}" stage ${route} matches no built page (${at(page)})`);
        }
      }
    }

    return (
      `[site-links] ${links} links across ${pages.length} pages land on a file and an anchor; ` +
      `${repoLinks} links to a repository file name one in the tree; ` +
      `${hubs.length} hubs hold every page once, ${ordered} in reading order within each group; ` +
      `${stages} learning-path stages are built pages`
    );
  },
};

main(spec, import.meta.url);
