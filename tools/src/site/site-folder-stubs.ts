import fs from 'node:fs';
import path from 'node:path';

import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { placedHubs, type Structure } from '../lib/site-routes.js';
import { DIST, publicRoot, readStructure } from './site-output.js';

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function stubFor(route: string, label: string, root: URL): string {
  const hub = `../${path.posix.basename(route)}`;
  const name = escapeHtml(label);
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${name}</title>`,
    '<meta name="robots" content="noindex">',
    `<link rel="canonical" href="${new URL(route.slice(1), root).href}">`,
    `<meta http-equiv="refresh" content="0; url=${hub}">`,
    '</head>',
    `<body><p><a href="${hub}">${name}</a></p></body>`,
    '</html>',
    '',
  ].join('\n');
}

export function writeStubs(dist: string, structure: Structure, root: URL): string[] {
  const labels = new Map(structure.areas.map((a) => [a.id, a.label]));
  const out: string[] = [];
  for (const hub of placedHubs(structure)) {
    const folder = hub.route.slice(1, -'.html'.length);
    if (!fs.existsSync(path.join(dist, folder)) || !fs.existsSync(path.join(dist, `${folder}.html`))) continue;
    const rel = `${folder}/index.html`;
    fs.writeFileSync(path.join(dist, rel), stubFor(hub.route, labels.get(hub.area) as string, root));
    out.push(rel);
  }
  return out;
}

export const spec: GateSpec = {
  name: 'site-folder-stubs',
  usage: 'usage: site-folder-stubs [--dist <dir>]',
  options: ['--dist'],
  run(ctx: GateContext): string {
    const dist = path.resolve(ctx.root, ctx.options.get('--dist') ?? DIST);
    if (!fs.existsSync(dist)) {
      ctx.failLine(`no built site at ${path.relative(ctx.root, dist)} — build it first: make site-build`);
      return '';
    }
    const written = writeStubs(dist, readStructure(ctx.root), publicRoot());
    return `[site-folder-stubs] ${written.length} hub folder(s) lead to their hub`;
  },
};

main(spec, import.meta.url);
