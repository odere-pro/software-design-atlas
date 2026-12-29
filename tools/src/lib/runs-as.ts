/**
 * The "Runs as" line under a theme's tour stage: the names a member pattern
 * ships under, read from two places the KB already holds, and never written
 * by hand.
 *
 *   wild       the bold name of each item in the member's `wild` block
 *   products   for each capability that `implements` the member with a pinned
 *              mapping row (`maps_a`), the product names that row's provider
 *              cells lead with: a name docs/data/products.json registers for
 *              that provider's column, opening one comma- or semicolon-separated
 *              part of the cell. A registered name further into a part is a
 *              mention ("Istio-based add-on for Azure Kubernetes Service"),
 *              not the product the row maps to.
 *
 * The two lists are interleaved, the wild names first, repeats dropped (a
 * name that holds or sits inside a chosen one as whole words is a repeat:
 * "SQS" after "Amazon SQS redrive policy"), and cut at RUNS_AS_MAX, so one capability's four cloud columns never crowd out
 * the pattern's own examples. A comparison that implements the member adds
 * nothing: its pinned row is a criterion, not a contender, and the member's
 * relationships block already links it.
 *
 * Pure: it reads markdown text and parsed data, never a file. The tour
 * generator, tools/src/gen/gen-tours.ts, reads the files and renders the line
 * through tools/src/lib/render-tours.ts.
 */

import { deriveElements, parseKb, plainText, readKb, type Nodes } from './kb-attrs.js';

/** The most names one "Runs as" line holds. */
export const RUNS_AS_MAX = 5;

const reEscape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * One alternation of registered product names, longest first, or null when
 * there are none. JS alternation is leftmost-first, so the sort is what makes
 * "Amazon SQS" win over "SQS". The lookarounds keep a name from matching
 * inside a longer word ("Batch" in "Batching"); they test letters and digits
 * rather than `\b` because some names end in a character that is no word
 * character. The site's product linker matches with the same pattern.
 */
export function productPattern(names: readonly string[]): RegExp | null {
  const sorted = [...names].sort((a, b) => b.length - a.length);
  return sorted.length === 0 ? null : new RegExp(`(?<![A-Za-z0-9])(${sorted.map(reEscape).join('|')})(?![A-Za-z0-9])`, 'g');
}

/**
 * The one `##` section of a page that carries `block`, heading and meta line
 * included, or null when the page has none. Only that slice is parsed: the
 * tour generator reads a few hundred pages on every run, and parsing each
 * whole page made the freshness check several times slower. A section ends at
 * the next `##` or `#` heading outside a fence.
 */
export function blockSection(markdown: string, block: string): string | null {
  const lines = markdown.split('\n');
  const meta = `<!--meta block=${block}-->`;
  const at = lines.findIndex((l, i) => l.trim() === meta && /^##[ \t]/.test(lines[i - 1] ?? ''));
  if (at === -1) return null;
  let fence: string | null = null;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i += 1) {
    const line = lines[i] as string;
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === null && open !== undefined) fence = open;
    else if (fence !== null && line.trim().startsWith(fence)) fence = null;
    else if (fence === null && /^#{1,2}[ \t]/.test(line)) {
      end = i;
      break;
    }
  }
  return lines.slice(at - 1, end).join('\n');
}

/** The bold name of every item in a page's `wild` block, in page order; empty when the page has none. */
export function wildNames(markdown: string): string[] {
  const section = blockSection(markdown, 'wild');
  if (section === null) return [];
  const { tree } = parseKb(section);
  const at = tree.children.findIndex((n) => n.type === 'heading' && n.depth === 2 && readKb(n)?.facts?.['block'] === 'wild');
  if (at === -1) return [];
  const out: string[] = [];
  for (const node of tree.children.slice(at + 1)) {
    if (node.type === 'heading' && node.depth <= 2) break;
    if (node.type !== 'list') continue;
    for (const item of node.children) {
      const p = item.children.find((c): c is Extract<Nodes, { type: 'paragraph' }> => c.type === 'paragraph');
      const head = p?.children[0];
      if (head?.type !== 'strong') continue;
      const name = plainText(head).trim();
      if (name !== '') out.push(name);
    }
  }
  return out;
}

/**
 * The registered product names in one mapping row of a capability page, in
 * provider-column order and, inside a cell, in reading order. `columns` are
 * the registry's provider ids in the table's column order after the label
 * column; `registry` maps a provider to its registered names. A row the page
 * does not hold gives nothing.
 */
export function rowProducts(
  markdown: string,
  rowId: string,
  columns: readonly string[],
  registry: Readonly<Record<string, readonly string[]>>,
): string[] {
  const section = blockSection(markdown, 'mapping');
  if (section === null) return [];
  const row = deriveElements(parseKb(section).tree).find((e) => e.kind === 'row' && e.id === rowId && e.block === 'mapping');
  if (row === undefined) return [];
  const cells = row.text.split(' | ').slice(1);
  const out: string[] = [];
  columns.forEach((provider, i) => {
    const re = productPattern(registry[provider] ?? []);
    if (re === null) return;
    for (const part of (cells[i] ?? '').split(/[;,]/)) {
      const lead = part.trim();
      const m = [...lead.matchAll(re)][0];
      if (m !== undefined && m.index === 0) out.push(m[0]);
    }
  });
  return out;
}

const within = (outer: string, inner: string): boolean =>
  new RegExp(`(?<![A-Za-z0-9])${reEscape(inner.toLowerCase())}(?![A-Za-z0-9])`).test(outer.toLowerCase());

/** Whether two names say the same product: one holds the other as whole words, case aside. */
export function repeats(a: string, b: string): boolean {
  return within(a, b) || within(b, a);
}

/**
 * The names a stage runs as: wild and product names taken in turn, the wild
 * name first, each product once (`repeats`), at most `max`.
 */
export function runsAsNames(wild: readonly string[], products: readonly string[], max = RUNS_AS_MAX): string[] {
  const out: string[] = [];
  const add = (name: string | undefined): void => {
    if (name === undefined || out.length >= max) return;
    if (out.some((chosen) => repeats(chosen, name))) return;
    out.push(name);
  };
  for (let i = 0; i < Math.max(wild.length, products.length) && out.length < max; i += 1) {
    add(wild[i]);
    add(products[i]);
  }
  return out;
}
