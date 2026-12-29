import fs from 'node:fs';
import path from 'node:path';

import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';

export const ROOT = 'site/src';

export const PROGRAM = 'tools/src/gates/check-site-tokens.ts';

export const COLOUR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\s*\(/gi;

const OLD_VARIABLE = /--(?:sl|kb)-[\w-]+/g;

const KIT_CLASS = /\.ui-[\w-]+/g;

const TEST_FILE = /\.test\.ts$|-fixture\.ts$/;

export interface Hit {
  readonly line: number;
  readonly what: string;
}

const blank = (text: string): string => text.replace(/[^\n]/g, ' ');

export function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, blank);
}

export function valuesOnly(css: string): string {
  const quiet = withoutComments(css)
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (q) => `${q[0] as string}${blank(q.slice(1, -1))}${q[0] as string}`)
    .replace(/\burl\(([^)]*)\)/gi, (_m, inner: string) => `url(${blank(inner)})`);
  let out = '';
  for (const part of quiet.split(/(?<=[{};])/)) {
    const end = /[{};]$/.exec(part)?.[0] ?? '';
    const body = part.slice(0, part.length - end.length);
    if (end === '{') {
      out += `${blank(body)}{`;
      continue;
    }
    if (body.trimStart().startsWith('@')) {
      out += part;
      continue;
    }
    const colon = body.indexOf(':');
    out += colon < 0 ? `${blank(body)}${end}` : `${blank(body.slice(0, colon + 1))}${body.slice(colon + 1)}${end}`;
  }
  return out;
}

const hits = (text: string, pattern: RegExp, what: (match: string) => string): Hit[] =>
  text.split('\n').flatMap((line, i) => [...line.matchAll(pattern)].map((m) => ({ line: i + 1, what: what(m[0]) })));

export const literals = (css: string): Hit[] =>
  hits(valuesOnly(css), COLOUR, (text) => `\`${text.replace(/\s*\($/, '(…)')}\` is a colour literal. Use a \`--ui-color-*\` token of the kit, which has a value for each mode`);

export function styleOf(astro: string): string {
  const inside = [...astro.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>|\sstyle="([^"]*)"/g)];
  let out = blank(astro);
  for (const m of inside) {
    const css = m[1] ?? m[2] ?? '';
    const at = m.index + m[0].indexOf(css);
    out = `${out.slice(0, at)}${css};${out.slice(at + css.length + 1)}`;
  }
  return out;
}

export function fileHits(name: string, text: string): Hit[] {
  const styles = name.endsWith('.css') ? text : name.endsWith('.astro') ? styleOf(text) : '';
  return [
    ...literals(styles),
    ...hits(withoutComments(text), OLD_VARIABLE, (v) => `\`${v}\` is a variable of the old theme. Use a \`--ui-*\` token of the kit`),
    ...hits(withoutComments(text), KIT_CLASS, (c) => `\`${c}\` selects a class of the kit, which can change in a new version. Give the element a class or a data attribute of the site`),
  ].sort((a, b) => a.line - b.line);
}

export function sourceFiles(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(?:css|astro|ts)$/.test(name) && !TEST_FILE.test(name))
    .sort()
    .map((name) => path.join(dir, name));
}

export const spec: GateSpec = {
  name: 'site-tokens',
  usage: 'usage: check-site-tokens [paths…]   (the site takes its colours, sizes and classes from the kit)',
  positional: true,
  run(ctx: GateContext): string {
    const root = path.join(ctx.root, ROOT);
    if (!fs.existsSync(root)) {
      ctx.failLine(`${ROOT} does not exist, so there is no source of the site to read`);
      return '';
    }
    const all = sourceFiles(root);
    const given = ctx.args.map((arg) => path.resolve(ctx.root, arg));
    for (const [i, file] of given.entries()) if (!fs.existsSync(file)) throw new UsageError(`no such file: ${ctx.args[i] as string}`);
    const whole = given.length === 0 || given.includes(path.join(ctx.root, PROGRAM));
    const files = whole ? all : all.filter((file) => given.includes(file));
    for (const file of files) {
      const rel = path.relative(ctx.root, file).split(path.sep).join('/');
      for (const hit of fileHits(rel, fs.readFileSync(file, 'utf8'))) ctx.fail(rel, hit.what, hit.line);
    }
    return `[site-tokens] ${String(files.length)} source files under ${ROOT}: no colour literal, no variable of the old theme, no selector on a class of the kit`;
  },
};

main(spec, import.meta.url);
