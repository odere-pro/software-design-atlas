import { parseFacts, parseSuffix, splitTrailingSuffix } from '../lib/kb-attrs.js';

export interface GroupHeading {
  readonly fact: string;
  readonly value: string;
  readonly heading: string;
}

export interface BlockHeading {
  readonly block: string;
  readonly heading: string;
  readonly groups: readonly GroupHeading[];
}

export interface QuickFacts {
  readonly blocks: readonly string[];
  readonly hasExplain: boolean;
  readonly hasExample: boolean;
  readonly headings: readonly BlockHeading[];
}

const FENCE = /^[ \t]*(`{3,}|~{3,})/;

function headingText(line: string): string {
  const text = line.replace(/^#+[ \t]+/, '');
  const split = splitTrailingSuffix(text);
  try {
    if (split !== null) parseSuffix(split.suffix);
    return split?.text ?? text.trimEnd();
  } catch {
    return text.trimEnd();
  }
}

export function quickFacts(text: string): QuickFacts {
  const lines = text.split(/\r?\n/);
  const blocks: string[] = [];
  const headings: { block: string; heading: string; groups: GroupHeading[] }[] = [];
  let fence: string | null = null;
  let block: string | null = null;
  let hasExample = false;
  lines.forEach((line, i) => {
    const f = FENCE.exec(line);
    if (fence !== null) {
      if (f !== null && (f[1] as string)[0] === fence[0] && (f[1] as string).length >= fence.length && line.trim() === f[1]) fence = null;
      return;
    }
    if (f !== null) {
      fence = f[1] as string;
      return;
    }
    const facts = parseFacts(lines[i + 1] ?? '')?.facts;
    if (/^##[ \t]/.test(line)) {
      block = facts?.['block'] ?? null;
      if (block !== null) {
        blocks.push(block);
        headings.push({ block, heading: headingText(line), groups: [] });
      }
      return;
    }
    if (/^###[ \t]/.test(line)) {
      const fact = facts?.['polarity'] !== undefined ? 'polarity' : facts?.['requirement'] !== undefined ? 'requirement' : null;
      if (fact !== null && block !== null) {
        (headings[headings.length - 1] as { groups: GroupHeading[] }).groups.push({ fact, value: (facts as Record<string, string>)[fact] as string, heading: headingText(line) });
      }
      return;
    }
    if (/^#[ \t]/.test(line)) block = null;
    else if (block === 'wild' && /^[-*+][ \t]/.test(line)) hasExample = true;
  });
  return { blocks, hasExplain: blocks.includes('explain'), hasExample, headings };
}
