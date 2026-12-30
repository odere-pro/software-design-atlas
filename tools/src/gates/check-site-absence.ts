import fs from 'node:fs';
import path from 'node:path';

import { parse } from 'parse5';

import { REGION } from '../lib/built-page.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { ASSET, reachable, shippedAssets } from '../site/built-assets.js';
import { builtPages } from '../site/page-facts.js';
import { DIST, publicRoot } from '../site/site-output.js';

export const PRE_PAINT = /^try\{var m=localStorage\.getItem\('odere-pro-mode'\);[^<]{0,200}$/;

export const SIDE_PRE_PAINT = /^\(function\(\)\{var r=document\.documentElement;function g\(k\)\{try\{return localStorage\.getItem\('odere-pro-'\+k\)\}[^<]{0,300}$/;

export const REVEAL = 'document.currentScript.parentElement.firstElementChild.hidden = false;';

const SVG_NS = 'http://www.w3.org/2000/svg';

const DIAGRAM = 'data-diagram';

interface Node {
  readonly nodeName: string;
  readonly tagName?: string;
  readonly namespaceURI?: string;
  readonly attrs?: readonly { readonly name: string; readonly value: string }[];
  readonly childNodes?: readonly Node[];
  readonly value?: string;
}

export interface PageRead {
  readonly findings: readonly string[];
  readonly assets: readonly string[];
}

const attr = (node: Node, name: string): string | undefined => node.attrs?.find((a) => a.name === name)?.value;

const textOf = (node: Node): string => (node.childNodes ?? []).map((child) => child.value ?? '').join('');

export function readNoise(html: string, base: string): PageRead {
  const findings: string[] = [];
  const assets: string[] = [];
  const styles = new Set<string>();
  const drawn = new Set<string>();
  let isKb = false;
  let regions = 0;
  let mains = 0;

  const asset = (address: string, what: string): void => {
    const file = address.startsWith(base) ? address.slice(base.length) : '';
    if (ASSET.test(file)) assets.push(file);
    else findings.push(`${what} ${address}, which is no file of the build under ${base}_astro/ or ${base}diagrams/`);
    const style = /^diagrams\/(.*)\.css$/.exec(file)?.[1];
    if (style !== undefined) styles.add(style);
  };

  const script = (node: Node): void => {
    const src = attr(node, 'src');
    const type = attr(node, 'type');
    if (src !== undefined) {
      asset(src, 'loads the script');
      if (type !== 'module') findings.push(`loads ${src} as a classic script. A module does not stop the first paint`);
    } else if (type !== 'application/ld+json' && !PRE_PAINT.test(textOf(node)) && !SIDE_PRE_PAINT.test(textOf(node)) && textOf(node).trim() !== REVEAL) {
      findings.push(`has an inline script: \`${textOf(node).trim().slice(0, 60)}\`. Only the mode script and the column script of the kit, the script that shows the filter of a hub and the JSON-LD block are inline`);
    }
  };

  const visit = (node: Node, inMain: boolean): void => {
    const tag = node.tagName;
    if (node.nodeName === '#comment') findings.push(`has the comment \`${(node as { data?: string }).data?.slice(0, 60) ?? ''}\``);
    if (tag === undefined) {
      for (const child of node.childNodes ?? []) visit(child, inMain);
      return;
    }
    if (node.namespaceURI === SVG_NS) {
      const style = attr(node, DIAGRAM);
      if (style !== undefined) drawn.add(style);
      return;
    }
    if (tag === 'meta' && attr(node, 'name') === 'kb:kind') isKb = true;
    if (tag === 'main') mains += 1;
    if (tag === 'style') findings.push('has a style element. A page takes its styles from files');
    if (tag === 'script') script(node);
    if (tag === 'link' && attr(node, 'rel') === 'stylesheet') asset(attr(node, 'href') ?? '', 'links the stylesheet');
    if (attr(node, REGION) !== undefined) {
      regions += 1;
      if (!inMain) findings.push('has its knowledge region outside <main>');
    }
    for (const { name } of node.attrs ?? []) {
      if (name === 'style') findings.push(`<${tag}> has a style attribute. A style belongs to a stylesheet`);
      if (/^on[a-z]+$/.test(name)) findings.push(`<${tag}> has the inline handler ${name}`);
    }
    for (const child of node.childNodes ?? []) visit(child, inMain || tag === 'main');
  };
  visit(parse(html) as unknown as Node, false);

  if (mains !== 1) findings.push(`has ${String(mains)} <main> elements. A page has one`);
  if (regions !== (isKb ? 1 : 0)) {
    findings.push(`has ${String(regions)} element(s) with ${REGION}. A page of the knowledge base has one and any other page none`);
  }
  for (const style of drawn) if (!styles.has(style)) findings.push(`has a diagram of the style ${style} and does not link ${base}diagrams/${style}.css`);
  for (const style of styles) if (!drawn.has(style)) findings.push(`links ${base}diagrams/${style}.css and has no diagram of that style`);
  return { findings, assets };
}

export const spec: GateSpec = {
  name: 'site-absence',
  usage: 'usage: check-site-absence [--dist <dir>]',
  options: ['--dist'],
  run(ctx: GateContext): string {
    const arg = ctx.options.get('--dist') ?? DIST;
    const dist = path.resolve(ctx.root, arg);
    const files = arg !== '' && fs.existsSync(dist) ? builtPages(dist) : [];
    if (files.length === 0) {
      ctx.failLine(`no built page under ${arg || "''"}. Build the site first: make site-build`);
      return '';
    }
    const base = publicRoot().pathname;
    const shown = (file: string): string => path.relative(ctx.root, file).split(path.sep).join('/');
    const used = new Set<string>();
    for (const file of files) {
      const read = readNoise(fs.readFileSync(file, 'utf8'), base);
      for (const what of new Set(read.findings)) ctx.fail(shown(file), what);
      for (const asset of read.assets) used.add(asset);
    }
    const loaded = reachable(dist, used);
    for (const asset of used) if (!loaded.has(asset)) ctx.fail(shown(path.join(dist, asset)), 'is loaded by a page and was not built');
    for (const asset of shippedAssets(dist)) if (!loaded.has(asset)) ctx.fail(shown(path.join(dist, asset)), 'is a file that no page loads');
    return `[site-absence] ${String(files.length)} pages: one knowledge region on each page of the knowledge base, no inline style, handler, comment or unknown script, and ${String(loaded.size)} assets that a page loads`;
  },
};

main(spec, import.meta.url);
