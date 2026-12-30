import { parseMarkdown, type BlockNode } from '@odere-pro/ui-components-kit-markdown';
import { describe, expect, it } from 'vitest';

import { LEAD_DASH, markLeads } from './leads';

const LONG = 'The text of this item is long enough to fill more than one line of a page. '.repeat(
  2,
);
const treeOf = (text: string): BlockNode[] =>
  parseMarkdown(text, { resolve: (address) => address }).children;
const marked = (text: string): string => {
  const nodes = treeOf(text);
  markLeads(nodes);
  return JSON.stringify(nodes);
};

describe('markLeads', () => {
  it('marks the lead of each item of a long list and takes the dash out of the text', () => {
    const out = marked(`- **Heroku** — ${LONG}{#a-1}\n- **Render** — ${LONG}{#a-2}`);
    expect(out.match(/"lead":true/g)).toHaveLength(2);
    expect(out).not.toContain(LEAD_DASH);
    expect(out).toContain('"text":"The text of this item');
  });

  it('gives a list with leads more space between its items', () => {
    const nodes = treeOf(`- **Heroku** — ${LONG}\n- **Render** — ${LONG}`);
    markLeads(nodes);
    expect(nodes[0]).toMatchObject({ type: 'list', spread: true });
  });

  it('leaves a list of short items as it is', () => {
    const text = '- **Fast** — one line.\n- **Small** — one line.';
    expect(marked(text)).toBe(JSON.stringify(treeOf(text)));
  });

  it('leaves a list as it is when one item has no lead', () => {
    const text = `- **Heroku** — ${LONG}\n- ${LONG}`;
    expect(marked(text)).toBe(JSON.stringify(treeOf(text)));
  });

  it('leaves a list as it is when the bold words start a sentence', () => {
    const text = `- **A single flag** would do. ${LONG}\n- **Render** — ${LONG}`;
    expect(marked(text)).toBe(JSON.stringify(treeOf(text)));
  });

  it('leaves an item as it is when it starts with a code block', () => {
    const text = '- ```text\n  x\n  ```';
    expect(marked(text)).toBe(JSON.stringify(treeOf(text)));
  });

  it('counts the words of a link and of code in the length of an item', () => {
    const link = `[${LONG.trim()}](x.md)`;
    expect(marked(`- **One** — ${link}`)).toContain('"lead":true');
    expect(marked(`- **One** — \`${LONG.trim()}\``)).toContain('"lead":true');
  });

  it('counts no length for a line break in an item', () => {
    const half = LONG.slice(0, 70);
    const text = `- **Heroku** — ${half}  \n  ${half}\n- **Render** — ${half}  \n  ${half}`;
    expect(JSON.stringify(treeOf(text))).toContain('"type":"break"');
    expect(marked(text).match(/"lead":true/g)).toHaveLength(2);
  });

  it('reads the lists inside a quote, a note and an item', () => {
    const list = `- **Heroku** — ${LONG}`;
    expect(marked(`> ${list}`)).toContain('"lead":true');
    expect(marked(`> [!NOTE]\n> ${list}`)).toContain('"lead":true');
    expect(marked(`- Outer\n\n  ${list}`)).toContain('"lead":true');
  });

  it('does nothing to a page with no list', () => {
    const text = 'A paragraph.\n\n## A heading';
    expect(marked(text)).toBe(JSON.stringify(treeOf(text)));
  });
});
