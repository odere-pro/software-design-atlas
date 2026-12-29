import fs from 'node:fs';
import path from 'node:path';

import { isObject } from '../lib/data-json.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import {
  areaRoute,
  GENERATED,
  pageRoute,
  STRUCTURE,
  structure,
  tupleLiteral,
  TYPES_FILE,
  type StructureArea,
  type StructurePage,
} from '../lib/published.js';

export const NAME = 'site-structure';

export const EM_DASH = '\u2014';

export const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const NAVS = ['link', 'none'] as const;

export const ROUTE = /^\/(?:[a-z0-9][a-z0-9._-]*\/)*(?:[a-z0-9][a-z0-9._-]*\.html)?$/;

export function checkAreaList(ctx: GateContext, areas: readonly StructureArea[]): void {
  const abs = path.join(ctx.root, TYPES_FILE);
  if (!fs.existsSync(abs)) {
    ctx.fail(TYPES_FILE, `missing — AREAS here is the closed area list every page's \`area\` is held to, and ${STRUCTURE} must match it`);
    return;
  }
  const list = tupleLiteral(fs.readFileSync(abs, 'utf8'), 'AREAS');
  if (list === null) {
    ctx.fail(
      TYPES_FILE,
      'no `const AREAS = [...]` holding only quoted ids — the declaration this gate reads has been reshaped, so the area list is no longer being checked at all',
    );
    return;
  }
  const ids = areas.map((a) => a.id);
  const listed = new Set(list);
  const declared = new Set(ids);
  let missing = false;
  for (const id of ids) {
    if (!listed.has(id)) {
      ctx.fail(STRUCTURE, `area '${id}' is not in the closed area list (AREAS in ${TYPES_FILE}) — add it there too, or every page in it fails the site's schema`);
      missing = true;
    }
  }
  for (const id of list) {
    if (!declared.has(id)) {
      ctx.fail(TYPES_FILE, `AREAS lists '${id}', which no area in ${STRUCTURE} declares`);
      missing = true;
    }
  }
  for (const id of new Set(list.filter((v, i) => list.indexOf(v) !== i))) {
    ctx.fail(TYPES_FILE, `AREAS lists '${id}' more than once — the two lists hold one sequence, each area in it once`);
    missing = true;
  }
  if (missing) return;
  const at = ids.findIndex((id, i) => i < list.length && list[i] !== id);
  if (at !== -1) {
    ctx.fail(TYPES_FILE, `AREAS runs in another order than ${STRUCTURE}: position ${String(at + 1)} is '${list[at] as string}' there and '${ids[at] as string}' here — the two lists hold one sequence`);
  } else if (list.length !== ids.length) {
    ctx.fail(TYPES_FILE, `AREAS holds ${String(list.length)} areas and ${STRUCTURE} ${String(ids.length)} — the two lists hold one sequence`);
  }
}

export const spec: GateSpec = {
  name: NAME,
  usage: 'usage: check-site-structure   (no arguments)',
  run(ctx: GateContext): string {
    let raw: unknown[];
    try {
      raw = structure(ctx.root);
    } catch (e) {
      ctx.fail(STRUCTURE, `unreadable: ${(e as Error).message}`);
      return '';
    }
    const areas: StructureArea[] = [];
    raw.forEach((a, i) => {
      if (isObject(a)) areas.push(a as unknown as StructureArea);
      else ctx.fail(STRUCTURE, `area #${String(i + 1)} is not an object`);
    });

    const ids = new Set<string>();
    const routes = new Set<string>(['/']);
    const slugAreas = new Map<string, string>();
    const claimSlug = (route: string, area: string, who: string): void => {
      const name = route.replace(/\/$/, '').replace(/\.html$/, '').split('/').pop() as string;
      if (name === '') return;
      const first = slugAreas.get(name);
      if (first === undefined) slugAreas.set(name, area);
      else if (first !== area) ctx.fail(STRUCTURE, `${who}: file name '${name}' is also a page in area '${first}' — readers' marks are stored by file name, so two published pages in different areas must not share one; rename one page's file`);
    };
    const claim = (route: string, who: string): void => {
      if (routes.has(route)) ctx.fail(STRUCTURE, `${who}: route ${route} is already taken`);
      routes.add(route);
    };

    for (const a of areas) {
      const id = typeof a.id === 'string' ? a.id : '';
      if (!KEBAB.test(id)) ctx.fail(STRUCTURE, `area id '${id}' is not kebab-case`);
      if (ids.has(id)) ctx.fail(STRUCTURE, `area id '${id}' is declared twice`);
      ids.add(id);
      if (typeof a.label !== 'string' || a.label.trim() === '') ctx.fail(STRUCTURE, `area '${id}' has no label`);
      else if (a.label.includes(EM_DASH)) ctx.fail(STRUCTURE, `area '${id}' label ${JSON.stringify(a.label)} holds an em-dash — a label names the area; its tagline goes in hub.description`);
      const hub = a.hub as Partial<StructureArea['hub']> | undefined;
      if (hub === undefined || hub === null || typeof hub !== 'object') {
        ctx.fail(STRUCTURE, `area '${id}' has no hub (description, intro, tags)`);
      } else {
        for (const key of ['description', 'intro'] as const) {
          const v = hub[key];
          if (typeof v !== 'string' || v.trim() === '') ctx.fail(STRUCTURE, `area '${id}' hub has no ${key}`);
        }
      }
      if (a.generated !== undefined && (typeof a.generated !== 'string' || a.generated.trim() === '')) {
        ctx.fail(STRUCTURE, `area '${id}' declares an empty generator`);
      }
      if (a.nav !== undefined && !(NAVS as readonly unknown[]).includes(a.nav)) {
        ctx.fail(STRUCTURE, `area '${id}' nav ${JSON.stringify(a.nav)} is not one of ${NAVS.join(', ')} (leave the key out for a hub and a sidebar group)`);
      }
      claim(areaRoute(id), `area '${id}'`);

      if (!Array.isArray(a.pages)) {
        ctx.fail(STRUCTURE, `area '${id}' has no pages list`);
        continue;
      }
      for (const [i, row] of (a.pages as unknown[]).entries()) {
        if (!isObject(row)) {
          ctx.fail(STRUCTURE, `area '${id}' row #${String(i + 1)} is not an object`);
          continue;
        }
        const p = row as unknown as StructurePage;
        const slug = typeof p.slug === 'string' ? p.slug : '';
        const where = `area '${id}' page '${slug}'`;
        if (!KEBAB.test(slug)) ctx.fail(STRUCTURE, `${where}: slug is not kebab-case`);
        if (typeof p.label !== 'string' || p.label.trim() === '') ctx.fail(STRUCTURE, `${where}: no label`);
        else if (p.label.includes(EM_DASH)) ctx.fail(STRUCTURE, `${where}: label ${JSON.stringify(p.label)} holds an em-dash — a label names the page; say the rest in its description`);
        const route = pageRoute(id, { slug, ...(p.route === undefined ? {} : { route: p.route }) });
        if (typeof route !== 'string' || !ROUTE.test(route)) {
          ctx.fail(STRUCTURE, `${where}: route ${JSON.stringify(route)} is not a path from / ending in / or .html`);
        }
        claim(route, where);
        if (a.nav !== 'none') claimSlug(route, id, where);

        if (p.source === GENERATED) {
          if (a.generated === undefined) ctx.fail(STRUCTURE, `${where}: source '${GENERATED}' but area '${id}' declares no generator`);
        } else if (typeof p.source !== 'string' || p.source === '') {
          ctx.fail(STRUCTURE, `${where}: no source`);
        } else if (!p.source.startsWith('docs/') || !p.source.endsWith('.md')) {
          ctx.fail(STRUCTURE, `${where}: source ${p.source} is not a page under docs/`);
        } else if (!fs.existsSync(path.join(ctx.root, p.source))) {
          ctx.fail(STRUCTURE, `${where}: source ${p.source} does not exist`);
        }
      }
    }

    for (const a of areas) {
      if (a.nestUnder === undefined) continue;
      if (a.nestUnder === a.id || !ids.has(a.nestUnder)) {
        ctx.fail(STRUCTURE, `area '${a.id}' nests under '${String(a.nestUnder)}', which is no other declared area`);
      }
    }

    const byId = new Map(areas.map((a) => [a.id, a]));
    for (const a of areas) {
      if (a.nav === 'link') {
        if (Array.isArray(a.pages) && a.pages.length !== 1) {
          ctx.fail(STRUCTURE, `area '${a.id}' is nav 'link' but holds ${String(a.pages.length)} rows — a link area is one page and one sidebar link`);
        }
        if (a.nestUnder !== undefined) ctx.fail(STRUCTURE, `area '${a.id}' is nav 'link' but nests under '${a.nestUnder}' — a link is a top-level sidebar entry`);
        for (const child of areas) {
          if (child.nestUnder === a.id) ctx.fail(STRUCTURE, `area '${child.id}' nests under '${a.id}', a nav 'link' area with no group to hold it`);
        }
      }
      const parent = a.nestUnder === undefined ? undefined : byId.get(a.nestUnder);
      if (parent?.nav === 'none' && a.nav !== 'none') {
        ctx.fail(STRUCTURE, `area '${a.id}' nests under '${parent.id}', which is unpublished (nav 'none') — mark '${a.id}' nav 'none' too`);
      }
    }

    checkAreaList(ctx, areas);

    return `[${NAME}] ${STRUCTURE} is coherent (${String(ids.size)} areas, ${String(routes.size - 1)} routes)`;
  },
};

main(spec, import.meta.url);
