import { EXAMPLE_LABEL } from '../lib/explain-shape.js';
import { printFacts, printFenceInfo, printSuffix } from '../lib/kb-attrs.js';
import { guardTrailingBrace } from '../lib/md-text.js';

import { inlineMd, linkedTokens, plainTokens, richTokens, type Tok } from './inline.js';

function withSuffix(text: string, suffix: string): string {
  return suffix === '' ? text : `${text} ${suffix}`;
}

function item(md: string, suffix = ''): string {
  return `- ${withSuffix(guardTrailingBrace(md), suffix)}`.replace(/ +$/, '');
}

function head(heading: string, block: string): string[] {
  return [`## ${heading}`, printFacts({ block })];
}

export interface ExplainInput {
  readonly text: string;
  readonly costs?: readonly CostInput[];
  readonly example: string;
  readonly exampleLang?: string;
  readonly exampleCaption?: string;
}

export function fenceFor(code: string): string {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  return '`'.repeat(longest + 1);
}

export interface CostInput {
  readonly lead: string;
  readonly note: string;
}

export function explainLines(heading: string, input: ExplainInput): string[] {
  const out = head(heading, 'explain');
  out.push('', guardTrailingBrace(inlineMd(linkedTokens(input.text), true)));
  if (input.costs !== undefined && input.costs.length > 0) {
    out.push('');
    for (const c of input.costs) {
      out.push(`- ${inlineMd([{ k: 'strong', open: true }, { k: 'text', v: c.lead }, { k: 'strong', open: false }, ...linkedTokens(` ${c.note}`)])}`);
    }
  }
  if (input.exampleLang === undefined) {
    out.push('', guardTrailingBrace(`**${EXAMPLE_LABEL}** ${inlineMd(plainTokens(input.example), true)}`));
    return out;
  }
  const fence = fenceFor(input.example);
  const caption = input.exampleCaption === undefined ? {} : { caption: input.exampleCaption };
  out.push('', `${fence}${printFenceInfo(input.exampleLang, caption)}`, ...input.example.replace(/\n+$/, '').split('\n'), fence);
  return out;
}

export interface WildInput {
  readonly id: string;
  readonly name: string;
  readonly note: string;
  readonly href?: string;
}

export function wildLines(heading: string, items: readonly WildInput[]): string[] {
  const out = [...head(heading, 'wild'), ''];
  for (const w of items) {
    const name = richTokens(w.name);
    const toks: Tok[] = w.href === undefined ? name : [{ k: 'link', open: true, dest: w.href }, ...name, { k: 'link', open: false, dest: w.href }];
    const note = inlineMd(richTokens(w.note), true);
    const md = `**${inlineMd(toks, true)}**${note === '' ? '' : ` — ${note}`}`;
    out.push(item(md, printSuffix({ id: `wild-${w.id}` })));
  }
  return out;
}

export interface LabelledInput {
  readonly label: string;
  readonly note: string;
}
export interface GateInput {
  readonly text: string;
}

export interface ProductionGroup {
  readonly polarity: 'knob' | 'signal' | 'failure' | 'check';
  readonly heading: string;
  readonly items: readonly (LabelledInput | GateInput)[];
}

export function productionLines(heading: string, groups: readonly ProductionGroup[]): string[] {
  const out = head(heading, 'production');
  for (const g of groups) {
    if (g.items.length === 0) continue;
    out.push('', `### ${g.heading}`, printFacts({ polarity: g.polarity }), '');
    for (const x of g.items) {
      const toks: Tok[] =
        'text' in x
          ? richTokens(x.text)
          : [{ k: 'strong', open: true }, ...richTokens(x.label), { k: 'strong', open: false }, { k: 'text', v: ' — ' }, ...richTokens(x.note)];
      out.push(item(inlineMd(toks, true)));
    }
  }
  return out;
}

export const DEFAULT_HEADINGS: Readonly<Record<string, string>> = { examples: 'Examples', usecases: 'Use cases', good: 'Good', bad: 'Bad' };

export interface LeadInput {
  readonly lead: string;
  readonly note: string;
}

export interface ExampleInput extends LeadInput {
  readonly sketch?: { readonly lang: string; readonly code: string };
}

export interface ExamplesGroup {
  readonly polarity: 'good' | 'bad';
  readonly heading: string;
  readonly items: readonly ExampleInput[];
}

function leadItem(x: LeadInput): string {
  return item(inlineMd([{ k: 'strong', open: true }, { k: 'text', v: x.lead }, { k: 'strong', open: false }, { k: 'text', v: ' — ' }, ...linkedTokens(x.note)]));
}

function sketchUnder(sketch: { lang: string; code: string }): string[] {
  const fence = fenceFor(sketch.code);
  const code = sketch.code.replace(/\n+$/, '').split('\n').map((l) => (l === '' ? '' : `  ${l}`));
  return ['', `  ${fence}${sketch.lang}`, ...code, `  ${fence}`];
}

export function examplesLines(heading: string, groups: readonly ExamplesGroup[]): string[] {
  const out = head(heading, 'examples');
  for (const g of groups) {
    out.push('', `### ${g.heading}`, printFacts({ polarity: g.polarity }));
    const loose = g.items.some((x) => x.sketch !== undefined);
    g.items.forEach((x, i) => {
      if (i === 0 || loose) out.push('');
      out.push(leadItem(x));
      if (x.sketch !== undefined) out.push(...sketchUnder(x.sketch));
    });
  }
  return out;
}

export function usecasesLines(heading: string, items: readonly LeadInput[]): string[] {
  return [...head(heading, 'usecases'), '', ...items.map(leadItem)];
}
