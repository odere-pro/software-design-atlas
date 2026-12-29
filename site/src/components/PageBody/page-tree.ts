import {
  parseMarkdown,
  type BlockNode,
  type MarkdownTree,
} from '@odere-pro/ui-components-kit-markdown';

import type { Fence, PageBody } from './page-body';

export type FenceNode = Extract<BlockNode, { type: 'codeBlock' }> & { readonly fence: Fence };

const childrenOf = (node: BlockNode): BlockNode[][] => {
  if (node.type === 'quote' || node.type === 'callout') return [node.children];
  return node.type === 'list' ? node.items.map((item) => item.children) : [];
};

export function pageTree(body: PageBody, resolve: (address: string) => string): MarkdownTree {
  const tree = parseMarkdown(body.text, { resolve });
  const waiting = [...body.fences];
  const attach = (nodes: BlockNode[]): void => {
    for (const node of nodes) {
      if (node.type === 'codeBlock') {
        const fence = waiting.shift();
        if (fence === undefined)
          throw new Error(`a code block in "${node.place}" has no fence of the page`);
        Object.assign(node, { fence, language: '' });
      }
      for (const children of childrenOf(node)) attach(children);
    }
  };
  attach(tree.children);
  if (waiting.length > 0)
    throw new Error(`${String(waiting.length)} code fences of the page have no block in its tree`);
  return tree;
}
