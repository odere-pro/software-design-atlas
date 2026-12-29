import fs from 'node:fs';
import path from 'node:path';

import { blockStamp, emit, spliceFile, type Block } from '../lib/generated.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { escapeMdText } from '../lib/md-text.js';
import { cell } from './gen-gates.js';

export const NAME = 'map-fresh';
export const SRC = 'docs/data/site-structure.json';
export const GENERATOR = 'tools/src/gen/gen-map.ts';
export const MAP = 'docs/README.md';
export const BLOCK = 'docs-map';
export const FIX = 'make map';

const PAGE_TREE = 'docs/';

export interface Row {
  label?: unknown;
  source?: unknown;
}

export interface Area {
  id: string;
  label?: unknown;
  nestUnder?: unknown;
  hub?: { description?: unknown };
  pages?: Row[];
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

export function trail(area: Area, byId: ReadonlyMap<string, Area>): string {
  const names: string[] = [];
  const seen = new Set<string>();
  for (let a: Area | undefined = area; a !== undefined && !seen.has(a.id); a = byId.get(text(a.nestUnder))) {
    seen.add(a.id);
    names.unshift(text(a.label) === '' ? a.id : text(a.label));
  }
  return names.join(' › ');
}

export function renderMap(areas: readonly Area[]): string[] {
  const byId = new Map(areas.map((a) => [a.id, a]));
  const lines = [blockStamp(GENERATOR, SRC, 'table'), '| Area | Read it for | Pages |', '| --- | --- | --- |'];
  for (const area of areas) {
    const rows = (area.pages ?? []).filter((r) => text(r.source).startsWith(PAGE_TREE));
    if (rows.length === 0) continue;
    const links = rows.map((r) => {
      const source = text(r.source);
      const label = text(r.label) === '' ? path.posix.basename(source, '.md') : text(r.label);
      return `[${escapeMdText(label)}](${path.posix.relative(PAGE_TREE, source)})`;
    });
    lines.push(`| ${escapeMdText(trail(area, byId))} | ${cell(text(area.hub?.description))} | ${links.join(' · ')} |`);
  }
  return lines;
}

export function readAreas(ctx: GateContext): Area[] | null {
  const abs = path.join(ctx.root, SRC);
  if (!fs.existsSync(abs)) {
    ctx.fail(SRC, 'is missing — the map lists the pages it publishes');
    return null;
  }
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch {
    ctx.fail(SRC, 'is not valid JSON');
    return null;
  }
  const areas = (data as { areas?: unknown }).areas;
  if (!Array.isArray(areas)) {
    ctx.fail(SRC, 'has no areas list');
    return null;
  }
  return (areas as Area[]).filter((a) => typeof a.id === 'string');
}

export const spec: GateSpec = {
  name: NAME,
  usage: 'usage: gen-map [--check]   (--check exits 1 if the map block in docs/README.md is stale)',
  flags: ['--check'],
  run(ctx: GateContext): string {
    const areas = readAreas(ctx);
    if (areas === null) return '';
    const block: Block = { name: BLOCK, lines: renderMap(areas) };
    const wanted = spliceFile(ctx, MAP, [block]);
    if (wanted === null) return '';
    const what = emit(ctx, { out: MAP, wanted, fixCommand: FIX });
    if (ctx.flags.has('--check')) return `[${NAME}] ${MAP} is in sync with ${SRC}`;
    return `[${NAME}] wrote ${what === 'wrote' ? '1' : '0'} of 1 map block in ${MAP} (${String(block.lines.length - 3)} areas from ${SRC})`;
  },
};

main(spec, import.meta.url);
