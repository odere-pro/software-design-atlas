import fs from 'node:fs';
import path from 'node:path';

import { ASKS_MAX_WORDS, listOf, SOLVES_MAX_WORDS, solvesWords, type FmValue } from '../lib/frontmatter.js';
import { buildProblems } from '../lib/build-shape.js';
import { descriptionProblems } from '../lib/description-shape.js';
import { examplesProblems } from '../lib/examples-shape.js';
import { COSTS_KIND, explainProblems } from '../lib/explain-shape.js';
import { growthProblems } from '../lib/growth-shape.js';
import { selfcheckProblems } from '../lib/selfcheck-shape.js';
import { usecasesProblems } from '../lib/usecases-shape.js';
import type { Nodes, RootContent } from '../lib/kb-attrs.js';
import { Ratchets, type RatchetEntry } from '../lib/ratchet.js';
import { sidesOf } from '../lib/render-relations.js';

import { readJsonFile, type ContentModel, type Corpus, type Page } from './corpus.js';
import { parsePage, stripFrontmatter, type PageDoc } from './page.js';
import { tagListProblems, tagRules, type TagRules } from './tags.js';

export interface Finding {
  readonly page: string;
  readonly rule: string | null;
  readonly line: number | null;
  readonly message: string;
}

export function findingText(f: Finding): string {
  return `${f.page}: ${f.line === null ? '' : `line ${String(f.line)}: `}${f.rule === null ? '' : `${f.rule} `}${f.message}`;
}

export const DESCRIPTION_MAX = 160;

export function descriptionLengthProblem(description: string): string | null {
  const length = [...description].length;
  return length > DESCRIPTION_MAX ? `description is ${String(length)} characters — ${String(DESCRIPTION_MAX)} is where search results cut off` : null;
}

export function blockProblems(present: readonly string[], want: readonly string[], optional: readonly string[]): string[] {
  const problems: string[] = [];
  for (const b of want) if (!present.includes(b) && !optional.includes(b)) problems.push(`missing block "${b}"`);
  for (const b of present) if (!want.includes(b)) problems.push(`unknown block "${b}"`);
  const ordered = present.filter((b) => want.includes(b));
  if (ordered.join(' ') !== want.filter((b) => present.includes(b)).join(' ')) problems.push(`blocks out of order: ${present.join(' ')}`);
  return problems;
}

const SHAPE_ALLOWLIST = 'docs/data/allow/kb-shape.json';

export function shapeRatchets(root: string): Ratchets {
  try {
    const text = fs.readFileSync(path.join(root, SHAPE_ALLOWLIST), 'utf8');
    if (ratchetCache?.text !== text) {
      const entries = (JSON.parse(text) as { entries?: { match?: unknown }[] }).entries;
      ratchetCache = { text, ratchets: new Ratchets((entries ?? []).filter((e) => typeof e.match === 'string') as RatchetEntry[]) };
    }
    return ratchetCache.ratchets;
  } catch {
    return new Ratchets([]);
  }
}

let ratchetCache: { text: string; ratchets: Ratchets } | undefined;

function shapeMessages(doc: PageDoc, kind: string, source: string, ratchets: Ratchets): { rule: string; message: string }[] {
  const out: { rule: string; message: string }[] = [];
  const explain = doc.blocks.find((x) => x.name === 'explain');
  if (explain !== undefined) {
    for (const p of explainProblems(explain.nodes, { costsRequired: kind === COSTS_KIND })) {
      if (p.ratchet === null || !ratchets.excuses(p.ratchet, source)) out.push({ rule: 'KB-014', message: p.message });
    }
  }
  const description = doc.blocks.find((x) => x.name === 'description');
  if (description !== undefined) {
    for (const p of descriptionProblems(description.nodes)) if (!ratchets.excuses('description', source, p.words)) out.push({ rule: 'KB-015', message: p.message });
  }
  const selfcheck = doc.blocks.find((x) => x.name === 'selfcheck');
  if (selfcheck !== undefined) {
    for (const p of selfcheckProblems(selfcheck.nodes)) out.push({ rule: 'KB-016', message: p.message });
  }
  const examples = doc.blocks.find((x) => x.name === 'examples');
  if (examples !== undefined) {
    for (const p of examplesProblems(examples.nodes)) out.push({ rule: 'KB-017', message: p.message });
  }
  const usecases = doc.blocks.find((x) => x.name === 'usecases');
  if (usecases !== undefined) {
    for (const p of usecasesProblems(usecases.nodes)) out.push({ rule: 'KB-018', message: p.message });
  }
  const build = doc.blocks.find((x) => x.name === 'build');
  if (build !== undefined) {
    for (const p of buildProblems(build.nodes)) out.push({ rule: 'KB-019', message: p.message });
  }
  const growth = doc.blocks.find((x) => x.name === 'growth');
  if (growth !== undefined) {
    for (const p of growthProblems(growth.nodes)) out.push({ rule: 'KB-020', message: p.message });
  }
  return out;
}

function sketchProblems(doc: PageDoc, langs: readonly string[], only: ContentModel['sketchOnly'], kind: string, area: string): string[] {
  const out: string[] = [];
  const fences = (nodes: readonly Nodes[], acc: { lang: string }[] = []): { lang: string }[] => {
    for (const n of nodes) {
      if (n.type === 'code' && n.lang !== 'mermaid') acc.push({ lang: n.lang ?? '' });
      if ('children' in n) fences(n.children as Nodes[], acc);
    }
    return acc;
  };
  const sketch = doc.blocks.find((b) => b.name === 'sketch');
  if (sketch !== undefined && fences(sketch.nodes).some((f) => f.lang === '')) out.push('sketch code does not name its language');
  for (const f of fences(doc.tree.children as RootContent[])) {
    if (f.lang !== '' && !langs.includes(f.lang)) out.push(`sketch language "${f.lang}" is not in the closed vocabulary (${langs.join('/')})`);
    const rule = only[f.lang];
    if (rule !== undefined && (kind !== rule.kind || area !== rule.area)) out.push(`sketch language "${f.lang}" is for ${rule.kind} pages of area ${rule.area} only — write this sketch in typescript`);
  }
  return out;
}

function listProblem(key: string, v: FmValue | undefined): string | null {
  if (v === undefined) return null;
  const l = listOf(v);
  if (l === null || l.some((x) => x.trim() === '')) return `${key} must be an inline list of non-empty strings`;
  return null;
}

function solvesLengthProblem(v: FmValue | undefined): string | null {
  const long = (v === undefined ? null : listOf(v))?.find((x) => solvesWords(x) > SOLVES_MAX_WORDS);
  return long === undefined ? null : `a solves phrase is ${solvesWords(long)} words; say the one problem in ${SOLVES_MAX_WORDS} or fewer: "${long}"`;
}

function asksLengthProblem(v: FmValue | undefined): string | null {
  const long = (v === undefined ? null : listOf(v))?.find((x) => solvesWords(x) > ASKS_MAX_WORDS);
  return long === undefined ? null : `an asks question is ${solvesWords(long)} words; ask the one thing in ${ASKS_MAX_WORDS} or fewer: "${long}"`;
}

export function pageFindings(
  corpus: Corpus,
  page: Page,
  fm: Readonly<Record<string, FmValue>>,
  text: string,
  rules: TagRules,
  doc: PageDoc = parsePage(text),
): Finding[] {
  const out: Finding[] = [];
  const add = (rule: string | null, line: number | null, message: string): void => {
    out.push({ page: page.slug, rule, line, message });
  };
  const p = (m: string): void => add(null, null, m);
  const s = (k: string): string => (typeof fm[k] === 'string' ? (fm[k] as string) : '');
  if (s('title').trim() === '') p('frontmatter has no title');
  if (s('description').trim() === '') p('frontmatter has no description');
  const long = descriptionLengthProblem(s('description'));
  if (long !== null) p(long);
  if (s('area') !== page.area) p(`frontmatter area "${s('area')}" but the structure file lists it under "${page.area}"`);
  for (const key of ['aliases', 'tags', 'solves', 'asks']) {
    const m = listProblem(key, fm[key]);
    if (m !== null) p(m);
  }
  const longSolves = solvesLengthProblem(fm['solves']);
  if (longSolves !== null) p(longSolves);
  const longAsk = asksLengthProblem(fm['asks']);
  if (longAsk !== null) p(longAsk);
  const tags = listOf(fm['tags']) ?? [];
  for (const t of tags) if (!rules.terms.has(t)) p(`tag "${t}" is not in the closed vocabulary`);
  if (tags.length < 2 || tags.length > 5) p(`tags carries ${tags.length} tag(s); a page needs 2-5`);
  for (const m of tagListProblems(tags, rules)) p(m);

  const fmLines = text.split('\n').length - stripFrontmatter(text).split('\n').length;
  for (const pr of doc.problems) add(null, (pr.line as number) + fmLines, pr.message);

  const kind = corpus.model.kinds.find((k) => k.id === page.kind) as { blocks: readonly string[]; optional: readonly string[] };
  for (const m of blockProblems(doc.blocks.map((b) => b.name), kind.blocks, kind.optional)) p(m);
  for (const m of shapeMessages(doc, page.kind, page.source, shapeRatchets(corpus.root))) add(m.rule, null, m.message);
  for (const m of sketchProblems(doc, corpus.model.sketchLangs, corpus.model.sketchOnly, page.kind, page.area)) p(m);

  let sides: ReturnType<typeof sidesOf> = [];
  try {
    sides = sidesOf(page.slug, corpus.relations, corpus.model.verbs);
  } catch (e) {
    p((e as Error).message);
  }
  for (const side of sides) {
    if (corpus.model.verbs[side.verb] === undefined) p(`unknown relation verb "${side.verb}"`);
    if (corpus.page(side.to) === undefined) p(`relation "${side.verb}" names no page "${side.to}"`);
  }
  return out;
}

export function pageProblems(corpus: Corpus, page: Page, fm: Readonly<Record<string, FmValue>>, text: string, rules: TagRules, doc?: PageDoc): string[] {
  return pageFindings(corpus, page, fm, text, rules, doc).map(findingText);
}

export function validateFindings(corpus: Corpus, pages: readonly Page[], docOf: (p: Page) => PageDoc = (p) => parsePage(corpus.text(p.slug))): Finding[] {
  const rules = tagRules(readJsonFile(corpus.root, 'docs/data/tags.json')['terms']);
  return pages.flatMap((page) => pageFindings(corpus, page, corpus.frontmatter(page.slug), corpus.text(page.slug), rules, docOf(page)));
}

export function validatePages(corpus: Corpus, pages: readonly Page[], docOf?: (p: Page) => PageDoc): string[] {
  return validateFindings(corpus, pages, docOf).map(findingText);
}
