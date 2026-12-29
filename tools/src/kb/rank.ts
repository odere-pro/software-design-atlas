import { readKb, type Nodes, type Paragraph, type RootContent } from '../lib/kb-attrs.js';
import { indexProse, rankItems, type Prose, type Synonyms, type TagLabels } from '../lib/search-score.js';
import { readSynonymTable, SYNONYMS_FILE } from '../lib/search-tree.js';

import { inline, inlineOf, type PageDoc } from './page.js';

export { own, queryTerms, STOP, stemVariant, termVariants, type Synonyms } from '../lib/search-score.js';

export { SYNONYMS_FILE };

export interface CatalogNode {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly band: string;
  readonly essence: string;
  readonly path: string;
  readonly favourite?: true;
  readonly aliases?: readonly string[];
  readonly tags?: readonly string[];
  readonly solves?: readonly string[];
  readonly hasExample?: true;
  readonly hasExplain?: true;
}

export type Body = Prose;

export const UNMEASURED_BLOCKS: ReadonlySet<string> = new Set(['examples', 'usecases']);

export interface ProseParts {
  readonly measured: string[];
  readonly unmeasured: string[];
}

export const indexBody = (prose: readonly string[] | ProseParts): Body =>
  Array.isArray(prose) ? indexProse(prose) : indexProse((prose as ProseParts).measured, (prose as ProseParts).unmeasured);

export interface Scored {
  readonly n: CatalogNode;
  readonly score: number;
  readonly why: string | null;
}

export interface RankInput {
  readonly nodes: readonly CatalogNode[];
  readonly q: string;
  readonly syn: Synonyms;
  readonly bodyOf?: (n: CatalogNode) => Body;
  readonly categoriesOf?: (n: CatalogNode) => readonly string[];
  readonly asksOf?: (n: CatalogNode) => readonly string[];
  readonly tagLabels?: TagLabels;
  readonly limit?: number;
}

export function rank({ nodes, q, syn, bodyOf, categoriesOf, asksOf, tagLabels = {}, limit }: RankInput): Scored[] {
  const keepAll = limit === undefined || limit === 0 || Number.isNaN(limit);
  return rankItems(nodes, {
    q,
    syn,
    ...(bodyOf === undefined ? {} : { bodyOf }),
    ...(keepAll ? {} : { limit }),
    factsOf: (n) => ({
      id: n.id,
      title: n.name,
      description: n.essence,
      aliases: n.aliases ?? [],
      tags: (n.tags ?? []).flatMap((t) => (Object.prototype.hasOwnProperty.call(tagLabels, t) ? [t, tagLabels[t] as string] : [t])),
      categories: categoriesOf?.(n) ?? [],
      solves: n.solves ?? [],
      asks: asksOf?.(n) ?? [],
    }),
  }).map((s) => ({ n: s.item, score: s.score, why: s.why }));
}

const ROW_REGIONS: ReadonlySet<string> = new Set(['relationships', 'fluency']);
const rowsOf = (doc: PageDoc, block: string, node: RootContent): boolean =>
  ROW_REGIONS.has(doc.regionOf.get(node) ?? '') || (block === 'siblings' && node.type === 'list');

export function rowNote(node: Paragraph): string {
  return inlineOf(node.children.filter((c) => c.type !== 'link')).replace(/^—\s*/, '');
}

export function proseLines(doc: PageDoc): string[] {
  const parts = proseParts(doc);
  return [...parts.measured, ...parts.unmeasured];
}

export function proseParts(doc: PageDoc): ProseParts {
  const measured: string[] = [];
  const unmeasured: string[] = [];
  let lines = measured;
  if (doc.h1 !== null) lines.push(doc.h1);
  const visit = (node: Nodes, rows: boolean): void => {
    switch (node.type) {
      case 'paragraph':
        lines.push(rows ? rowNote(node) : inline(node));
        return;
      case 'heading':
      case 'tableCell':
        lines.push(inline(node));
        return;
      case 'code':
        if (node.lang === 'mermaid') return;
        if (readKb(node)?.summary !== undefined) lines.push(readKb(node)?.summary as string);
        lines.push(...node.value.split('\n'));
        return;
      case 'html':
        return;
      default:
        if ('children' in node) for (const c of node.children as Nodes[]) visit(c, rows);
    }
  };
  for (const n of doc.intro) visit(n, false);
  for (const b of doc.blocks) {
    lines = UNMEASURED_BLOCKS.has(b.name) ? unmeasured : measured;
    lines.push(b.heading);
    for (const n of b.nodes) visit(n as RootContent, rowsOf(doc, b.name, n));
  }
  return { measured, unmeasured };
}

export async function loadSynonyms(root: string): Promise<Synonyms> {
  return readSynonymTable(root);
}
