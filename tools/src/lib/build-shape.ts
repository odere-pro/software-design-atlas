import type { List, ListItem } from 'mdast';

import { leadItemProblems, type ShapeProblem } from './examples-shape.js';
import { wordCount } from './explain-shape.js';
import { plainText, readKb, type Nodes } from './kb-attrs.js';

export const BUILD_GROUPS = [
  { polarity: 'stack', min: 3, max: 10 },
  { polarity: 'cost', min: 2, max: 5 },
  { polarity: 'upkeep', min: 3, max: 5 },
] as const;
export const BUILD_ITEM_WORDS_MAX = 60;
export const BUILD_WORDS_MAX = 300;
export const NOTHING_TO_RUN = 'Nothing to run';
const AS_OF = /\bas of \d{4}-(0[1-9]|1[0-2])\b/;

const DASH = ' — ';

const lineOf = (n: Nodes): { line?: number } => (n.position === undefined ? {} : { line: n.position.start.line });

export function itemWords(item: ListItem): number {
  const head = item.children[0];
  return head?.type === 'paragraph' ? wordCount(plainText(head).replace(DASH, ' ')) : 0;
}

export function leadAndNote(item: ListItem): { lead: string; note: string } {
  const head = item.children[0];
  if (head?.type !== 'paragraph' || head.children[0]?.type !== 'strong') return { lead: '', note: '' };
  const lead = plainText(head.children[0]);
  const rest = plainText(head).slice(lead.length);
  return { lead: lead.trim(), note: rest.startsWith(DASH) ? rest.slice(DASH.length).trim() : '' };
}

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
    out.push({ message: `the build block is ${String(words)} words — at most ${String(BUILD_WORDS_MAX)}`, ...lineOf(content[0] as Nodes) });
  }
  return out;
}
