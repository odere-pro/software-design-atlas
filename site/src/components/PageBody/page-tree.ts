import {
  parseMarkdown,
  type BlockNode,
  type MarkdownTree,
} from '@odere-pro/ui-components-kit-markdown';

import { markLeads } from './leads';
import type { Fence, PageBody } from './page-body';
import { iconOf } from './tones';

export type FenceNode = Extract<BlockNode, { type: 'codeBlock' }> & { readonly fence: Fence };

const childrenOf = (node: BlockNode): BlockNode[][] => {
  if (node.type === 'quote' || node.type === 'callout') return [node.children];
  return node.type === 'list' ? node.items.map((item) => item.children) : [];
};

export function pageTree(body: PageBody, resolve: (address: string) => string): MarkdownTree {
  const tree = parseMarkdown(body.text, { resolve });
  const waiting = [...body.fences];
  const tones = [...body.tones];
  const attach = (nodes: BlockNode[]): void => {
    for (const node of nodes) {
      if (node.type === 'codeBlock') {
        const fence = waiting.shift();
        if (fence === undefined)
          throw new Error(`a code block in "${node.place}" has no fence of the page`);
        Object.assign(node, { fence, language: '' });
      }
      if (node.type === 'callout') {
        const facts = tones.shift();
        if (facts === undefined)
          throw new Error(`the note "${node.label}" has no group of the page`);
        const [heading, ...rest] = node.children;
        if (heading?.type !== 'heading')
          throw new Error(`the note "${facts.label}" does not start with its heading`);
        Object.assign(node, {
          label: facts.label,
          icon: iconOf(facts.tone),
          tone: facts.tone,
          anchor: heading.id,
          children: rest,
        });
      }
      for (const children of childrenOf(node)) attach(children);
    }
  };
  attach(tree.children);
  if (waiting.length > 0)
    throw new Error(`${String(waiting.length)} code fences of the page have no block in its tree`);
  if (tones.length > 0)
    throw new Error(`${String(tones.length)} groups of the page have no note in its tree`);
  markLeads(tree.children);
  return tree;
}
