/**
 * The shape of a design page's growth block (KB-020 of
 * docs/reference/page-rules.md), held in one place for the readers that judge
 * it: the kb-shape gate and `kb.mjs validate`. Pure: it reads mdast nodes and
 * returns problems; it reads no file and knows no allowlist.
 *
 * The block is optional on a design, which the content model decides. Where a
 * page carries it, it holds an optional lead paragraph of at most 40 words,
 * then one bulleted list of 3 to 5 steps, and nothing else. Each step reads
 * `- **Step <n> · <name>** — note`, n counting from 1 with no gap, in at most
 * 60 words with the lead counted, nothing nested under it; the block runs at
 * most 250 words, the lead paragraph counted.
 */

import type { List } from 'mdast';

import { itemWords, leadAndNote } from './build-shape.js';
import { leadItemProblems, type ShapeProblem } from './examples-shape.js';
import { wordCount } from './explain-shape.js';
import { plainText, type Nodes } from './kb-attrs.js';

/** How many steps the block holds. */
export const GROWTH_MIN = 3;
export const GROWTH_MAX = 5;
/** A step's word bound, its lead counted. */
export const GROWTH_ITEM_WORDS_MAX = 60;
/** The lead paragraph's word bound. */
export const GROWTH_LEAD_WORDS_MAX = 40;
/** The whole block's word bound, the lead paragraph counted. */
export const GROWTH_WORDS_MAX = 250;
/** A step's lead: its number, a spaced middle dot, its name. */
const STEP = /^Step (\d+) · \S/;

const lineOf = (n: Nodes): { line?: number } => (n.position === undefined ? {} : { line: n.position.start.line });

/**
 * Every way the nodes under a growth heading break KB-020. `nodes` are the
 * block's nodes after its `##` heading; the meta line (an html node) is
 * skipped.
 */
export function growthProblems(nodes: readonly Nodes[]): ShapeProblem[] {
  const out: ShapeProblem[] = [];
  const content = nodes.filter((n) => n.type !== 'html');
  const lead = content[0]?.type === 'paragraph' ? content[0] : undefined;
  const rest = lead === undefined ? content : content.slice(1);
  let words = 0;
  if (lead !== undefined) {
    const n = wordCount(plainText(lead));
    words += n;
    if (n > GROWTH_LEAD_WORDS_MAX) out.push({ message: `the lead paragraph is ${String(n)} words — at most ${String(GROWTH_LEAD_WORDS_MAX)}`, ...lineOf(lead) });
  }
  for (const n of rest) {
    if (n.type !== 'list') out.push({ message: `the growth block holds a ${n.type} — it holds one lead paragraph at most, then one list of steps`, ...lineOf(n) });
  }
  const lists = rest.filter((n): n is List => n.type === 'list');
  if (lists.length !== 1) {
    const at = content[0];
    out.push({ message: `the growth block holds ${String(lists.length)} lists — it holds exactly one`, ...(at === undefined ? {} : lineOf(at)) });
  }
  const list = lists[0];
  if (list === undefined) return out;
  if (list.ordered === true) out.push({ message: 'the list is numbered — write it as bullets, each lead "Step <n> · <name>"', ...lineOf(list) });
  const n = list.children.length;
  if (n < GROWTH_MIN || n > GROWTH_MAX) {
    out.push({ message: `the list holds ${String(n)} — the growth block holds ${String(GROWTH_MIN)} to ${String(GROWTH_MAX)} steps`, ...lineOf(list) });
  }
  list.children.forEach((item, i) => {
    words += itemWords(item);
    for (const p of leadItemProblems(item, GROWTH_ITEM_WORDS_MAX)) out.push({ ...p, message: `step ${String(i + 1)}: ${p.message}` });
    const step = STEP.exec(leadAndNote(item).lead);
    if (step === null) out.push({ message: `step ${String(i + 1)}: the lead opens "Step ${String(i + 1)} · " and names the step`, ...lineOf(item) });
    else if (Number(step[1]) !== i + 1) out.push({ message: `step ${String(i + 1)}: the lead is numbered ${step[1] as string} — steps count from 1 with no gap`, ...lineOf(item) });
  });
  if (words > GROWTH_WORDS_MAX) {
    // Words come only from content, so the block holds a first node to point at.
    out.push({ message: `the growth block is ${String(words)} words — at most ${String(GROWTH_WORDS_MAX)}`, ...lineOf(content[0] as Nodes) });
  }
  return out;
}
