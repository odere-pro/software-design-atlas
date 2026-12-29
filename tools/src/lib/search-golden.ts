/**
 * The golden set, docs/data/search-golden.json: queries written by authors who
 * never saw how search ranks, each with graded answers a second reader judged.
 * It is the measure a retrieval change is proved on, so this module holds what
 * keeps it honest: the shape of a case, and the rule that a committed case
 * never changes.
 *
 * A case is an object:
 *
 *   id       g001, g002, …  the case's name, unique, never reused
 *   q        the query as its author typed it, punctuation and all
 *   split    tune     a change may be tuned on it
 *            holdout  measured once per change, and never tuned on
 *   form     question, symptom, brief, lookup, versus, or none
 *   answers  {page id: grade}  3 the page that answers best, 2 a page that
 *            also answers, 1 a page worth reading beside the answer
 *   block    <page>#<block>, optional: the block of a page graded 3 whose text
 *            answers the query
 *   retired  optional: a sentence saying why the case is no longer measured
 *
 * A `none` case is a query no page answers: its `answers` is empty and it has
 * no `block`. Every other case names at least one page graded 3.
 *
 * The file also holds `version`, `updated` and `note`.
 *
 * A committed case is frozen. Its `id`, `q`, `split`, `form` and `block` stay
 * as committed, and so does every grade it holds; a case is never removed.
 * Two things may be added to it. `answers` may gain a page, since a lane can
 * surface a relevant page no judge was shown, and a missing grade would count
 * against the lane that found it. And a case that is wrong, or whose page is
 * gone, may gain `retired`: from then on it is not measured, its answers are
 * not checked, and a new case may carry its query. A `retired` once committed
 * stays as it is.
 *
 * usage: import { goldenShapeFindings, goldenFrozenFindings, GOLDEN_SRC } from '../lib/search-golden.js'
 */

import { isObject } from './data-json.js';

/** The golden set's path from the repository root. */
export const GOLDEN_SRC = 'docs/data/search-golden.json';

/** The halves of the set: the one a change may be tuned on, and the one it is only measured on. */
export const SPLITS = ['tune', 'holdout'] as const;

/** A half of the golden set. */
export type Split = (typeof SPLITS)[number];

/** How a query is worded; `none` is a query no page answers. */
export const FORMS = ['question', 'symptom', 'brief', 'lookup', 'versus', 'none'] as const;

/** A query's wording. */
export type Form = (typeof FORMS)[number];

/** The highest grade an answer takes: the page that answers the query best. */
export const BEST = 3;

/** One case of the golden set. */
export interface GoldenCase {
  readonly id: string;
  readonly q: string;
  readonly split: Split;
  readonly form: Form;
  readonly answers: Readonly<Record<string, number>>;
  readonly block?: string;
  /** Why the case is no longer measured; absent on a live case. */
  readonly retired?: string;
}

const KEYS = new Set(['id', 'q', 'split', 'form', 'answers', 'block', 'retired']);
const BLOCK = /^([^#]+)#([^#]+)$/;
const ID = /^g\d{3,}$/;

/** Every way one case's `answers` and `block` are wrong, one message each; empty when they hold. */
function answerFindings(c: Record<string, unknown>, name: string, known: ReadonlySet<string>, blocksOf?: (page: string) => ReadonlySet<string>): string[] {
  const answers = c['answers'];
  if (!isObject(answers)) return [`${name}: \`answers\` is not an object of page id → grade`];
  const out: string[] = [];
  for (const [id, grade] of Object.entries(answers)) {
    if (!known.has(id)) out.push(`${name}: \`answers\` names "${id}", which is no page`);
    if (!Number.isInteger(grade) || (grade as number) < 1 || (grade as number) > BEST) out.push(`${name}: \`answers\` gives "${id}" the grade ${JSON.stringify(grade)}, not 1, 2 or ${String(BEST)}`);
  }
  const best = Object.entries(answers).filter(([, grade]) => grade === BEST).map(([id]) => id);
  const block = c['block'];
  if (c['form'] === 'none') {
    if (Object.keys(answers).length > 0) out.push(`${name}: a \`none\` case is a query no page answers; its \`answers\` must be empty`);
    if (block !== undefined) out.push(`${name}: a \`none\` case has no \`block\``);
    return out;
  }
  if (best.length === 0) out.push(`${name}: no answer is graded ${String(BEST)}; name the page that answers the query best`);
  if (block === undefined) return out;
  const m = typeof block === 'string' ? BLOCK.exec(block) : null;
  if (m === null) return [...out, `${name}: \`block\` is not <page>#<block>`];
  const [, page, part] = m as unknown as [string, string, string];
  if (!best.includes(page)) out.push(`${name}: \`block\` names the page "${page}", which is not an answer graded ${String(BEST)}`);
  else if (blocksOf !== undefined && known.has(page) && !blocksOf(page).has(part)) out.push(`${name}: \`block\` names "${part}", which is no block of ${page}`);
  return out;
}

/**
 * Every way the golden file's shape is wrong, one message each, in file order;
 * empty when it holds. `known` is every page id; `blocksOf`, when given, is the
 * block names of a page, and a `block` naming none of them is a finding.
 */
export function goldenShapeFindings(data: unknown, known: ReadonlySet<string>, blocksOf?: (page: string) => ReadonlySet<string>): string[] {
  if (!isObject(data)) return ['is not a JSON object'];
  const out: string[] = [];
  for (const key of ['version', 'updated', 'note']) if (data[key] === undefined) out.push(`lacks \`${key}\``);
  const cases = data['cases'];
  if (!Array.isArray(cases)) return [...out, '`cases` is missing or is not a list'];
  const ids = new Set<string>();
  const queries = new Set<string>();
  cases.forEach((c: unknown, i: number) => {
    const at = `case ${String(i + 1)}`;
    if (!isObject(c)) {
      out.push(`${at}: is not an object`);
      return;
    }
    const id = c['id'];
    const name = typeof id === 'string' ? `${at} ${id}` : at;
    if (typeof id !== 'string' || !ID.test(id)) out.push(`${name}: \`id\` is not g and three or more digits, as in g001`);
    else if (ids.has(id)) out.push(`${name}: \`id\` is used twice`);
    else ids.add(id);
    const retired = c['retired'];
    if (retired !== undefined && (typeof retired !== 'string' || retired.trim() === '')) out.push(`${name}: \`retired\` is not a sentence saying why`);
    const q = c['q'];
    if (typeof q !== 'string' || q.trim() === '') out.push(`${name}: \`q\` is not a query`);
    else if (retired === undefined) {
      if (queries.has(q)) out.push(`${name}: \`q\` repeats a live case's query`);
      else queries.add(q);
    }
    for (const k of Object.keys(c)) if (!KEYS.has(k)) out.push(`${name}: unknown key \`${k}\``);
    if (!(SPLITS as readonly unknown[]).includes(c['split'])) out.push(`${name}: \`split\` is not one of ${SPLITS.join(', ')}`);
    if (!(FORMS as readonly unknown[]).includes(c['form'])) out.push(`${name}: \`form\` is not one of ${FORMS.join(', ')}`);
    if (retired === undefined) out.push(...answerFindings(c, name, known, blocksOf));
  });
  return out;
}

/** The keys a committed case keeps byte for byte. */
const FROZEN = ['q', 'split', 'form', 'block'] as const;

/**
 * Every committed case the file no longer holds as committed, one message
 * each, in committed order; empty when the set only grew. `head` and `now` are
 * the `cases` lists of the committed and the current file, paired by `id`.
 */
export function goldenFrozenFindings(head: readonly unknown[], now: readonly unknown[]): string[] {
  const current = new Map<string, Record<string, unknown>>();
  for (const c of now) if (isObject(c) && typeof c['id'] === 'string') current.set(c['id'], c);
  const out: string[] = [];
  for (const was of head) {
    if (!isObject(was) || typeof was['id'] !== 'string') continue;
    const name = `case ${was['id']}`;
    const is = current.get(was['id']);
    if (is === undefined) {
      out.push(`${name} is removed since HEAD; the golden set is append-only: restore the case from \`git show HEAD:${GOLDEN_SRC}\``);
      continue;
    }
    const changed: string[] = FROZEN.filter((k) => JSON.stringify(was[k]) !== JSON.stringify(is[k])).map((k) => `\`${k}\``);
    if (was['retired'] !== undefined && JSON.stringify(was['retired']) !== JSON.stringify(is['retired'])) changed.push('`retired`');
    const grades = isObject(was['answers']) ? was['answers'] : {};
    const kept = isObject(is['answers']) ? is['answers'] : {};
    for (const [page, grade] of Object.entries(grades)) if (kept[page] !== grade) changed.push(`the grade of "${page}"`);
    if (changed.length > 0) {
      out.push(`${name} is edited since HEAD: ${changed.join(', ')} ${changed.length === 1 ? 'differs' : 'differ'}; a committed case is frozen: restore it, then retire it and append its successor`);
    }
  }
  return out;
}
