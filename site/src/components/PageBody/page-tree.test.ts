import { describe, expect, it } from 'vitest';

import type { Fence } from './page-body';
import { pageTree, type FenceNode } from './page-tree';

const same = (address: string): string => address;
const fence = (code: string): Fence => ({
  id: null,
  lang: 'ts',
  code,
  summary: '',
  caption: '',
  wide: false,
});
const block = (code: string, indent = ''): string =>
  ['```text', code, '```'].map((line) => `${indent}${line}`).join('\n');

describe('pageTree', () => {
  it('gives each code block its fence in page order, inside a list and a quote too', () => {
    const text = [
      block('a'),
      `- item\n\n${block('b', '  ')}`,
      `> said\n>\n${block('c', '> ')}`,
      '## Next {#next}',
      block('d'),
    ].join('\n\n');
    const tree = pageTree({ text, fences: ['a', 'b', 'c', 'd'].map(fence), tones: [] }, same);
    const found: [string, string][] = [];
    const visit = (value: unknown): void => {
      if (value === null || typeof value !== 'object') return;
      const node = value as FenceNode;
      if (node.type === 'codeBlock') found.push([node.text, node.fence.code]);
      else Object.values(value).forEach(visit);
    };
    visit(tree.children);
    expect(found).toEqual([
      ['a', 'a'],
      ['b', 'b'],
      ['c', 'c'],
      ['d', 'd'],
    ]);
    expect(tree.sections).toEqual([{ id: 'next', label: 'Next' }]);
  });

  it('resolves each address', () => {
    const tree = pageTree(
      { text: '[x](a.md)', fences: [], tones: [] },
      (address) => `/base/${address}`,
    );
    expect(JSON.stringify(tree.children)).toContain('/base/a.md');
  });

  it('stops when a fence has no block, or a block has no fence', () => {
    expect(() => pageTree({ text: 'No code.', fences: [fence('a')], tones: [] }, same)).toThrow(
      '1 code fences',
    );
    expect(() => pageTree({ text: block('a'), fences: [], tones: [] }, same)).toThrow('no fence');
  });

  it('gives each note the word, the icon and the tone of its group, in page order', () => {
    const text = `> [!NOTE]\n>\n> ### Good\n>\n> One.\n\n- item\n\n  > [!NOTE]\n  >\n  > ### Bad\n  >\n  > Two.\n\n${block('a')}`;
    const tree = pageTree(
      {
        text,
        fences: [fence('a')],
        tones: [
          { label: 'Good', tone: 'good' },
          { label: 'Bad', tone: 'bad' },
        ],
      },
      same,
    );
    const out = JSON.stringify(tree.children);
    expect(out).toContain('"icon":"check","label":"Good"');
    expect(out).toContain('"tone":"good"');
    expect(out).toContain('"icon":"error","label":"Bad"');
    expect(out).toContain('"tone":"bad"');
  });

  it('keeps the address of the heading of a group on its note, and takes the heading out', () => {
    const note = '> [!NOTE]\n>\n> ### Good\n>\n> One.';
    const tree = pageTree(
      {
        text: `${note}\n\n${note}`,
        fences: [],
        tones: [
          { label: 'Good', tone: 'good' },
          { label: 'Good', tone: 'good' },
        ],
      },
      same,
    );
    const out = JSON.stringify(tree.children);
    expect(out.match(/"anchor":"[^"]+"/g)).toEqual(['"anchor":"good"', '"anchor":"good-1"']);
    expect(out).not.toContain('"type":"heading"');
  });

  it('stops when a note has no group, or a group has no note', () => {
    expect(() => pageTree({ text: '> [!NOTE]\n> One.', fences: [], tones: [] }, same)).toThrow(
      'has no group',
    );
    expect(() =>
      pageTree(
        { text: '> [!NOTE]\n> One.', fences: [], tones: [{ label: 'Good', tone: 'good' }] },
        same,
      ),
    ).toThrow('the note "Good" does not start with its heading');
    expect(() =>
      pageTree({ text: 'One.', fences: [], tones: [{ label: 'Good', tone: 'good' }] }, same),
    ).toThrow('1 groups');
  });

  it('sets the name of each item of a long list apart', () => {
    const long = 'The text of this item is long enough to fill more than one line. '.repeat(3);
    const tree = pageTree(
      { text: `- **Heroku** — ${long}\n- **Render** — ${long}`, fences: [], tones: [] },
      same,
    );
    expect(JSON.stringify(tree.children).match(/"lead":true/g)).toHaveLength(2);
  });
});
