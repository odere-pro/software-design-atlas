import fs from 'node:fs';
import path from 'node:path';

import { Allowlist, readAllowlist } from '../lib/allowlist.js';
import { isObject } from '../lib/data-json.js';
import { gitFiles, records } from '../lib/exec.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { splitTrailingSuffix } from '../lib/kb-attrs.js';

export const SRC = 'docs/data/glossary.json';
export const ALLOWLIST = 'docs/data/allow/vocabulary.json';
export const MARKER = '<!-- vocab-ok -->';

export const FIELDS = ['id', 'term', 'definition', 'aliases', 'avoid', 'scope', 'owner', 'see'] as const;
const STRING_FIELDS = new Set(['id', 'term', 'definition', 'scope', 'owner']);

export const FIXTURE_TREES: readonly string[] = ['scripts/test/fixture/', 'tests/fixtures/'];

export function isChangelog(file: string): boolean {
  return path.posix.basename(file) === 'CHANGELOG.md';
}

export function unscanned(file: string): boolean {
  return FIXTURE_TREES.some((t) => file.startsWith(t)) || isChangelog(file);
}

const isMarkdown = (file: string): boolean => file.endsWith('.md') || file.endsWith('.mdx');

export const RECORDED_FIELDS: readonly string[] = ['solves', 'asks', 'aliases'];

interface RawTerm {
  readonly [key: string]: unknown;
}

const stringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

function label(t: RawTerm, i: number): string {
  return typeof t['id'] === 'string' && t['id'] !== '' ? t['id'] : `#${String(i + 1)}`;
}

export function dataFindings(data: unknown): string[] {
  if (!isObject(data)) return ['is not a JSON object'];
  if (!isObject(data['scopes'])) return ['`scopes` is missing or is not an object'];
  if (!Array.isArray(data['terms'])) return ['`terms` is missing or is not an array'];
  const scopes = Object.keys(data['scopes']);
  const out: string[] = [];
  const terms: RawTerm[] = [];

  (data['terms'] as unknown[]).forEach((raw, i) => {
    if (!isObject(raw)) {
      out.push(`term #${String(i + 1)}: is not an object`);
      terms.push({});
      return;
    }
    const missing = FIELDS.filter((f) => !Object.prototype.hasOwnProperty.call(raw, f));
    if (missing.length > 0) out.push(`term ${label(raw, i)}: missing ${missing.join(', ')}`);
    const bad = FIELDS.filter((f) => !missing.includes(f)).filter((f) =>
      STRING_FIELDS.has(f) ? typeof raw[f] !== 'string' || (raw[f] as string).trim() === '' : !stringList(raw[f]),
    );
    if (bad.length > 0) out.push(`term ${label(raw, i)}: ${bad.map((f) => (STRING_FIELDS.has(f) ? `${f} is not a non-empty string` : `${f} is not a list of strings`)).join('; ')}`);
    terms.push(Object.fromEntries(FIELDS.filter((f) => !missing.includes(f) && !bad.includes(f)).map((f) => [f, raw[f]])));
  });

  const byId = new Map<string, RawTerm>();
  const counts = new Map<string, number>();
  for (const t of terms) {
    const id = t['id'];
    if (typeof id !== 'string') continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
    if (!byId.has(id)) byId.set(id, t);
  }
  for (const [id, n] of counts) if (n > 1) out.push(`duplicate id: ${id} (${String(n)} terms)`);

  terms.forEach((t, i) => {
    const id = label(t, i);
    if (typeof t['scope'] === 'string' && !scopes.includes(t['scope'])) {
      out.push(`term ${id}: unknown scope "${t['scope']}" (expected one of: ${scopes.join(', ')})`);
    }
    for (const ref of (t['see'] as string[] | undefined) ?? []) {
      const other = byId.get(ref);
      if (ref === t['id']) out.push(`term ${id}: see names the term itself`);
      else if (other === undefined) out.push(`term ${id}: see names "${ref}", which is no term`);
      else if (stringList(other['see']) && !other['see'].includes(id)) {
        out.push(`term ${id}: see names ${ref}, which does not list ${id} back`);
      }
    }
    for (const phrase of (t['avoid'] as string[] | undefined) ?? []) {
      if (phrase.trim() === '') out.push(`term ${id}: avoid holds an empty phrasing`);
    }
  });

  const owners = new Map<string, string[]>();
  terms.forEach((t, i) => {
    for (const phrase of new Set(((t['avoid'] as string[] | undefined) ?? []).map((p) => p.toLowerCase()))) {
      if (phrase.trim() === '') continue;
      owners.set(phrase, [...(owners.get(phrase) ?? []), label(t, i)]);
    }
  });
  for (const [phrase, who] of [...owners].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (who.length > 1) out.push(`banned phrasing "${phrase}" belongs to more than one term: ${who.join(', ')}`);
  }
  terms.forEach((t, i) => {
    const words = [...(typeof t['term'] === 'string' ? [t['term']] : []), ...((t['aliases'] as string[] | undefined) ?? [])];
    for (const w of words) {
      const who = owners.get(w.toLowerCase());
      if (who === undefined) continue;
      out.push(
        who.includes(label(t, i))
          ? `term ${label(t, i)}: bans "${w}", which it also says to write`
          : `term ${label(t, i)}: "${w}" is a word to write here and a banned phrasing of ${who.join(', ')}`,
      );
    }
  });
  return out;
}

export function stripCodeSpans(line: string): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    const c = line[i] as string;
    if (c === '\\' && line[i + 1] === '`') {
      out += '\\`';
      i += 2;
      continue;
    }
    if (c !== '`') {
      out += c;
      i += 1;
      continue;
    }
    let n = 0;
    while (line[i + n] === '`') n += 1;
    let j = i + n;
    let close = -1;
    while (j < line.length) {
      if (line[j] !== '`') {
        j += 1;
        continue;
      }
      let m = 0;
      while (line[j + m] === '`') m += 1;
      if (m === n) {
        close = j;
        break;
      }
      j += m;
    }
    if (close === -1) {
      out += '`'.repeat(n);
      i += n;
    } else {
      out += ' ';
      i = close + n;
    }
  }
  return out;
}

export function proseOf(line: string): string {
  return outsideCode(stripCodeSpans(line));
}

function outsideCode(code: string): string {
  let text = code
    .replace(/<!--.*?-->/g, ' ')
    .replace(/<(code|pre)(?:\s[^<>]*)?>.*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?[A-Za-z][^<>]*>/g, ' ')
    .replace(/<(?:https?|mailto):[^<>\s]*>/g, ' ')
    .replace(/\]\([^()\s]*(?:\s+"[^"]*")?\)/g, '] ')
    .replace(/^(\s*\[[^\]]+\]:)\s+\S+.*$/, '$1');
  const suffix = splitTrailingSuffix(text.trimEnd());
  if (suffix !== null) text = suffix.text;
  return text;
}

export function unquote(raw: string, max = Number.POSITIVE_INFINITY): { depth: number; text: string } {
  let depth = 0;
  let text = raw;
  for (let m = /^ {0,3}> ?/.exec(text); m !== null && depth < max; m = /^ {0,3}> ?/.exec(text)) {
    depth += 1;
    text = text.slice(m[0].length);
  }
  return { depth, text };
}

export interface Fence {
  readonly run: string;
  readonly depth: number;
  readonly indent: number | null;
}

const indentOf = (text: string): number => (/^ */.exec(text) as RegExpExecArray)[0].length;

export function openItems(items: readonly number[], text: string): number[] {
  if (text.trim() === '') return [...items];
  const indent = indentOf(text);
  const kept = items.filter((column) => column <= indent);
  const marker = /^ *(?:[-*+]|\d{1,9}[.)])(?= |$)/.exec(text);
  if (marker !== null) {
    const spaces = indentOf(text.slice(marker[0].length));
    kept.push(marker[0].length + (spaces === 0 || spaces > 4 ? 1 : spaces));
  }
  return kept;
}

export function fenceOpener(text: string, depth: number, column = 0): Fence | null {
  const item = /^ {0,3}(?:[-*+]|\d{1,9}[.)]) {1,4}(?=```|~~~)/.exec(text);
  if (item === null && indentOf(text) - column > 3) return null;
  const body = item === null ? text : text.slice(item[0].length);
  const m = /^ *(?:(`{3,})(?!.*`)|(~{3,}))/.exec(body);
  if (m === null) return null;
  return { run: (m[1] ?? m[2]) as string, depth, indent: column > 0 ? column : null };
}

function closes(fence: Fence, text: string): boolean {
  const m = /^\s*(`{3,}|~{3,})\s*$/.exec(text);
  return m !== null && (m[1] as string)[0] === fence.run[0] && (m[1] as string).length >= fence.run.length;
}

export interface Ban {
  readonly phrase: string;
  readonly term: string;
  readonly aliases: readonly string[];
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function banPattern(bans: readonly Ban[]): RegExp {
  const alts = [...bans].map((b) => b.phrase).sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).map(escapeRe);
  return new RegExp(`(?<![A-Za-z0-9_])(${alts.join('|')})(?:s|es)?(?![A-Za-z0-9_])`, 'gi');
}

export interface Hit {
  readonly line: number;
  readonly ban: Ban;
}

export function hitsIn(text: string, bans: ReadonlyMap<string, Ban>, re: RegExp): Hit[] {
  const lines = records(text);
  const out: Hit[] = [];
  let fence: Fence | null = null;
  let comment = false;
  let pre = false;
  let front = lines[0]?.trim() === '---';
  let field = '';
  let items: number[] = [];
  lines.forEach((raw, i) => {
    let text = raw;
    if (front) {
      if (i === 0) return;
      if (raw.trim() === '---') {
        front = false;
        return;
      }
      field = /^([A-Za-z0-9_-]+):/.exec(raw)?.[1] ?? field;
      if (RECORDED_FIELDS.includes(field)) return;
      text = raw.replace(/^\s*(?:-\s+|[A-Za-z0-9_-]+:\s*)/, '');
    } else {
      if (fence !== null) {
        const inside = unquote(raw, fence.depth);
        const left = inside.depth < fence.depth || (fence.indent !== null && inside.text.trim() !== '' && indentOf(inside.text) < fence.indent);
        if (!left) {
          if (closes(fence, inside.text)) fence = null;
          return;
        }
        fence = null;
      }
      if (comment || pre) {
        const close = comment ? /-->/.exec(raw) : /<\/pre\s*>/i.exec(raw);
        if (close === null) return;
        comment = false;
        pre = false;
        text = raw.slice(close.index + close[0].length);
      } else {
        const quoted = unquote(raw);
        items = openItems(items, quoted.text);
        const opened = fenceOpener(quoted.text, quoted.depth, items.at(-1));
        if (opened !== null) {
          fence = opened;
          return;
        }
        if (/^\s*<pre(?=[\s>]|$)/i.test(quoted.text) && !/<\/pre\s*>/i.test(quoted.text)) {
          pre = true;
          return;
        }
      }
    }
    let code = stripCodeSpans(text);
    if (code.includes(MARKER)) return;
    if (!front) {
      const open = code.replace(/<!--.*?-->/g, (c) => ' '.repeat(c.length)).indexOf('<!--');
      if (open !== -1) {
        comment = true;
        code = code.slice(0, open);
      }
    }
    const said = new Set<string>();
    for (const m of outsideCode(code).matchAll(re)) {
      const ban = bans.get((m[1] as string).toLowerCase()) as Ban;
      if (said.has(ban.phrase)) continue;
      said.add(ban.phrase);
      out.push({ line: i + 1, ban });
    }
  });
  return out;
}

export function message(ban: Ban): string {
  const also = ban.aliases.length > 0 ? ` — also fine: ${ban.aliases.join(', ')}` : '';
  return `use "${ban.term}" not "${ban.phrase}"${also}`;
}

export function scanSet(root: string): string[] {
  return gitFiles(root, ['*.md', '*.mdx']).filter(
    (f) => !unscanned(f) && fs.statSync(path.join(root, f), { throwIfNoEntry: false })?.isFile() === true,
  );
}

export const spec: GateSpec = {
  name: 'vocabulary',
  usage: 'usage: check-vocabulary [file…]   (no files: every markdown file git lists; there is no --fix, a person chooses the word)',
  positional: true,
  run(ctx: GateContext): string {
    const src = path.join(ctx.root, SRC);
    if (!fs.existsSync(src)) {
      ctx.fail(SRC, 'is missing — every banned phrasing is read from it (restore it from git)');
      return '';
    }
    let data: unknown;
    try {
      data = JSON.parse(fs.readFileSync(src, 'utf8'));
    } catch {
      ctx.fail(SRC, 'is not valid JSON');
      return '';
    }
    for (const what of dataFindings(data)) ctx.fail(SRC, what);

    const named = ctx.args.map((f) => f.replace(/^\.\//, ''));
    for (const f of named) if (!fs.existsSync(path.join(ctx.root, f))) throw new UsageError(`no such file: ${f}`);
    const list = readAllowlist(ctx, ALLOWLIST, {
      missing: 'it holds the exceptions to the ban, and exists even when it holds none',
      emptyReason: 'has an empty reason — say why these files may use a banned phrasing',
      excusesFailures: true,
    });
    if (ctx.findings > 0 || list === null) return '';

    const whole = named.length === 0 || named.some((f) => f === SRC || f === ALLOWLIST);
    const files = whole ? scanSet(ctx.root) : named.filter((f) => isMarkdown(f) && !unscanned(f));
    if (files.length === 0) {
      if (!whole) return `[vocabulary] no markdown file among the ${String(named.length)} path(s) named`;
      ctx.failLine('no markdown file to scan — the scan set is wrong');
      return '';
    }

    const bans = new Map<string, Ban>();
    const terms = (data as { terms: Record<string, unknown>[] }).terms;
    for (const t of terms) {
      for (const phrase of t['avoid'] as string[]) {
        bans.set(phrase.toLowerCase(), { phrase, term: t['term'] as string, aliases: t['aliases'] as string[] });
      }
    }
    const allow = new Allowlist(list);
    let excused = 0;
    if (bans.size > 0) {
      const re = banPattern([...bans.values()]);
      for (const file of files) {
        const buf = fs.readFileSync(path.join(ctx.root, file));
        if (buf.includes(0)) continue;
        const hits = hitsIn(buf.toString('utf8'), bans, re);
        if (hits.length === 0) continue;
        if (allow.excuses(file)) {
          excused += hits.length;
          continue;
        }
        for (const h of hits) ctx.fail(file, message(h.ban), h.line);
      }
    }
    if (whole) {
      for (const e of allow.unused()) {
        ctx.fail(ALLOWLIST, `entry "${e.name}" excuses nothing — no file it matches uses a banned phrasing; delete it`);
      }
    }
    const applied = allow.applied;
    return (
      `[vocabulary] no banned phrasing in ${String(files.length)} markdown files ` +
      `(${String(bans.size)} phrasings from ${String(terms.length)} terms); ` +
      `${String(applied)} allowlist ${applied === 1 ? 'entry' : 'entries'} applied, excusing ${String(excused)} ${excused === 1 ? 'hit' : 'hits'}`
    );
  },
};

main(spec, import.meta.url);
