import fs from 'node:fs';
import path from 'node:path';

import { frontmatterMany, listOf, type FmValue } from './frontmatter.js';
import { globToRegExp } from './glob.js';

export const RULES_DIR = '.claude/rules';

export const CORE_RULES: Readonly<Record<string, string>> = {
  claims: 'claims.md',
  comment: 'code-comments.md',
  page: 'page-schema.md',
  component: 'component-authoring.md',
  workflow: 'workflow-edits.md',
};

export interface RuleFrontmatter {
  description?: string;
  paths?: string[] | 'malformed';
  act?: string;
}

export function ruleFrontmatter(fields: Readonly<Record<string, FmValue>>): RuleFrontmatter | null {
  if (Object.keys(fields).length === 0) return null;
  const out: RuleFrontmatter = {};
  const { description, act, paths } = fields;
  if (typeof description === 'string') out.description = description;
  if (typeof act === 'string') out.act = act;
  if (paths !== undefined) {
    const globs = listOf(paths);
    out.paths = globs !== null && globs.length > 0 && globs.every((g) => g !== '') ? [...globs] : 'malformed';
  }
  return out;
}

export interface Rule {
  readonly file: string;
  readonly fm: RuleFrontmatter | null;
}

export function readRules(root: string): Rule[] {
  const dir = path.join(root, RULES_DIR);
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => `${RULES_DIR}/${e.name}`)
    .sort();
  return [...frontmatterMany(root, files, { lists: true })].map(([file, fields]) => ({ file, fm: ruleFrontmatter(fields) }));
}

export function rulesWithoutPaths(rules: readonly Rule[]): string[] {
  return rules.filter((r) => r.fm?.paths === undefined).map((r) => r.file);
}

export interface RuleProblem {
  readonly file: string;
  readonly what: string;
}

const isCore = (file: string): boolean => Object.values(CORE_RULES).includes(path.posix.basename(file));

export function ruleProblems(rules: readonly Rule[]): RuleProblem[] {
  const out: RuleProblem[] = [];
  for (const { file, fm } of rules) {
    if (fm === null) {
      out.push({ file, what: 'has no frontmatter — a rule opens with description and paths' });
      continue;
    }
    if (fm.description === undefined || fm.description === '') {
      out.push({ file, what: 'has no description — say what the rule holds and when it applies' });
    }
    if (fm.paths === 'malformed') {
      out.push({ file, what: 'paths is not an inline list of globs — write paths: ["a/**", "b.md"]' });
    } else if (fm.paths !== undefined) {
      for (const g of fm.paths) {
        try {
          globToRegExp(g);
        } catch {
          out.push({ file, what: `paths holds a glob that does not compile: ${g}` });
        }
      }
    } else if (isCore(file)) {
      out.push({ file, what: 'is a core rule with no paths — it would load in every session' });
    } else if (fm.act === undefined || fm.act === '') {
      out.push({ file, what: 'has no paths and names no act — give it paths, or an act key naming the act it governs' });
    }
  }
  return out;
}

export function scopeOf(rule: Rule, files: readonly string[]): string[] {
  const globs = Array.isArray(rule.fm?.paths) ? rule.fm.paths : [];
  const res = globs.map((g) => globToRegExp(g));
  return files.filter((f) => res.some((re) => re.test(f)));
}
