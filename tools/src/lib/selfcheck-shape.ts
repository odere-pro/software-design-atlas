import type { Blockquote } from 'mdast';

import { plainText, type Link, type Nodes, type Paragraph } from './kb-attrs.js';
import { wordCount } from './explain-shape.js';

export const SELFCHECK_COUNT = 3;
export const QUESTION_WORDS_MAX = 25;
export const ANSWER_WORDS_MAX = 60;

export interface SelfcheckProblem {
  readonly message: string;
  readonly line?: number;
}

const lineOf = (n: Nodes): { line?: number } => (n.position === undefined ? {} : { line: n.position.start.line });

function linksIn(node: Nodes): Link[] {
  if (node.type === 'link') return [node];
  return 'children' in node ? (node.children as Nodes[]).flatMap(linksIn) : [];
}

const cites = (url: string): boolean => /#[^#\s]+$/.test(url);

function quoteProblems(quote: Blockquote, n: number): SelfcheckProblem[] {
  const out: SelfcheckProblem[] = [];
  const add = (message: string, at: Nodes = quote): void => {
    out.push({ message: `check ${String(n)}: ${message}`, ...lineOf(at) });
  };
  const [head, ...answer] = quote.children;
  const lead: Paragraph | undefined = head?.type === 'paragraph' ? head : undefined;
  const strong = lead?.children[0];
  if (lead === undefined || strong?.type !== 'strong') {
    add('opens with a bold question — "> **Why …?**"');
    return out;
  }
  const question = plainText(strong);
  if (!question.endsWith('?')) add(`the bold lead "${question}" is not a question — it ends in "?"`, lead);
  if (lead.children.length > 1) add('the question paragraph holds more than the bold question — the answer starts a new paragraph', lead);
  const qWords = wordCount(question);
  if (qWords > QUESTION_WORDS_MAX) add(`the question is ${String(qWords)} words — at most ${String(QUESTION_WORDS_MAX)}`, lead);

  const prose = answer.filter((a) => a.type === 'paragraph');
  if (prose.length === 0 || prose.length !== answer.length) add('the answer is one or more paragraphs after the question, and nothing else');
  const words = prose.reduce((sum, p) => sum + wordCount(plainText(p)), 0);
  if (words > ANSWER_WORDS_MAX) add(`the answer is ${String(words)} words — at most ${String(ANSWER_WORDS_MAX)}`);
  if (!answer.some((a) => linksIn(a).some((l) => cites(l.url)))) {
    add('the answer cites no element — link at least one `page.md#element-id`');
  }
  return out;
}

export function selfcheckProblems(nodes: readonly Nodes[]): SelfcheckProblem[] {
  const content = nodes.filter((n) => n.type !== 'html');
  const out: SelfcheckProblem[] = [];
  const quotes = content.filter((n): n is Blockquote => n.type === 'blockquote');
  for (const n of content) {
    if (n.type !== 'blockquote') out.push({ message: `the selfcheck block holds a ${n.type} — it holds ${String(SELFCHECK_COUNT)} blockquotes and nothing else`, ...lineOf(n) });
  }
  if (quotes.length !== SELFCHECK_COUNT) {
    const at = content[0];
    out.push({ message: `the selfcheck block holds ${String(quotes.length)} blockquotes — it holds exactly ${String(SELFCHECK_COUNT)}`, ...(at === undefined ? {} : lineOf(at)) });
  }
  quotes.forEach((q, i) => out.push(...quoteProblems(q, i + 1)));
  return out;
}
