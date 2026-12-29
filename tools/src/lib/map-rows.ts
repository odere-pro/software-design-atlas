import { deriveElements, parseKb } from './kb-attrs.js';

export const MAPS_BLOCKS: ReadonlySet<string | null> = new Set(['mapping', 'matrix']);

export function mapRows(markdown: string): Map<string, string> {
  const body = markdown.replace(/^---\r?\n(?:[^]*?\r?\n)?---[ \t]*(?:\r?\n|$)/, '');
  const rows = new Map<string, string>();
  for (const e of deriveElements(parseKb(body).tree)) {
    if (e.kind === 'row' && e.id !== undefined && MAPS_BLOCKS.has(e.block)) rows.set(e.id, e.text.split(' | ')[0] ?? '');
  }
  return rows;
}
