import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

import {
  MARKER_PATTERN,
  parseKb,
  plainText,
  readKb,
  type KbProblem,
  type ListItem,
  type Nodes,
  type Paragraph,
  type PhrasingContent,
  type Root,
  type RootContent,
} from '../lib/kb-attrs.js';
import { clicksIn } from '../lib/kb-record.js';

export interface Block {
  readonly name: string;
  readonly heading: string;
  readonly nodes: readonly RootContent[];
}

export interface PageDoc {
  readonly tree: Root;
  readonly source: string;
  readonly problems: readonly KbProblem[];
  readonly h1: string | null;
  readonly intro: readonly RootContent[];
  readonly blocks: readonly Block[];
  readonly regionOf: ReadonlyMap<RootContent, string>;
}

export const FRONTMATTER = /^---[ \t]*\r?\n(?:[^]*?\r?\n)?---[ \t]*(?:\r?\n|$)/;

export function stripFrontmatter(text: string): string {
  const m = FRONTMATTER.exec(text);
  return m === null ? text : text.slice(m[0].length);
}

export function parsePage(text: string): PageDoc {
  const source = stripFrontmatter(text);
  const { tree, problems } = parseKb(source);
  const regionOf = new Map<RootContent, string>();
  const blocks: { name: string; heading: string; nodes: RootContent[] }[] = [];
  const intro: RootContent[] = [];
  let h1: string | null = null;
  let current: { name: string; heading: string; nodes: RootContent[] } | null = null;
  let region: string | null = null;
  for (const node of tree.children) {
    if (node.type === 'html') {
      const m = MARKER_PATTERN.exec(node.value.trim());
      if (m !== null) {
        if (m[2] === 'start' && region === null) region = m[1] as string;
        else if (m[2] === 'end' && region === m[1]) region = null;
        continue;
      }
    }
    if (node.type === 'heading' && node.depth <= 2) {
      if (node.depth === 1 && h1 === null && current === null) {
        h1 = inline(node);
        continue;
      }
      const name = node.depth === 2 ? readKb(node)?.facts?.['block'] : undefined;
      current = name === undefined ? null : { name, heading: inline(node), nodes: [] };
      if (current !== null) blocks.push(current);
      continue;
    }
    if (region !== null) regionOf.set(node, region);
    if (current !== null) current.nodes.push(node);
    else if (blocks.length === 0) intro.push(node);
  }
  return { tree, source, problems, h1, intro, blocks, regionOf };
}

export function inline(node: Nodes): string {
  return plainText(node).replace(/\s+/g, ' ').trim();
}

export function inlineOf(children: readonly PhrasingContent[]): string {
  return inline({ type: 'paragraph', children: [...children] } as Paragraph);
}

export function mdPlain(md: string): string {
  if (md === '') return '';
  const first = unified().use(remarkParse).use(remarkGfm).parse(`x ${md}`).children[0] as Nodes;
  return inline(first).slice(1).trim();
}

export function linksIn(node: Nodes, out: string[] = []): string[] {
  if (node.type === 'link') out.push(node.url);
  if ('children' in node) for (const c of node.children as Nodes[]) linksIn(c, out);
  return out;
}

export function proseLinks(doc: PageDoc): string[] {
  const out: string[] = [];
  const skip = new Set<RootContent>();
  for (const b of doc.blocks) if (b.name === 'siblings') for (const n of b.nodes) if (n.type === 'list') skip.add(n);
  for (const node of doc.tree.children) {
    if (doc.regionOf.has(node) || skip.has(node)) continue;
    linksIn(node, out);
  }
  return out;
}

export function clickTargets(doc: PageDoc): string[] {
  const out: string[] = [];
  const walk = (n: Nodes): void => {
    if (n.type === 'code' && n.lang === 'mermaid') for (const click of clicksIn(n.value)) out.push(click.href);
    if ('children' in n) for (const c of n.children as Nodes[]) walk(c);
  };
  walk(doc.tree);
  return out;
}

export interface ExplainItems {
  readonly text: string;
  readonly costs?: readonly { readonly lead: string; readonly note: string }[];
  readonly example: string;
  readonly exampleLang?: string;
  readonly exampleCaption?: string;
}

function linkedOf(children: readonly PhrasingContent[]): string {
  const walk = (n: Nodes): string => {
    if (n.type === 'link') return `[${n.children.map(walk).join('')}](${n.url})`;
    if (n.type === 'text' || n.type === 'inlineCode') return n.value;
    if (n.type === 'break') return ' ';
    return 'children' in n ? (n.children as Nodes[]).map(walk).join('') : plainText(n);
  };
  return children.map(walk).join('').replace(/\s+/g, ' ').trim();
}

export function explainItems(doc: PageDoc): ExplainItems | null {
  const block = blockNamed(doc, 'explain');
  if (block === undefined) return null;
  const content = block.nodes.filter((n) => n.type !== 'html');
  const [text, ...afterText] = content;
  const list = afterText[0]?.type === 'list' ? afterText[0] : undefined;
  const example = list === undefined ? afterText[0] : afterText[1];
  const body = text?.type === 'paragraph' ? linkedOf(text.children) : '';
  const costs =
    list === undefined
      ? {}
      : {
          costs: list.children.map((item) => {
            const para = item.children[0];
            const kids = para?.type === 'paragraph' ? para.children : [];
            const bold = kids[0]?.type === 'strong';
            return { lead: bold ? inlineOf(kids.slice(0, 1)) : '', note: linkedOf(bold ? kids.slice(1) : kids) };
          }),
        };
  if (example?.type === 'code') {
    const caption = readKb(example)?.caption;
    return { text: body, ...costs, example: example.value, exampleLang: example.lang ?? '', ...(caption === undefined ? {} : { exampleCaption: caption }) };
  }
  return { text: body, ...costs, example: example?.type === 'paragraph' ? inline(example).replace(/^Example\.\s*/, '') : '' };
}

export function blockNamed(doc: PageDoc, name: string): Block | undefined {
  return [...doc.blocks].reverse().find((b) => b.name === name);
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function rich(children: readonly PhrasingContent[]): string {
  const walk = (n: Nodes): string => {
    switch (n.type) {
      case 'text':
        return escapeHtml(n.value);
      case 'inlineCode':
        return `<code>${escapeHtml(n.value)}</code>`;
      case 'strong':
        return `<strong>${n.children.map(walk).join('')}</strong>`;
      case 'link':
        return `<a href="${n.url}">${n.children.map(walk).join('')}</a>`;
      case 'break':
        return '<br>';
      case 'html':
        return n.value;
      default:
        return 'children' in n ? (n.children as Nodes[]).map(walk).join('') : '';
    }
  };
  return children.map(walk).join('').replace(/\s+/g, ' ').trim();
}

function afterLead(children: readonly PhrasingContent[]): PhrasingContent[] {
  const rest = children.slice(1).map((c) => ({ ...c }));
  const first = rest[0];
  if (first?.type === 'text') first.value = first.value.replace(/^\s*—\s*/, '');
  return rest;
}

function firstParagraph(item: ListItem): Paragraph | undefined {
  const first = item.children[0];
  return first?.type === 'paragraph' ? first : undefined;
}

export interface WildItem {
  readonly id: string;
  readonly name: string;
  readonly note: string;
  readonly href?: string;
}

export function wildItems(doc: PageDoc): WildItem[] | null {
  const block = blockNamed(doc, 'wild');
  if (block === undefined) return null;
  const out: WildItem[] = [];
  for (const list of block.nodes) {
    if (list.type !== 'list') continue;
    for (const item of list.children) {
      const p = firstParagraph(item);
      const kids = p?.children ?? [];
      const head = kids[0]?.type === 'strong' ? kids[0] : undefined;
      const link = head?.children.length === 1 && head.children[0]?.type === 'link' ? head.children[0] : undefined;
      out.push({
        id: (readKb(item)?.id ?? '').replace(/^wild-/, ''),
        name: rich(link?.children ?? head?.children ?? []),
        note: rich(head === undefined ? kids : afterLead(kids)),
        ...(link === undefined ? {} : { href: link.url }),
      });
    }
  }
  return out;
}

export interface LabelledItem {
  readonly label: string;
  readonly note: string;
}
export interface GateItem {
  readonly text: string;
}
export interface ProductionItems {
  readonly knobs: LabelledItem[];
  readonly signals: LabelledItem[];
  readonly failures: LabelledItem[];
  readonly checklist: GateItem[];
}

const PROD_GROUPS: Readonly<Record<string, keyof ProductionItems>> = {
  knob: 'knobs',
  signal: 'signals',
  failure: 'failures',
  check: 'checklist',
};

export function productionItems(doc: PageDoc): ProductionItems | null {
  const block = blockNamed(doc, 'production');
  if (block === undefined) return null;
  const out: ProductionItems = { knobs: [], signals: [], failures: [], checklist: [] };
  let key: keyof ProductionItems | null = null;
  for (const node of block.nodes) {
    if (node.type === 'heading') {
      key = PROD_GROUPS[readKb(node)?.facts?.['polarity'] ?? ''] ?? null;
      continue;
    }
    if (node.type !== 'list' || key === null) continue;
    for (const item of node.children) {
      const kids = firstParagraph(item)?.children ?? [];
      if (key === 'checklist') {
        out.checklist.push({ text: rich(kids) });
        continue;
      }
      const head = kids[0]?.type === 'strong' ? kids[0] : undefined;
      out[key].push({
        label: rich(head?.children ?? []),
        note: rich(head === undefined ? kids : afterLead(kids)),
      });
    }
  }
  return out;
}

export interface LeadItem {
  readonly lead: string;
  readonly note: string;
}

export interface ExampleItem extends LeadItem {
  readonly sketch?: { readonly lang: string; readonly code: string };
}

export interface ExamplesItems {
  readonly good: ExampleItem[];
  readonly bad: ExampleItem[];
}

function leadItemOf(item: ListItem): LeadItem {
  const kids = firstParagraph(item)?.children ?? [];
  const bold = kids[0]?.type === 'strong';
  return { lead: bold ? inlineOf(kids.slice(0, 1)) : '', note: linkedOf(bold ? afterLead(kids) : kids) };
}

export function examplesItems(doc: PageDoc): ExamplesItems | null {
  const block = blockNamed(doc, 'examples');
  if (block === undefined) return null;
  const out: ExamplesItems = { good: [], bad: [] };
  let key: keyof ExamplesItems | null = null;
  for (const node of block.nodes) {
    if (node.type === 'heading') {
      const polarity = readKb(node)?.facts?.['polarity'];
      key = polarity === 'good' || polarity === 'bad' ? polarity : null;
      continue;
    }
    if (node.type !== 'list' || key === null) continue;
    for (const item of node.children) {
      const code = item.children.find((c) => c.type === 'code');
      out[key].push({ ...leadItemOf(item), ...(code === undefined ? {} : { sketch: { lang: code.lang ?? '', code: code.value } }) });
    }
  }
  return out;
}

export function usecasesItems(doc: PageDoc): LeadItem[] | null {
  const block = blockNamed(doc, 'usecases');
  if (block === undefined) return null;
  return block.nodes.flatMap((n) => (n.type === 'list' ? n.children.map(leadItemOf) : []));
}
