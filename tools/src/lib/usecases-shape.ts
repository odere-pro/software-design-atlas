/**
 * The shape of a page's usecases block (KB-018 of docs/reference/page-rules.md),
 * held in one place for the readers that judge it: the kb-shape gate and
 * `kb.mjs validate`. Pure: it reads mdast nodes and returns problems; it reads
 * no file and knows no allowlist.
 *
 * The block is optional on every kind but a theme, which the content model
 * decides. Where a page carries it, it holds one bulleted list of 3 to 6 items
 * and nothing else. Each item is one line, `- **Lead** — note`, of at most 60
 * words with the lead counted, and nothing nests under it. The item form is
 * judged by `leadItemProblems` in examples-shape.ts, which the examples block
 * shares.
 */

import type { List } from 'mdast';

import { leadItemProblems, type ShapeProblem } from './examples-shape.js';
import type { Nodes } from './kb-attrs.js';

/** How many items the block holds. */
export const USECASES_MIN = 3;
export const USECASES_MAX = 6;
/** An item's word bound, its lead counted. */
export const USECASE_WORDS_MAX = 60;

const lineOf = (n: Nodes): { line?: number } => (n.position === undefined ? {} : { line: n.position.start.line });

/**
 * Every way the nodes under a usecases heading break KB-018. `nodes` are the
 * block's nodes after its `##` heading; the meta line (an html node) is
 * skipped.
 */
export function usecasesProblems(nodes: readonly Nodes[]): ShapeProblem[] {
  const out: ShapeProblem[] = [];
  const content = nodes.filter((n) => n.type !== 'html');
  const lists = content.filter((n): n is List => n.type === 'list');
  for (const n of content) {
    if (n.type !== 'list') out.push({ message: `the usecases block holds a ${n.type} — it holds one list and nothing else`, ...lineOf(n) });
  }
  if (lists.length !== 1) {
    const at = content[0];
    out.push({ message: `the usecases block holds ${String(lists.length)} lists — it holds exactly one`, ...(at === undefined ? {} : lineOf(at)) });
  }
  const list = lists[0];
  if (list === undefined) return out;
  if (list.ordered === true) out.push({ message: 'the list is numbered — write it as bullets', ...lineOf(list) });
  const n = list.children.length;
  if (n < USECASES_MIN || n > USECASES_MAX) {
    out.push({ message: `the list holds ${String(n)} — the usecases block holds ${String(USECASES_MIN)} to ${String(USECASES_MAX)} use cases`, ...lineOf(list) });
  }
  list.children.forEach((item, i) => {
    for (const p of leadItemProblems(item, USECASE_WORDS_MAX)) out.push({ ...p, message: `use case ${String(i + 1)}: ${p.message}` });
  });
  return out;
}
