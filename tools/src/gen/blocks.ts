import fs from 'node:fs';
import path from 'node:path';

import { emit, markers, spliceFile, type Block, type Emitted } from '../lib/generated.js';
import type { GateContext } from '../lib/gate.js';

export const FIX = 'make gen';

export function holdsMarker(root: string, source: string, name: string): boolean {
  const abs = path.join(root, source);
  if (!fs.existsSync(abs)) return false;
  const text = fs.readFileSync(abs, 'utf8');
  return markers(name).some((m) => text.includes(m));
}

export function writePages(ctx: GateContext, pages: readonly { source: string; blocks: readonly Block[] }[]): Emitted[] {
  const out: Emitted[] = [];
  for (const p of pages) {
    const text = spliceFile(ctx, p.source, p.blocks);
    if (text !== null) out.push(emit(ctx, { out: p.source, wanted: text, fixCommand: FIX }));
  }
  return out;
}
