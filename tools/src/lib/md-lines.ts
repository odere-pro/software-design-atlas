import { records } from './exec.js';

export type Zone = 'frontmatter' | 'fence' | 'code' | 'body';

export interface MdLine {
  readonly no: number;
  readonly text: string;
  readonly zone: Zone;
}

export const FM_DELIMITER = /^---[ \t]*$/;

const FENCE_OPEN = /^[ \t]*(`{3,}|~{3,})(.*)$/;

const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]/;

const ATX = /^ {0,3}#{1,6}(?:[ \t]|$)/;

export function indentOf(line: string): number {
  let col = 0;
  for (const c of line) {
    if (c === ' ') col += 1;
    else if (c === '\t') col += 4 - (col % 4);
    else break;
  }
  return col;
}

export function mdLines(text: string): MdLine[] {
  const src = records(text).map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  const out: MdLine[] = [];
  let inFm = false;
  let fence: { char: string; length: number } | null = null;
  let inList = false;
  let prev: 'start' | 'blank' | 'block' | 'code' | 'para' = 'start';
  src.forEach((line, i) => {
    const no = i + 1;
    const push = (zone: Zone): void => {
      out.push({ no, text: line, zone });
    };
    if (no === 1 && FM_DELIMITER.test(line)) {
      inFm = true;
      push('frontmatter');
      return;
    }
    if (inFm) {
      if (FM_DELIMITER.test(line)) inFm = false;
      push('frontmatter');
      return;
    }
    if (fence !== null) {
      const close = new RegExp(`^[ \\t]*${fence.char === '`' ? '`' : '~'}{${String(fence.length)},}[ \\t]*$`);
      if (close.test(line)) {
        fence = null;
        prev = 'block';
      }
      push('fence');
      return;
    }
    if (line.trim() === '') {
      prev = 'blank';
      push('body');
      return;
    }
    const indent = indentOf(line);
    if (indent >= 4 && !inList) {
      if (prev === 'para') {
        push('body');
      } else {
        prev = 'code';
        push('code');
      }
      return;
    }
    const open = FENCE_OPEN.exec(line);
    if (open !== null && !((open[1] as string)[0] === '`' && (open[2] as string).includes('`'))) {
      const run = open[1] as string;
      fence = { char: run[0] as string, length: run.length };
      if (indent === 0) inList = false;
      push('fence');
      return;
    }
    if (LIST_ITEM.test(line)) {
      inList = true;
      prev = 'para';
    } else {
      const heading = ATX.test(line);
      if (indent === 0 && (prev === 'blank' || heading)) inList = false;
      prev = heading ? 'block' : 'para';
    }
    push('body');
  });
  return out;
}

export const H1 = /^ {0,3}# /;

export function firstH1(text: string): { no: number; title: string } | null {
  for (const l of mdLines(text)) {
    if (l.zone === 'body' && H1.test(l.text)) {
      return { no: l.no, title: l.text.replace(H1, '').replace(/^[ \t]+|[ \t]+$/g, '') };
    }
  }
  return null;
}

export function hasFrontmatter(text: string): boolean {
  return FM_DELIMITER.test((records(text)[0] ?? '').replace(/\r$/, ''));
}

export function keyLine(lines: readonly MdLine[], key: string): number {
  const at = lines.find((l) => l.zone === 'frontmatter' && l.no > 1 && l.text.startsWith(`${key}:`));
  return at?.no ?? 0;
}

export function blankFrontmatter(text: string): string {
  return mdLines(text)
    .map((l) => (l.zone === 'frontmatter' ? '' : l.text))
    .join('\n');
}

export function outsideCode(text: string): string {
  return mdLines(text)
    .map((l) => (l.zone === 'body' ? l.text : ''))
    .join('\n');
}

const blank = (s: string): string => s.replace(/[^\n]/g, ' ');

export function blankInline(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end !== -1) {
        out += blank(text.slice(i, end + 3));
        i = end + 3;
        continue;
      }
    }
    if (text[i] === '`') {
      let run = 1;
      while (text[i + run] === '`') run += 1;
      const close = new RegExp(`(?<!\`)\`{${String(run)}}(?!\`)`, 'g');
      close.lastIndex = i + run;
      const hit = close.exec(text);
      if (hit !== null && !text.slice(i + run, hit.index).includes('\n\n')) {
        out += blank(text.slice(i, hit.index + run));
        i = hit.index + run;
        continue;
      }
      out += text.slice(i, i + run);
      i += run;
      continue;
    }
    out += text[i] as string;
    i += 1;
  }
  return out;
}

export function linkableText(text: string): string {
  return blankInline(outsideCode(text));
}
