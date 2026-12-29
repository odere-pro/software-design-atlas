/**
 * The build block's shape (KB-019), judged on parsed nodes: what passes and
 * each way to fail.
 */

import { describe, expect, it } from 'vitest';

import { buildProblems, itemWords, leadAndNote } from './build-shape.js';
import { parseKb, type ListItem, type Nodes } from './kb-attrs.js';

/** The nodes under a build heading, as the gate and the lint hand them over. */
const nodesOf = (body: string): Nodes[] => parseKb(`## Build it\n<!--meta block=build-->\n\n${body}`).tree.children.slice(1) as Nodes[];
const words = (n: number): string => Array.from({ length: n }, (_, i) => `w${String(i)}`).join(' ');
const group = (heading: string, polarity: string, items: readonly string[]): string => `### ${heading}\n<!--meta polarity=${polarity}-->\n\n${items.join('\n')}\n`;
const STACK_ITEMS = ['- **API** — AWS Lambda, or a Go service. Twelve writes a second.', '- **Cache** — Amazon ElastiCache, or Redis. 2 GB hot.', '- **Store** — Amazon DynamoDB, or PostgreSQL. One row a link.'];
const COST_ITEMS = ['- **About $300 a month** — at a million links a day; AWS list prices as of 2026-11, illustrative.', '- **Cache** — about half, from the 2 GB hot set.'];
const UPKEEP_ITEMS = ['- **Build** — two engineers, four weeks to step 1.', '- **Run** — one engineer, shared on-call.', '- **Watch** — the cache hit rate.'];
const STACK = group('Stack', 'stack', STACK_ITEMS);
const COST = group('Cost', 'cost', COST_ITEMS);
const UPKEEP = group('Team and upkeep', 'upkeep', UPKEEP_ITEMS);
const block = (stack = STACK, cost = COST, upkeep = UPKEEP): string => [stack, cost, upkeep].join('\n');
const messages = (body: string): string[] => buildProblems(nodesOf(body)).map((p) => p.message);
const item = (n: number): string => `- **Part ${String(n)}** — A note.`;
const items = (n: number): string[] => Array.from({ length: n }, (_, i) => item(i + 1));

/** The first list item of a markdown list. */
const itemOf = (md: string): ListItem => {
  const list = parseKb(md).tree.children[0];
  if (list?.type !== 'list') throw new Error('no list');
  return list.children[0] as ListItem;
};

describe('buildProblems', () => {
  it('passes a stack, a cost and an upkeep group inside their bounds', () => {
    expect(messages(block())).toEqual([]);
    expect(messages(block(group('Stack', 'stack', items(10)), group('Cost', 'cost', [COST_ITEMS[0] as string, ...items(4)]), group('Team and upkeep', 'upkeep', items(5))))).toEqual([]);
  });

  it('passes the in-process form of the first cost item, which dates nothing', () => {
    expect(messages(block(STACK, group('Cost', 'cost', ['- **Nothing to run** — the library runs inside its caller.', '- **Build time** — the one cost.'])))).toEqual([]);
  });

  it('fails groups missing, out of order or without a polarity', () => {
    const want = 'it holds "### Stack" (polarity=stack), "### Cost" (polarity=cost) then "### Team and upkeep" (polarity=upkeep)';
    expect(messages([COST, STACK, UPKEEP].join('\n'))).toEqual([`the build block holds cost, stack, upkeep — ${want}`]);
    expect(messages([STACK, COST].join('\n'))).toEqual([`the build block holds stack, cost — ${want}`]);
    expect(messages(`${block()}\n### Extra\n\n${items(3).join('\n')}\n`)).toEqual([`the build block holds stack, cost, upkeep, (none) — ${want}`]);
    expect(messages('')).toEqual([`the build block holds no groups — ${want}`]);
  });

  it('fails anything outside the groups, and a group of no list or two', () => {
    expect(messages(`Lead prose.\n\n${block()}`)).toEqual(['the build block holds a paragraph outside its groups — it holds a stack, a cost and an upkeep group, each one list']);
    expect(messages(block(STACK, COST, '### Team and upkeep\n<!--meta polarity=upkeep-->\n\nProse only.\n'))).toEqual([
      'the build block holds a paragraph outside its groups — it holds a stack, a cost and an upkeep group, each one list',
      'upkeep: holds 0 lists — a group is one list',
    ]);
    expect(messages(block(STACK, COST, `${UPKEEP}\n* **Other** — A second list.\n`))).toEqual(['upkeep: holds 2 lists — a group is one list']);
  });

  it('fails a count outside each group\'s bounds, and a numbered list', () => {
    expect(messages(block(group('Stack', 'stack', items(2))))).toEqual(['stack: the list holds 2 — the stack group holds 3 to 10 items']);
    expect(messages(block(group('Stack', 'stack', items(11))))).toEqual(['stack: the list holds 11 — the stack group holds 3 to 10 items']);
    expect(messages(block(STACK, group('Cost', 'cost', [COST_ITEMS[0] as string])))).toEqual(['cost: the list holds 1 — the cost group holds 2 to 5 items']);
    expect(messages(block(STACK, COST, group('Team and upkeep', 'upkeep', items(6))))).toEqual(['upkeep: the list holds 6 — the upkeep group holds 3 to 5 items']);
    expect(messages(block(group('Stack', 'stack', ['1. **A** — one.', '2. **B** — two.', '3. **C** — three.'])))).toEqual(['stack: the list is numbered — write it as bullets']);
  });

  it('fails a first cost item that dates no prices, or dates them loosely', () => {
    const undated = 'cost 1: the note dates no prices — say "as of yyyy-mm", or lead with "Nothing to run" for a design with no servers';
    expect(messages(block(STACK, group('Cost', 'cost', ['- **About $300 a month** — at the stated load.', COST_ITEMS[1] as string])))).toEqual([undated]);
    expect(messages(block(STACK, group('Cost', 'cost', ['- **About $300 a month** — prices as of November 2026.', COST_ITEMS[1] as string])))).toEqual([undated]);
    expect(messages(block(STACK, group('Cost', 'cost', ['- **About $300 a month** — prices as of 2026-13.', COST_ITEMS[1] as string])))).toEqual([undated]);
    expect(messages(block(STACK, group('Cost', 'cost', ['- **Nothing to run here** — the library runs in its caller.', COST_ITEMS[1] as string])))).toEqual([undated]);
  });

  it('names the item in an item finding: its form, its length, anything nested', () => {
    expect(messages(block(group('Stack', 'stack', [...items(2), '- Plain.'])))).toEqual(['stack 3: opens with a bold lead, a dash and a note — "- **Lead** — note"']);
    expect(messages(block(group('Stack', 'stack', [...items(2), `- **Long** — ${words(60)}`])))).toEqual(['stack 3: the item is 61 words — at most 60']);
    expect(messages(block(STACK, COST, group('Team and upkeep', 'upkeep', [...items(2), '- **Pages** — three failures.\n  - a nested one'])))).toEqual(['upkeep 3: holds more than its line — nothing nests under an item']);
  });

  it('fails a block over 300 words, every item counted', () => {
    const long = (n: number): string => `- **Part ${String(n)}** — ${words(48)}`;
    const stack = group('Stack', 'stack', Array.from({ length: 7 }, (_, i) => long(i + 1)));
    expect(messages(block(stack))).toEqual(['the build block is 394 words — at most 300']);
  });

  it('claims no line for a synthetic node with no position', () => {
    expect(buildProblems([{ type: 'paragraph', children: [] }])).toEqual([
      { message: 'the build block holds a paragraph outside its groups — it holds a stack, a cost and an upkeep group, each one list' },
      { message: 'the build block holds no groups — it holds "### Stack" (polarity=stack), "### Cost" (polarity=cost) then "### Team and upkeep" (polarity=upkeep)' },
    ]);
    expect(buildProblems([{ type: 'heading', depth: 3, children: [] }]).map((p) => p.message)).toContain('a group with no polarity: holds 0 lists — a group is one list');
    expect(buildProblems([{ type: 'heading', depth: 3, children: [] }]).every((p) => p.line === undefined)).toBe(true);
    expect(buildProblems([])).toEqual([{ message: 'the build block holds no groups — it holds "### Stack" (polarity=stack), "### Cost" (polarity=cost) then "### Team and upkeep" (polarity=upkeep)' }]);
  });
});

describe('the item readers', () => {
  it('reads a lead and its note, and nothing from an item in another form', () => {
    expect(leadAndNote(itemOf('- **API** — AWS Lambda.'))).toEqual({ lead: 'API', note: 'AWS Lambda.' });
    expect(leadAndNote(itemOf('- **API**: AWS Lambda.'))).toEqual({ lead: 'API', note: '' });
    expect(leadAndNote(itemOf('- Plain.'))).toEqual({ lead: '', note: '' });
    expect(leadAndNote({ type: 'listItem', children: [] })).toEqual({ lead: '', note: '' });
  });

  it('counts the lead and the note, and the dash not', () => {
    expect(itemWords(itemOf('- **Two words** — three more here.'))).toBe(5);
    expect(itemWords({ type: 'listItem', children: [] })).toBe(0);
  });
});
