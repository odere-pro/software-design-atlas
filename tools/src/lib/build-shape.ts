/**
 * The shape of a design page's build block (KB-019 of
 * docs/reference/page-rules.md), held in one place for the readers that judge
 * it: the kb-shape gate and `kb.mjs validate`. Pure: it reads mdast nodes and
 * returns problems; it reads no file and knows no allowlist.
 *
 * The block is optional on a design, which the content model decides. Where a
 * page carries it, it holds three groups in this order and nothing else:
 *
 *   stack    `polarity=stack`, 3 to 10 items: each component as the board
 *            names it, the service it runs on and an open alternative
 *   cost     `polarity=cost`, 2 to 5 items: the monthly total first, then its
 *            drivers
 *   upkeep   `polarity=upkeep`, 3 to 5 items: who builds it, who runs it, what
 *            they watch and what pages them
 *
 * Each group is one bulleted list of `- **Lead** — note` items, each at most 60
 * words with the lead counted and nothing nested under it, and the block runs
 * at most 300 words. The first cost item dates its prices (`as of yyyy-mm`) in
 * its note, or is the in-process form whose lead is `Nothing to run`, for a
 * design that runs inside its caller and has no servers to price.
 */

import type { List, ListItem } from 'mdast';

import { leadItemProblems, type ShapeProblem } from './examples-shape.js';
import { wordCount } from './explain-shape.js';
import { plainText, readKb, type Nodes } from './kb-attrs.js';

/** The groups, in the order the block holds them, each with its item bounds. */
export const BUILD_GROUPS = [
  { polarity: 'stack', min: 3, max: 10 },
  { polarity: 'cost', min: 2, max: 5 },
  { polarity: 'upkeep', min: 3, max: 5 },
] as const;
/** An item's word bound, its lead counted. */
export const BUILD_ITEM_WORDS_MAX = 60;
/** The whole block's word bound, every item counted. */
export const BUILD_WORDS_MAX = 300;
/** The lead of the first cost item of a design with no servers to price. */
export const NOTHING_TO_RUN = 'Nothing to run';
/** The date the first cost item's prices carry. */
const AS_OF = /\bas of \d{4}-(0[1-9]|1[0-2])\b/;

/** The spaced dash between an item's lead and its note. */
const DASH = ' — ';

const lineOf = (n: Nodes): { line?: number } => (n.position === undefined ? {} : { line: n.position.start.line });

/** An item's words, the lead counted and the dash not: the count `leadItemProblems` bounds. */
export function itemWords(item: ListItem): number {
  const head = item.children[0];
  return head?.type === 'paragraph' ? wordCount(plainText(head).replace(DASH, ' ')) : 0;
}

/** An item's bold lead and the note after its dash, as plain text; empty strings when the item is not in that form. */
export function leadAndNote(item: ListItem): { lead: string; note: string } {
  const head = item.children[0];
  if (head?.type !== 'paragraph' || head.children[0]?.type !== 'strong') return { lead: '', note: '' };
  const lead = plainText(head.children[0]);
  const rest = plainText(head).slice(lead.length);
  return { lead: lead.trim(), note: rest.startsWith(DASH) ? rest.slice(DASH.length).trim() : '' };
}

/**
 * Every way the nodes under a build heading break KB-019. `nodes` are the
 * block's nodes after its `##` heading; the meta lines (html nodes) are
 * skipped.
 */
export function buildProblems(nodes: readonly Nodes[]): ShapeProblem[] {
  const out: ShapeProblem[] = [];
  const content = nodes.filter((n) => n.type !== 'html');
  const groups: { polarity: string; line?: number; lists: List[] }[] = [];
  for (const n of content) {
    if (n.type === 'heading' && n.depth === 3) {
      groups.push({ polarity: readKb(n)?.facts?.['polarity'] ?? '', ...lineOf(n), lists: [] });
    } else if (n.type === 'list' && groups.length > 0) {
      (groups[groups.length - 1] as (typeof groups)[number]).lists.push(n);
    } else {
      out.push({ message: `the build block holds a ${n.type} outside its groups — it holds a stack, a cost and an upkeep group, each one list`, ...lineOf(n) });
    }
  }
  const want = BUILD_GROUPS.map((g) => g.polarity);
  const order = groups.map((g) => g.polarity);
  if (order.join(',') !== want.join(',')) {
    const at = groups[0]?.line ?? (content[0] === undefined ? undefined : lineOf(content[0]).line);
    const found = order.length === 0 ? 'no groups' : order.map((p) => (p === '' ? '(none)' : p)).join(', ');
    out.push({ message: `the build block holds ${found} — it holds "### Stack" (polarity=stack), "### Cost" (polarity=cost) then "### Team and upkeep" (polarity=upkeep)`, ...(at === undefined ? {} : { line: at }) });
  }
  let words = 0;
  for (const g of groups) {
    const name = g.polarity === '' ? 'a group with no polarity' : g.polarity;
    const at = g.line === undefined ? {} : { line: g.line };
    if (g.lists.length !== 1) {
      out.push({ message: `${name}: holds ${String(g.lists.length)} lists — a group is one list`, ...at });
      continue;
    }
    const list = g.lists[0] as List;
    if (list.ordered === true) out.push({ message: `${name}: the list is numbered — write it as bullets`, ...lineOf(list) });
    const bounds = BUILD_GROUPS.find((b) => b.polarity === g.polarity);
    const n = list.children.length;
    if (bounds !== undefined && (n < bounds.min || n > bounds.max)) {
      out.push({ message: `${name}: the list holds ${String(n)} — the ${name} group holds ${String(bounds.min)} to ${String(bounds.max)} items`, ...lineOf(list) });
    }
    list.children.forEach((item, i) => {
      words += itemWords(item);
      for (const p of leadItemProblems(item, BUILD_ITEM_WORDS_MAX)) out.push({ ...p, message: `${name} ${String(i + 1)}: ${p.message}` });
    });
    const first = list.children[0];
    if (g.polarity === 'cost' && first !== undefined) {
      const { lead, note } = leadAndNote(first);
      if (lead !== NOTHING_TO_RUN && !AS_OF.test(note)) {
        out.push({ message: `cost 1: the note dates no prices — say "as of yyyy-mm", or lead with "${NOTHING_TO_RUN}" for a design with no servers`, ...lineOf(first) });
      }
    }
  }
  if (words > BUILD_WORDS_MAX) {
    // Words come only from content, so the block holds a first node to point at.
    out.push({ message: `the build block is ${String(words)} words — at most ${String(BUILD_WORDS_MAX)}`, ...lineOf(content[0] as Nodes) });
  }
  return out;
}
