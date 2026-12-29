import type {
  Blockquote,
  Code,
  Heading,
  Html,
  Link,
  List,
  ListItem,
  Nodes,
  Paragraph,
  Parents,
  PhrasingContent,
  Root,
  RootContent,
  Table,
  TableCell,
  TableRow,
} from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified, type Plugin } from 'unified';

export const SUFFIX_KEYS = [] as const;
export const FENCE_KEYS = ['caption', 'summary', 'wide'] as const;
export const FACT_KEYS = ['block', 'polarity', 'requirement'] as const;
export const POLARITIES = ['pro', 'con', 'when', 'avoid', 'knob', 'signal', 'failure', 'check', 'good', 'bad', 'stack', 'cost', 'upkeep'] as const;
export const REQUIREMENTS = ['fr', 'nfr'] as const;
export type GroupFact = 'polarity' | 'requirement';

export const GROUP_BLOCKS: Readonly<Record<GroupFact, Readonly<Record<string, string>>>> = {
  polarity: {
    pro: 'tradeoffs',
    con: 'tradeoffs',
    when: 'usage',
    avoid: 'usage',
    knob: 'production',
    signal: 'production',
    failure: 'production',
    check: 'production',
    good: 'examples',
    bad: 'examples',
    stack: 'build',
    cost: 'build',
    upkeep: 'build',
  },
  requirement: { fr: 'requirements', nfr: 'requirements' },
};

export const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BARE_VALUE = /^[a-z0-9-]+$/;

export const ITEM_BLOCKS: ReadonlySet<string> = new Set(['variations', 'capabilities', 'contenders', 'siblings', 'usecases', 'growth']);
export const ITEM_INFIX: Readonly<Record<string, string>> = { growth: 'step' };
export const UNNUMBERED_ITEM_BLOCKS: ReadonlySet<string> = new Set([
  ...ITEM_BLOCKS,
  'fluency',
  'wild',
  'relationships',
  'tour',
]);

export interface Suffix {
  id?: string;
  caption?: string;
  summary?: string;
  wide?: boolean;
}

export class SuffixError extends Error {}

export type SuffixContext = 'inline' | 'fence';

export function parseSuffix(body: string, context: SuffixContext = 'inline'): Suffix {
  const allowed: readonly string[] = context === 'fence' ? FENCE_KEYS : SUFFIX_KEYS;
  const out: Suffix = {};
  const seen = new Set<string>();
  let i = 0;
  const n = body.length;
  while (i < n) {
    const c = body[i] as string;
    if (c === ' ' || c === '\t') {
      i += 1;
      continue;
    }
    if (c === '#') {
      let j = i + 1;
      while (j < n && body[j] !== ' ' && body[j] !== '\t') j += 1;
      const id = body.slice(i + 1, j);
      if (!ID_PATTERN.test(id)) throw new SuffixError(`"#${id}" is not an id — lower-case letters, digits and hyphens`);
      if (seen.has('#')) throw new SuffixError('two ids in one suffix');
      seen.add('#');
      out.id = id;
      i = j;
      continue;
    }
    const km = /^[a-z]+=/.exec(body.slice(i));
    if (km === null) {
      let j = i;
      while (j < n && body[j] !== ' ' && body[j] !== '\t') j += 1;
      throw new SuffixError(`"${body.slice(i, j)}" is neither #id nor key=value`);
    }
    const key = km[0].slice(0, -1);
    i += km[0].length;
    let value: string;
    if (body[i] === '"') {
      let j = i + 1;
      let v = '';
      let closed = false;
      while (j < n) {
        const ch = body[j] as string;
        if (ch === '\\') {
          const nx = body[j + 1];
          if (nx === '"' || nx === '\\') {
            v += nx;
            j += 2;
            continue;
          }
          throw new SuffixError(`${key}: a backslash escapes only " and \\`);
        }
        if (ch === '"') {
          closed = true;
          break;
        }
        v += ch;
        j += 1;
      }
      if (!closed) throw new SuffixError(`${key}: unterminated quoted value`);
      value = v;
      i = j + 1;
      if (i < n && body[i] !== ' ' && body[i] !== '\t') throw new SuffixError(`${key}: text straight after the closing quote`);
    } else {
      let j = i;
      while (j < n && body[j] !== ' ' && body[j] !== '\t') j += 1;
      value = body.slice(i, j);
      if (!BARE_VALUE.test(value)) {
        throw new SuffixError(`${key}=${value}: an unquoted value is lower-case letters, digits and hyphens`);
      }
      i = j;
    }
    if (key === 'level') throw new SuffixError('`level=` is retired; delete it');
    if (!allowed.includes(key)) {
      throw new SuffixError(`unknown key "${key}" — ${context === 'fence' ? 'a fence' : 'a suffix'} takes #id, ${allowed.join(', ')}`);
    }
    if (seen.has(key)) throw new SuffixError(`"${key}" given twice`);
    seen.add(key);
    switch (key) {
      case 'wide':
        if (value !== 'true') throw new SuffixError(`wide=${value}: the only value is true`);
        out.wide = true;
        break;
      case 'caption':
        out.caption = value;
        break;
      case 'summary':
        out.summary = value;
        break;
    }
  }
  return out;
}

function printValue(v: string): string {
  return BARE_VALUE.test(v) ? v : `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function tokens(s: Suffix): string[] {
  const out: string[] = [];
  if (s.id !== undefined) out.push(`#${s.id}`);
  if (s.caption !== undefined) out.push(`caption=${printValue(s.caption)}`);
  if (s.summary !== undefined) out.push(`summary=${printValue(s.summary)}`);
  if (s.wide === true) out.push('wide=true');
  return out;
}

export function printSuffix(s: Suffix): string {
  const t = tokens(s);
  return t.length === 0 ? '' : `{${t.join(' ')}}`;
}

export function printFenceInfo(lang: string, meta: Suffix): string {
  return [lang, ...tokens(meta)].join(' ');
}

export function splitTrailingSuffix(text: string): { text: string; suffix: string } | null {
  const m = /(^|[ \t])\{((?:[^{}"\\\n]|"(?:[^"\\\n]|\\.)*")*)\}[ \t]*$/.exec(text);
  if (m === null) return null;
  return { text: text.slice(0, m.index).trimEnd(), suffix: m[2] as string };
}

export function parseFenceLine(line: string): { fence: string; lang: string; meta: Suffix } | null {
  const m = /^[ \t]*(`{3,}|~{3,})[ \t]*([^\s`]*)[ \t]*(.*?)[ \t]*$/.exec(line);
  if (m === null) return null;
  return { fence: m[1] as string, lang: m[2] as string, meta: parseSuffix(m[3] as string, 'fence') };
}

export function parseFacts(html: string): { facts: Record<string, string>; errors: string[] } | null {
  const m = /^<!--meta(?:[ \t]+([^]*?))?[ \t]*-->$/.exec(html.trim());
  if (m === null) return null;
  const facts: Record<string, string> = {};
  const errors: string[] = [];
  for (const tok of (m[1] ?? '').split(/[ \t]+/).filter((t) => t !== '')) {
    const kv = /^([a-z]+)=([a-z0-9-]+)$/.exec(tok);
    if (kv === null) {
      errors.push(`"${tok}" is not key=value (no spaces around = or inside a value)`);
      continue;
    }
    const [, key, value] = kv as unknown as [string, string, string];
    if (!(FACT_KEYS as readonly string[]).includes(key)) {
      errors.push(`unknown section-fact key "${key}" — the keys are ${FACT_KEYS.join(', ')}`);
      continue;
    }
    if (key in facts) {
      errors.push(`"${key}" given twice`);
      continue;
    }
    if (key === 'polarity' && !(POLARITIES as readonly string[]).includes(value)) {
      errors.push(`polarity=${value}: the values are ${POLARITIES.join(', ')}`);
      continue;
    }
    if (key === 'requirement' && !(REQUIREMENTS as readonly string[]).includes(value)) {
      errors.push(`requirement=${value}: the values are ${REQUIREMENTS.join(', ')}`);
      continue;
    }
    facts[key] = value;
  }
  if (Object.keys(facts).length === 0 && errors.length === 0) errors.push('a section fact with no key=value');
  return { facts, errors };
}

export function printFacts(facts: Readonly<Record<string, string>>): string {
  return `<!--meta ${Object.entries(facts)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ')}-->`;
}

export interface KbData {
  id?: string;
  explicitId?: boolean;
  facts?: Record<string, string>;
  caption?: string;
  summary?: string;
  wide?: boolean;
}

type WithData = { data?: Record<string, unknown> };

export function kbData(node: Nodes): KbData {
  const n = node as unknown as WithData;
  n.data ??= {};
  n.data['kb'] ??= {};
  return n.data['kb'] as KbData;
}

export function readKb(node: Nodes): KbData | undefined {
  return (node as unknown as WithData).data?.['kb'] as KbData | undefined;
}

function setH(node: Nodes, key: string, value: string | undefined): void {
  const n = node as unknown as WithData;
  if (value === undefined) {
    const h = n.data?.['hProperties'] as Record<string, unknown> | undefined;
    if (h !== undefined) delete h[key];
    return;
  }
  n.data ??= {};
  n.data['hProperties'] ??= {};
  (n.data['hProperties'] as Record<string, unknown>)[key] = value;
}

function setId(node: Nodes, id: string | undefined, explicit: boolean): void {
  const d = kbData(node);
  if (id === undefined) {
    delete d.id;
    delete d.explicitId;
  } else {
    d.id = id;
    if (explicit) d.explicitId = true;
    else delete d.explicitId;
  }
  setH(node, 'id', id);
}

function applySuffix(node: Nodes, s: Suffix): void {
  const d = kbData(node);
  if (s.id !== undefined) setId(node, s.id, true);
  if (s.caption !== undefined) d.caption = s.caption;
  if (s.summary !== undefined) d.summary = s.summary;
  if (s.wide === true) d.wide = true;
}

export interface KbProblem {
  readonly rule: 'suffix' | 'fact' | 'id';
  readonly message: string;
  readonly line?: number;
}

function lineOf(node: Nodes | undefined): number | undefined {
  return node?.position?.start.line;
}

function rawOf(node: Nodes, source: string | undefined): string | undefined {
  const p = node.position;
  if (source === undefined || p?.start.offset === undefined || p.end.offset === undefined) return undefined;
  return source.slice(p.start.offset, p.end.offset);
}

function lastText(children: PhrasingContent[]): { value: string } | undefined {
  const last = children[children.length - 1];
  return last?.type === 'text' ? last : undefined;
}

function takeInline(
  holder: { children: PhrasingContent[] } & Nodes,
  source: string | undefined,
  problems: KbProblem[],
): Suffix | null {
  const text = lastText(holder.children);
  if (text === undefined) return null;
  const fromText = splitTrailingSuffix(text.value);
  if (fromText === null) {
    if (/\n[ \t]*\{[^{}\n]*\}[ \t]*$/.test(text.value)) {
      problems.push({
        rule: 'suffix',
        message: 'a {…} line glued to the block above it — leave a blank line before a block-form suffix',
        ...lineAt(holder),
      });
    }
    return null;
  }
  let raw = rawOf(holder, source);
  if (raw !== undefined) {
    if (holder.type === 'tableCell') raw = raw.replace(/[ \t]*\|[ \t]*$/, '');
    if (holder.type === 'heading') raw = raw.replace(/[ \t]+#+[ \t]*$/, '');
    const fromRaw = splitTrailingSuffix(raw);
    if (fromRaw === null || fromRaw.suffix !== fromText.suffix) return null;
  }
  let parsed: Suffix;
  try {
    parsed = parseSuffix(fromText.suffix, 'inline');
  } catch (e) {
    problems.push({ rule: 'suffix', message: `${(e as Error).message} (a literal trailing brace is written \\{)`, ...lineAt(holder) });
    return null;
  }
  text.value = fromText.text;
  if (text.value === '') holder.children.pop();
  else {
    text.value = text.value.replace(/[ \t]+$/, '');
  }
  return parsed;
}

function lineAt(node: Nodes): { line?: number } {
  const l = lineOf(node);
  return l === undefined ? {} : { line: l };
}

function blockFormOf(p: Paragraph, source: string | undefined): string | null {
  if (p.children.length !== 1 || p.children[0]?.type !== 'text') return null;
  const value = p.children[0].value.trim();
  const whole = splitTrailingSuffix(value);
  if (whole === null || whole.text !== '') return null;
  const raw = rawOf(p, source);
  if (raw !== undefined) {
    const r = splitTrailingSuffix(raw.trim());
    if (r === null || r.text !== '') return null;
  }
  return whole.suffix;
}

const BLOCK_FORM_TARGETS: ReadonlySet<string> = new Set(['table', 'list', 'blockquote', 'code']);

function readFenceMeta(code: Code, source: string | undefined, problems: KbProblem[]): void {
  let line: string | undefined;
  const off = code.position?.start.offset;
  if (source !== undefined && off !== undefined) {
    const end = source.indexOf('\n', off);
    line = source.slice(off, end === -1 ? undefined : end);
  }
  let meta: Suffix;
  try {
    if (line !== undefined) {
      const parsed = parseFenceLine(line);
      if (parsed === null) return;
      meta = parsed.meta;
    } else {
      meta = parseSuffix(code.meta ?? '', 'fence');
    }
  } catch (e) {
    problems.push({ rule: 'suffix', message: `fence: ${(e as Error).message}`, ...lineAt(code) });
    return;
  }
  applySuffix(code, meta);
}

export function applyKbAttrs(tree: Root, source?: string): KbProblem[] {
  const problems: KbProblem[] = [];

  const walk = (parent: Parents): void => {
    const kids = parent.children as RootContent[];
    for (let i = 0; i < kids.length; i += 1) {
      const node = kids[i] as RootContent;

      if (node.type === 'paragraph') {
        const body = blockFormOf(node, source);
        if (body !== null) {
          const prev = kids[i - 1];
          if (prev === undefined || !BLOCK_FORM_TARGETS.has(prev.type)) {
            problems.push({
              rule: 'suffix',
              message: 'a block-form {…} must follow a table, list, blockquote or code block — on a paragraph or heading, put it at the end of the line',
              ...lineAt(node),
            });
            continue;
          }
          try {
            applySuffix(prev, parseSuffix(body, 'inline'));
          } catch (e) {
            problems.push({ rule: 'suffix', message: `${(e as Error).message} (a literal brace line is written \\{)`, ...lineAt(node) });
            continue;
          }
          kids.splice(i, 1);
          i -= 1;
          continue;
        }
      }

      switch (node.type) {
        case 'paragraph': {
          const target = parent.type === 'listItem' && i === 0 ? parent : node;
          const s = takeInline(node, source, problems);
          if (s !== null) applySuffix(target, s);
          break;
        }
        case 'heading': {
          const s = takeInline(node, source, problems);
          if (s !== null) applySuffix(node, s);
          readFactAfter(node, kids[i + 1], problems);
          break;
        }
        case 'table': {
          node.children.forEach((row, r) => {
            const cell = row.children[row.children.length - 1] as TableCell;
            const only = row.children[0];
            if (r > 0 && row.children.length === 1 && only !== undefined && /^\{[^{}]*\}$/.test(plainText(only))) {
              problems.push({
                rule: 'suffix',
                message: 'a {…} line glued to the table above it became a row — leave a blank line before a block-form suffix',
                ...lineAt(row),
              });
              return;
            }
            const s = takeInline(cell, source, problems);
            if (s === null) return;
            if (r === 0) {
              problems.push({ rule: 'suffix', message: 'the header row takes no suffix — put a table-wide one after the table', ...lineAt(row) });
              return;
            }
            applySuffix(row, s);
          });
          break;
        }
        case 'code':
          readFenceMeta(node, source, problems);
          break;
        case 'html': {
          const f = parseFacts(node.value);
          const prev = kids[i - 1];
          if (f !== null && prev?.type !== 'heading') {
            problems.push({ rule: 'fact', message: 'a section fact belongs on the line under a heading', ...lineAt(node) });
          }
          break;
        }
        default:
          break;
      }
      if ('children' in node && node.type !== 'paragraph' && node.type !== 'heading' && node.type !== 'table') {
        walk(node as Parents);
      }
    }
  };

  const readFactAfter = (heading: Heading, next: RootContent | undefined, out: KbProblem[]): void => {
    if (next?.type !== 'html') return;
    const f = parseFacts(next.value);
    if (f === null) return;
    for (const message of f.errors) out.push({ rule: 'fact', message, ...lineAt(next) });
    if (Object.keys(f.facts).length === 0) return;
    const under = lineOf(next);
    const end = heading.position?.end.line;
    if (under !== undefined && end !== undefined && under !== end + 1) {
      out.push({ rule: 'fact', message: 'a section fact sits on the line right under its heading — delete the blank line between them', ...lineAt(next) });
    }
    const facts = { ...f.facts };
    if ('block' in facts && heading.depth !== 2) {
      out.push({ rule: 'fact', message: 'block= sits under an H2 only', ...lineAt(next) });
      delete facts['block'];
    }
    for (const k of ['polarity', 'requirement'] as const) {
      if (k in facts && heading.depth !== 3) {
        out.push({ rule: 'fact', message: `${k}= sits under an H3 only`, ...lineAt(next) });
        delete facts[k];
      }
    }
    if ('polarity' in facts && 'requirement' in facts) {
      out.push({ rule: 'fact', message: 'a group is a polarity group or a requirement group, not both', ...lineAt(next) });
    }
    kbData(heading).facts = facts;
  };

  walk(tree);
  problems.push(...mintIds(tree));
  return problems;
}

interface Counters {
  p: number;
  explain: number;
  li: number;
  fig: number;
  sketch: number;
  item: number;
  row: number;
  dive: number;
  group: Map<string, number>;
}

function fresh(): Counters {
  return { p: 0, explain: 0, li: 0, fig: 0, sketch: 0, item: 0, row: 0, dive: 0, group: new Map() };
}

function factsOf(h: Heading, next: RootContent | undefined): Record<string, string> {
  const d = readKb(h)?.facts;
  if (d !== undefined) return d;
  if (next?.type === 'html') return parseFacts(next.value)?.facts ?? {};
  return {};
}

export function mintIds(tree: Root): KbProblem[] {
  const problems: KbProblem[] = [];
  let block: string | null = null;
  let group: { key: 'polarity' | 'requirement'; value: string } | null = null;
  let c = fresh();

  const numberOf = (key: string): number => {
    const n = (c.group.get(key) ?? 0) + 1;
    c.group.set(key, n);
    return n;
  };
  const explicit = (node: Nodes): boolean => readKb(node)?.explicitId === true;
  const mint = (node: Nodes, id: string | undefined): void => {
    if (explicit(node)) return;
    setId(node, id, false);
  };

  const visit = (node: RootContent, parent: Parents, index: number): void => {
    switch (node.type) {
      case 'paragraph': {
        if (parent.type === 'listItem' && index === 0) {
          mint(node, undefined);
          return;
        }
        if (parent.type === 'blockquote' && index === 0) {
          mint(node, undefined);
          return;
        }
        if (explicit(node) || block === null) return mint(node, undefined);
        if (block === 'explain') {
          c.explain += 1;
          return mint(node, c.explain === 1 ? 'explain-text' : c.explain === 2 ? 'explain-example' : `explain-p-${c.explain}`);
        }
        c.p += 1;
        return mint(node, `${block}-p-${c.p}`);
      }
      case 'list':
        node.children.forEach((item, i) => visit(item, node, i));
        return;
      case 'listItem': {
        const top = parent.type === 'list' && isRootList(parent);
        let id: string | undefined;
        if (explicit(node) || block === null) id = undefined;
        else if (group !== null) {
          if (top) {
            const infix = group.value;
            id = `${block}-${infix}-${numberOf(`${group.key}:${infix}`)}`;
          }
        } else if (ITEM_BLOCKS.has(block)) {
          if (top) {
            c.item += 1;
            id = `${block}-${ITEM_INFIX[block] ?? 'item'}-${c.item}`;
          }
        } else if (!UNNUMBERED_ITEM_BLOCKS.has(block)) {
          c.li += 1;
          id = `${block}-li-${c.li}`;
        }
        mint(node, id);
        node.children.forEach((child, i) => visit(child, node, i));
        return;
      }
      case 'blockquote': {
        if (explicit(node) || block === null) mint(node, undefined);
        else {
          c.sketch += 1;
          mint(node, sketchId(block, c.sketch));
        }
        node.children.forEach((child, i) => visit(child, node, i));
        return;
      }
      case 'code': {
        if (explicit(node) || block === null) return mint(node, undefined);
        if (block === 'explain' && c.explain < 2 && node.lang !== 'mermaid') {
          c.explain = 2;
          return mint(node, 'explain-example');
        }
        if (node.lang === 'mermaid') {
          c.fig += 1;
          return mint(node, `${block}-fig-${c.fig}`);
        }
        c.sketch += 1;
        return mint(node, sketchId(block, c.sketch));
      }
      case 'table': {
        if (!explicit(node)) mint(node, undefined);
        node.children.forEach((row, r) => {
          if (r === 0 || explicit(row) || block === null) return mint(row, undefined);
          c.row += 1;
          mint(row, `${block}-row-${c.row}`);
        });
        return;
      }
      default:
        return;
    }
  };

  const rootLists = new Set<List>(tree.children.filter((n): n is List => n.type === 'list'));
  const isRootList = (l: Parents): boolean => rootLists.has(l as List);

  tree.children.forEach((node, index) => {
    if (node.type === 'heading') {
      const facts = factsOf(node, tree.children[index + 1]);
      if (node.depth <= 2) {
        group = null;
        c = fresh();
        block = node.depth === 2 ? (facts['block'] ?? null) : null;
        if (node.depth === 2 && facts['block'] !== undefined) {
          const d = readKb(node);
          if (d?.explicitId === true && d.id !== facts['block']) {
            problems.push({ rule: 'id', message: `a block heading's id is its block name "${facts['block']}", not "${d.id}"`, ...lineAt(node) });
          }
          setId(node, facts['block'], false);
        } else mint(node, undefined);
        return;
      }
      if (node.depth === 3) {
        group =
          facts['polarity'] !== undefined
            ? { key: 'polarity', value: facts['polarity'] }
            : facts['requirement'] !== undefined
              ? { key: 'requirement', value: facts['requirement'] }
              : null;
        if (group !== null) {
          const home = GROUP_BLOCKS[group.key][group.value];
          if (home !== undefined && home !== block) {
            problems.push({
              rule: 'fact',
              message: `${group.key}=${group.value} belongs under the ${home} block, not ${block === null ? 'outside a block' : `the ${block} block`}`,
              ...lineAt(node),
            });
          }
        }
        if (block === 'deepdives' && !explicit(node)) {
          c.dive += 1;
          mint(node, `deepdives-dive-${c.dive}`);
        } else mint(node, undefined);
        return;
      }
      mint(node, undefined);
      return;
    }
    visit(node, tree, index);
  });

  const seen = new Map<string, Nodes>();
  const check = (node: Nodes): void => {
    const id = readKb(node)?.id;
    if (id !== undefined) {
      if (seen.has(id)) problems.push({ rule: 'id', message: `duplicate id "${id}"`, ...lineAt(node) });
      else seen.set(id, node);
    }
    if ('children' in node) for (const child of node.children as Nodes[]) check(child);
  };
  check(tree);
  return problems;
}

function sketchId(block: string, n: number): string {
  return block === 'sketch' ? `sketch-variant-${n}` : `${block}-sketch-${n}`;
}

export const remarkKbAttrs: Plugin<[], Root> = function remarkKbAttrs() {
  return (tree, file) => {
    const source = typeof file.value === 'string' ? file.value : file.value === undefined ? undefined : String(file.value);
    for (const p of applyKbAttrs(tree, source)) {
      file.message(p.message, {
        ruleId: p.rule,
        source: 'kb-attrs',
        ...(p.line === undefined ? {} : { place: { line: p.line, column: 1 } }),
      });
    }
  };
};

export function parseKb(markdown: string): { tree: Root; problems: KbProblem[] } {
  const tree = unified().use(remarkParse).use(remarkGfm).parse(markdown);
  const problems = applyKbAttrs(tree, markdown);
  return { tree, problems };
}

export type ElementKind = 'heading' | 'paragraph' | 'item' | 'list' | 'table' | 'row' | 'figure' | 'sketch';

export interface KbElement {
  readonly id?: string;
  readonly kind: ElementKind;
  readonly block: string | null;
  readonly polarity?: string;
  readonly requirement?: string;
  readonly text: string;
  readonly depth?: number;
  readonly header?: boolean;
  readonly lang?: string;
  readonly code?: string;
  readonly wide?: boolean;
  readonly generated?: string;
}

export const MARKER_PATTERN = /^<!--[ \t]*([a-z]+(?:-[a-z]+)*):(start|end)[ \t]*-->$/;

const ASCII_WS = /[ \t\n\r\f]+/g;

export function plainText(node: Nodes): string {
  const walk = (n: Nodes): string => {
    switch (n.type) {
      case 'text':
      case 'inlineCode':
        return n.value;
      case 'break':
        return ' ';
      case 'html':
        return '';
      case 'image':
        return n.alt ?? '';
      default:
        return 'children' in n ? (n.children as Nodes[]).map(walk).join('') : '';
    }
  };
  return walk(node).replace(ASCII_WS, ' ').replace(/^ | $/g, '');
}

export function deriveElements(tree: Root): KbElement[] {
  const out: KbElement[] = [];
  let block: string | null = null;
  let group: { key: 'polarity' | 'requirement'; value: string } | null = null;
  let region: string | null = null;
  const rootLists = new Set<List>(tree.children.filter((n): n is List => n.type === 'list'));

  const base = (node: Nodes, kind: ElementKind, text: string, extra: Partial<KbElement> = {}): void => {
    const id = readKb(node)?.id;
    out.push({ ...(id === undefined ? {} : { id }), kind, block, text, ...extra, ...(region === null ? {} : { generated: region }) });
  };

  const visit = (node: RootContent, parent: Parents, index: number): void => {
    switch (node.type) {
      case 'paragraph':
        if (parent.type === 'listItem' && index === 0) return;
        if (parent.type === 'blockquote' && index === 0) return;
        base(node, 'paragraph', plainText(node));
        return;
      case 'heading':
        base(node, 'heading', plainText(node), { depth: node.depth });
        return;
      case 'list':
        base(node, 'list', '');
        node.children.forEach((item, i) => visit(item, node, i));
        return;
      case 'listItem': {
        const top = parent.type === 'list' && rootLists.has(parent);
        const first = node.children[0];
        const text = first?.type === 'paragraph' ? plainText(first) : '';
        const g = group !== null && top ? { [group.key]: group.value } : {};
        base(node, 'item', text, g);
        node.children.forEach((child, i) => visit(child, node, i));
        return;
      }
      case 'blockquote': {
        const first = node.children[0];
        base(node, 'sketch', first?.type === 'paragraph' ? plainText(first) : '');
        node.children.forEach((child, i) => visit(child, node, i));
        return;
      }
      case 'code': {
        const d = readKb(node);
        const wide = d?.wide === true ? { wide: true } : {};
        if (node.lang === 'mermaid') {
          base(node, 'figure', d?.caption ?? '', { lang: 'mermaid', code: node.value, ...wide });
        } else {
          base(node, 'sketch', d?.summary ?? '', { lang: node.lang ?? '', code: node.value, ...wide });
        }
        return;
      }
      case 'table': {
        base(node, 'table', '');
        (node as Table).children.forEach((row: TableRow, r) => {
          const text = row.children.map((cell) => plainText(cell)).join(' | ');
          base(row, 'row', text, r === 0 ? { header: true } : {});
        });
        return;
      }
      default:
        return;
    }
  };

  tree.children.forEach((node, index) => {
    if (node.type === 'html') {
      const m = MARKER_PATTERN.exec(node.value.trim());
      if (m !== null && m[2] === 'start' && region === null) region = m[1] as string;
      else if (m !== null && m[2] === 'end' && region === m[1]) region = null;
      return;
    }
    if (node.type === 'heading') {
      const facts = factsOf(node, tree.children[index + 1]);
      if (node.depth <= 2) {
        group = null;
        block = node.depth === 2 ? (facts['block'] ?? null) : null;
      } else if (node.depth === 3) {
        group =
          facts['polarity'] !== undefined
            ? { key: 'polarity', value: facts['polarity'] }
            : facts['requirement'] !== undefined
              ? { key: 'requirement', value: facts['requirement'] }
              : null;
      }
    }
    visit(node, tree, index);
  });
  return out;
}

export type { Blockquote, Code, Heading, Html, Link, List, ListItem, Nodes, Paragraph, PhrasingContent, Root, RootContent, Table, TableRow };
