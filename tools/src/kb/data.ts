import fs from 'node:fs';
import path from 'node:path';

import { STAMP_PREFIX } from '../lib/generated.js';

import { KbError } from './corpus.js';

function isScalar(v: unknown): boolean {
  return v === null || typeof v !== 'object';
}

export function printJson(value: unknown): string {
  const fmt = (v: unknown, indent: string, inList: boolean): string => {
    if (isScalar(v)) return JSON.stringify(v);
    const inner = `${indent}  `;
    if (Array.isArray(v)) {
      if (v.length === 0) return '[]';
      if (v.every(isScalar)) return `[${v.map((x) => JSON.stringify(x)).join(', ')}]`;
      return `[\n${v.map((x) => inner + fmt(x, inner, true)).join(',\n')}\n${indent}]`;
    }
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    if (entries.length === 0) return '{}';
    if (inList && entries.every(([, x]) => isScalar(x))) {
      return `{ ${entries.map(([k, x]) => `${JSON.stringify(k)}: ${JSON.stringify(x)}`).join(', ')} }`;
    }
    return `{\n${entries.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${fmt(x, inner, false)}`).join(',\n')}\n${indent}}`;
  };
  return `${fmt(value, '', false)}\n`;
}

export function printPlain(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function layoutOf(current: string): (value: unknown) => string {
  return printJson(JSON.parse(current)) === current ? printJson : printPlain;
}

export function today(now: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function ownerNote(value: Readonly<Record<string, unknown>>): boolean {
  const note = value['note'];
  return typeof note === 'string' && note.includes(`${STAMP_PREFIX} `);
}

export interface DataFile<T> {
  readonly rel: string;
  readonly current: string;
  readonly value: T;
  readonly print: (value: unknown) => string;
}

export function readData<T>(root: string, rel: string): DataFile<T> {
  let current: string;
  let value: Record<string, unknown>;
  try {
    current = fs.readFileSync(path.join(root, rel), 'utf8');
    value = JSON.parse(current) as Record<string, unknown>;
  } catch (e) {
    throw new KbError(`cannot read ${rel}: ${(e as Error).message}`);
  }
  if (ownerNote(value)) {
    throw new KbError(`${rel} is generated (its note says so): edit the file its note names, then run make gen`);
  }
  return { rel, current, value: value as T, print: layoutOf(current) };
}

export function dataBytes<T extends object>(file: DataFile<T>, value: T, day: string): string {
  const same = file.print({ ...value, updated: (file.value as { updated?: unknown }).updated });
  if (same === file.current) return file.current;
  return file.print({ ...value, updated: day });
}
