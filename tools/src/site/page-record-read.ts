import { parse, parseFragment } from 'parse5';

import { attrValue, metaContent, parseAttrs, REGION, tags } from '../lib/built-page.js';

interface Attr {
  readonly name: string;
  readonly value: string;
}

interface El {
  readonly nodeName: string;
  readonly tagName: string;
  readonly namespaceURI: string;
  readonly attrs: readonly Attr[];
  readonly childNodes: readonly Node[];
}

interface Text {
  readonly nodeName: '#text';
  readonly value: string;
}

type Node = El | Text | { readonly nodeName: '#comment' | '#documentType' };

export interface HeadFacts {
  readonly route: string | null;
  readonly area: string | null;
  readonly tags: string | null;
  readonly kind: string | null;
  readonly band: string | null;
  readonly group: string | null;
}

export interface ReadElement {
  readonly id: string;
  readonly tags: readonly string[];
  readonly block: string | null;
  readonly text: string;
}

export interface ReadBlock {
  readonly id: string;
  readonly text: string;
}

export interface PageRecordRead {
  readonly facts: HeadFacts;
  readonly title: string;
  readonly intro: string;
  readonly blocks: readonly ReadBlock[];
  readonly elements: readonly ReadElement[];
  readonly related: readonly string[];
  readonly requires: readonly string[];
}

const SVG_NS = 'http://www.w3.org/2000/svg';

const RELATIONSHIPS = 'relationships';

const GENERATED_ID = /^ui-/;

const NO_WORDS: ReadonlySet<string> = new Set(['script', 'style', 'template', 'noscript', 'button', 'caption', 'summary']);

const HIDDEN_CLASS = 'ui-visually-hidden';

const LABEL_PART = 'language';

const INLINE: ReadonlySet<string> = new Set(['a', 'b', 'code', 'del', 'em', 'i', 'kbd', 's', 'span', 'strong', 'sub', 'sup']);

const isEl = (node: Node): node is El => 'tagName' in node;

const isText = (node: Node): node is Text => node.nodeName === '#text';

const childEls = (el: El): El[] => el.childNodes.filter(isEl);

const attr = (el: El, name: string): string | undefined => el.attrs.find((a) => a.name === name)?.value;

export const squeeze = (words: string): string => words.replace(/[ \t\n\r\f]+/g, ' ').replace(/^ | $/g, '');

const isSilent = (el: El): boolean =>
  el.namespaceURI === SVG_NS || NO_WORDS.has(el.tagName) || attr(el, 'class') === HIDDEN_CLASS || attr(el, 'data-part') === LABEL_PART;

function rawText(node: Node): string {
  if (isText(node)) return node.value;
  if (!isEl(node) || isSilent(node)) return '';
  const words = node.childNodes.map(rawText).join('');
  return INLINE.has(node.tagName) ? words : ` ${words} `;
}

const shown = (nodes: readonly Node[]): string => squeeze(nodes.map(rawText).join(''));

export const markupWords = (html: string): string => shown(parseFragment(html).childNodes as unknown as Node[]);

function find(nodes: readonly Node[], wanted: (el: El) => boolean): El | null {
  for (const node of nodes) {
    if (!isEl(node)) continue;
    if (wanted(node)) return node;
    const inside = find(node.childNodes, wanted);
    if (inside !== null) return inside;
  }
  return null;
}

function every(nodes: readonly Node[], name: string): El[] {
  return nodes.filter(isEl).flatMap((el) => (el.tagName === name ? [el] : every(el.childNodes, name)));
}

function linksIn(nodes: readonly Node[]): string[] {
  return nodes.filter(isEl).flatMap((el) => {
    const href = el.tagName === 'a' ? attr(el, 'href') : undefined;
    return href === undefined ? linksIn(el.childNodes) : [href];
  });
}

const rowText = (row: El): string => childEls(row).map((cell) => shown([cell])).join(' | ');

const isMarker = (el: El): boolean => el.tagName === 'span' && el.childNodes.length === 0;

const isSectionMenu = (el: El): boolean => el.tagName === 'details' && find(el.childNodes, (inside) => inside.tagName === 'nav') !== null;

function elementAt(el: El, id: string, path: readonly El[], next: El | undefined, block: string | null): ReadElement {
  if (!isMarker(el)) return { id, tags: [el.tagName], block, text: shown([el]) };
  const parent = path.at(-1) as El;
  if (next !== undefined && !INLINE.has(parent.tagName) && !INLINE.has(next.tagName)) {
    return { id, tags: [next.tagName, ...childEls(next).map((child) => child.tagName)], block, text: shown([next]) };
  }
  const row = path.findLast((outer) => outer.tagName === 'tr');
  return { id, tags: path.map((outer) => outer.tagName), block, text: row === undefined ? shown([parent]) : rowText(row) };
}

const followedBy = (parent: El, el: El): El | undefined => {
  const at = parent.childNodes.indexOf(el);
  const next = parent.childNodes.slice(at + 1).find((node) => isEl(node) || (isText(node) && squeeze(node.value) !== ''));
  return next !== undefined && isEl(next) ? next : undefined;
};

function elementsOf(region: El): ReadElement[] {
  const out: ReadElement[] = [];
  const visit = (el: El, path: readonly El[], block: string | null): void => {
    for (const child of childEls(el)) {
      if (child.namespaceURI === SVG_NS) continue;
      const id = attr(child, 'id');
      const own = child.tagName === 'section' && path.length === 0 ? (id ?? null) : block;
      if (id !== undefined && !GENERATED_ID.test(id)) out.push(elementAt(child, id, [...path, el], followedBy(el, child), own));
      visit(child, [...path, el], own);
    }
  };
  visit(region, [], null);
  return out;
}

function canonicalOf(html: string): string | null {
  for (const tag of tags(html)) {
    if (tag.closing || tag.name !== 'link') continue;
    const attrs = parseAttrs(tag.source);
    if (attrValue(attrs, 'rel') === 'canonical') return attrValue(attrs, 'href') ?? null;
  }
  return null;
}

const factsOf = (html: string, root: URL): HeadFacts => {
  const canonical = canonicalOf(html);
  const said = (name: string): string | null => metaContent(html, name);
  return {
    route: canonical?.startsWith(root.href) === true ? `/${canonical.slice(root.href.length)}` : canonical,
    area: said('kb:area'),
    tags: said('kb:tags'),
    kind: said('kb:kind'),
    band: said('kb:band'),
    group: said('kb:group'),
  };
};

export function readPageRecord(html: string, root: URL): PageRecordRead | null {
  const page = (parse(html) as unknown as { childNodes: Node[] }).childNodes;
  const main = find(page, (el) => el.tagName === 'main');
  const title = main === null ? null : find(main.childNodes, (el) => el.tagName === 'h1');
  const region = main === null ? null : find(main.childNodes, (el) => attr(el, REGION) !== undefined);
  if (main === null || title === null || region === null) return null;

  const layout = find([main], (el) => el.childNodes.includes(region)) as El;
  const opening = layout.childNodes.slice(0, layout.childNodes.indexOf(region)).filter(isEl).filter((el) => !isSectionMenu(el));
  const lead = opening.slice(opening.indexOf(title) + 1).find((el, i) => i === 0 && el.tagName === 'p');
  const isBlock = (node: Node): node is El => isEl(node) && node.tagName === 'section' && attr(node, 'id') !== undefined;
  const sections = region.childNodes.filter(isBlock);
  const first = region.childNodes.findIndex(isBlock);
  const above = first < 0 ? region.childNodes : region.childNodes.slice(0, first);
  const route = (href: string): string => (href.startsWith(root.pathname) ? `/${href.slice(root.pathname.length)}` : href);

  return {
    facts: factsOf(html, root),
    title: shown([title]),
    intro: shown([...(lead === undefined ? [] : [lead]), ...above]),
    blocks: sections.map((el) => ({ id: attr(el, 'id') as string, text: shown([el]) })),
    elements: elementsOf(region),
    related: linksIn(sections.filter((el) => attr(el, 'id') === RELATIONSHIPS)).map(route),
    requires: every(opening, 'li').flatMap((li) => linksIn([li]).slice(0, 1)).map(route),
  };
}
