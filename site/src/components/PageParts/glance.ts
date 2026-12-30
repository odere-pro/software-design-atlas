import type { Block, BodyNode, GroupNode } from '../../../../tools/src/lib/kb-record';

export type GlancePolarity = 'when' | 'avoid';

export interface GlanceGroup {
  readonly label: string;
  readonly points: readonly string[];
}

export interface Glance extends Readonly<Record<GlancePolarity, GlanceGroup>> {
  readonly block: string;
  readonly title: string;
}

const isGroup = (node: BodyNode): node is GroupNode => node.type === 'group';

function groupOf(block: Block, polarity: GlancePolarity): GlanceGroup | null {
  const group = block.content
    .filter(isGroup)
    .find(({ fact, value }) => fact === 'polarity' && value === polarity);
  if (group === undefined) return null;
  const points = group.content.flatMap((node) =>
    node.type === 'list' ? node.items.map((item) => item.lead ?? item.text) : [],
  );
  return points.length === 0 ? null : { label: group.heading.text, points };
}

export function glanceOf(blocks: readonly Block[]): Glance | null {
  for (const block of blocks) {
    const when = groupOf(block, 'when');
    const avoid = groupOf(block, 'avoid');
    if (when !== null && avoid !== null)
      return { block: block.id, title: block.heading.text, when, avoid };
  }
  return null;
}
