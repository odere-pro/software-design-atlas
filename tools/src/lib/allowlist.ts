import fs from 'node:fs';
import path from 'node:path';

import type { GateContext } from './gate.js';
import { globToRegExp } from './glob.js';

export interface AllowEntry {
  name: string;
  match: string;
  reason: string;
  owner?: string;
  since?: string;
}

export function entryProblem(entry: unknown, emptyReason: string, excusing = false): string | null {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return 'is not an object';
  const e = entry as Record<string, unknown>;
  for (const key of ['name', 'match', 'reason'] as const) {
    if (typeof e[key] !== 'string' || (e[key] as string).trim() === '') {
      return key === 'reason' ? emptyReason : `has no ${key}`;
    }
  }
  if (excusing || e['owner'] !== undefined || e['since'] !== undefined) {
    if (typeof e['owner'] !== 'string' || e['owner'].trim() === '') return 'excuses a failure but names no owner';
    if (typeof e['since'] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(e['since'])) {
      return 'excuses a failure but has no since date (year-month-day)';
    }
  }
  return null;
}

export interface ListWords {
  readonly missing: string;
  readonly emptyReason: string;
  readonly excusesFailures?: boolean;
}

export function readAllowlist(ctx: GateContext, file: string, words: ListWords): AllowEntry[] | null {
  const abs = path.join(ctx.root, file);
  if (!fs.existsSync(abs)) {
    ctx.fail(file, `is missing — ${words.missing}`);
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch {
    ctx.fail(file, 'is not valid JSON');
    return null;
  }
  const entries = (parsed as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) {
    ctx.fail(file, 'has no entries array');
    return null;
  }
  let ok = true;
  entries.forEach((entry: unknown, i) => {
    const problem = entryProblem(entry, words.emptyReason, words.excusesFailures === true);
    if (problem === null) return;
    const name = (entry as { name?: unknown } | null)?.name;
    ctx.fail(file, `entry ${typeof name === 'string' && name !== '' ? `"${name}"` : `#${i + 1}`} ${problem}`);
    ok = false;
  });
  return ok ? (entries as AllowEntry[]) : null;
}

export class Allowlist {
  private readonly patterns: { entry: AllowEntry; re: RegExp }[];
  private readonly used = new Set<AllowEntry>();

  constructor(readonly entries: readonly AllowEntry[]) {
    this.patterns = entries.map((entry) => ({ entry, re: globToRegExp(entry.match) }));
  }

  entryFor(thing: string): AllowEntry | undefined {
    const hit = this.patterns.find((p) => p.re.test(thing));
    if (hit === undefined) return undefined;
    this.used.add(hit.entry);
    return hit.entry;
  }

  excuses(thing: string): boolean {
    return this.entryFor(thing) !== undefined;
  }

  get applied(): number {
    return this.used.size;
  }

  unused(): AllowEntry[] {
    return this.entries.filter((e) => !this.used.has(e));
  }
}
