import { printFacts, printFenceInfo } from '../lib/kb-attrs.js';
import { markers } from '../lib/generated.js';

import { explainLines } from './blocks.js';
import { inlineMd, plainTokens } from './inline.js';

export interface ScaffoldInput {
  readonly frontmatter: string;
  readonly title: string;
  readonly blocks: readonly string[];
  readonly heading: (block: string) => string;
  readonly groups: Readonly<Record<string, { readonly fact: string; readonly values: readonly string[] }>>;
  readonly groupHeading: (block: string, value: string) => string;
  readonly sketchLang: string;
  readonly costs?: boolean;
  readonly generated: (name: string) => readonly string[];
}

export const TODO = 'TODO.';

function marked(name: string, lines: readonly string[]): string[] {
  const [open, close] = markers(name);
  return [open, '', ...lines, '', close];
}

function blockLines(input: ScaffoldInput, block: string): string[] {
  if (block === 'explain') {
    const costs = input.costs === true ? [{ lead: TODO, note: TODO }, { lead: TODO, note: TODO }] : [];
    return explainLines(input.heading(block), { text: TODO, costs, example: TODO });
  }
  const out = [`## ${input.heading(block)}`, printFacts({ block }), ''];
  const g = input.groups[block];
  if (g !== undefined) {
    g.values.forEach((value, i) => {
      if (i > 0) out.push('');
      out.push(`### ${input.groupHeading(block, value)}`, printFacts({ [g.fact]: value }), '', `- ${TODO}`);
    });
    return out;
  }
  switch (block) {
    case 'sketch':
      out.push(`\`\`\`${printFenceInfo(input.sketchLang, { summary: 'TODO — what the sketch shows' })}`, '// TODO', '```');
      break;
    case 'relationships':
      out.push(...marked(block, input.generated(block)));
      break;
    case 'tour':
      out.push('TODO — the stages, as the profile in docs/data/learning-paths.json lists them.', '', ...marked(block, input.generated(block)));
      break;
    default:
      out.push(TODO);
  }
  return out;
}

export function scaffoldText(input: ScaffoldInput): string {
  const parts = [`# ${inlineMd(plainTokens(input.title), true)}`, 'TODO — the longer definition sentence.', ...input.blocks.map((b) => blockLines(input, b).join('\n'))];
  return `${input.frontmatter}\n${parts.join('\n\n')}\n`;
}
