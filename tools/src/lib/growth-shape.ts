import type { List } from 'mdast';

import { itemWords, leadAndNote } from './build-shape.js';
import { leadItemProblems, type ShapeProblem } from './examples-shape.js';
import { wordCount } from './explain-shape.js';
import { plainText, type Nodes } from './kb-attrs.js';

export const GROWTH_MIN = 3;
export const GROWTH_MAX = 5;
export const GROWTH_ITEM_WORDS_MAX = 60;
export const GROWTH_LEAD_WORDS_MAX = 40;
export const GROWTH_WORDS_MAX = 250;
const STEP = /^Step (\d+) · \S/;

const lineOf = (n: Nodes): { line?: number } => (n.position === undefined ? {} : { line: n.position.start.line });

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
    out.push({ message: `the growth block is ${String(words)} words — at most ${String(GROWTH_WORDS_MAX)}`, ...lineOf(content[0] as Nodes) });
  }
  return out;
}
