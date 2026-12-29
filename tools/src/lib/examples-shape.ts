/**
 * The shape of a page's examples block (KB-017 of docs/reference/page-rules.md),
 * held in one place for the readers that judge it: the kb-shape gate and
 * `kb.mjs validate`. Pure: it reads mdast nodes and returns problems; it reads
 * no file and knows no allowlist.
 *
 * The block is optional on every kind but a theme, which the content model
 * decides. Where a page carries it, it holds a `### Good` group
 * (`polarity=good`) then a `### Bad` group (`polarity=bad`), and nothing else.
 * Each group holds one bulleted list of 2 to 4 items, and each item is:
 *
 *   a line       `- **Lead** — note`: a bold lead, a spaced dash, a note; at
 *                most 80 words, the lead counted
 *   a sketch     optionally, one bare fence indented under the line: a
 *                language and nothing else in its info string, never mermaid,
 *                at most 15 lines
 *
 * `leadItemProblems` judges one such item for any block written in the
 * lead-and-note form; the usecases block (usecases-shape.ts) shares it. Which
 * sketch languages are legal is KB-010's question, not this one's.
 */

import type { Code, List, ListItem } from 'mdast';

import { wordCount } from './explain-shape.js';
import { plainText, readKb, type Nodes, type Paragraph } from './kb-attrs.js';

/** How many items each group holds. */
export const EXAMPLES_MIN = 2;
export const EXAMPLES_MAX = 4;
/** An item's word bound, its lead counted. */
export const EXAMPLE_WORDS_MAX = 80;
/** The longest sketch an item may hold, in lines of code. */
export const EXAMPLE_SKETCH_LINES_MAX = 15;

/** The groups, in the order the block holds them. */
const GROUPS = ['good', 'bad'] as const;

export interface ShapeProblem {
  readonly message: string;
  /** The 1-based source line of the node the problem is about, when it has one. */
  readonly line?: number;
}

const lineOf = (n: Nodes): { line?: number } => (n.position === undefined ? {} : { line: n.position.start.line });

/** The spaced dash between an item's lead and its note. */
const DASH = ' — ';

/** Does a paragraph read `**Lead** — note`, with a lead and a note both non-empty? */
function isLeadLine(p: Paragraph): boolean {
  const [strong, rest] = p.children;
  if (strong?.type !== 'strong' || plainText(strong).trim() === '') return false;
  if (rest?.type !== 'text' || !rest.value.startsWith(DASH)) return false;
  return plainText(p).slice(plainText(strong).length + DASH.length).trim() !== '';
}

/** The problems of an item's sketch fence. */
function sketchProblems(code: Code, linesMax: number): ShapeProblem[] {
  const out: ShapeProblem[] = [];
  const add = (message: string): void => {
    out.push({ message, ...lineOf(code) });
  };
  if (code.lang === 'mermaid') add('the sketch is a mermaid figure — an example sketch is code');
  if ((code.meta ?? '').trim() !== '') add('the sketch fence carries more than its language — write it bare, with no caption or summary');
  const lines = code.value === '' ? 0 : code.value.split('\n').length;
  if (lines > linesMax) add(`the sketch is ${String(lines)} lines — at most ${String(linesMax)}`);
  return out;
}

/**
 * Every way one list item breaks the lead-and-note form: `- **Lead** — note`
 * in at most `wordsMax` words, the lead counted. With `sketchLines` the item
 * may hold one fence under its line, at most that many lines long; without
 * it, the item holds its line and nothing else.
 */
export function leadItemProblems(item: ListItem, wordsMax: number, opts: { sketchLines?: number } = {}): ShapeProblem[] {
  const out: ShapeProblem[] = [];
  const add = (message: string, at: Nodes = item): void => {
    out.push({ message, ...lineOf(at) });
  };
  const [head, ...rest] = item.children;
  if (head?.type !== 'paragraph' || !isLeadLine(head)) {
    add(`opens with a bold lead, a dash and a note — "- **Lead**${DASH}note"`);
  }
  if (head?.type === 'paragraph') {
    const words = wordCount(plainText(head).replace(DASH, ' '));
    if (words > wordsMax) add(`the item is ${String(words)} words — at most ${String(wordsMax)}`, head);
  }
  const sketches = rest.filter((n): n is Code => n.type === 'code');
  const others = rest.filter((n) => n.type !== 'code');
  if (opts.sketchLines === undefined) {
    if (rest.length > 0) add('holds more than its line — nothing nests under an item', rest[0]);
    return out;
  }
  if (others.length > 0) add('holds more than its line and one sketch fence', others[0]);
  if (sketches.length > 1) add(`holds ${String(sketches.length)} sketch fences — at most one`, sketches[1]);
  for (const s of sketches) out.push(...sketchProblems(s, opts.sketchLines));
  return out;
}

/**
 * Every way the nodes under an examples heading break KB-017. `nodes` are the
 * block's nodes after its `##` heading; the meta lines (html nodes) are
 * skipped.
 */
export function examplesProblems(nodes: readonly Nodes[]): ShapeProblem[] {
  const out: ShapeProblem[] = [];
  const content = nodes.filter((n) => n.type !== 'html');
  const groups: { polarity: string; line?: number; lists: List[] }[] = [];
  for (const n of content) {
    if (n.type === 'heading' && n.depth === 3) {
      groups.push({ polarity: readKb(n)?.facts?.['polarity'] ?? '', ...lineOf(n), lists: [] });
    } else if (n.type === 'list' && groups.length > 0) {
      (groups[groups.length - 1] as (typeof groups)[number]).lists.push(n);
    } else {
      out.push({ message: `the examples block holds a ${n.type} outside its groups — it holds a good group and a bad group, each one list`, ...lineOf(n) });
    }
  }
  const order = groups.map((g) => g.polarity);
  if (order.join(',') !== GROUPS.join(',')) {
    const at = groups[0]?.line ?? (content[0] === undefined ? undefined : lineOf(content[0]).line);
    const found = order.length === 0 ? 'no groups' : order.map((p) => (p === '' ? '(none)' : p)).join(', ');
    out.push({ message: `the examples block holds ${found} — it holds "### Good" (polarity=good) then "### Bad" (polarity=bad)`, ...(at === undefined ? {} : { line: at }) });
  }
  for (const g of groups) {
    const name = g.polarity === '' ? 'a group with no polarity' : g.polarity;
    const at = g.line === undefined ? {} : { line: g.line };
    if (g.lists.length !== 1) {
      out.push({ message: `${name}: holds ${String(g.lists.length)} lists — a group is one list`, ...at });
      continue;
    }
    const list = g.lists[0] as List;
    if (list.ordered === true) out.push({ message: `${name}: the list is numbered — write it as bullets`, ...lineOf(list) });
    const n = list.children.length;
    if (n < EXAMPLES_MIN || n > EXAMPLES_MAX) {
      out.push({ message: `${name}: the list holds ${String(n)} — a group holds ${String(EXAMPLES_MIN)} to ${String(EXAMPLES_MAX)} examples`, ...lineOf(list) });
    }
    list.children.forEach((item, i) => {
      for (const p of leadItemProblems(item, EXAMPLE_WORDS_MAX, { sketchLines: EXAMPLE_SKETCH_LINES_MAX })) {
        out.push({ ...p, message: `${name} ${String(i + 1)}: ${p.message}` });
      }
    });
  }
  return out;
}
