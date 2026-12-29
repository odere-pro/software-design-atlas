import fs from 'node:fs';
import path from 'node:path';

import { Allowlist, readAllowlist } from '../lib/allowlist.js';
import {
  agentsProblems,
  frontProblems,
  headingFilled,
  indexProblems,
  LAYER,
  levelProblems,
  OPEN_ITEMS,
  outsideFences,
  POINTER,
  POINTER_BODY,
  readDevkit,
  SETTINGS,
  splitFront,
  todoProblems,
  type Devkit,
} from '../lib/context-docs.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { globToRegExp } from '../lib/glob.js';
import { linkTargets, resolveTarget } from '../lib/links.js';

export const ALLOWLIST = 'docs/data/allow/context-layers.json';
export const CONCEPT = 'docs/concepts/context-layering.md';
export const DUP_MIN_LEN = 60;

export const EXEMPT: ReadonlyMap<string, string> = new Map([
  ['tmp', 'untracked scratch space, never part of the product'],
  ['node_modules', 'installed code; the gate walks the disk, not the index'],
  ['plans', 'working plans a person opens on purpose; each goes when its work lands'],
]);

const SKIP_WALK = new Set(['node_modules', 'dist', '.astro', 'coverage']);
const SKIP_ROOT = new Set(['.git', 'tmp']);
const WORKTREES = '.claude/worktrees';

export const COMPONENTS = 'site/src/components';
export const COMPONENT_HEADINGS = ['Intent', 'Purpose', 'Gotchas', 'Tradeoffs'] as const;
export const COMPONENT_MAX_LINES = 40;

const under = (dir: string, file: string): string => (dir === '' ? file : `${dir}/${file}`);

const foldersIn = (root: string, rel: string): string[] => {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) return [];
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_WALK.has(e.name))
    .map((e) => under(rel, e.name))
    .sort();
};

export const governedDirs = (root: string): string[] => foldersIn(root, '').filter((d) => !EXEMPT.has(d));

export const featureDirs = (root: string, roots: readonly string[]): string[] => roots.flatMap((r) => foldersIn(root, r));

export function findContextFiles(root: string, names: readonly string[]): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = under(rel, e.name);
      if (SKIP_WALK.has(e.name) || (rel === '' && SKIP_ROOT.has(e.name)) || child === WORKTREES) continue;
      if (e.isDirectory()) walk(child);
      else if (names.includes(e.name)) out.push(child);
    }
  };
  walk('');
  return out.sort();
}

export const findLayers = (root: string): string[] => findContextFiles(root, [LAYER, POINTER]);

export function longLines(text: string): Set<string> {
  return new Set(
    text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length >= DUP_MIN_LEN),
  );
}

export const lineCount = (text: string): number => text.replace(/\n$/, '').split('\n').length;

export function scopeOf(folders: readonly string[], args: readonly string[]): Set<string> | 'whole' | null {
  const out = new Set<string>();
  const deepest = [...folders].sort((a, b) => b.length - a.length);
  for (const raw of args) {
    const rel = raw.replace(/^\.\//, '').replace(/\/+$/, '');
    if (rel === ALLOWLIST || rel === SETTINGS) return 'whole';
    if (rel === '' || rel === LAYER || rel === POINTER || rel === OPEN_ITEMS) {
      out.add('');
      continue;
    }
    const folder = deepest.find((d) => rel === d || rel.startsWith(`${d}/`));
    if (folder === undefined) return null;
    out.add(folder);
  }
  return out;
}

interface Tree {
  readonly ctx: GateContext;
  readonly devkit: Devkit;
  readonly features: ReadonlySet<string>;
  readonly rootLong: ReadonlySet<string>;
  links: number;
}

const read = (ctx: GateContext, rel: string): string => fs.readFileSync(path.join(ctx.root, rel), 'utf8');
const exists = (ctx: GateContext, rel: string): boolean => fs.existsSync(path.join(ctx.root, rel));

function checkLinks(tree: Tree, rel: string, text: string): number {
  let routes = 0;
  for (const t of linkTargets(outsideFences(text))) {
    const resolved = resolveTarget(rel, t);
    if (resolved === null) continue;
    routes += 1;
    if (!exists(tree.ctx, resolved)) tree.ctx.fail(rel, `dead link: (${t}) resolves to ${resolved}, which does not exist`);
  }
  tree.links += routes;
  return routes;
}

function checkCopies(tree: Tree, rel: string, text: string): void {
  for (const line of [...longLines(text)].sort()) {
    if (tree.rootLong.has(line)) tree.ctx.fail(rel, `line copied from the root layer — keep one copy and link to it: ${line}`);
  }
}

function checkSize(tree: Tree, rel: string, text: string, limit: number, key: string): void {
  const count = lineCount(text);
  if (count > limit) tree.ctx.fail(rel, `${count} lines, more than ${key} ${limit} — move a fact to its single source and leave a link (${CONCEPT})`);
}

function onDisk(ctx: GateContext, glob: string): boolean {
  if (!glob.includes('*')) return exists(ctx, glob);
  const re = globToRegExp(glob);
  const base = glob.slice(0, glob.indexOf('*')).replace(/[^/]*$/, '');
  const abs = path.join(ctx.root, base);
  if (!fs.existsSync(abs)) return false;
  return fs.readdirSync(abs, { recursive: true, encoding: 'utf8' }).some((f) => re.test(`${base}${f}`));
}

function checkRoot(tree: Tree, text: string): void {
  const { ctx, devkit } = tree;
  for (const what of frontProblems(text, 'agents')) ctx.fail(LAYER, what);
  for (const what of levelProblems(text, (glob) => onDisk(ctx, glob))) ctx.fail(LAYER, what);
  checkLinks(tree, LAYER, text);
  checkSize(tree, LAYER, text, devkit.rootLines, 'max_root_lines');
  const pointer = exists(ctx, POINTER) ? read(ctx, POINTER) : '';
  if (splitFront(pointer)?.body.trim() !== POINTER_BODY) {
    ctx.fail(POINTER, `is not the pointer to the root layer — it holds front matter and the line ${POINTER_BODY}, and nothing else`);
  }
}

const codeFiles = (tree: Tree, dir: string): string[] =>
  fs
    .readdirSync(path.join(tree.ctx.root, dir), { withFileTypes: true })
    .filter((e) => e.isFile() && tree.devkit.code.includes(path.extname(e.name)))
    .map((e) => e.name)
    .sort();

function checkIndex(tree: Tree, dir: string, rel: string, text: string): void {
  const { ctx, devkit, features } = tree;
  const base = (d: string): string => path.posix.basename(d);
  const problems: string[] = [];
  if (devkit.roots.includes(dir)) problems.push(...indexProblems(text, 'feature map', foldersIn(ctx.root, dir).map(base)));
  if (features.has(dir)) {
    problems.push(...indexProblems(text, 'file table', codeFiles(tree, dir), fs.readdirSync(path.join(ctx.root, dir))));
  }
  for (const what of problems) ctx.fail(rel, what);
}

function checkFolder(tree: Tree, dir: string): void {
  const { ctx, devkit } = tree;
  const name = path.posix.basename(dir);
  const rel = under(dir, LAYER);
  if (!exists(ctx, rel)) {
    ctx.fail(rel, `governed directory ${dir}/ has no context layer (see ${CONCEPT})`);
    return;
  }
  const text = read(ctx, rel);
  for (const what of agentsProblems(text, name)) ctx.fail(rel, what);
  checkSize(tree, rel, text, devkit.folderLines, 'max_folder_lines');
  checkLinks(tree, rel, text);
  checkCopies(tree, rel, text);
  checkIndex(tree, dir, rel, text);
  const todo = under(dir, OPEN_ITEMS);
  if (!exists(ctx, todo)) {
    if (!devkit.roots.includes(dir)) ctx.fail(todo, `${dir}/ has no list of open items (see ${CONCEPT})`);
    return;
  }
  const items = read(ctx, todo);
  for (const what of todoProblems(items, name)) ctx.fail(todo, what);
  checkLinks(tree, todo, items);
}

function checkComponent(tree: Tree, dir: string): void {
  const { ctx } = tree;
  const rel = under(dir, POINTER);
  if (!exists(ctx, rel)) {
    ctx.fail(rel, `folder ${dir}/ has no component layer (see ${CONCEPT})`);
    return;
  }
  const text = read(ctx, rel);
  checkLinks(tree, rel, text);
  checkCopies(tree, rel, text);
  const count = text.split('\n').filter((l) => l.trim() !== '').length;
  if (count > COMPONENT_MAX_LINES) ctx.fail(rel, `${count} lines, budget ${COMPONENT_MAX_LINES}`);
  const prose = outsideFences(text);
  const open = COMPONENT_HEADINGS.filter((h) => headingFilled(prose, new RegExp(`^#{1,6}[ \\t]+${h}\\b`)) !== true);
  if (open.length > 0) ctx.fail(rel, `"${open.join('", "')}" is missing or empty — a component layer answers all four`);
}

function checkPlacement(tree: Tree, folders: ReadonlySet<string>, components: ReadonlySet<string>): Allowlist | null {
  const { ctx } = tree;
  const entries = readAllowlist(ctx, ALLOWLIST, {
    missing: 'the context-layers gate reads its placement exceptions from here, even when there are none',
    emptyReason: 'has an empty reason — say why the file may sit there, and when it goes',
  });
  if (entries === null) return null;
  const list = new Allowlist(entries);
  for (const f of findContextFiles(ctx.root, [LAYER, OPEN_ITEMS, POINTER])) {
    const dir = path.posix.dirname(f).replace(/^\.$/, '');
    const file = path.posix.basename(f);
    if (dir === '' || (file === POINTER ? components.has(dir) : folders.has(dir))) continue;
    const text = read(ctx, f);
    checkLinks(tree, f, text);
    checkCopies(tree, f, text);
    if (list.excuses(f)) continue;
    ctx.fail(
      f,
      file === POINTER
        ? `only the root has a ${POINTER}, and it points to ${LAYER} — a folder's rules go in its ${LAYER} (see ${CONCEPT})`
        : `a context file belongs at the root, in a governed directory or in a feature folder that ${SETTINGS} names (see ${CONCEPT})`,
    );
  }
  for (const e of list.unused()) ctx.fail(ALLOWLIST, `entry "${e.name}" excuses nothing — its match ${e.match} names no stray file; delete it`);
  return list;
}

export const spec: GateSpec = {
  name: 'context-layers',
  usage: 'usage: check-context-layers [path…]   (paths narrow the run to the folders governing them)',
  positional: true,
  run(ctx: GateContext): string {
    if (!exists(ctx, SETTINGS)) {
      ctx.fail(SETTINGS, 'is missing — the line limits and the feature roots are read from it');
      return '';
    }
    const devkit = readDevkit(read(ctx, SETTINGS));
    if ('missing' in devkit) {
      ctx.fail(SETTINGS, `has no readable one-line ${devkit.missing.join(', ')}`);
      return '';
    }
    if (!exists(ctx, LAYER)) {
      ctx.fail(LAYER, `the root layer is missing (see ${CONCEPT})`);
      return '';
    }
    const governed = governedDirs(ctx.root);
    if (governed.length === 0) {
      ctx.failLine('no governed directory found — every top-level directory is dot-prefixed or exempt, so the computed set is wrong');
      return '';
    }
    const roots = devkit.roots.filter((r) => exists(ctx, r));
    const features = featureDirs(ctx.root, roots);
    const folders = [...new Set([...governed, ...roots, ...features])];
    const components = foldersIn(ctx.root, COMPONENTS).filter((d) => !features.includes(d));
    const scope = ctx.args.length > 0 ? scopeOf([...folders, ...components], ctx.args) : 'whole';
    if (scope === null) throw new UsageError(`no layer governs: ${ctx.args.join(', ')} — run check-context-layers with no arguments`);
    const wanted = (dir: string): boolean => scope === 'whole' || scope.has(dir);

    const rootText = read(ctx, LAYER);
    const tree: Tree = { ctx, devkit, features: new Set(features), rootLong: longLines(rootText), links: 0 };
    if (wanted('')) checkRoot(tree, rootText);
    for (const d of folders.filter(wanted)) checkFolder(tree, d);
    for (const d of components.filter(wanted)) checkComponent(tree, d);
    if (scope !== 'whole') return `[context-layers] ${scope.size} folder(s) in scope, ${tree.links} links resolve`;

    const list = checkPlacement(tree, new Set(folders), new Set(components));
    if (list === null) return '';
    return (
      `[context-layers] root ${lineCount(rootText)}/${devkit.rootLines} lines, ${folders.length} folders within ${devkit.folderLines}, ` +
      `${components.length} component layers, ${list.applied} allowlist ${list.applied === 1 ? 'entry' : 'entries'} applied, ${tree.links} links resolve`
    );
  },
};

main(spec, import.meta.url);
