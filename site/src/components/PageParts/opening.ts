import type { InlineNode, MarkdownTree } from '@odere-pro/ui-components-kit-markdown';

const isPlain = (node: InlineNode): node is Extract<InlineNode, { type: 'text' }> =>
  node.type === 'text';

export function openingOf(tree: MarkdownTree): { lead: string; tree: MarkdownTree } {
  const [first, ...children] = tree.children;
  if (first?.type !== 'paragraph' || !first.children.every(isPlain)) return { lead: '', tree };
  return {
    lead: first.children
      .map(({ text }) => text)
      .join('')
      .replace(/\s+/g, ' ')
      .trim(),
    tree: { ...tree, children },
  };
}
