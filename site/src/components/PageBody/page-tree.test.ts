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
    const tree = pageTree({ text, fences: ['a', 'b', 'c', 'd'].map(fence) }, same);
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
    const tree = pageTree({ text: '[x](a.md)', fences: [] }, (address) => `/base/${address}`);
    expect(JSON.stringify(tree.children)).toContain('/base/a.md');
  });

  it('stops when a fence has no block, or a block has no fence', () => {
    expect(() => pageTree({ text: 'No code.', fences: [fence('a')] }, same)).toThrow(
      '1 code fences',
    );
    expect(() => pageTree({ text: block('a'), fences: [] }, same)).toThrow('no fence');
  });
});
