import fs from 'node:fs';
import path from 'node:path';

import { gitFiles } from '../lib/exec.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';

export const EXCLUDED = ['tmp/', 'site/dist/', 'site/.astro/'];

export const DATA_DIR = 'docs/data/';

export const HEADER = ['version', 'updated', 'note'] as const;

export function isExcluded(file: string): boolean {
  if (file.split('/').includes('node_modules')) return true;
  return EXCLUDED.some((p) => file.startsWith(p));
}

export function errorLine(message: string, text: string): number | undefined {
  const explicit = /\bline (\d+)\b/.exec(message);
  if (explicit) return Number(explicit[1]);
  const pos = /\bposition (\d+)\b/.exec(message);
  if (!pos) return undefined;
  const offset = Number(pos[1]);
  return text.slice(0, offset).split('\n').length;
}

export function tidy(message: string): string {
  return message
    .replace(/\s*\(?\bat position \d+\b[^)]*\)?/, '')
    .replace(/\s*in JSON\b/, '')
    .trim();
}

export function headerProblem(value: unknown): string | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return 'is not a JSON object, so it cannot open with the source header version, updated, note';
  }
  const record = value as Record<string, unknown>;
  const first = Object.keys(record).slice(0, HEADER.length);
  if (first.join(',') !== HEADER.join(',')) {
    return (
      `opens with ${first.length === 0 ? 'no keys' : first.join(', ')} — a data file opens with ` +
      'version, updated, note, in that order, before any data'
    );
  }
  if (!Number.isInteger(record['version'])) return 'version is not an integer';
  const updated = record['updated'];
  if (typeof updated !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(updated) || Number.isNaN(Date.parse(updated))) {
    return 'updated is not a year-month-day date';
  }
  const note = record['note'];
  if (typeof note !== 'string' || note.trim() === '') {
    return 'note is empty — say who reads this file, what they derive, and what an editor owes';
  }
  return null;
}

export const spec: GateSpec = {
  name: 'json-sanity',
  usage: 'usage: check-json [file…]   (no arguments: every JSON file git can see)',
  positional: true,
  run(ctx: GateContext): string {
    for (const f of ctx.args) {
      if (!fs.existsSync(path.join(ctx.root, f))) throw new UsageError(`no such file: ${f}`);
    }
    const files =
      ctx.args.length > 0
        ? ctx.args.filter((f) => f.endsWith('.json') && !isExcluded(f))
        : gitFiles(ctx.root, ['*.json', '**/*.json']).filter((f) => !isExcluded(f));

    if (ctx.args.length === 0 && files.length === 0) {
      ctx.failLine('no JSON files found — the scan set is wrong');
      return '';
    }

    let scanned = 0;
    let headers = 0;
    for (const f of files) {
      const abs = path.join(ctx.root, f);
      let text: string;
      try {
        if (!fs.statSync(abs).isFile()) continue;
        text = fs.readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      scanned += 1;
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch (e) {
        const message = (e as SyntaxError).message;
        ctx.fail(f, `is not valid JSON: ${tidy(message)}`, errorLine(message, text));
        continue;
      }
      if (!f.startsWith(DATA_DIR)) continue;
      headers += 1;
      const problem = headerProblem(value);
      if (problem !== null) ctx.fail(f, problem, 1);
    }

    return `[json-sanity] ${scanned} JSON files parse; ${headers} data files open with their source header`;
  },
};

main(spec, import.meta.url);
