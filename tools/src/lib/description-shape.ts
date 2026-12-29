import { wordCount } from './explain-shape.js';
import { plainText, type Nodes } from './kb-attrs.js';

export const DESCRIPTION_WORDS_MAX = 80;

export interface DescriptionProblem {
  readonly message: string;
  readonly line?: number;
  readonly words?: number;
}

const lineOf = (n: Nodes): { line?: number } => (n.position === undefined ? {} : { line: n.position.start.line });

export function descriptionProblems(nodes: readonly Nodes[]): DescriptionProblem[] {
  const content = nodes.filter((n) => n.type !== 'html');
  const first = content[0];
  if (first === undefined) return [{ message: 'the description block is empty — say what the page is for in 80 words or fewer' }];

  const out: DescriptionProblem[] = [];
  const stray = content.find((n) => n.type !== 'paragraph');
  const paragraphs = content.filter((n) => n.type === 'paragraph').length;
  if (stray !== undefined || paragraphs > 1) {
    const what = stray === undefined ? `holds ${String(paragraphs)} paragraphs` : `holds a ${stray.type}`;
    out.push({ message: `the description ${what} — it is one paragraph`, ...lineOf(stray ?? (content[1] as Nodes)) });
  }
  const words = content.reduce((n, node) => n + wordCount(plainText(node)), 0);
  if (words > DESCRIPTION_WORDS_MAX) {
    out.push({ message: `the description is ${String(words)} words — say what the page is for in ${String(DESCRIPTION_WORDS_MAX)} or fewer`, ...lineOf(first), words });
  }
  return out;
}
