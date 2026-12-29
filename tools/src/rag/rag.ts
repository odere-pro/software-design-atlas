import { createHash } from 'node:crypto';
import path from 'node:path';

import { CONTRACTS, SCHEMA_BASES, schemaUrl } from '../contract/contract.js';
import { KbError, type Corpus, type Page } from '../kb/corpus.js';
import { recordOf, type PageRecord, type Stop } from '../kb/record.js';
import { yamlInlineList, yamlScalar } from '../lib/frontmatter.js';
import type { GroupFact } from '../lib/kb-attrs.js';
import { clicksIn, serialize, type Block, type BodyNode, type Flow, type GroupNode, type HeadingNode, type Inline, type ListNode, type TableNode } from '../lib/kb-record.js';
import { mapLinkTargets, splitTarget } from '../lib/links.js';
import { rewriteTarget } from '../site/gen-site-docs.js';
import { PUBLIC_ROOT } from '../site/site-output.js';

export const RAG_DIR = 'rag';
export const DOCS_FILE = 'docs.jsonl';
export const HEADER_FILE = 'rag.json';
export const CARD_FILE = 'card.md';
export const SUMMARY_FILE = 'summary.md';
export const askFile = (n: number): string => `ask-${String(n)}.md`;

export interface RagMeta {
  readonly doc: string;
  readonly page: string;
  readonly title: string;
  readonly kind: string;
  readonly band: string;
  readonly group: string;
  readonly area: readonly string[];
  readonly block: string | null;
  readonly part: string | null;
  readonly fact: GroupFact | null;
  readonly heading: string | null;
  readonly element: string | null;
  readonly tags: readonly string[];
  readonly status: string;
  readonly url: string;
  readonly cite: readonly string[];
  readonly links: readonly string[];
  readonly tokens: number;
  readonly sha256: string;
  readonly page_sha256: string;
}

export interface RagDoc {
  readonly meta: RagMeta;
  readonly path: string;
  readonly body: string;
  readonly text: string;
}

export interface RagRow {
  readonly doc: string;
  readonly path: string;
  readonly page: string;
  readonly title: string;
  readonly kind: string;
  readonly band: string;
  readonly group: string;
  readonly block: string | null;
  readonly part: string | null;
  readonly fact: GroupFact | null;
  readonly element: string | null;
  readonly tags: readonly string[];
  readonly tokens: number;
  readonly sha256: string;
  readonly page_sha256: string;
}

export interface RagHeader {
  readonly $schema: string;
  readonly contract: string;
  readonly pages: number;
  readonly documents: number;
  readonly kinds: Readonly<Record<string, number>>;
  readonly fingerprint: string;
}

export interface RagSet {
  readonly docs: readonly RagDoc[];
  readonly rows: readonly RagRow[];
  readonly header: RagHeader;
  readonly docsJsonl: string;
  readonly headerJson: string;
}

export type LinkResolver = (href: string) => { url: string; page: string | null };

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

const urlOf = (page: Page): string => `${PUBLIC_ROOT}${page.route.slice(1)}`;

const folderOf = (page: Page): string => page.route.slice(1, -'.html'.length);

const FOREIGN = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

export function linkResolver(corpus: Corpus, page: Page): LinkResolver {
  const self = urlOf(page);
  const dir = path.posix.dirname(page.source);
  const others = corpus.cached('rag:other-routes', () => new Map(corpus.otherRows.map((r) => [r.source, r.route])));
  return (href) => {
    if (FOREIGN.test(href)) return { url: href, page: null };
    if (href.startsWith('#')) return { url: `${self}${href}`, page: page.slug };
    if (href.startsWith('/')) return { url: `${PUBLIC_ROOT}${href.slice(1)}`, page: corpus.byRoute(splitTarget(href).path)?.slug ?? null };
    const target = corpus.linkTarget(page.source, href);
    if (target !== undefined) {
      const hash = href.indexOf('#');
      return { url: `${urlOf(target)}${hash < 0 ? '' : href.slice(hash)}`, page: target.slug };
    }
    const kept = rewriteTarget(href, dir, others);
    return { url: kept.startsWith('/') ? `${PUBLIC_ROOT}${kept.slice(1)}` : kept, page: null };
  };
}

export function rewriteLinks(md: string, resolve: LinkResolver, seen: string[]): string {
  return mapLinkTargets(md, (target) => {
    const { url, page } = resolve(target);
    if (page !== null) seen.push(page);
    return url;
  });
}

function fence(code: string, lang: string | null): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = '`'.repeat(Math.max(3, longest + 1));
  return `${ticks}${lang ?? ''}\n${code}\n${ticks}`;
}

const indentRest = (text: string, width: number): string =>
  text
    .split('\n')
    .map((line, i) => (i === 0 || line === '' ? line : `${' '.repeat(width)}${line}`))
    .join('\n');

const quoted = (text: string): string =>
  text
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');

const DELIMITER: Readonly<Record<string, string>> = { left: ':--', right: '--:', center: ':-:' };

function listMd(l: ListNode, resolve: LinkResolver, seen: string[]): string {
  return l.items
    .map((item, i) => {
      const marker = l.ordered ? `${String((l.start ?? 1) + i)}. ` : '- ';
      const task = item.checked === null ? '' : item.checked ? '[x] ' : '[ ] ';
      let text = rewriteLinks(item.md, resolve, seen);
      for (const node of item.content) {
        const md = nodeMd(node, resolve, seen);
        text = text === '' ? md : `${text}${node.type === 'list' ? '\n' : '\n\n'}${md}`;
      }
      return `${marker}${task}${indentRest(text, marker.length)}`;
    })
    .join('\n');
}

function tableMd(t: TableNode, resolve: LinkResolver, seen: string[]): string {
  const row = (cells: readonly Inline[]): string => `| ${cells.map((c) => rewriteLinks(c.md, resolve, seen)).join(' | ')} |`;
  const delimiter = `| ${t.align.map((a) => (a === null ? '---' : (DELIMITER[a] as string))).join(' | ')} |`;
  return [row(t.header), delimiter, ...t.rows.map((r) => row(r.cells))].join('\n');
}

function nodeMd(node: Flow, resolve: LinkResolver, seen: string[]): string {
  const inline = (i: Inline): string => rewriteLinks(i.md, resolve, seen);
  switch (node.type) {
    case 'paragraph':
      return inline(node);
    case 'heading':
      return `${'#'.repeat(node.depth)} ${inline(node)}`;
    case 'list':
      return listMd(node, resolve, seen);
    case 'table':
      return tableMd(node, resolve, seen);
    case 'figure':
      if (node.lang === 'mermaid') {
        for (const click of clicksIn(node.code)) {
          const { page } = resolve(click.href);
          if (page !== null) seen.push(page);
        }
      }
      return [...(node.caption === null ? [] : [inline(node.caption)]), fence(node.code, node.lang)].join('\n\n');
    case 'sketch': {
      const lead = [node.summary, node.caption].flatMap((i) => (i === null ? [] : [inline(i)]));
      if (node.form === 'code') return [...lead, fence(node.code as string, node.lang)].join('\n\n');
      return quoted([...lead, renderBody(node.content, resolve, seen)].filter((s) => s !== '').join('\n\n'));
    }
    case 'code':
      return fence(node.code, node.lang);
    case 'quote':
      return quoted(renderBody(node.content, resolve, seen));
    case 'html':
      return node.md;
  }
}

export function renderBody(nodes: readonly Flow[], resolve: LinkResolver, seen: string[]): string {
  return nodes.map((n) => nodeMd(n, resolve, seen)).join('\n\n');
}

export const MAX_TOKENS = 800;

const CHARS_PER_TOKEN = 4;

const tokensOf = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);

const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/;

export function paragraphsOf(content: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  let open: string | null = null;
  const flush = (): void => {
    if (current.length > 0) out.push(current.join('\n'));
    current = [];
  };
  for (const line of content.split('\n')) {
    const m = FENCE_LINE.exec(line);
    if (open === null && m !== null) open = m[1] as string;
    else if (open !== null && m !== null && (m[1] as string)[0] === open[0] && (m[1] as string).length >= open.length) open = null;
    if (line === '' && open === null) flush();
    else current.push(line);
  }
  flush();
  return out;
}

export function chunksOf(content: string, overhead: number): string[] {
  const room = MAX_TOKENS * CHARS_PER_TOKEN - overhead;
  if (content.length <= room) return [content];
  const chunks: string[] = [];
  let current = '';
  for (const p of paragraphsOf(content)) {
    if (current !== '' && current.length + 2 + p.length > room) {
      chunks.push(current);
      current = p;
    } else {
      current = current === '' ? p : `${current}\n\n${p}`;
    }
  }
  return [...chunks, current];
}

function yamlValue(v: string | number | null | readonly string[]): string {
  if (v === null) return 'null';
  if (typeof v === 'number') return String(v);
  return typeof v === 'string' ? yamlScalar(v) : yamlInlineList(v);
}

export function renderDoc(meta: RagMeta, body: string): string {
  const lines = Object.entries(meta).map(([key, v]) => `${key}: ${yamlValue(v as string | number | null | readonly string[])}`);
  return `---\n${lines.join('\n')}\n---\n${body}`;
}

interface Pinned {
  readonly id: string | null;
  readonly fp: string | null;
}

interface Unit {
  readonly part: string | null;
  readonly fact: GroupFact | null;
  readonly heading: string | null;
  readonly titled: Inline | null;
  readonly element: string | null;
  readonly anchor: string;
  readonly openers: readonly Pinned[];
  readonly nodes: Flow[];
}

const EXAMPLE = 'explain-example';

const ITEM_SPLIT_BLOCKS: ReadonlySet<string> = new Set(['examples', 'usecases']);

function itemUnits(block: Block, list: ListNode, group: Inline | null): Unit[] {
  return list.items.map((item, i): Unit => {
    const id = item.id as string;
    return {
      part: sectionPart(block.name, id, i + 1),
      fact: null,
      heading: group === null ? null : group.text,
      titled: group,
      element: id,
      anchor: id,
      openers: [item],
      nodes: [{ type: 'paragraph', id: null, fp: null, text: item.text, md: item.md }, ...item.content],
    };
  });
}

function sectionPart(block: string, id: string | null, n: number): string {
  if (id === null) return `section-${String(n)}`;
  return id.startsWith(`${block}-`) ? id.slice(block.length + 1) : id;
}

function groupItemUnits(block: Block, group: GroupNode, open: Unit): Unit[] {
  const units: Unit[] = [];
  for (const n of group.content) {
    if (n.type === 'list') units.push(...itemUnits(block, n, group.heading));
    else open.nodes.push(n);
  }
  return units;
}

function groupUnit(block: Block, group: GroupNode): Unit {
  const h = group.heading;
  return { part: group.value, fact: group.fact, heading: h.text, titled: h, element: h.id, anchor: h.id ?? block.name, openers: [h], nodes: [...group.content] };
}

function sectionUnit(block: Block, heading: HeadingNode, n: number): Unit {
  return { part: sectionPart(block.name, heading.id, n), fact: null, heading: heading.text, titled: heading, element: heading.id, anchor: heading.id ?? block.name, openers: [heading], nodes: [] };
}

function exampleUnit(node: Flow): Unit {
  const heading = { text: 'Example', md: 'Example' };
  return { part: 'example', fact: null, heading: heading.text, titled: heading, element: EXAMPLE, anchor: EXAMPLE, openers: [], nodes: [node] };
}

function unitsOf(block: Block): Unit[] {
  const own: Unit = { part: null, fact: null, heading: block.heading.text, titled: null, element: null, anchor: block.name, openers: [], nodes: [] };
  const units: Unit[] = [own];
  const byItem = ITEM_SPLIT_BLOCKS.has(block.name);
  let current = own;
  let sections = 0;
  for (const node of block.content) {
    if (byItem && node.type === 'group') {
      units.push(...groupItemUnits(block, node, current));
    } else if (byItem && node.type === 'list') {
      units.push(...itemUnits(block, node, null));
    } else if (node.type === 'group') {
      units.push(groupUnit(block, node));
    } else if (node.type === 'heading' && node.depth === 3) {
      sections += 1;
      current = sectionUnit(block, node, sections);
      units.push(current);
    } else if (node.type !== 'html' && node.id === EXAMPLE) {
      current = exampleUnit(node);
      units.push(current);
    } else {
      current.nodes.push(node);
    }
  }
  return units.filter((u) => u !== own || own.nodes.length > 0);
}

function pinsIn(nodes: readonly Flow[], out: string[] = []): string[] {
  const add = (n: Pinned): void => {
    if (n.id !== null) out.push(`${n.id}@${n.fp as string}`);
  };
  for (const n of nodes) {
    if (n.type === 'html') continue;
    add(n);
    if (n.type === 'list') {
      for (const item of n.items) {
        add(item);
        pinsIn(item.content, out);
      }
    } else if (n.type === 'table') {
      for (const r of n.rows) add(r);
    } else if (n.type === 'sketch' || n.type === 'quote') {
      pinsIn(n.content, out);
    }
  }
  return out;
}

type PageFacts = Pick<RagMeta, 'page' | 'title' | 'kind' | 'band' | 'group' | 'area' | 'tags' | 'status' | 'page_sha256'>;

interface Own {
  readonly rel: string;
  readonly doc: string;
  readonly block: string | null;
  readonly part: string | null;
  readonly fact: GroupFact | null;
  readonly heading: string | null;
  readonly element: string | null;
  readonly url: string;
  readonly cite: readonly string[];
}

function docOf(page: Page, facts: PageFacts, own: Own, body: string, seen: readonly string[]): RagDoc {
  const meta: RagMeta = {
    doc: own.doc,
    page: facts.page,
    title: facts.title,
    kind: facts.kind,
    band: facts.band,
    group: facts.group,
    area: facts.area,
    block: own.block,
    part: own.part,
    fact: own.fact,
    heading: own.heading,
    element: own.element,
    tags: facts.tags,
    status: facts.status,
    url: own.url,
    cite: own.cite,
    links: [...new Set(seen)].filter((id) => id !== page.slug),
    tokens: tokensOf(body),
    sha256: sha256(body),
    page_sha256: facts.page_sha256,
  };
  return { meta, path: `${folderOf(page)}/${own.rel}`, body, text: renderDoc(meta, body) };
}

function bodyOf(title: string, lead: string, content: string): string {
  return `${[title, '', lead, ...(content === '' ? [] : ['', content])].join('\n')}\n`;
}

const stopLines = (stops: readonly Stop[]): string[] => stops.map((s) => `- [${s.title}](${s.route})${s.role.md === '' ? '' : ` — ${s.role.md}`}`);

function cardSections(corpus: Corpus, record: PageRecord): string[] {
  const linked = (ids: readonly string[]): string[] =>
    ids.map((id) => {
      const target = corpus.need(id);
      return `- [${corpus.meta(id).title}](${target.route})`;
    });
  const sections: [string, string[]][] = [
    ['Solves', record.solves.map((s) => `- ${s}`)],
    ['Aliases', record.aliases.map((a) => `- ${a}`)],
    ['Relations', record.relations.map((r) => `- ${r.label} → [${r.title}](${r.route}) — ${r.note.md}`)],
    ['Themes', stopLines(record.themes)],
    ['Tour', stopLines(record.tour)],
    ['Read first', linked(record.prerequisites.requires)],
    ['Related', linked(record.prerequisites.related)],
  ];
  return sections.filter(([, lines]) => lines.length > 0).map(([name, lines]) => `## ${name}\n\n${lines.join('\n')}`);
}

const introFlow = (intro: readonly BodyNode[]): Flow[] =>
  intro.flatMap((n): Flow[] => (n.type === 'group' ? [{ type: 'heading', id: n.heading.id, fp: n.heading.fp, depth: 3, text: n.heading.text, md: n.heading.md }, ...n.content] : [n]));

const kindTitle = (kind: string): string => `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;

const summaryOf = (record: PageRecord): string => (record.solves.length === 0 ? '' : `## Solves\n\n${record.solves.map((x) => `- ${x}`).join('\n')}`);

interface PageCtx {
  readonly page: Page;
  readonly facts: PageFacts;
  readonly lead: string;
  readonly resolve: LinkResolver;
}

function factsOf(page: Page, record: PageRecord, areas: readonly string[]): PageFacts {
  return {
    page: page.slug,
    title: record.title,
    kind: page.kind,
    band: page.band,
    group: page.group,
    area: areas,
    tags: record.tags,
    status: record.status,
    page_sha256: record.source.sha256,
  };
}

function pageDoc(ctx: PageCtx, record: PageRecord, file: string, name: string, content: string, seen: string[]): RagDoc {
  const own: Own = { rel: file, doc: `${ctx.page.slug}/${name}`, block: null, part: null, fact: null, heading: null, element: null, url: urlOf(ctx.page), cite: [] };
  return docOf(ctx.page, ctx.facts, own, bodyOf(`# ${record.title}`, ctx.lead, content), seen);
}

function cardDoc(corpus: Corpus, ctx: PageCtx, record: PageRecord): RagDoc {
  const seen: string[] = [];
  const parts = [renderBody(introFlow(record.intro), ctx.resolve, seen), ...cardSections(corpus, record).map((s) => rewriteLinks(s, ctx.resolve, seen))];
  return pageDoc(ctx, record, CARD_FILE, 'card', parts.filter((s) => s !== '').join('\n\n'), seen);
}

function summaryDoc(ctx: PageCtx, record: PageRecord): RagDoc {
  const seen: string[] = [];
  return pageDoc(ctx, record, SUMMARY_FILE, 'summary', rewriteLinks(summaryOf(record), ctx.resolve, seen), seen);
}

function askDocs(ctx: PageCtx, record: PageRecord, asks: readonly string[]): RagDoc[] {
  return asks.map((question, i) => {
    const file = askFile(i + 1);
    const own: Own = { rel: file, doc: `${ctx.page.slug}/${file.replace(/\.md$/, '')}`, block: null, part: null, fact: null, heading: null, element: null, url: urlOf(ctx.page), cite: [] };
    return docOf(ctx.page, ctx.facts, own, `# ${record.title}\n\n${question}\n`, []);
  });
}

function unitDocs(ctx: PageCtx, record: PageRecord, block: Block, unit: Unit): RagDoc[] {
  const { page, resolve } = ctx;
  const seen: string[] = [];
  const titleParts = [record.title, rewriteLinks(block.heading.md, resolve, seen), ...(unit.titled === null ? [] : [rewriteLinks(unit.titled.md, resolve, seen)])];
  const content = renderBody(unit.nodes, resolve, seen);
  const pins = [...unit.openers.flatMap((o) => (o.id === null ? [] : [`${o.id}@${o.fp as string}`])), ...pinsIn(unit.nodes)];
  const title = `# ${titleParts.join(' · ')}`;
  const chunks = chunksOf(content, `${title}\n\n${ctx.lead}\n\n`.length + 1);
  return chunks.map((chunk, i) => {
    const cut = chunks.length > 1 ? `part-${String(i + 1)}` : null;
    const part = cut === null ? unit.part : unit.part === null ? cut : `${unit.part}-${cut}`;
    const tail = part === null ? '' : `/${part}`;
    const own: Own = {
      rel: `${block.name}${tail}.md`,
      doc: `${page.slug}/${block.name}${tail}`,
      block: block.name,
      part,
      fact: unit.fact,
      heading: unit.heading,
      element: unit.element,
      url: `${urlOf(page)}#${unit.anchor}`,
      cite: [`${page.slug}#${block.name}`, ...pins.map((p) => `${page.slug}#${p}`)],
    };
    return docOf(page, ctx.facts, own, bodyOf(title, ctx.lead, chunk), seen);
  });
}

export function docsOf(corpus: Corpus, page: Page): RagDoc[] {
  const record = recordOf(corpus, page.slug);
  const areas = page.areaChain.map((a) => a.label);
  const ctx: PageCtx = { page, facts: factsOf(page, record, areas), lead: `> ${kindTitle(page.kind)} · ${areas.join(' › ')} · ${record.description}`, resolve: linkResolver(corpus, page) };
  const blocks = record.blocks.filter((b) => b.name !== 'fluency' && b.name !== 'relationships');
  return [cardDoc(corpus, ctx, record), summaryDoc(ctx, record), ...askDocs(ctx, record, corpus.meta(page.slug).asks), ...blocks.flatMap((block) => unitsOf(block).flatMap((unit) => unitDocs(ctx, record, block, unit)))];
}

export function ragOf(corpus: Corpus): RagSet {
  const pages = corpus.listing;
  const ids = new Set<string>();
  const paths = new Set<string>();
  const all = pages.flatMap((page) => docsOf(corpus, page));
  for (const d of all) {
    if (paths.has(d.path)) throw new KbError(`${d.meta.page}: two documents have the path ${RAG_DIR}/${d.path}`);
    if (ids.has(d.meta.doc)) throw new KbError(`${d.meta.page}: two documents have the id ${d.meta.doc}`);
    ids.add(d.meta.doc);
    paths.add(d.path);
  }
  const docs = [...all].sort((a, b) => (a.path < b.path ? -1 : 1));
  const rows: RagRow[] = docs.map(({ meta: m, path: p }) => ({
    doc: m.doc,
    path: p,
    page: m.page,
    title: m.title,
    kind: m.kind,
    band: m.band,
    group: m.group,
    block: m.block,
    part: m.part,
    fact: m.fact,
    element: m.element,
    tags: m.tags,
    tokens: m.tokens,
    sha256: m.sha256,
    page_sha256: m.page_sha256,
  }));
  const header: RagHeader = {
    $schema: schemaUrl(SCHEMA_BASES.rag),
    contract: CONTRACTS.rag,
    pages: pages.length,
    documents: docs.length,
    kinds: Object.fromEntries(corpus.model.kinds.map((k) => [k.id, pages.filter((p) => p.kind === k.id).length])),
    fingerprint: sha256(rows.map((r) => r.sha256).join('\n')),
  };
  return { docs, rows, header, docsJsonl: rows.map((r) => `${JSON.stringify(r)}\n`).join(''), headerJson: serialize(header) };
}
