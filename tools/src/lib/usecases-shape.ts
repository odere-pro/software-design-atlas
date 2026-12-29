import type { List } from 'mdast';

import { leadItemProblems, type ShapeProblem } from './examples-shape.js';
import type { Nodes } from './kb-attrs.js';

export const USECASES_MIN = 3;
export const USECASES_MAX = 6;
export const USECASE_WORDS_MAX = 60;

const lineOf = (n: Nodes): { line?: number } => (n.position === undefined ? {} : { line: n.position.start.line });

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
