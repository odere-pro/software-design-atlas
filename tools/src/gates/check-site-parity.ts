import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { contractSchemas, SCHEMA_BASES, SCHEMA_DIR, schemaUrl } from '../contract/contract.js';
import { DATA } from '../kb/corpus.js';
import { parsePage } from '../kb/page.js';
import type { GraphNode, PageGraph, PageRecord, RelationRow } from '../kb/record.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { formatFinding, type SchemaSet } from '../lib/json-schema.js';
import { deriveElements, plainText } from '../lib/kb-attrs.js';
import { flatten, type BodyNode, type Content, type FlatElement, type Inline } from '../lib/kb-record.js';
import { markupWords, readPageRecord, squeeze, type HeadFacts, type PageRecordRead, type ReadElement } from '../site/page-record-read.js';
import { DIST, publicRoot } from '../site/site-output.js';
import { recordAddress } from '../site/site-records.js';

export type Surface = 'html' | 'md' | 'index' | 'graph';

export interface Projection {
  readonly on: readonly Surface[] | 'record-only';
  readonly note: string;
}

export const PROJECTIONS: Readonly<Record<string, Projection>> = {
  $schema: { on: 'record-only', note: 'names the schema the record is held to; the site publishes that schema beside the record' },
  contract: { on: 'record-only', note: "the record's own version tag" },
  scope: { on: 'record-only', note: 'null on every record the site serves; only `kb.mjs record --block` sets it' },
  id: { on: ['index', 'graph'], note: 'the entry and the node name the page by it; the record and the markdown share its file name' },
  title: { on: ['html', 'index', 'graph'], note: "the h1, the entry's title, copied from the head, and the node's title equal the record's" },
  description: { on: ['index'], note: "the entry's description, copied from the head, equals the record's" },
  kind: { on: ['html', 'index', 'graph'], note: "the head's kb:kind, the entry and the node equal the record's" },
  band: { on: ['html', 'index', 'graph'], note: "the head's kb:band, the entry and the node equal the record's" },
  group: { on: ['html', 'index', 'graph'], note: "the head's kb:group, the entry and the node equal the record's" },
  area: { on: ['html', 'index'], note: "the head's kb:area and the entry equal the record's" },
  areaChain: { on: 'record-only', note: 'built from the structure file; the page shows its labels above the title' },
  status: { on: ['index'], note: "the entry's status, copied from the head, equals the record's" },
  owner: { on: ['index'], note: "the entry's owner, copied from the head, equals the record's" },
  tags: { on: ['html', 'index'], note: "the head's kb:tags, joined by commas, and the entry equal the record's" },
  aliases: { on: ['index'], note: "the entry's aliases, copied from the head, equal the record's" },
  solves: { on: ['index'], note: "the entry's solves, copied from the head, equal the record's" },
  favourite: { on: 'record-only', note: 'a front matter flag that the page shows as the state of its Favourite button; the index does not list it' },
  route: { on: ['html', 'index', 'graph'], note: "the canonical link, the entry and the node equal the record's" },
  markdown: { on: ['index'], note: "the entry's markdown address equals the record's" },
  source: { on: ['md'], note: "source.sha256 is the hash of the page's .md sibling" },
  intro: { on: ['html', 'md'], note: 'the words above the first block are the same in the page and in the markdown' },
  blocks: {
    on: ['html', 'md'],
    note: "the blocks in the record's order with every word of each, code included; each id with its element, block and words in the page, and its words in the markdown; diagram source and the markdown of each node stay in the record and the markdown",
  },
  relations: { on: ['html', 'graph'], note: "the pages the relationships block links, in order, and each edge of graph.json as a row of both its pages' records" },
  themes: { on: ['graph'], note: 'the tours of graph.json that list the page, in order, with the part it plays' },
  tour: { on: ['graph'], note: 'the tour of graph.json the page owns, stop by stop' },
  prerequisites: { on: ['html'], note: "the pages that the `Read first` list links, in order; only the record holds the related pages" },
  links: { on: 'record-only', note: 'only the record resolves the markdown links to page ids; the link gate holds the built links themselves' },
  mentions: { on: ['graph'], note: 'the mentions of graph.json that start at the page, in order' },
  anchors: { on: ['html', 'md'], note: 'the ids of the record are the ids of the page and of the markdown, and no others' },
};

const FACTS: readonly (readonly [keyof HeadFacts, (r: PageRecord) => string])[] = [
  ['route', (r) => r.route],
  ['area', (r) => r.area],
  ['tags', (r) => r.tags.join(',')],
  ['kind', (r) => r.kind],
  ['band', (r) => r.band],
  ['group', (r) => r.group],
];

const INDEX_FIELDS: readonly (readonly [string, (r: PageRecord) => unknown])[] = [
  ['route', (r) => r.route],
  ['title', (r) => r.title],
  ['description', (r) => r.description],
  ['area', (r) => r.area],
  ['owner', (r) => r.owner],
  ['status', (r) => r.status],
  ['tags', (r) => r.tags],
  ['aliases', (r) => r.aliases],
  ['solves', (r) => r.solves],
  ['id', (r) => r.id],
  ['kind', (r) => r.kind],
  ['band', (r) => r.band],
  ['group', (r) => r.group],
  ['markdown', (r) => r.markdown],
];

const NODE_FIELDS: readonly (readonly [keyof GraphNode, (r: PageRecord) => string])[] = [
  ['kind', (r) => r.kind],
  ['band', (r) => r.band],
  ['group', (r) => r.group],
  ['title', (r) => r.title],
  ['route', (r) => r.route],
  ['record', (r) => recordAddress(r.route)],
];

export const COMPARED: Readonly<Record<Surface, readonly string[]>> = {
  html: [...FACTS.map(([key]) => key), 'title', 'intro', 'blocks', 'anchors', 'relations', 'prerequisites'],
  md: ['source', 'intro', 'blocks', 'anchors'],
  index: INDEX_FIELDS.map(([key]) => key),
  graph: ['id', ...NODE_FIELDS.map(([key]) => key).filter((key) => key !== 'record'), 'relations', 'themes', 'tour', 'mentions'],
};

export const SHOWN = 5;

const NBSP = String.fromCodePoint(0xa0);

const quote = (reading: string | undefined): string => (reading === undefined ? 'none' : `"${reading.replaceAll(NBSP, '\\u00a0')}"`);

type Reading = readonly [surface: string, said: string | undefined];

const differs = (what: string, a: Reading, b: Reading): string => `${what} — ${a[0]} ${quote(a[1])} ${b[0]} ${quote(b[1])}`;

const WINDOW = 80;
const LEAD = 24;

function windows(a: string, b: string): [string, string] {
  let at = 0;
  while (at < a.length && at < b.length && a[at] === b[at]) at += 1;
  const from = Math.max(0, at - LEAD);
  const cut = (s: string): string => `${from > 0 ? '…' : ''}${s.slice(from, from + WINDOW)}${s.length > from + WINDOW ? '…' : ''}`;
  return [cut(a), cut(b)];
}

function sequence(what: string, a: string, got: readonly string[], b: string, want: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < Math.max(got.length, want.length); i += 1) {
    const g = got[i];
    const w = want[i];
    if (g === w) continue;
    const [shownG, shownW] = windows(g ?? '', w ?? '');
    out.push(differs(`${what} ${i + 1} differs`, [a, g === undefined ? undefined : shownG], [b, w === undefined ? undefined : shownW]));
  }
  return out;
}

const listed = (ids: readonly string[]): string => ids.join(',');

const orNone = (fact: string | null): string | undefined => fact ?? undefined;

const wordsOrNone = (text: string): string => (text === '' ? 'no words' : text);

export const introWords = (content: Content): string[] => content.intro.flatMap((n) => (n.type === 'paragraph' ? [n.text] : []));

export interface Expected {
  readonly id: string;
  readonly tag: string;
  readonly block: string | null;
  readonly text: string;
}

const captionOf = (summary: Inline | null, caption: Inline | null): string => [summary, caption].flatMap((part) => (part === null ? [] : [part.text])).join(' ');

const fenceTag = (lang: string | null, caption: string): string => (lang === 'mermaid' || caption !== '' ? 'figure' : 'div');

export function expectedElements(content: Content): Expected[] {
  const out: Expected[] = [];
  const add = (id: string | null, tag: string, block: string | null, text: string): void => {
    if (id !== null) out.push({ id, tag, block, text });
  };
  const visit = (n: BodyNode, block: string | null): void => {
    const within = (nodes: readonly BodyNode[]): void => nodes.forEach((c) => visit(c, block));
    switch (n.type) {
      case 'paragraph':
        add(n.id, 'p', block, n.text);
        return;
      case 'heading':
        add(n.id, `h${n.depth}`, block, n.text);
        return;
      case 'group':
        add(n.heading.id, 'h3', block, n.heading.text);
        within(n.content);
        return;
      case 'list':
        add(n.id, n.ordered ? 'ol' : 'ul', block, '');
        for (const item of n.items) {
          add(item.id, 'li', block, item.text);
          within(item.content);
        }
        return;
      case 'table':
        add(n.id, 'table', block, '');
        for (const row of n.rows) add(row.id, 'tr', block, row.cells.map((c) => c.text).join(' | '));
        return;
      case 'figure':
        add(n.id, fenceTag(n.lang, captionOf(n.caption, null)), block, '');
        return;
      case 'sketch':
        add(n.id, n.form === 'prose' ? 'blockquote' : fenceTag(n.lang, captionOf(n.summary, n.caption)), block, '');
        within(n.content);
        return;
      case 'code':
        add(n.id, fenceTag(n.lang, ''), block, '');
        return;
      case 'quote':
        add(n.id, 'blockquote', block, '');
        within(n.content);
        return;
      case 'html':
        return;
    }
  };
  content.intro.forEach((n) => visit(n, null));
  for (const b of content.blocks) {
    add(b.id, 'section', b.id, b.heading.text);
    b.content.forEach((n) => visit(n, b.id));
  }
  return out;
}

const fenceWords = (lang: string | null, code: string | null, caption: string): string[] => [lang === 'mermaid' ? '' : (code ?? ''), caption];

function wordsIn(n: BodyNode): string[] {
  switch (n.type) {
    case 'paragraph':
    case 'heading':
      return [n.text];
    case 'group':
      return [n.heading.text, ...n.content.flatMap(wordsIn)];
    case 'list':
      return n.items.flatMap((item) => [item.text, ...item.content.flatMap(wordsIn)]);
    case 'table':
      return [...n.header, ...n.rows.flatMap((row) => row.cells)].map((cell) => cell.text);
    case 'figure':
      return fenceWords(n.lang, n.code, captionOf(n.caption, null));
    case 'sketch':
      return n.form === 'prose'
        ? [captionOf(n.summary, null), ...n.content.flatMap(wordsIn)]
        : fenceWords(n.lang, n.code, captionOf(n.summary, n.caption));
    case 'code':
      return fenceWords(n.lang, n.code, '');
    case 'quote':
      return n.content.flatMap(wordsIn);
    case 'html':
      return n.md.startsWith('<') ? [markupWords(n.md)] : [];
  }
}

export const wordsOf = (nodes: readonly BodyNode[], heading = ''): string => squeeze([heading, ...nodes.flatMap(wordsIn)].join(' '));

interface Side<T> {
  readonly surface: string;
  readonly list: readonly T[];
  readonly show: (t: T) => string;
}

function matchIds<G extends { id: string }, W extends { id: string }>(got: Side<G>, want: Side<W>, both: (g: G, w: W) => string[]): string[] {
  const out: string[] = [];
  const gotBy = new Map<string, G>();
  for (const g of got.list) {
    if (gotBy.has(g.id)) out.push(differs(`#${g.id}: the id is on a second element`, [got.surface, got.show(g)], [want.surface, 'one element']));
    else gotBy.set(g.id, g);
  }
  const wantBy = new Map(want.list.map((w) => [w.id, w]));
  let same = true;
  for (const w of want.list) {
    const g = gotBy.get(w.id);
    if (g === undefined) {
      same = false;
      out.push(differs(`#${w.id}: the ${got.surface} has no element with this id`, [got.surface, undefined], [want.surface, want.show(w)]));
    } else {
      out.push(...both(g, w));
    }
  }
  for (const [id, g] of gotBy) {
    if (wantBy.has(id)) continue;
    same = false;
    out.push(differs(`#${id}: the record has no element with this id`, [got.surface, got.show(g)], [want.surface, undefined]));
  }
  if (same) {
    const kept = [...gotBy.values()];
    const at = kept.findIndex((g, i) => g.id !== (want.list[i] as W).id);
    if (at >= 0) {
      out.push(
        differs(`the elements are in another order, first at position ${at + 1}`, [got.surface, `#${(kept[at] as G).id}`], [want.surface, `#${(want.list[at] as W).id}`]),
      );
    }
  }
  return out;
}

const words = (what: string, html: string, record: string): string[] => {
  if (html === record) return [];
  const [a, b] = windows(html, record);
  return [differs(what, ['html', a], ['record', b])];
};

const sayTags = (tags: readonly string[]): string => tags.map((tag) => `<${tag}>`).join(' ');

function elementDiffs(read: ReadElement, want: Expected): string[] {
  const out: string[] = [];
  if (!read.tags.includes(want.tag)) out.push(differs(`#${want.id}: the element differs`, ['html', sayTags(read.tags)], ['record', `<${want.tag}>`]));
  if (read.block !== want.block) out.push(differs(`#${want.id}: the block differs`, ['html', orNone(read.block)], ['record', orNone(want.block)]));
  const text = squeeze(want.text);
  if (!read.text.startsWith(text)) out.push(...words(`#${want.id}: the words differ`, read.text, text));
  return out;
}

export function pageDiffs(record: PageRecord, read: PageRecordRead, routes: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [fact, say] of FACTS) {
    const got = read.facts[fact];
    const want = say(record);
    if (got !== want) out.push(differs(`the ${fact} in the head differs`, ['html', orNone(got)], ['record', want]));
  }
  out.push(...words('the h1 differs', read.title, record.title));
  out.push(...words('the words above the first block differ', read.intro, wordsOf(record.intro)));

  const blocks = record.blocks.map((b) => b.id);
  const shownBlocks = read.blocks.map((b) => b.id);
  if (listed(shownBlocks) !== listed(blocks)) out.push(differs('the blocks differ', ['html', shownBlocks.join(', ')], ['record', blocks.join(', ')]));
  const want = expectedElements(record);
  const told = new Set<string | null>();
  const held = new Set(want.map((e) => e.id));
  const isHeading = (e: ReadElement): boolean => /^h[1-6]$/.test(e.tags[0] ?? '');
  out.push(
    ...matchIds<ReadElement, Expected>(
      { surface: 'html', list: read.elements.filter((e) => held.has(e.id) || !isHeading(e)), show: (e) => sayTags(e.tags) },
      { surface: 'record', list: want, show: (e) => `<${e.tag}>` },
      (got, wanted) => {
        const differing = elementDiffs(got, wanted);
        if (differing.length > 0) told.add(wanted.block);
        return differing;
      },
    ),
  );
  for (const block of record.blocks) {
    const shownBlock = read.blocks.find((b) => b.id === block.id);
    if (shownBlock !== undefined && !told.has(block.id)) out.push(...words(`the words of ${block.id} differ`, shownBlock.text, wordsOf(block.content, block.heading.text)));
  }

  out.push(...sequence('link of the `Read first` list', 'html', read.requires, 'record', record.prerequisites.requires.map((id) => routes.get(id) ?? id)));
  out.push(...sequence('link of the relationships block', 'html', read.related, 'record', record.relations.map((r) => r.route)));
  return out;
}

export function markdownDiffs(record: PageRecord, bytes: Buffer): string[] {
  const out: string[] = [];
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== record.source.sha256) {
    out.push(differs("the markdown is not the file the record's source.sha256 names", ['md', hash.slice(0, 12)], ['record', record.source.sha256.slice(0, 12)]));
  }
  const doc = parsePage(bytes.toString('utf8'));
  const got = deriveElements(doc.tree).flatMap((e) => (e.id === undefined ? [] : [{ id: e.id, text: e.text }]));
  out.push(
    ...matchIds<FlatElement, FlatElement>(
      { surface: 'md', list: got, show: (e) => wordsOrNone(e.text) },
      { surface: 'record', list: flatten(record), show: (e) => wordsOrNone(e.text) },
      (g, w) => {
        if (g.text === w.text) return [];
        const [a, b] = windows(g.text, w.text);
        return [differs(`#${w.id}: the words differ`, ['md', a], ['record', b])];
      },
    ),
  );
  const intro = doc.intro.flatMap((n) => (n.type === 'paragraph' ? [plainText(n)] : []));
  out.push(...sequence('intro paragraph', 'md', intro, 'record', introWords(record)));
  return out;
}

const said = (v: unknown): string | undefined => (v === undefined ? undefined : typeof v === 'string' ? v : JSON.stringify(v));

export function indexDiffs(entry: Readonly<Record<string, unknown>>, record: PageRecord): string[] {
  const out: string[] = [];
  for (const [key, say] of INDEX_FIELDS) {
    const got = said(entry[key]);
    const want = said(say(record));
    if (got !== want) out.push(differs(`${record.route}: ${key} differs`, ['index', got], ['record', want]));
  }
  if (entry['record'] !== recordAddress(record.route)) {
    out.push(differs(`${record.route}: record differs`, ['index', said(entry['record'])], ['record', recordAddress(record.route)]));
  }
  return out;
}

type Edge = PageGraph['edges'][number];

const sideOf = (edge: Edge, side: 'A' | 'B'): string =>
  JSON.stringify(side === 'A' ? [edge.noteA, edge.groupA, edge.mapsA] : [edge.noteB, edge.groupB, edge.mapsB]);

const rowSide = (row: RelationRow): string => JSON.stringify([row.note, row.group, row.maps]);

const stopKeys = (stops: readonly { readonly id: string; readonly role: { readonly md: string } }[]): string[] => stops.map((s) => `${s.id}: ${s.role.md}`);

export function graphDiffs(graph: PageGraph, records: ReadonlyMap<string, PageRecord>): string[] {
  const out: string[] = [];

  const nodes = new Set(graph.nodes.map((n) => n.id));
  for (const n of graph.nodes) {
    const r = records.get(n.id);
    if (r === undefined) {
      out.push(differs(`node ${n.id}: no page of the index has this id`, ['graph', n.route], ['record', undefined]));
      continue;
    }
    for (const [key, say] of NODE_FIELDS) {
      if (n[key] !== say(r)) out.push(differs(`node ${n.id}: ${key} differs`, ['graph', n[key]], ['record', say(r)]));
    }
  }
  for (const id of records.keys()) {
    if (!nodes.has(id)) out.push(differs(`the page ${id} has no node`, ['graph', undefined], ['record', id]));
  }

  const unmatched = new Set<RelationRow>([...records.values()].flatMap((r) => r.relations));
  for (const e of graph.edges) {
    const ends = [
      { page: e.a, verb: e.verb, to: e.b, side: 'A' as const },
      { page: e.b, verb: e.inverse, to: e.a, side: 'B' as const },
    ];
    for (const end of ends) {
      const rows = records.get(end.page)?.relations ?? [];
      const row = rows.find((r) => r.verb === end.verb && r.to === end.to && r.edge.a === e.a && r.edge.verb === e.verb && r.edge.b === e.b);
      if (row === undefined) {
        out.push(differs(`the edge ${e.a} ${e.verb} ${e.b} is not among the relations of ${end.page}`, ['graph', `${end.verb} ${end.to}`], ['record', undefined]));
        continue;
      }
      unmatched.delete(row);
      if (sideOf(e, end.side) !== rowSide(row)) {
        out.push(differs(`the edge ${e.a} ${e.verb} ${e.b}: ${end.page} words it differently`, ['graph', sideOf(e, end.side)], ['record', rowSide(row)]));
      }
    }
  }
  for (const r of records.values()) {
    for (const row of r.relations.filter((x) => unmatched.has(x))) {
      out.push(differs(`${r.id} lists a relation no edge of graph.json states`, ['graph', undefined], ['record', `${row.verb} ${row.to}`]));
    }
  }

  const tours = new Map(graph.tours.map((t) => [t.theme, stopKeys(t.stages).join('; ')]));
  for (const r of records.values()) {
    const got = tours.get(r.id) ?? '';
    const want = stopKeys(r.tour).join('; ');
    if (got !== want) out.push(differs(`${r.id}: its tour differs`, ['graph', got], ['record', want]));
    const themes = stopKeys(graph.tours.flatMap((t) => t.stages.filter((s) => s.id === r.id).map((s) => ({ id: t.theme, role: s.role })))).join('; ');
    const held = stopKeys(r.themes).join('; ');
    if (themes !== held) out.push(differs(`${r.id}: its themes differ`, ['graph', themes], ['record', held]));
  }

  const mentions = new Map<string, string[]>();
  for (const m of graph.mentions) mentions.set(m.from, [...(mentions.get(m.from) ?? []), m.to]);
  for (const r of records.values()) {
    const got = listed(mentions.get(r.id) ?? []);
    if (got !== listed(r.mentions)) out.push(differs(`${r.id}: its mentions differ`, ['graph', got], ['record', listed(r.mentions)]));
  }
  return out;
}

type Found = readonly [file: string, what: string];

function report(ctx: GateContext, found: readonly Found[]): void {
  for (const [file, what] of found.slice(0, SHOWN)) ctx.fail(file, what);
  if (found.length > SHOWN) ctx.fail((found[0] as Found)[0], `and ${found.length - SHOWN} more`);
}

type Loaded<T> = { readonly value: T } | { readonly problem: string };

function load<T>(schemas: SchemaSet, base: string, file: string): Loaded<T> {
  if (!fs.existsSync(file)) return { problem: 'is missing — build it first: make site-build' };
  let value: unknown;
  try {
    value = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return { problem: `is not valid JSON — ${(e as Error).message.replace(/\s+/g, ' ')}` };
  }
  const broken = schemas.validate(schemaUrl(base), value);
  if (broken.length === 0) return { value: value as T };
  const more = broken.length > 1 ? `, and ${broken.length - 1} more` : '';
  return { problem: `breaks ${base}: ${formatFinding(broken[0] as (typeof broken)[number])}${more}` };
}

const kbPages = (pages: readonly Record<string, unknown>[]): Record<string, unknown>[] => pages.filter((p) => typeof p['record'] === 'string');

export function parity(ctx: GateContext, dist: string): string {
  const abs = path.resolve(ctx.root, dist);
  const shown = (file: string): string => path.relative(ctx.root, file).split(path.sep).join('/');
  const indexFile = path.join(abs, 'index.json');
  if (!fs.existsSync(indexFile)) {
    ctx.failLine(`no built site at ${dist} — build it first: make site-build`);
    return '';
  }
  if (!fs.existsSync(path.join(ctx.root, DATA.model))) {
    return `[site-parity] this tree holds no knowledge base (${DATA.model} is not there): no page has a record to compare`;
  }
  const schemas = contractSchemas(ctx.root, { closed: false });
  const absent = [SCHEMA_BASES.record, SCHEMA_BASES.graph, SCHEMA_BASES.index].filter((base) => !schemas.ids.includes(schemaUrl(base)));
  for (const base of absent) ctx.fail(`${SCHEMA_DIR}/${base}.json`, 'is missing — the records, the graph and the index are held to it');
  if (absent.length > 0) return '';

  const index = load<{ pages: Record<string, unknown>[] }>(schemas, SCHEMA_BASES.index, indexFile);
  if ('problem' in index) {
    ctx.fail(shown(indexFile), index.problem);
    return '';
  }
  const pages = kbPages(index.value.pages);
  if (pages.length === 0) {
    ctx.fail(shown(indexFile), 'lists no page with a record — build it first: make site-build');
    return '';
  }

  const routes = new Map(pages.map((entry) => [entry['id'] as string, entry['route'] as string]));
  const records = new Map<string, PageRecord>();
  const listing: Found[] = [];
  let elements = 0;
  let relations = 0;
  let unread = 0;
  for (const entry of pages) {
    const route = entry['route'] as string;
    const htmlFile = path.join(abs, route.slice(1));
    const mdFile = path.join(abs, route.slice(1).replace(/\.html$/, '.md'));
    const recordFile = path.join(abs, (entry['record'] as string).slice(1));
    const loaded = load<PageRecord>(schemas, SCHEMA_BASES.record, recordFile);
    if ('problem' in loaded) {
      unread += 1;
      ctx.fail(shown(recordFile), loaded.problem);
      continue;
    }
    const record = loaded.value;
    records.set(record.id, record);
    elements += Object.keys(record.anchors).length;
    relations += record.relations.length;

    const found: Found[] = [];
    if (!fs.existsSync(htmlFile)) {
      found.push([shown(htmlFile), 'is missing — build it first: make site-build']);
    } else {
      const read = readPageRecord(fs.readFileSync(htmlFile, 'utf8'), publicRoot());
      if (read === null) found.push([shown(htmlFile), 'has no knowledge region to read — build it first: make site-build']);
      else found.push(...pageDiffs(record, read, routes).map((what): Found => [shown(htmlFile), what]));
    }
    if (!fs.existsSync(mdFile)) found.push([shown(mdFile), 'is missing — the markdown of every page of the knowledge base ships beside it']);
    else found.push(...markdownDiffs(record, fs.readFileSync(mdFile)).map((what): Found => [shown(mdFile), what]));
    report(ctx, found);
    listing.push(...indexDiffs(entry, record).map((what): Found => [shown(indexFile), what]));
  }
  report(ctx, listing);
  if (unread > 0) return '';

  const graphFile = path.join(abs, 'graph.json');
  const graph = load<PageGraph>(schemas, SCHEMA_BASES.graph, graphFile);
  if ('problem' in graph) {
    ctx.fail(shown(graphFile), graph.problem);
    return '';
  }
  report(ctx, graphDiffs(graph.value, records).map((what): Found => [shown(graphFile), what]));

  return `[site-parity] ${pages.length} pages, ${elements} elements, ${relations} relations and ${graph.value.edges.length} graph edges: the HTML, the record and the markdown say the same thing`;
}

export const spec: GateSpec = {
  name: 'site-parity',
  usage: 'usage: check-site-parity   (takes no arguments: the scan is always whole)',
  run(ctx: GateContext): string {
    return parity(ctx, DIST);
  },
};

main(spec, import.meta.url);
