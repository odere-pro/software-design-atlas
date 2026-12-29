import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { run } from './exec.js';

function scriptAbove(from: string, script: string): string {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const file = path.join(dir, script);
    if (fs.existsSync(file)) return file;
    if (path.dirname(dir) === dir) throw new Error(`no ${script} at or above ${from}`);
  }
}

export const FM_JSON = scriptAbove(path.dirname(fileURLToPath(import.meta.url)), 'scripts/fm-json.sh');

export type FmValue = string | readonly string[];

export interface FmOptions {
  readonly fields?: readonly string[];
  readonly raw?: boolean;
  readonly lists?: boolean;
}

export const MANY_CHUNK = 2000;

function flags(opts: FmOptions): string[] {
  if (opts.raw === true && opts.lists === true) throw new Error('frontmatter: raw and lists are exclusive');
  return [...(opts.raw === true ? ['--raw'] : []), ...(opts.lists === true ? ['--lists'] : [])];
}

function call(root: string, args: readonly string[], what: string): unknown {
  const r = run('bash', [FM_JSON, ...args], root);
  if (r.status !== 0) throw new Error(`fm-json.sh ${what}: ${r.stderr.trim() || `exit ${r.status}`}`);
  return JSON.parse(r.stdout) as unknown;
}

export function frontmatter(root: string, file: string, opts?: FmOptions & { lists?: false }): Record<string, string>;
export function frontmatter(root: string, file: string, opts: FmOptions & { lists: true }): Record<string, FmValue>;
export function frontmatter(root: string, file: string, opts: FmOptions = {}): Record<string, FmValue> {
  return call(root, [...flags(opts), file, ...(opts.fields ?? [])], file) as Record<string, FmValue>;
}

export function frontmatterMany(
  root: string,
  files: readonly string[],
  opts?: Omit<FmOptions, 'fields'> & { lists?: false },
): Map<string, Record<string, string>>;
export function frontmatterMany(
  root: string,
  files: readonly string[],
  opts: Omit<FmOptions, 'fields'> & { lists: true },
): Map<string, Record<string, FmValue>>;
export function frontmatterMany(
  root: string,
  files: readonly string[],
  opts: Omit<FmOptions, 'fields'> = {},
): Map<string, Record<string, FmValue>> {
  const out = new Map<string, Record<string, FmValue>>();
  for (let i = 0; i < files.length; i += MANY_CHUNK) {
    const chunk = files.slice(i, i + MANY_CHUNK);
    const got = call(root, [...flags(opts), '--many', ...chunk], `--many (${chunk.length} files)`) as Record<
      string,
      Record<string, FmValue>
    >;
    for (const f of chunk) out.set(f, got[f] as Record<string, FmValue>);
  }
  return out;
}

export function listOf(value: FmValue | undefined): readonly string[] | null {
  return Array.isArray(value) ? (value as readonly string[]) : null;
}

export const SOLVES_MAX_WORDS = 20;

export const ASKS_MAX_WORDS = 24;

export const solvesWords = (phrase: string): number => phrase.trim().split(/\s+/).filter((w) => w !== '').length;

export function yamlScalar(s: string): string {
  if (/[\n\r\t]/.test(s)) throw new Error(`frontmatter values are one line: ${JSON.stringify(s)}`);
  const needs =
    s === '' ||
    /[,:#[\]{}"\\]/.test(s) ||
    /^[-?&*!|>'%@`\s]/.test(s) ||
    /\s$/.test(s) ||
    /^(?:true|false|yes|no|on|off|null|~)$/i.test(s) ||
    /^[-+]?(?:\d|\.\d)/.test(s);
  return needs ? `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : s;
}

export function yamlInlineList(items: readonly string[]): string {
  return `[${items.map(yamlScalar).join(', ')}]`;
}

export type FmEntry = readonly [key: string, value: string | readonly string[] | true];

export function printFrontmatter(entries: readonly FmEntry[]): string {
  const lines = entries.map(([key, value]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(key)) throw new Error(`not a frontmatter key: ${key}`);
    if (value === true) return `${key}: true`;
    return `${key}: ${typeof value === 'string' ? yamlScalar(value) : yamlInlineList(value)}`;
  });
  return `---\n${lines.join('\n')}\n---\n`;
}
