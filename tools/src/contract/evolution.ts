import fs from 'node:fs';
import path from 'node:path';

import { isObject } from '../lib/data-json.js';
import { SCHEMA_DIR, schemaDir } from './contract.js';

export const GOLDEN_DIR = 'tools/src/contract/golden';

export function goldenDir(root: string): string {
  return path.join(root, GOLDEN_DIR);
}

export const HELD_KEYWORDS: readonly string[] = ['$schema', '$id', '$ref', 'const', 'pattern', 'minimum', 'minLength', 'minItems', 'maxItems'];

export interface Violation {
  readonly pointer: string;
  readonly message: string;
}

type Node = Readonly<Record<string, unknown>>;

const segment = (name: string): string => `/${name.replace(/~/g, '~0').replace(/\//g, '~1')}`;

const show = (value: unknown): string => JSON.stringify(value);

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const members = (value: unknown): Node => (isObject(value) ? value : {});

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

function heldProblem(keyword: string, before: unknown, after: unknown): string | null {
  if (same(before, after)) return null;
  if (before === undefined) return `"${keyword}" was added (${show(after)}), so a value that passed may fail now`;
  if (after === undefined) return `"${keyword}" was removed; it was ${show(before)}`;
  return `"${keyword}" changed from ${show(before)} to ${show(after)}`;
}

const typeNames = (type: unknown): string[] | undefined => (type === undefined ? undefined : Array.isArray(type) ? type.map(String) : [String(type)]);

function typeProblem(before: unknown, after: unknown): string | null {
  const was = typeNames(before);
  const is = typeNames(after);
  if (was === undefined && is === undefined) return null;
  if (was === undefined) return `type ${show(after)} was added where there was none`;
  if (is === undefined) return `type was removed; it was ${show(before)}`;
  if (is.some((t) => !was.includes(t) && t !== 'null')) {
    return `type changed from ${show(before)} to ${show(after)}; the only type that may be added is "null"`;
  }
  return was.some((t) => !is.includes(t)) ? `type narrowed from ${show(before)} to ${show(after)}` : null;
}

function compare(was: unknown, is: unknown, at: string, out: Violation[]): void {
  if (!isObject(was) || !isObject(is)) {
    if (!same(was, is)) out.push({ pointer: at, message: `changed from ${show(was)} to ${show(is)}` });
    return;
  }
  const add = (pointer: string, message: string): void => {
    out.push({ pointer, message });
  };

  for (const keyword of HELD_KEYWORDS) {
    const message = heldProblem(keyword, was[keyword], is[keyword]);
    if (message !== null) add(`${at}${segment(keyword)}`, message);
  }

  const type = typeProblem(was['type'], is['type']);
  if (type !== null) add(`${at}/type`, type);

  if (Array.isArray(was['enum'])) {
    if (!Array.isArray(is['enum'])) {
      add(`${at}/enum`, `enum was removed; it listed ${show(was['enum'])}`);
    } else {
      const kept = is['enum'].map(show);
      was['enum'].forEach((value, i) => {
        if (!kept.includes(show(value))) add(`${at}/enum/${String(i)}`, `enum value ${show(value)} was removed`);
      });
    }
  } else if (Array.isArray(is['enum'])) {
    add(`${at}/enum`, 'enum was added where any value passed');
  }

  const needed = new Set(strings(is['required']));
  strings(was['required']).forEach((name, i) => {
    if (!needed.has(name)) add(`${at}/required/${String(i)}`, `"${name}" is no longer required`);
  });

  for (const [keyword, noun] of [['properties', 'property'], ['$defs', 'definition']] as const) {
    const before = members(was[keyword]);
    const after = members(is[keyword]);
    for (const name of Object.keys(before)) {
      const here = `${at}/${keyword}${segment(name)}`;
      if (Object.hasOwn(after, name)) compare(before[name], after[name], here, out);
      else add(here, `${noun} "${name}" was removed`);
    }
    if (keyword === 'properties') {
      const kept = Object.keys(before).filter((name) => Object.hasOwn(after, name));
      const now = Object.keys(after);
      kept.forEach((name, i) => {
        const earlier = kept[i - 1];
        if (earlier !== undefined && now.indexOf(name) < now.indexOf(earlier)) {
          add(`${at}/properties${segment(name)}`, `property "${name}" now comes before "${earlier}", which it follows in the frozen schema`);
        }
      });
    }
  }

  for (const keyword of ['items', 'additionalProperties'] as const) {
    if (Object.hasOwn(was, keyword) && Object.hasOwn(is, keyword)) compare(was[keyword], is[keyword], `${at}/${keyword}`, out);
    else if (Object.hasOwn(was, keyword)) add(`${at}/${keyword}`, `"${keyword}" was removed`);
    else if (Object.hasOwn(is, keyword)) add(`${at}/${keyword}`, `"${keyword}" was added where there was none`);
  }

  for (const keyword of ['oneOf', 'anyOf'] as const) {
    const before = was[keyword];
    const after = is[keyword];
    if (!Array.isArray(before) && !Array.isArray(after)) continue;
    if (!Array.isArray(before)) add(`${at}/${keyword}`, `"${keyword}" was added where there was none`);
    else if (!Array.isArray(after)) add(`${at}/${keyword}`, `"${keyword}" was removed`);
    else {
      before.forEach((branch, i) => {
        if (i < after.length) compare(branch, after[i], `${at}/${keyword}/${String(i)}`, out);
        else add(`${at}/${keyword}/${String(i)}`, `${keyword} branch ${String(i)} was removed`);
      });
    }
  }
}

export function evolutionViolations(frozen: unknown, current: unknown): Violation[] {
  const out: Violation[] = [];
  compare(frozen, current, '', out);
  return out;
}

export function formatViolation(file: string, violation: Violation): string {
  return `${file} ${violation.pointer === '' ? '/' : violation.pointer}: ${violation.message}`;
}

function jsonNames(dir: string): string[] {
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith('.json')).sort() : [];
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  } catch (e) {
    throw new Error(`${file}: is not valid JSON — ${(e as Error).message.replace(/\s+/g, ' ')}`);
  }
}

function fileProblems(root: string, name: string): string[] {
  const file = `${SCHEMA_DIR}/${name}`;
  return evolutionViolations(readJson(path.join(goldenDir(root), name)), readJson(path.join(schemaDir(root), name))).map((v) => formatViolation(file, v));
}

function isFrozen(root: string, name: string): boolean {
  return fs.readFileSync(path.join(goldenDir(root), name)).equals(fs.readFileSync(path.join(schemaDir(root), name)));
}

export function evolutionProblems(root: string): string[] {
  const frozen = jsonNames(goldenDir(root));
  const current = jsonNames(schemaDir(root));
  const problems: string[] = [];
  for (const name of [...new Set([...frozen, ...current])].sort()) {
    if (!current.includes(name)) {
      problems.push(`${GOLDEN_DIR}/${name}: has no schema file ${SCHEMA_DIR}/${name} any more; a published schema is never deleted, a break is a new major version beside it`);
    } else if (!frozen.includes(name)) {
      problems.push(`${SCHEMA_DIR}/${name}: has no frozen copy; a new schema is frozen on purpose, with KB_GOLDEN=update make tools-test T=evolution`);
    } else {
      const broken = fileProblems(root, name);
      if (broken.length > 0) problems.push(...broken);
      else if (!isFrozen(root, name)) problems.push(`${SCHEMA_DIR}/${name}: gained only — refresh the frozen copy with KB_GOLDEN=update make tools-test T=evolution`);
    }
  }
  return problems;
}

export interface Freeze {
  readonly written: readonly string[];
  readonly refused: readonly string[];
}

export function freezeSchemas(root: string): Freeze {
  const written: string[] = [];
  const refused: string[] = [];
  for (const name of jsonNames(schemaDir(root))) {
    const file = path.join(schemaDir(root), name);
    readJson(file);
    const copy = path.join(goldenDir(root), name);
    if (fs.existsSync(copy)) {
      if (isFrozen(root, name)) continue;
      const problems = fileProblems(root, name);
      if (problems.length > 0) {
        refused.push(...problems);
        continue;
      }
    }
    fs.mkdirSync(goldenDir(root), { recursive: true });
    fs.copyFileSync(file, copy);
    written.push(name);
  }
  return { written, refused };
}
