/**
 * The usecases block's shape (KB-018), judged on parsed nodes: what passes and
 * each way to fail.
 */

import { describe, expect, it } from 'vitest';

import { parseKb, type Nodes } from './kb-attrs.js';
import { usecasesProblems } from './usecases-shape.js';

/** The nodes under a usecases heading, as the gate and the lint hand them over. */
const nodesOf = (body: string): Nodes[] => parseKb(`## Use cases\n<!--meta block=usecases-->\n\n${body}`).tree.children.slice(1) as Nodes[];
const words = (n: number): string => Array.from({ length: n }, (_, i) => `w${String(i)}`).join(' ');
const item = (n: number): string => `- **Case ${String(n)}** — A real situation.`;
const items = (n: number): string => Array.from({ length: n }, (_, i) => item(i + 1)).join('\n');
const messages = (body: string): string[] => usecasesProblems(nodesOf(body)).map((p) => p.message);

describe('usecasesProblems', () => {
  it('passes one list of three to six lead-and-note items', () => {
    expect(messages(items(3))).toEqual([]);
    expect(messages(items(6))).toEqual([]);
  });

  it('fails a count outside three to six', () => {
    expect(messages(items(2))).toEqual(['the list holds 2 — the usecases block holds 3 to 6 use cases']);
    expect(messages(items(7))).toEqual(['the list holds 7 — the usecases block holds 3 to 6 use cases']);
  });

  it('fails anything beside the one list, and a block with no list or two', () => {
    expect(messages(`Lead prose.\n\n${items(3)}`)).toEqual(['the usecases block holds a paragraph — it holds one list and nothing else']);
    expect(messages('')).toEqual(['the usecases block holds 0 lists — it holds exactly one']);
    expect(messages(`${items(3)}\n\n* **Other** — A second list.`)).toEqual(['the usecases block holds 2 lists — it holds exactly one']);
  });

  it('claims no line for a synthetic node with no position', () => {
    expect(usecasesProblems([{ type: 'paragraph', children: [] }])).toEqual([
      { message: 'the usecases block holds a paragraph — it holds one list and nothing else' },
      { message: 'the usecases block holds 0 lists — it holds exactly one' },
    ]);
  });

  it('fails a numbered list', () => {
    expect(messages('1. **A** — one.\n2. **B** — two.\n3. **C** — three.')).toEqual(['the list is numbered — write it as bullets']);
  });

  it('names the item in an item finding: its form, its length, anything nested', () => {
    expect(messages(`${items(2)}\n- Plain.`)).toEqual(['use case 3: opens with a bold lead, a dash and a note — "- **Lead** — note"']);
    expect(messages(`${items(2)}\n- **Long** — ${words(60)}`)).toEqual(['use case 3: the item is 61 words — at most 60']);
    expect(messages(`${items(2)}\n- **Nested** — note.\n  - more`)).toEqual(['use case 3: holds more than its line — nothing nests under an item']);
    expect(messages(`${items(2)}\n- **Sketch** — note.\n\n  \`\`\`text\n  x\n  \`\`\``)).toEqual(['use case 3: holds more than its line — nothing nests under an item']);
  });
});
