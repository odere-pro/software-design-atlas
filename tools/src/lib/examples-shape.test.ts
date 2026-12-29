/**
 * The examples block's shape (KB-017), judged on parsed nodes: what passes and
 * each way to fail, and the item form the usecases block shares.
 */

import { describe, expect, it } from 'vitest';

import { examplesProblems, leadItemProblems } from './examples-shape.js';
import { parseKb, type ListItem, type Nodes } from './kb-attrs.js';

/** The nodes under an examples heading, as the gate and the lint hand them over. */
const nodesOf = (body: string): Nodes[] => parseKb(`## Examples\n<!--meta block=examples-->\n\n${body}`).tree.children.slice(1) as Nodes[];
const words = (n: number): string => Array.from({ length: n }, (_, i) => `w${String(i)}`).join(' ');
const group = (polarity: string, items: readonly string[]): string => `### ${polarity}\n<!--meta polarity=${polarity}-->\n\n${items.join('\n')}\n`;
const ITEMS = ['- **Trip on a rate** — One slow call is noise.', '- **Probe half-open** — One call tests recovery.'];
const GOOD = group('good', ITEMS);
const BAD = group('bad', ['- **Trip on one error** — It flaps.', '- **Share one breaker** — All trip together.']);
const messages = (body: string): string[] => examplesProblems(nodesOf(body)).map((p) => p.message);
const fence = (lang: string, lines: number, meta = ''): string => `\n  \`\`\`${lang}${meta === '' ? '' : ` ${meta}`}\n${Array.from({ length: lines }, (_, i) => `  line${String(i)}`).join('\n')}\n  \`\`\`\n`;

/** The first list item of a markdown list. */
const itemOf = (md: string): ListItem => {
  const list = parseKb(md).tree.children[0];
  if (list?.type !== 'list') throw new Error('no list');
  return list.children[0] as ListItem;
};

describe('examplesProblems', () => {
  it('passes a good group then a bad group of two to four items', () => {
    expect(messages(`${GOOD}\n${BAD}`)).toEqual([]);
    expect(messages(`${group('good', [...ITEMS, ...ITEMS])}\n${BAD}`)).toEqual([]);
  });

  it('passes one bare sketch under an item, up to fifteen lines', () => {
    const item = `- **Trip on a rate** — One slow call is noise.\n${fence('typescript', 15)}`;
    expect(messages(`${group('good', [item, ITEMS[1] as string])}\n${BAD}`)).toEqual([]);
  });

  it('fails groups missing, out of order or without a polarity', () => {
    expect(messages(BAD)).toEqual(['the examples block holds bad — it holds "### Good" (polarity=good) then "### Bad" (polarity=bad)']);
    expect(messages(`${BAD}\n${GOOD}`)[0]).toContain('holds bad, good');
    expect(messages('')).toEqual(['the examples block holds no groups — it holds "### Good" (polarity=good) then "### Bad" (polarity=bad)']);
    const plain = `### Good\n\n${ITEMS.join('\n')}\n\n${BAD}`;
    expect(messages(plain)).toEqual(['the examples block holds (none), bad — it holds "### Good" (polarity=good) then "### Bad" (polarity=bad)']);
  });

  it('claims no line for synthetic nodes with no position, and the first node\'s line for a block with no groups', () => {
    const heading = { type: 'heading', depth: 3, children: [], data: { kb: { facts: { polarity: 'good' } } } } as unknown as Nodes;
    expect(examplesProblems([heading])).toEqual([
      { message: 'the examples block holds good — it holds "### Good" (polarity=good) then "### Bad" (polarity=bad)' },
      { message: 'good: holds 0 lists — a group is one list' },
    ]);
    expect(examplesProblems(nodesOf('Only prose.')).map((p) => p.line)).toEqual([4, 4]);
  });

  it('fails anything outside the groups', () => {
    expect(messages(`Lead prose.\n\n${GOOD}\n${BAD}`)).toEqual([
      'the examples block holds a paragraph outside its groups — it holds a good group and a bad group, each one list',
    ]);
    expect(messages(`${ITEMS.join('\n')}\n\n${GOOD}\n${BAD}`)[0]).toContain('holds a list outside its groups');
  });

  it('fails a group of the wrong size, of no list or two, or numbered', () => {
    expect(messages(`${group('good', [ITEMS[0] as string])}\n${BAD}`)).toEqual(['good: the list holds 1 — a group holds 2 to 4 examples']);
    expect(messages(`${group('good', [...ITEMS, ...ITEMS, ITEMS[0] as string])}\n${BAD}`)).toEqual(['good: the list holds 5 — a group holds 2 to 4 examples']);
    expect(messages(`### Good\n<!--meta polarity=good-->\n\n${BAD}`)).toEqual(['good: holds 0 lists — a group is one list']);
    expect(messages(`${GOOD}\n* **Third** — Another list.\n* **Fourth** — Still.\n\n${BAD}`)).toEqual(['good: holds 2 lists — a group is one list']);
    expect(messages(`### Good\n<!--meta polarity=good-->\n\n1. **A** — one.\n2. **B** — two.\n\n${BAD}`)).toEqual(['good: the list is numbered — write it as bullets']);
    expect(messages(`### Good\n\n- **A** — one.\n\n${BAD}`)).toContain('a group with no polarity: the list holds 1 — a group holds 2 to 4 examples');
  });

  it('names the item and the group in an item finding', () => {
    expect(messages(`${group('good', [ITEMS[0] as string, '- Plain item.'])}\n${BAD}`)).toEqual(['good 2: opens with a bold lead, a dash and a note — "- **Lead** — note"']);
    expect(messages(`${group('good', [ITEMS[0] as string, `- **Long** — ${words(80)}`])}\n${BAD}`)).toEqual(['good 2: the item is 81 words — at most 80']);
  });

  it('fails a sketch that is a figure, carries meta, runs long, or comes twice', () => {
    const withSketch = (s: string): string => `${group('good', [`${ITEMS[0] as string}\n${s}`, ITEMS[1] as string])}\n${BAD}`;
    expect(messages(withSketch(fence('mermaid', 2)))).toEqual(['good 1: the sketch is a mermaid figure — an example sketch is code']);
    expect(messages(withSketch(fence('typescript', 2, 'summary="s"')))).toEqual(['good 1: the sketch fence carries more than its language — write it bare, with no caption or summary']);
    expect(messages(withSketch(fence('typescript', 16)))).toEqual(['good 1: the sketch is 16 lines — at most 15']);
    expect(messages(withSketch(`${fence('typescript', 1)}${fence('text', 1)}`))).toEqual(['good 1: holds 2 sketch fences — at most one']);
    expect(messages(withSketch('\n  More prose.\n'))).toEqual(['good 1: holds more than its line and one sketch fence']);
  });
});

describe('leadItemProblems', () => {
  it('passes a lead and a note, the lead counted toward the bound', () => {
    expect(leadItemProblems(itemOf('- **A b** — c d'), 4)).toEqual([]);
    expect(leadItemProblems(itemOf('- **A b** — c d e'), 4).map((p) => p.message)).toEqual(['the item is 5 words — at most 4']);
  });

  it('fails a lead with no note, an empty lead, a missing dash, or no paragraph at all', () => {
    const shape = 'opens with a bold lead, a dash and a note — "- **Lead** — note"';
    expect(leadItemProblems(itemOf('- **A** —'), 60).map((p) => p.message)).toEqual([shape]);
    expect(leadItemProblems(itemOf('- **A**: note'), 60).map((p) => p.message)).toEqual([shape]);
    expect(leadItemProblems(itemOf('- ** ** — note'), 60).map((p) => p.message)).toContain(shape);
    expect(leadItemProblems(itemOf('- **A**'), 60).map((p) => p.message)).toEqual([shape]);
    expect(leadItemProblems(itemOf('- ```text\n  x\n  ```'), 60).map((p) => p.message)).toEqual([shape]);
  });

  it('refuses anything under the line when no sketch is allowed, and counts an empty sketch as no lines', () => {
    expect(leadItemProblems(itemOf('- **A** — b\n  - nested'), 60).map((p) => p.message)).toEqual(['holds more than its line — nothing nests under an item']);
    expect(leadItemProblems(itemOf('- **A** — b\n\n  ```text\n  ```'), 60, { sketchLines: 0 })).toEqual([]);
  });

  it('reports the line of the node it is about', () => {
    const [p] = leadItemProblems(itemOf('- **A** — b\n  - nested'), 60);
    expect(p?.line).toBe(2);
  });

  it('claims no line for a synthetic item with no position', () => {
    const item: ListItem = { type: 'listItem', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'plain' }] }] };
    expect(leadItemProblems(item, 60)).toEqual([{ message: 'opens with a bold lead, a dash and a note — "- **Lead** — note"' }]);
  });
});
