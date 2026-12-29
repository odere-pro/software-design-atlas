import fs from 'node:fs';
import path from 'node:path';

import { gitFiles } from '../lib/exec.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { deriveElements, parseKb, splitTrailingSuffix } from '../lib/kb-attrs.js';
import { inlineLinks, isExternal, onDiskExactly, splitTarget } from '../lib/links.js';
import { blankFrontmatter, blankInline, outsideCode } from '../lib/md-lines.js';

export const NAME = 'repo-links';

export const PAGE_TREE = 'docs/';

export const MARKDOWN: readonly string[] = ['*.md', '*.mdx'];

export const SKIP: readonly RegExp[] = [/(?:^|\/)node_modules\//, /^site\/dist\//, /^site\/\.astro\//];

const IS_MARKDOWN = /\.mdx?$/;

const ATX = /^ {0,3}#{1,6}(?:[ \t]+(.*?))?[ \t]*$/;
const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;

const NOT_PARAGRAPH = /^ {0,3}(?:[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|[>|<]|#{1,6}(?:[ \t]|$)|(?:[-*_][ \t]*){3,}$)/;

export function withoutEmphasis(text: string): string {
  const pair = /(^|[^\p{L}\p{N}\\])(_{1,3}|\*{1,3})(?=\S)(.*?\S)\2(?![\p{L}\p{N}])/gu;
  return text
    .split(/(`+[^`]*`+)/)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      let out = part;
      for (let before = ''; before !== out; ) {
        before = out;
        out = out.replace(pair, '$1$3');
      }
      return out;
    })
    .join('');
}

function readerText(raw: string): string {
  const text = splitTrailingSuffix(raw)?.text ?? raw;
  return withoutEmphasis(
    text
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]*>/g, '')
      .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTITIES[e] as string),
  ).replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

export function headingText(line: string): string | null {
  const m = ATX.exec(line);
  if (m === null) return null;
  return readerText((m[1] ?? '').replace(/(?:^|[ \t]+)#+$/, ''));
}

export function headingsOf(body: string): string[] {
  const out: string[] = [];
  let para: string[] = [];
  for (const line of body.split('\n')) {
    const atx = headingText(line);
    if (atx !== null) {
      out.push(atx);
      para = [];
    } else if (line.trim() === '') {
      para = [];
    } else if (para.length > 0 && SETEXT.test(line)) {
      out.push(readerText(para.map((l) => l.trim()).join(' ')));
      para = [];
    } else if (NOT_PARAGRAPH.test(line)) {
      para = [];
    } else {
      para.push(line);
    }
  }
  return out;
}

export function slugOf(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N} _-]/gu, '')
    .replace(/ /g, '-');
}

export function headingSlugs(headings: readonly string[]): string[] {
  const taken = new Map<string, number>();
  return headings.map((h) => {
    const base = slugOf(h);
    let slug = base;
    let n = taken.get(base);
    if (n !== undefined) {
      do {
        n += 1;
        slug = `${base}-${String(n)}`;
      } while (taken.has(slug));
      taken.set(base, n);
    }
    taken.set(slug, 0);
    return slug;
  });
}

export function anchorSet(file: string, text: string): Set<string> {
  const body = outsideCode(text);
  const out = new Set(headingSlugs(headingsOf(body)));
  for (const m of blankInline(body).matchAll(/(?<![\w-])(?:id|name)[ \t]*=[ \t]*(?:"([^"]*)"|'([^']*)')/g)) out.add(m[1] ?? (m[2] as string));
  if (file.startsWith(PAGE_TREE)) {
    for (const e of deriveElements(parseKb(blankFrontmatter(text)).tree)) if (e.id !== undefined) out.add(e.id);
  }
  return out;
}

export function labelPath(label: string): string | null {
  const bare = /^`([^`]*)`$/.exec(label.trim())?.[1] ?? label.trim();
  if (/[\s`[\]()]/.test(bare) || /^[a-z][a-z0-9+.-]*:/i.test(bare)) return null;
  const claimed = splitTarget(bare).path;
  return claimed.includes('/') && /\.[A-Za-z0-9]+$/.test(claimed) ? claimed : null;
}

export function labelTargets(file: string, claimed: string): string[] {
  const p = path.posix;
  return [p.join(p.dirname(file), claimed), claimed.replace(/^\/+/, ''), p.join(PAGE_TREE, claimed)].map((x) => p.normalize(x));
}

const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export const spec: GateSpec = {
  name: NAME,
  usage: 'usage: check-repo-links [file ...]   (no files: every markdown file git lists)',
  positional: true,
  run(ctx: GateContext): string {
    const listed = gitFiles(ctx.root, MARKDOWN).filter((f) => !SKIP.some((re) => re.test(f)) && fs.existsSync(path.join(ctx.root, f)));
    const known = new Set(listed);
    const present = onDiskExactly(ctx.root);
    const named = ctx.args.map((f) => f.replace(/^\.\//, ''));
    const strays = named.filter((f) => !known.has(f));
    if (strays.length > 0) throw new UsageError(`not a markdown file git lists: ${strays.join(', ')}`);
    const files = named.length > 0 ? [...new Set(named)] : listed;

    const texts = new Map<string, string>();
    const read = (f: string): string => {
      let t = texts.get(f);
      if (t === undefined) {
        t = fs.readFileSync(path.join(ctx.root, f), 'utf8');
        texts.set(f, t);
      }
      return t;
    };
    const anchors = new Map<string, Set<string>>();
    const anchorsOf = (f: string): Set<string> => {
      let a = anchors.get(f);
      if (a === undefined) {
        a = anchorSet(f, read(f));
        anchors.set(f, a);
      }
      return a;
    };

    let checked = 0;
    for (const f of files) {
      const lined = outsideCode(read(f));
      const body = blankInline(lined);
      let line = 1;
      let pos = 0;
      for (const link of inlineLinks(body)) {
        for (; pos < link.at; pos += 1) if (body[pos] === '\n') line += 1;
        if (isExternal(link.target)) continue;
        const { path: target, fragment } = splitTarget(link.target);
        if (target.startsWith('/')) continue;
        checked += 1;
        const frag = fragment === null || fragment === '' ? null : decode(fragment);

        if (target === '') {
          if (frag !== null && !anchorsOf(f).has(frag)) ctx.fail(f, `links #${frag}, and this file has no heading or id "${frag}"`, line);
          continue;
        }
        const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(f), decode(target)));
        if (resolved === '..' || resolved.startsWith('../')) {
          ctx.fail(f, `links ${link.target}, which climbs out of the repository to ${resolved}`, line);
          continue;
        }
        const abs = path.join(ctx.root, resolved);
        if (!present(resolved)) {
          ctx.fail(f, `links ${resolved}, which does not exist`, line);
          continue;
        }
        const file = resolved.replace(/\/$/, '');
        if (frag !== null && IS_MARKDOWN.test(file) && fs.statSync(abs).isFile() && !anchorsOf(file).has(frag)) {
          ctx.fail(f, `links ${file}#${frag}, and ${file} has no heading or id "${frag}"`, line);
        }
        const claimed = link.image ? null : labelPath(lined.slice(link.at - link.label.length, link.at));
        if (claimed !== null && !labelTargets(f, claimed).includes(file)) {
          ctx.fail(f, `the label names ${claimed}, and the link goes to ${file}`, line);
        }
      }
    }
    return `[${NAME}] OK — ${String(checked)} link(s) in ${String(files.length)} markdown file(s) lead somewhere`;
  },
};

main(spec, import.meta.url);
