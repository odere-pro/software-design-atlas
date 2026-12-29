import fs from 'node:fs';
import path from 'node:path';

import { errorLine, tidy } from '../gates/check-json.js';
import { run } from './exec.js';
import type { GateContext } from './gate.js';

export type DataRead = { readonly value: unknown; readonly text: string } | 'missing' | 'invalid';

export function readDataJson(ctx: GateContext, rel: string): DataRead {
  const abs = path.join(ctx.root, rel);
  if (!fs.existsSync(abs)) return 'missing';
  const text = fs.readFileSync(abs, 'utf8');
  try {
    return { value: JSON.parse(text) as unknown, text };
  } catch (e) {
    const message = (e as Error).message;
    ctx.fail(rel, `is not valid JSON — ${tidy(message).replace(/\s+/g, ' ')}`, errorLine(message, text));
    return 'invalid';
  }
}

export function needDataObject(ctx: GateContext, rel: string, why: string): Record<string, unknown> | null {
  const read = readDataJson(ctx, rel);
  if (read === 'missing') ctx.fail(rel, `is missing — ${why}`);
  if (typeof read === 'string') return null;
  if (!isObject(read.value)) {
    ctx.fail(rel, 'is not a JSON object');
    return null;
  }
  return read.value;
}

export const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export function pointer(...segments: readonly (string | number)[]): string {
  return segments.map((s) => `/${String(s).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('');
}

export function jsonLines(text: string): Map<string, number> {
  const out = new Map<string, number>();
  let i = 0;
  let line = 1;

  const space = (): void => {
    for (;;) {
      const c = text[i];
      if (c === '\n') line += 1;
      else if (c !== ' ' && c !== '\t' && c !== '\r') return;
      i += 1;
    }
  };
  const string = (): string => {
    const start = i;
    i += 1;
    while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    i += 1;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const more = (): boolean => {
    space();
    i += 1;
    return text[i - 1] === ',';
  };
  const value = (at: string): void => {
    space();
    out.set(at, line);
    const c = text[i];
    if (c === '{' || c === '[') {
      i += 1;
      space();
      if (text[i] === (c === '{' ? '}' : ']')) {
        i += 1;
        return;
      }
      for (let n = 0; ; n += 1) {
        if (c === '{') {
          const key = string();
          space();
          i += 1;
          value(`${at}${pointer(key)}`);
        } else {
          value(`${at}${pointer(n)}`);
        }
        if (!more()) return;
        space();
      }
    }
    if (c === '"') {
      string();
      return;
    }
    while (i < text.length && !/[\s,\]}]/.test(text[i] as string)) i += 1;
  };

  value('');
  return out;
}

export function printData(value: unknown): string {
  const scalar = (v: unknown): boolean => v === null || typeof v !== 'object';
  const fmt = (v: unknown, indent: string): string => {
    if (scalar(v)) return JSON.stringify(v);
    const inner = `${indent}  `;
    if (Array.isArray(v)) {
      if (v.every(scalar)) return `[${v.map((x) => JSON.stringify(x)).join(', ')}]`;
      return `[\n${v.map((x) => inner + fmt(x, inner)).join(',\n')}\n${indent}]`;
    }
    const entries = Object.entries(v as Record<string, unknown>);
    if (entries.length === 0) return '{}';
    return `{\n${entries.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${fmt(x, inner)}`).join(',\n')}\n${indent}}`;
  };
  return `${fmt(value, '')}\n`;
}

export function headDate(root: string): string | null {
  const r = run('git', ['log', '-1', '--format=%cs', 'HEAD'], root);
  const date = r.stdout.trim();
  return r.status === 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

const UPDATED_LINE = /^ {2}"updated": "(\d{4}-\d{2}-\d{2})",$/m;

export function dataDate(root: string, rel: string, print: (updated: string) => string): string | null {
  const abs = path.join(root, rel);
  const current = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  const had = current === null ? undefined : UPDATED_LINE.exec(current)?.[1];
  if (had !== undefined && print(had) === current) return had;
  return headDate(root);
}
