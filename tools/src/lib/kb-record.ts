import { createHash } from 'node:crypto';

import type { TableCell } from 'mdast';

import {
  MARKER_PATTERN,
  parseSuffix,
  plainText,
  readKb,
  splitTrailingSuffix,
  type Blockquote,
  type Code,
  type GroupFact,
  type Heading,
  type List,
  type ListItem,
  type Nodes,
  type Paragraph,
  type Root,
  type RootContent,
  type Table,
  type TableRow,
} from './kb-attrs.js';
import { splitTarget } from './links.js';
import { metaInline } from './md-text.js';

export interface Inline {
  readonly text: string;
  readonly md: string;
}

export interface ParagraphNode {
  readonly type: 'paragraph';
  readonly id: string | null;
  readonly fp: string | null;
  readonly text: string;
  readonly md: string;
}

export interface HeadingNode {
  readonly type: 'heading';
  readonly id: string | null;
  readonly fp: string | null;
  readonly depth: number;
  readonly text: string;
  readonly md: string;
}

export interface GroupHeading {
  readonly id: string | null;
  readonly fp: string | null;
  readonly text: string;
  readonly md: string;
}

export interface GroupNode {
  readonly type: 'group';
  readonly fact: GroupFact;
  readonly value: string;
  readonly heading: GroupHeading;
  readonly content: readonly Flow[];
}

export interface Item {
  readonly id: string | null;
  readonly fp: string | null;
  readonly text: string;
  readonly md: string;
  readonly lead: string | null;
  readonly checked: boolean | null;
  readonly content: readonly Flow[];
}

export interface ListNode {
  readonly type: 'list';
  readonly id: string | null;
  readonly fp: string | null;
  readonly ordered: boolean;
  readonly start: number | null;
  readonly items: readonly Item[];
}

export interface Row {
  readonly id: string | null;
  readonly fp: string | null;
  readonly cells: readonly Inline[];
}

export type Align = 'left' | 'right' | 'center' | null;

export interface TableNode {
  readonly type: 'table';
  readonly id: string | null;
  readonly fp: string | null;
  readonly align: readonly Align[];
  readonly header: readonly Inline[];
  readonly rows: readonly Row[];
}

export interface FigureNode {
  readonly type: 'figure';
  readonly id: string | null;
  readonly fp: string | null;
  readonly lang: string | null;
  readonly caption: Inline | null;
  readonly wide: boolean;
  readonly code: string;
}

export interface SketchNode {
  readonly type: 'sketch';
  readonly id: string | null;
  readonly fp: string | null;
  readonly form: 'code' | 'prose';
  readonly lang: string | null;
  readonly summary: Inline | null;
  readonly caption: Inline | null;
  readonly wide: boolean;
  readonly code: string | null;
  readonly content: readonly Flow[];
}

export interface CodeNode {
  readonly type: 'code';
  readonly id: string | null;
  readonly fp: string | null;
  readonly lang: string | null;
  readonly code: string;
}

export interface QuoteNode {
  readonly type: 'quote';
  readonly id: string | null;
  readonly fp: string | null;
  readonly content: readonly Flow[];
}

export interface HtmlNode {
  readonly type: 'html';
  readonly md: string;
}

export type Flow = ParagraphNode | HeadingNode | ListNode | TableNode | FigureNode | SketchNode | CodeNode | QuoteNode | HtmlNode;

export type BodyNode = Flow | GroupNode;

export type GeneratedBlock = 'relationships' | 'tour' | 'fluency';

export interface Block {
  readonly id: string;
  readonly name: string;
  readonly heading: Inline;
  readonly generated: GeneratedBlock | null;
  readonly content: readonly BodyNode[];
}

export interface LinkRef {
  readonly block: string | null;
  readonly from: string | null;
  readonly via: 'text' | 'click';
  readonly text: string;
  readonly href: string;
  readonly to: string | null;
  readonly fragment: string | null;
}

export interface Content {
  readonly intro: readonly BodyNode[];
  readonly blocks: readonly Block[];
}

export interface Body extends Content {
  readonly anchors: Readonly<Record<string, string>>;
  readonly links: readonly LinkRef[];
}

export interface BuildOptions {
  readonly linkTarget: (href: string) => string | null;
}

export class RecordError extends Error {}

export function fingerprint(basis: string): string {
  const normal = basis.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  return createHash('sha256').update(normal, 'utf8').digest('hex').slice(0, 8);
}

export function serialize(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

const CLICK = /\bclick\s+([A-Za-z0-9_]+)\s+"([^"]+)"/g;

export function clicksIn(source: string): { readonly node: string; readonly href: string }[] {
  return [...source.matchAll(CLICK)].map((m) => ({ node: m[1] as string, href: m[2] as string }));
}

const COMMENTS = /<!--[\s\S]*?-->/g;

const onlyComments = (html: string): boolean => html.replace(COMMENTS, '').trim() === '';

const idOf = (n: Nodes): string | null => readKb(n)?.id ?? null;

const fpOf = (id: string | null, basis: () => string): string | null => (id === null ? null : fingerprint(basis()));

function textsIn(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const v of value) textsIn(v, out);
  } else if (typeof value === 'object' && value !== null) {
    const o = value as Record<string, unknown>;
    if (typeof o['text'] === 'string' && o['text'] !== '') out.push(o['text']);
    for (const v of Object.values(o)) textsIn(v, out);
  }
  return out;
}

const joined = (value: unknown): string => textsIn(value).join('\n');

function metaOf(raw: string): Inline {
  return { text: plainText({ type: 'paragraph', children: metaInline(raw) }), md: raw };
}

const where = (n: Nodes): string => `line ${String(n.position?.start.line)}`;

function span(n: Nodes): { start: number; end: number; column: number } {
  const p = n.position;
  if (p?.start.offset === undefined || p.end.offset === undefined) {
    throw new RecordError(`a ${n.type} node has no source position — parse the page with parseKb`);
  }
  return { start: p.start.offset, end: p.end.offset, column: p.start.column };
}

function dedent(text: string, column: number): string {
  if (!text.includes('\n')) return text;
  const margin = new RegExp(`^[ \\t>]{0,${String(column - 1)}}`);
  return text
    .split('\n')
    .map((line, i) => (i === 0 ? line : line.replace(margin, '')))
    .join('\n');
}

function withoutSuffix(md: string): string {
  const cut = splitTrailingSuffix(md);
  if (cut === null) return md;
  try {
    parseSuffix(cut.suffix, 'inline');
  } catch {
    return md;
  }
  return cut.text;
}

interface Entry {
  readonly node: RootContent;
  readonly region: string | null;
}

interface Segment {
  readonly name: string;
  readonly heading: Heading;
  readonly entries: Entry[];
}

interface Ctx {
  readonly source: string;
  readonly linkTarget: (href: string) => string | null;
  readonly links: LinkRef[];
  readonly stack: (string | null)[];
  block: string | null;
  linked: boolean;
}

function addLink(c: Ctx, via: LinkRef['via'], text: string, href: string): void {
  if (!c.linked) return;
  const fragment = splitTarget(href).fragment;
  c.links.push({
    block: c.block,
    from: c.stack.findLast((id): id is string => id !== null) ?? null,
    via,
    text,
    href,
    to: c.linkTarget(href),
    fragment: fragment === '' ? null : fragment,
  });
}

function linksOf(c: Ctx, holder: Nodes): void {
  const walk = (n: Nodes): void => {
    if (n.type === 'link') addLink(c, 'text', plainText(n), n.url);
    else if ('children' in n) for (const k of n.children as Nodes[]) walk(k);
  };
  walk(holder);
}

function inlineOf(c: Ctx, holder: Paragraph | Heading | TableCell, strip: boolean): Inline {
  linksOf(c, holder);
  const text = plainText(holder);
  const first = holder.children[0];
  const last = holder.children.at(-1);
  if (first === undefined || last === undefined) return { text, md: '' };
  const raw = c.source.slice(span(first).start, span(last).end);
  return { text, md: dedent(strip ? withoutSuffix(raw) : raw, span(holder).column) };
}

function paragraphNode(c: Ctx, p: Paragraph): ParagraphNode {
  const id = idOf(p);
  c.stack.push(id);
  const { text, md } = inlineOf(c, p, true);
  c.stack.pop();
  return { type: 'paragraph', id, fp: fpOf(id, () => text), text, md };
}

function headingNode(c: Ctx, h: Heading): HeadingNode {
  const id = idOf(h);
  c.stack.push(id);
  const { text, md } = inlineOf(c, h, true);
  c.stack.pop();
  return { type: 'heading', id, fp: fpOf(id, () => text), depth: h.depth, text, md };
}

function itemNode(c: Ctx, item: ListItem): Item {
  const id = idOf(item);
  c.stack.push(id);
  const first = item.children[0];
  const para = first?.type === 'paragraph' ? first : undefined;
  const { text, md } = para === undefined ? { text: '', md: '' } : inlineOf(c, para, true);
  const head = para?.children[0];
  const content = flow(c, para === undefined ? item.children : item.children.slice(1));
  c.stack.pop();
  return {
    id,
    fp: fpOf(id, () => text || joined(content)),
    text,
    md,
    lead: head?.type === 'strong' ? plainText(head) : null,
    checked: item.checked ?? null,
    content,
  };
}

function listNode(c: Ctx, l: List): ListNode {
  const id = idOf(l);
  c.stack.push(id);
  const items = l.children.map((item) => itemNode(c, item));
  c.stack.pop();
  return { type: 'list', id, fp: fpOf(id, () => joined(items)), ordered: l.ordered === true, start: l.start ?? null, items };
}

function cellsOf(c: Ctx, row: TableRow): Inline[] {
  return row.children.map((cell, i) => inlineOf(c, cell, i === row.children.length - 1));
}

function rowNode(c: Ctx, row: TableRow): Row {
  const id = idOf(row);
  c.stack.push(id);
  const cells = cellsOf(c, row);
  c.stack.pop();
  return { id, fp: fpOf(id, () => joined(cells)), cells };
}

function tableNode(c: Ctx, t: Table): TableNode {
  const id = idOf(t);
  c.stack.push(id);
  const [head, ...body] = t.children as [TableRow, ...TableRow[]];
  const header = cellsOf(c, head);
  const rows = body.map((row) => rowNode(c, row));
  c.stack.pop();
  return { type: 'table', id, fp: fpOf(id, () => joined([header, rows])), align: t.align as readonly Align[], header, rows };
}

function fenceNode(c: Ctx, code: Code): FigureNode | SketchNode | CodeNode {
  const d = readKb(code);
  const id = idOf(code);
  const lang = code.lang ?? null;
  const caption = d?.caption === undefined ? null : metaOf(d.caption);
  const wide = d?.wide === true;
  const figure = (): FigureNode => ({
    type: 'figure',
    id,
    fp: fpOf(id, () => caption?.text || code.value),
    lang,
    caption,
    wide,
    code: code.value,
  });
  if (lang === 'mermaid') {
    c.stack.push(id);
    for (const click of clicksIn(code.value)) addLink(c, 'click', click.node, click.href);
    c.stack.pop();
    return figure();
  }
  if (d?.summary !== undefined) {
    const summary = metaOf(d.summary);
    return {
      type: 'sketch',
      id,
      fp: fpOf(id, () => summary.text || code.value),
      form: 'code',
      lang,
      summary,
      caption,
      wide,
      code: code.value,
      content: [],
    };
  }
  if (caption !== null) return figure();
  return { type: 'code', id, fp: fpOf(id, () => code.value), lang, code: code.value };
}

const opensWithSummary = (first: Blockquote['children'][number] | undefined): first is Paragraph =>
  first?.type === 'paragraph' && first.children.length === 1 && first.children[0]?.type === 'strong';

function quoteNode(c: Ctx, q: Blockquote): SketchNode | QuoteNode {
  const id = idOf(q);
  c.stack.push(id);
  const first = q.children[0];
  const lead = opensWithSummary(first) ? first : null;
  let node: SketchNode | QuoteNode;
  if (lead !== null || first?.type === 'thematicBreak') {
    const summary = lead === null ? null : inlineOf(c, lead, true);
    const content = flow(c, q.children.slice(1));
    node = {
      type: 'sketch',
      id,
      fp: fpOf(id, () => summary?.text || joined(content)),
      form: 'prose',
      lang: null,
      summary,
      caption: null,
      wide: false,
      code: null,
      content,
    };
  } else {
    const content = flow(c, q.children);
    const words = content[0]?.type === 'paragraph' ? content[0].text : '';
    node = { type: 'quote', id, fp: fpOf(id, () => words || joined(content)), content };
  }
  c.stack.pop();
  return node;
}

function htmlNode(c: Ctx, node: RootContent): HtmlNode | null {
  if (node.type === 'html' && onlyComments(node.value)) return null;
  const at = span(node);
  return { type: 'html', md: dedent(c.source.slice(at.start, at.end), at.column) };
}

function convert(c: Ctx, node: RootContent): Flow | null {
  switch (node.type) {
    case 'paragraph':
      return paragraphNode(c, node);
    case 'heading':
      return headingNode(c, node);
    case 'list':
      return listNode(c, node);
    case 'table':
      return tableNode(c, node);
    case 'code':
      return fenceNode(c, node);
    case 'blockquote':
      return quoteNode(c, node);
    case 'definition':
      return null;
    default:
      return htmlNode(c, node);
  }
}

function flow(c: Ctx, nodes: readonly RootContent[]): Flow[] {
  return nodes.flatMap((node) => convert(c, node) ?? []);
}

function flowEntries(c: Ctx, entries: readonly Entry[]): Flow[] {
  return entries.flatMap((e) => {
    c.linked = e.region === null;
    return convert(c, e.node) ?? [];
  });
}

function groupOf(node: RootContent): { fact: GroupFact; value: string } | null {
  if (node.type !== 'heading' || node.depth !== 3) return null;
  const facts = readKb(node)?.facts;
  const polarity = facts?.['polarity'];
  if (polarity !== undefined) return { fact: 'polarity', value: polarity };
  const requirement = facts?.['requirement'];
  return requirement === undefined ? null : { fact: 'requirement', value: requirement };
}

const endsGroup = (e: Entry): boolean => e.node.type === 'heading' && e.node.depth <= 3;

const visible = (e: Entry): boolean => e.node.type !== 'definition' && !(e.node.type === 'html' && onlyComments(e.node.value));

function closesAfterList(body: readonly Entry[]): number {
  const last = body.findLastIndex((e) => e.node.type === 'list');
  return last >= 0 && body.slice(last + 1).some(visible) ? last + 1 : body.length;
}

function groupNode(c: Ctx, head: Entry, g: { fact: GroupFact; value: string }, content: readonly Entry[]): GroupNode {
  const h = head.node as Heading;
  const id = idOf(h);
  c.linked = head.region === null;
  c.stack.push(id);
  const { text, md } = inlineOf(c, h, true);
  c.stack.pop();
  return {
    type: 'group',
    fact: g.fact,
    value: g.value,
    heading: { id, fp: fpOf(id, () => text), text, md },
    content: flowEntries(c, content),
  };
}

function sequence(c: Ctx, entries: readonly Entry[]): BodyNode[] {
  const out: BodyNode[] = [];
  let i = 0;
  while (i < entries.length) {
    const entry = entries[i] as Entry;
    const g = groupOf(entry.node);
    if (g === null) {
      c.linked = entry.region === null;
      const converted = convert(c, entry.node);
      if (converted !== null) out.push(converted);
      i += 1;
      continue;
    }
    let end = i + 1;
    while (end < entries.length && !endsGroup(entries[end] as Entry)) end += 1;
    const body = entries.slice(i + 1, end);
    const kept = g.fact === 'polarity' ? closesAfterList(body) : body.length;
    out.push(groupNode(c, entry, g, body.slice(0, kept)));
    i += 1 + kept;
  }
  return out;
}

function moved(region: string | null, name: string, edge: string, node: RootContent): string | null {
  if (edge === 'start') {
    if (region !== null) throw new RecordError(`${where(node)}: the region "${name}" starts inside the region "${region}"`);
    return name;
  }
  if (region !== name) throw new RecordError(`${where(node)}: the region "${name}" ends where none of that name is open`);
  return null;
}

function split(tree: Root): { intro: Entry[]; blocks: Segment[] } {
  const intro: Entry[] = [];
  const blocks: Segment[] = [];
  let region: string | null = null;
  let titled = false;
  for (const node of tree.children) {
    if (node.type === 'html') {
      const m = MARKER_PATTERN.exec(node.value.trim());
      if (m !== null) {
        region = moved(region, m[1] as string, m[2] as string, node);
        continue;
      }
    }
    if (node.type === 'heading' && node.depth <= 2) {
      const name = node.depth === 2 ? readKb(node)?.facts?.['block'] : undefined;
      if (name !== undefined) {
        if (region !== null) {
          throw new RecordError(`${where(node)}: the region "${region}" is still open at the "${name}" block — a region lies inside one block`);
        }
        blocks.push({ name, heading: node, entries: [] });
        continue;
      }
      if (node.depth === 1 && !titled && blocks.length === 0) {
        titled = true;
        continue;
      }
      if (blocks.length > 0) {
        throw new RecordError(`${where(node)}: a heading of depth ${String(node.depth)} with no block fact comes after the "${(blocks.at(-1) as Segment).name}" block`);
      }
    }
    (blocks.at(-1)?.entries ?? intro).push({ node, region });
  }
  if (region !== null) throw new RecordError(`the region "${region}" is never closed`);
  return { intro, blocks };
}

const GENERATED: ReadonlySet<string> = new Set<GeneratedBlock>(['relationships', 'tour', 'fluency']);

function blockNode(c: Ctx, segment: Segment): Block {
  const { name } = segment;
  c.block = name;
  c.linked = true;
  const heading = inlineOf(c, segment.heading, true);
  const content = sequence(c, segment.entries);
  const regions = [...new Set(segment.entries.flatMap((e) => (e.region === null ? [] : [e.region])))];
  if (regions.length > 0 && !(regions.length === 1 && regions[0] === name && GENERATED.has(name))) {
    throw new RecordError(`${where(segment.heading)}: the block "${name}" holds the region ${regions.map((r) => `"${r}"`).join(', ')}`);
  }
  return { id: name, name, heading, generated: regions.length === 0 ? null : (name as GeneratedBlock), content };
}

export function buildBody(tree: Root, source: string, opts: BuildOptions): Body {
  const c: Ctx = { source, linkTarget: opts.linkTarget, links: [], stack: [], block: null, linked: true };
  const { intro, blocks } = split(tree);
  const content: Content = { intro: sequence(c, intro), blocks: blocks.map((segment) => blockNode(c, segment)) };
  return { ...content, anchors: anchorsOf(content), links: c.links };
}

export interface FlatElement {
  readonly id: string;
  readonly text: string;
}

interface Located extends FlatElement {
  readonly pointer: string;
}

function located(body: Content): Located[] {
  const out: Located[] = [];
  const add = (id: string | null, pointer: string, text: string): void => {
    if (id !== null) out.push({ id, pointer, text });
  };
  const each = (nodes: readonly BodyNode[], pointer: string): void => nodes.forEach((n, i) => visit(n, `${pointer}/${String(i)}`));
  const visit = (n: BodyNode, pointer: string): void => {
    switch (n.type) {
      case 'paragraph':
      case 'heading':
        add(n.id, pointer, n.text);
        return;
      case 'group':
        add(n.heading.id, `${pointer}/heading`, n.heading.text);
        each(n.content, `${pointer}/content`);
        return;
      case 'list':
        add(n.id, pointer, '');
        n.items.forEach((item, i) => {
          const at = `${pointer}/items/${String(i)}`;
          add(item.id, at, item.text);
          each(item.content, `${at}/content`);
        });
        return;
      case 'table':
        add(n.id, pointer, '');
        n.rows.forEach((row, i) => add(row.id, `${pointer}/rows/${String(i)}`, row.cells.map((cell) => cell.text).join(' | ')));
        return;
      case 'figure':
        add(n.id, pointer, n.lang === 'mermaid' && n.caption !== null ? n.caption.md : '');
        return;
      case 'sketch':
        add(n.id, pointer, n.summary === null ? '' : n.form === 'code' ? n.summary.md : n.summary.text);
        each(n.content, `${pointer}/content`);
        return;
      case 'code':
        add(n.id, pointer, '');
        return;
      case 'quote':
        add(n.id, pointer, n.content[0]?.type === 'paragraph' ? n.content[0].text : '');
        each(n.content, `${pointer}/content`);
        return;
      case 'html':
        return;
    }
  };
  each(body.intro, '/intro');
  body.blocks.forEach((b, i) => {
    const at = `/blocks/${String(i)}`;
    add(b.id, at, b.heading.text);
    each(b.content, `${at}/content`);
  });
  return out;
}

export function anchorsOf(body: Content): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of located(body)) {
    if (Object.hasOwn(out, e.id)) throw new RecordError(`the id "${e.id}" is on two elements, ${out[e.id]} and ${e.pointer}`);
    out[e.id] = e.pointer;
  }
  return out;
}

export function flatten(body: Content): FlatElement[] {
  return located(body).map(({ id, text }) => ({ id, text }));
}
