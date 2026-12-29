/**
 * The retrieval corpus, contract `kb-rag/1`: every page of the knowledge base
 * cut into small markdown documents, one per block, per group and per `###`
 * section, each opening with YAML frontmatter that says what it is cut from
 * and what an answer built from it cites. The shape is published as
 * tools/src/contract/schema/kb-rag-1.json; this module is the one place that
 * builds it, from the `kb-record/1` records (tools/src/kb/record.ts) and from
 * nothing else.
 *
 *   ragOf         the whole set: every document, the rows of docs.jsonl and
 *                 the rag.json header, with their bytes
 *   docsOf        one page's documents: its card, its summary, then its blocks
 *                 in page order
 *   renderBody    record nodes back into markdown, links rewritten
 *   renderDoc     a document's frontmatter and body as its file's text
 *   linkResolver  where a link on a page points on the published site
 *   rewriteLinks  every link of a run of markdown, through a resolver
 *
 * SPLITTING. One pass over a block's content: a group (a `###` with a polarity
 * or requirement fact) is a document of its own, `<block>/<value>.md`; a `###`
 * heading opens a section, `<block>/<part>.md`, that takes everything up to
 * the next one; anything else joins the section open, or the block's own
 * document, `<block>.md`, written only when it holds something. The explain
 * block's example, the node `explain-example` and what follows it, is
 * `explain/example.md`. In the examples and use-cases blocks
 * (`ITEM_SPLIT_BLOCKS`) every top-level item is a document instead,
 * `<block>/<part>.md` named by its id (`examples/good-1.md`,
 * `usecases/item-3.md`), and their groups emit none of their own; anywhere
 * else a list is never split. The fluency block is left out
 * (the card's Themes section says the same), and the relationships block is
 * folded into the card, so no fact is said twice.
 *
 * THE CARD. `card.md` holds the page's intro and what the page is to the rest
 * of the knowledge base: the problems it solves, its aliases, its relations,
 * its themes, a theme's tour, what to read first and what sits beside it.
 *
 * THE SUMMARY. `summary.md` holds the page's title, its description and the
 * problems it solves, and nothing else. The card says the same and much more:
 * a page with twenty relations has a card whose embedding is mostly its
 * neighbours' names, so a question that describes the page's own problem lands
 * nearer one of its blocks, or another page, than its card. The summary is
 * the page as a whole in a few lines, for a retriever that ranks pages by
 * their best document.
 *
 * THE QUESTIONS. A page that lists `asks` in its frontmatter, the questions a
 * reader types that the page answers, gets one document per question,
 * `ask-<n>.md`: the page's title and the question, and nothing else. A
 * reader's own question lands nearer a question than a block that answers
 * it, and the placing line is left out because it pulls every question of a
 * page toward the page's description, which the summary already holds.
 *
 * LONG DOCUMENTS. A document whose body is over `MAX_TOKENS` is cut at
 * paragraph boundaries into parts of at most that size, never inside a fenced
 * code block, and the long document is replaced by its parts. Each part keeps
 * the title line and the placing line, so it reads alone, and the document's
 * facts and citations, so it cites what the whole did. A part's id is
 * `<block>/part-<n>`, or `<block>/<part>-part-<n>` when the document is a
 * section: the schema allows three id segments and no more. A paragraph or a
 * fence that is itself over the limit stays whole in a part of its own.
 *
 * LINKS. A link on a page points where the published page's link points: a
 * page to its address under PUBLIC_ROOT, a reference page to its route, any
 * other file of the repository to its GitHub address (REPO_BLOB), exactly as
 * the mirror (tools/src/site/gen-site-docs.ts) rewrites it. So a document
 * never says less than its page, and its bytes never depend on SITE_URL.
 *
 * Pure: no clock, no random number, no environment, and no file is written.
 * A page the record cannot hold, and a corpus whose documents would share an
 * id or a path, is a KbError naming it.
 */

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

/** The folder under the built site the corpus is written to. */
export const RAG_DIR = 'rag';
/** The manifest: one JSON row per document, in path order. */
export const DOCS_FILE = 'docs.jsonl';
/** The header: counts and the fingerprint of the whole set. */
export const HEADER_FILE = 'rag.json';
/** The name of a page's card under its folder. */
export const CARD_FILE = 'card.md';
/** The name of a page's summary under its folder. */
export const SUMMARY_FILE = 'summary.md';
/** The name of the document of a page's question `n`, from 1, under its folder; its id is the name without `.md`. */
export const askFile = (n: number): string => `ask-${String(n)}.md`;

/** A document's frontmatter: the keys in the order the file prints them and the schema lists them. */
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

/** One document: its facts, its file under rag/, its body and the file's whole text. */
export interface RagDoc {
  readonly meta: RagMeta;
  /** The file under rag/: the page's folder, then the document's own name. */
  readonly path: string;
  /** The markdown below the frontmatter, which `sha256` hashes. */
  readonly body: string;
  /** The file's text: frontmatter, then body. */
  readonly text: string;
}

/** One line of docs.jsonl, keys in the schema's order. */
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

/** rag.json: the counts and the fingerprint of the whole set. */
export interface RagHeader {
  readonly $schema: string;
  readonly contract: string;
  readonly pages: number;
  readonly documents: number;
  /** Pages per kind, in the content model's order, a kind with no page at 0. */
  readonly kinds: Readonly<Record<string, number>>;
  readonly fingerprint: string;
}

/** The whole corpus, with the bytes of its two index files. */
export interface RagSet {
  /** Every document, in path order. */
  readonly docs: readonly RagDoc[];
  readonly rows: readonly RagRow[];
  readonly header: RagHeader;
  readonly docsJsonl: string;
  readonly headerJson: string;
}

/** Where a link points on the published site, and the page it names, if any. */
export type LinkResolver = (href: string) => { url: string; page: string | null };

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** A page's address on the published site. */
const urlOf = (page: Page): string => `${PUBLIC_ROOT}${page.route.slice(1)}`;

/** A page's folder under rag/: its route less the leading `/` and the `.html`. */
const folderOf = (page: Page): string => page.route.slice(1, -'.html'.length);

/** A scheme (`https:`, `mailto:`) or a protocol-relative address: somebody else's. */
const FOREIGN = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/**
 * Where a link written on `page` points on the published site: an address
 * elsewhere as written; a fragment on the page's own address; a route under
 * PUBLIC_ROOT; a page of the seven kinds at its address; any other file as the
 * mirror rewrites it, a reference page's route under PUBLIC_ROOT or the file's
 * GitHub address. A fragment is kept throughout.
 */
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

/** `md` with every link outside a code span resolved; each page a link names is appended to `seen`. */
export function rewriteLinks(md: string, resolve: LinkResolver, seen: string[]): string {
  return mapLinkTargets(md, (target) => {
    const { url, page } = resolve(target);
    if (page !== null) seen.push(page);
    return url;
  });
}

/** A fence around `code`: one backtick more than the longest run inside it, and never fewer than three. */
function fence(code: string, lang: string | null): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = '`'.repeat(Math.max(3, longest + 1));
  return `${ticks}${lang ?? ''}\n${code}\n${ticks}`;
}

/** Every line after the first indented by `width` spaces; a blank line stays blank. */
const indentRest = (text: string, width: number): string =>
  text
    .split('\n')
    .map((line, i) => (i === 0 || line === '' ? line : `${' '.repeat(width)}${line}`))
    .join('\n');

/** Every line behind a `> `; a blank line is a bare `>`. */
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
        // A nested list sits right under its item's words; anything else is a paragraph of the item.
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

/** One node as markdown. */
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

/**
 * Record nodes as markdown, one blank line between them: each node as the
 * page wrote it, its links resolved, a fence long enough for what it holds. A
 * page a link or a diagram's `click` names is appended to `seen`.
 */
export function renderBody(nodes: readonly Flow[], resolve: LinkResolver, seen: string[]): string {
  return nodes.map((n) => nodeMd(n, resolve, seen)).join('\n\n');
}

/** The most estimated tokens a document's body holds before it is cut into parts. */
export const MAX_TOKENS = 800;

/** The characters one token is taken to span: the estimate behind every `tokens` and the size of a chunk. */
const CHARS_PER_TOKEN = 4;

/** The tokens of a text, by the one rule every document's `tokens` uses. */
const tokensOf = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);

/** An opening or closing code fence: three or more backticks or tildes, and the run's length. */
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * The paragraphs of `content`: runs of lines between blank lines, where a
 * blank line inside a fenced code block does not end one. A table has no blank
 * line, so it is one paragraph.
 */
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

/**
 * `content` cut into chunks whose bodies, behind a header of `overhead`
 * characters, stay within MAX_TOKENS, each chunk whole paragraphs joined by a
 * blank line. A paragraph over the limit is a chunk alone. Content that
 * fits is returned as the one chunk it is.
 */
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

/** A frontmatter value: a string by `yamlScalar`, a list inline, null and a number as themselves. */
function yamlValue(v: string | number | null | readonly string[]): string {
  if (v === null) return 'null';
  if (typeof v === 'number') return String(v);
  return typeof v === 'string' ? yamlScalar(v) : yamlInlineList(v);
}

/**
 * A document's file: its frontmatter, every key in `RagMeta` order, then its
 * body. Not `printFrontmatter`, which promises a block that reads back as it
 * was written: null and numbers do not.
 */
export function renderDoc(meta: RagMeta, body: string): string {
  const lines = Object.entries(meta).map(([key, v]) => `${key}: ${yamlValue(v as string | number | null | readonly string[])}`);
  return `---\n${lines.join('\n')}\n---\n${body}`;
}

/** A node that may carry an id, and its fingerprint when it does. */
interface Pinned {
  readonly id: string | null;
  readonly fp: string | null;
}

/** A unit of a block: the nodes one document holds, and what it is. */
interface Unit {
  readonly part: string | null;
  readonly fact: GroupFact | null;
  /** The words of the heading the unit sits under on the page, as the frontmatter gives them. */
  readonly heading: string | null;
  /** The heading the title line adds after the block's; null when the title stops at the block. */
  readonly titled: Inline | null;
  readonly element: string | null;
  /** The fragment of the unit's address. */
  readonly anchor: string;
  /** The element that opens the unit and is cited with it: a section's heading, a group's heading; none for the block's own. */
  readonly openers: readonly Pinned[];
  readonly nodes: Flow[];
}

/** The id that opens the explain block's example. */
const EXAMPLE = 'explain-example';

/**
 * The blocks whose list items are each a document: an example or a use case
 * is one situation, and a retriever should find it alone. Their groups emit no
 * document of their own, since a group there holds only its list.
 */
const ITEM_SPLIT_BLOCKS: ReadonlySet<string> = new Set(['examples', 'usecases']);

/**
 * The units of a list in an item-split block, one per item, under the group
 * heading `group` (null for a list directly under the block). The item stands
 * alone: its words as a paragraph, then what it holds. kb-attrs.ts mints an id
 * on every top-level item of these blocks (`examples-good-1`,
 * `usecases-item-3`), so each has one.
 */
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

/** A section's or an item's part: its id less the block's prefix, the whole id, or its place when it has none. */
function sectionPart(block: string, id: string | null, n: number): string {
  if (id === null) return `section-${String(n)}`;
  return id.startsWith(`${block}-`) ? id.slice(block.length + 1) : id;
}

/** The units a group of an item-split block yields: one per item of its list; anything else it holds joins `open`. */
function groupItemUnits(block: Block, group: GroupNode, open: Unit): Unit[] {
  const units: Unit[] = [];
  for (const n of group.content) {
    if (n.type === 'list') units.push(...itemUnits(block, n, group.heading));
    else open.nodes.push(n);
  }
  return units;
}

/** The unit of a group: its heading opens it and its content is the nodes. */
function groupUnit(block: Block, group: GroupNode): Unit {
  const h = group.heading;
  return { part: group.value, fact: group.fact, heading: h.text, titled: h, element: h.id, anchor: h.id ?? block.name, openers: [h], nodes: [...group.content] };
}

/** The unit a `###` heading opens, the `n`th of its block. */
function sectionUnit(block: Block, heading: HeadingNode, n: number): Unit {
  return { part: sectionPart(block.name, heading.id, n), fact: null, heading: heading.text, titled: heading, element: heading.id, anchor: heading.id ?? block.name, openers: [heading], nodes: [] };
}

/** The unit the explain block's example opens, holding the node that carries its id. */
function exampleUnit(node: Flow): Unit {
  const heading = { text: 'Example', md: 'Example' };
  return { part: 'example', fact: null, heading: heading.text, titled: heading, element: EXAMPLE, anchor: EXAMPLE, openers: [], nodes: [node] };
}

/** A block cut into its units: its own first (when it holds anything), then each group and section in page order. */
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

/** Every `<id>@<fp>` of the nodes, in document order, as the record's anchors list them. */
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

/** What every document of a page shares: the page's facts. */
type PageFacts = Pick<RagMeta, 'page' | 'title' | 'kind' | 'band' | 'group' | 'area' | 'tags' | 'status' | 'page_sha256'>;

/** The parts of a document only it has; the rest is the page's. */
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

/** One document from its own facts, its page's and its body; `seen` is every page its links named. */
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

/** The title line, the line that places the page, then the content, and one newline at the end. */
function bodyOf(title: string, lead: string, content: string): string {
  return `${[title, '', lead, ...(content === '' ? [] : ['', content])].join('\n')}\n`;
}

/** A list of pages that each play a part, as card lines: a link to each, then its part. */
const stopLines = (stops: readonly Stop[]): string[] => stops.map((s) => `- [${s.title}](${s.route})${s.role.md === '' ? '' : ` — ${s.role.md}`}`);

/** The card's sections that have something to say, as markdown before links are resolved. */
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

/** The intro as flow: a group above the first block, which no page should have, reads as its heading and its content. */
const introFlow = (intro: readonly BodyNode[]): Flow[] =>
  intro.flatMap((n): Flow[] => (n.type === 'group' ? [{ type: 'heading', id: n.heading.id, fp: n.heading.fp, depth: 3, text: n.heading.text, md: n.heading.md }, ...n.content] : [n]));

/** The kind with its first letter capitalised, to open a sentence. */
const kindTitle = (kind: string): string => `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;

/** The summary's content: the problems the page solves as a list, or nothing on a page with none. */
const summaryOf = (record: PageRecord): string => (record.solves.length === 0 ? '' : `## Solves\n\n${record.solves.map((x) => `- ${x}`).join('\n')}`);

/** What every stage of `docsOf` shares: the page, its facts, the line that places it and its link resolver. */
interface PageCtx {
  readonly page: Page;
  readonly facts: PageFacts;
  readonly lead: string;
  readonly resolve: LinkResolver;
}

/** The facts every document of a page repeats, from its record. */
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

/** A document that stands for the page rather than one of its blocks: the card or the summary. */
function pageDoc(ctx: PageCtx, record: PageRecord, file: string, name: string, content: string, seen: string[]): RagDoc {
  const own: Own = { rel: file, doc: `${ctx.page.slug}/${name}`, block: null, part: null, fact: null, heading: null, element: null, url: urlOf(ctx.page), cite: [] };
  return docOf(ctx.page, ctx.facts, own, bodyOf(`# ${record.title}`, ctx.lead, content), seen);
}

/** The page's card: its intro and what it is to the rest of the knowledge base. */
function cardDoc(corpus: Corpus, ctx: PageCtx, record: PageRecord): RagDoc {
  const seen: string[] = [];
  const parts = [renderBody(introFlow(record.intro), ctx.resolve, seen), ...cardSections(corpus, record).map((s) => rewriteLinks(s, ctx.resolve, seen))];
  return pageDoc(ctx, record, CARD_FILE, 'card', parts.filter((s) => s !== '').join('\n\n'), seen);
}

/** The page's summary: its title, its description and the problems it solves. */
function summaryDoc(ctx: PageCtx, record: PageRecord): RagDoc {
  const seen: string[] = [];
  return pageDoc(ctx, record, SUMMARY_FILE, 'summary', rewriteLinks(summaryOf(record), ctx.resolve, seen), seen);
}

/** One document per question the page lists under `asks`: its title and the question. */
function askDocs(ctx: PageCtx, record: PageRecord, asks: readonly string[]): RagDoc[] {
  return asks.map((question, i) => {
    const file = askFile(i + 1);
    const own: Own = { rel: file, doc: `${ctx.page.slug}/${file.replace(/\.md$/, '')}`, block: null, part: null, fact: null, heading: null, element: null, url: urlOf(ctx.page), cite: [] };
    return docOf(ctx.page, ctx.facts, own, `# ${record.title}\n\n${question}\n`, []);
  });
}

/** The documents of one unit of a block: the unit as one document, or as the parts a long one is cut into. */
function unitDocs(ctx: PageCtx, record: PageRecord, block: Block, unit: Unit): RagDoc[] {
  const { page, resolve } = ctx;
  const seen: string[] = [];
  const titleParts = [record.title, rewriteLinks(block.heading.md, resolve, seen), ...(unit.titled === null ? [] : [rewriteLinks(unit.titled.md, resolve, seen)])];
  const content = renderBody(unit.nodes, resolve, seen);
  const pins = [...unit.openers.flatMap((o) => (o.id === null ? [] : [`${o.id}@${o.fp as string}`])), ...pinsIn(unit.nodes)];
  const title = `# ${titleParts.join(' · ')}`;
  // The one is the newline `bodyOf` ends the body with.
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

/**
 * One page's documents: its card first, its summary, its questions, then its
 * blocks' units in page order.
 * A page the record cannot read or hold is a KbError naming it.
 */
export function docsOf(corpus: Corpus, page: Page): RagDoc[] {
  const record = recordOf(corpus, page.slug);
  const areas = page.areaChain.map((a) => a.label);
  const ctx: PageCtx = { page, facts: factsOf(page, record, areas), lead: `> ${kindTitle(page.kind)} · ${areas.join(' › ')} · ${record.description}`, resolve: linkResolver(corpus, page) };
  const blocks = record.blocks.filter((b) => b.name !== 'fluency' && b.name !== 'relationships');
  return [cardDoc(corpus, ctx, record), summaryDoc(ctx, record), ...askDocs(ctx, record, corpus.meta(page.slug).asks), ...blocks.flatMap((block) => unitsOf(block).flatMap((unit) => unitDocs(ctx, record, block, unit)))];
}

/**
 * The whole corpus: every page of the listing cut into documents, sorted by
 * path, with the manifest's rows and the header. Two documents with one id or
 * one path are a KbError naming it: a sync keys its store on both.
 */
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
  // Paths are unique by now, so two never compare equal; code-unit order, as `sort` gives with no locale.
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
