import fs from 'node:fs';
import path from 'node:path';

import { main, type GateContext, type GateSpec } from '../lib/gate.js';

export const FILE = 'docs/inbox.md';
export const CAP = 20;
export const MAX_LINES = 8;
export const CONTRACT = '## When an entry leaves';

export interface Entry {
  readonly line: number;
  readonly length: number;
}

export interface Scan {
  readonly entries: Entry[];
  readonly loose: number[];
  readonly numbered: number[];
}

const FENCE = /^[ \t]*(```|~~~)/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+)(\S?)/;
const INDENTED_HEADING = /^ {1,3}#{1,6}(?:[ \t]|$)/;

export function scan(text: string): Scan {
  const entries: Entry[] = [];
  const loose: number[] = [];
  const numbered: number[] = [];
  let fenced = false;
  let start: number | null = null;
  let n = 0;
  let itemIndent: number | null = null;
  let blank = false;
  let inLadder = false;

  const flush = (): void => {
    if (start !== null) entries.push({ line: start, length: n });
    start = null;
    n = 0;
  };

  text.split('\n').forEach((line, i) => {
    const no = i + 1;
    if (FENCE.test(line)) {
      fenced = !fenced;
      if (start !== null) n += 1;
      return;
    }
    if (fenced) {
      if (start !== null) n += 1;
      return;
    }
    const indent = line.length - line.replace(/^ +/, '').length;
    if (line.startsWith('#') || (INDENTED_HEADING.test(line) && (itemIndent === null || indent < itemIndent))) {
      flush();
      itemIndent = null;
      inLadder = line.trim() === CONTRACT;
      return;
    }
    const item = ITEM.exec(line);
    if (item === null && line.trim() !== '' && blank && itemIndent !== null && indent < itemIndent) itemIndent = null;
    blank = line.trim() === '';
    if (item !== null && (itemIndent === null || indent < itemIndent)) {
      const [, lead, marker, gap, first] = item as unknown as [string, string, string, string, string];
      itemIndent = lead.length + marker.length + (first === '' ? 1 : gap.length);
      if (/\d/.test(marker)) {
        if (!inLadder) numbered.push(no);
      } else if (/^\*\*\S/.test(line.slice(item[0].length - first.length))) {
        flush();
        start = no;
        n = 1;
        return;
      } else {
        loose.push(no);
      }
    }
    if (start !== null && line.trim() !== '') n += 1;
  });
  flush();
  return { entries, loose, numbered };
}

export const spec: GateSpec = {
  name: 'inbox-cap',
  usage: 'usage: check-inbox   (takes no arguments and declares no repair)',
  run(ctx: GateContext): string {
    const abs = path.join(ctx.root, FILE);
    if (!fs.existsSync(abs)) {
      ctx.fail(FILE, 'is missing — every trap with no home is written here, even when there are none');
      return '';
    }
    const text = fs.readFileSync(abs, 'utf8');
    const section = CONTRACT.replace(/^## /, '');

    const contract = text.split('\n').includes(CONTRACT);
    if (!contract) {
      ctx.fail(FILE, `has no "${CONTRACT}" line — that section is the page's contract, holding the exit ladder`);
    }

    const { entries, loose, numbered } = scan(text);
    for (const line of loose) {
      ctx.fail(FILE, 'a top-level bullet that does not open with a bold phrase — an entry states its trap first, in bold', line);
    }
    for (const line of contract ? numbered : []) {
      ctx.fail(FILE, `a numbered item outside "${section}" — an entry is a bullet, and only the exit ladder is numbered`, line);
    }
    if (entries.length > CAP) {
      ctx.fail(
        FILE,
        `${entries.length} entries, cap ${CAP} — retire one before adding one, by the ladder under "${section}"`,
      );
    }
    for (const e of entries) {
      if (e.length > MAX_LINES) {
        ctx.fail(
          FILE,
          `entry is ${e.length} lines, limit ${MAX_LINES} — an entry this long is a fact that wants a home`,
          e.line,
        );
      }
    }

    const longest = entries.reduce((m, e) => Math.max(m, e.length), 0);
    return `[inbox-cap] ${entries.length} of ${CAP} entries, the longest ${longest} lines`;
  },
};

main(spec, import.meta.url);
