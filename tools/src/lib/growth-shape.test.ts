/**
 * The growth block's shape (KB-020), judged on parsed nodes: what passes and
 * each way to fail.
 */

import { describe, expect, it } from 'vitest';

import { growthProblems } from './growth-shape.js';
import { parseKb, type Nodes } from './kb-attrs.js';

/** The nodes under a growth heading, as the gate and the lint hand them over. */
const nodesOf = (body: string): Nodes[] => parseKb(`## How it grows\n<!--meta block=growth-->\n\n${body}`).tree.children.slice(1) as Nodes[];
const words = (n: number): string => Array.from({ length: n }, (_, i) => `w${String(i)}`).join(' ');
const step = (n: number, note = 'What breaks, and what is added.'): string => `- **Step ${String(n)} · Part ${String(n)}** — ${note}`;
const steps = (n: number): string => Array.from({ length: n }, (_, i) => step(i + 1)).join('\n');
const messages = (body: string): string[] => growthProblems(nodesOf(body)).map((p) => p.message);

describe('growthProblems', () => {
  it('passes three to five steps, with or without a lead paragraph', () => {
    expect(messages(steps(3))).toEqual([]);
    expect(messages(steps(5))).toEqual([]);
    expect(messages(`Each step adds what the last could not carry.\n\n${steps(4)}`)).toEqual([]);
  });

  it('fails a count outside three to five, and a numbered list', () => {
    expect(messages(steps(2))).toEqual(['the list holds 2 — the growth block holds 3 to 5 steps']);
    expect(messages(steps(6))).toEqual(['the list holds 6 — the growth block holds 3 to 5 steps']);
    expect(messages('1. **Step 1 · A** — one.\n2. **Step 2 · B** — two.\n3. **Step 3 · C** — three.')).toEqual(['the list is numbered — write it as bullets, each lead "Step <n> · <name>"']);
  });

  it('fails a long lead paragraph, a second paragraph, and a block with no list or two', () => {
    expect(messages(`${words(41)}\n\n${steps(3)}`)).toEqual(['the lead paragraph is 41 words — at most 40']);
    expect(messages(`Lead.\n\nAnother.\n\n${steps(3)}`)).toEqual(['the growth block holds a paragraph — it holds one lead paragraph at most, then one list of steps']);
    expect(messages(`${steps(3)}\n\nAfter.`)).toEqual(['the growth block holds a paragraph — it holds one lead paragraph at most, then one list of steps']);
    expect(messages('')).toEqual(['the growth block holds 0 lists — it holds exactly one']);
    expect(messages(`${steps(3)}\n\n* ${step(4).slice(2)}`)).toEqual(['the growth block holds 2 lists — it holds exactly one']);
  });

  it('fails a lead that is not a numbered step, and a gap in the count', () => {
    expect(messages(`${steps(2)}\n- **Shard it** — The store fills.`)).toEqual(['step 3: the lead opens "Step 3 · " and names the step']);
    expect(messages(`${steps(2)}\n- **Step 3 - Shard** — The store fills.`)).toEqual(['step 3: the lead opens "Step 3 · " and names the step']);
    expect(messages(`${steps(2)}\n${step(4)}`)).toEqual(['step 3: the lead is numbered 4 — steps count from 1 with no gap']);
    expect(messages(`${step(0)}\n${step(1)}\n${step(2)}`)).toEqual([
      'step 1: the lead is numbered 0 — steps count from 1 with no gap',
      'step 2: the lead is numbered 1 — steps count from 1 with no gap',
      'step 3: the lead is numbered 2 — steps count from 1 with no gap',
    ]);
  });

  it('names the step in an item finding: its form, its length, anything nested', () => {
    expect(messages(`${steps(2)}\n- Step 3 plain.`)).toEqual(['step 3: opens with a bold lead, a dash and a note — "- **Lead** — note"', 'step 3: the lead opens "Step 3 · " and names the step']);
    expect(messages(`${steps(2)}\n${step(3, words(56))}`)).toEqual(['step 3: the item is 61 words — at most 60']);
    expect(messages(`${steps(2)}\n${step(3)}\n  - nested`)).toEqual(['step 3: holds more than its line — nothing nests under an item']);
  });

  it('fails a block over 250 words, the lead paragraph counted', () => {
    const long = Array.from({ length: 5 }, (_, i) => step(i + 1, words(50))).join('\n');
    expect(messages(`${words(30)}\n\n${long}`)).toEqual(['the growth block is 305 words — at most 250']);
  });

  it('claims no line for a synthetic node with no position', () => {
    expect(growthProblems([{ type: 'paragraph', children: [{ type: 'text', value: 'Lead.' }] }])).toEqual([{ message: 'the growth block holds 0 lists — it holds exactly one' }]);
    expect(growthProblems([])).toEqual([{ message: 'the growth block holds 0 lists — it holds exactly one' }]);
  });
});
