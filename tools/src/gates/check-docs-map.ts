import fs from 'node:fs';
import path from 'node:path';

import { gitFiles } from '../lib/exec.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { linkTargets, onDiskExactly, resolveTarget } from '../lib/links.js';
import { linkableText } from '../lib/md-lines.js';

export const NAME = 'docs-map';

export const MAP = 'docs/README.md';

export const PAGE_TREE = 'docs/';

export const CONTEXT = [`${PAGE_TREE}AGENTS.md`, `${PAGE_TREE}TODO.md`] as const;

const EXEMPT: ReadonlySet<string> = new Set([MAP, ...CONTEXT]);

export function markdownLinksOf(root: string, file: string): string[] {
  const abs = path.join(root, file);
  if (!fs.existsSync(abs)) return [];
  const out: string[] = [];
  for (const t of linkTargets(linkableText(fs.readFileSync(abs, 'utf8')))) {
    const r = resolveTarget(file, t);
    if (r !== null && r.endsWith('.md')) out.push(r);
  }
  return out;
}

export const isHub = (target: string): boolean => target.startsWith(PAGE_TREE) && path.posix.basename(target) === 'README.md' && target !== MAP;

const sorted = (xs: readonly string[]): string[] => [...new Set(xs)].sort();

export const spec: GateSpec = {
  name: NAME,
  usage: 'usage: check-docs-map   (no arguments: the map and the page tree must reach each other)',
  run(ctx: GateContext): string {
    const there = onDiskExactly(ctx.root);
    if (!there(MAP)) {
      ctx.fail(MAP, 'is missing — the docs map is the one page every page is reached from');
      return '';
    }

    const pages = gitFiles(ctx.root, [PAGE_TREE]).filter((f) => f.endsWith('.md') && !EXEMPT.has(f) && there(f));

    const top = markdownLinksOf(ctx.root, MAP);
    const hubs = sorted(top.filter(isHub));
    for (const t of sorted(top)) {
      if (!there(t)) ctx.fail(MAP, `links ${t}, which does not exist — fix the row or delete it`);
    }
    const mapped = new Set(top);
    for (const hub of hubs) {
      const listed = markdownLinksOf(ctx.root, hub);
      for (const t of sorted(listed)) if (!there(t)) ctx.fail(hub, `links ${t}, which does not exist`);
      for (const t of listed) mapped.add(t);
    }

    for (const page of pages) {
      if (!mapped.has(page)) {
        ctx.fail(page, `no link from ${MAP}, directly or from a hub it links — an unlisted page is a page nobody finds`);
      }
    }

    return `[${NAME}] OK — ${MAP} reaches ${String(pages.length)} page(s) through ${String(hubs.length)} hub(s), and every link on it leads somewhere`;
  },
};

main(spec, import.meta.url);
