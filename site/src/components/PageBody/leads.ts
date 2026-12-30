import type { BlockNode, InlineNode } from '@odere-pro/ui-components-kit-markdown';

type Strong = Extract<InlineNode, { type: 'emphasis' | 'strong' | 'deleted' }>;
type Text = Extract<InlineNode, { type: 'text' }>;
type List = Extract<BlockNode, { type: 'list' }>;

export type LeadNode = Strong & { readonly lead?: boolean };

interface Lead {
  readonly strong: Strong;
  readonly text: Text;
  readonly length: number;
}

export const LEAD_DASH = ' — ';

const LONG_ITEM = 120;

const lengthOf = (nodes: readonly InlineNode[]): number =>
  nodes.reduce((sum, node) => {
    if ('children' in node) return sum + lengthOf(node.children);
    return sum + ('text' in node ? node.text.length : 0);
  }, 0);

function leadOf(blocks: readonly BlockNode[]): Lead | undefined {
  const first = blocks[0];
  if (first?.type !== 'paragraph' && first?.type !== 'plain') return undefined;
  const [strong, text, ...rest] = first.children.filter((node) => node.type !== 'anchor');
  if (strong?.type !== 'strong' || text?.type !== 'text' || !text.text.startsWith(LEAD_DASH))
    return undefined;
  return { strong, text, length: lengthOf([text, ...rest]) - LEAD_DASH.length };
}

function markList(list: List): void {
  const leads = list.items.flatMap((item) => leadOf(item.children) ?? []);
  const length = leads.reduce((sum, lead) => sum + lead.length, 0);
  if (leads.length < list.items.length || length < LONG_ITEM * leads.length) return;
  for (const { strong, text } of leads) {
    Object.assign(strong, { lead: true });
    text.text = text.text.slice(LEAD_DASH.length);
  }
  list.spread = true;
}

export function markLeads(nodes: readonly BlockNode[]): void {
  for (const node of nodes) {
    if (node.type === 'quote' || node.type === 'callout') markLeads(node.children);
    if (node.type !== 'list') continue;
    markList(node);
    for (const item of node.items) markLeads(item.children);
  }
}
