import { isObject } from './data-json.js';

export const GOLDEN_SRC = 'docs/data/search-golden.json';

export const SPLITS = ['tune', 'holdout'] as const;

export type Split = (typeof SPLITS)[number];

export const FORMS = ['question', 'symptom', 'brief', 'lookup', 'versus', 'none'] as const;

export type Form = (typeof FORMS)[number];

export const BEST = 3;

export interface GoldenCase {
  readonly id: string;
  readonly q: string;
  readonly split: Split;
  readonly form: Form;
  readonly answers: Readonly<Record<string, number>>;
  readonly block?: string;
  readonly retired?: string;
}

const KEYS = new Set(['id', 'q', 'split', 'form', 'answers', 'block', 'retired']);
const BLOCK = /^([^#]+)#([^#]+)$/;
const ID = /^g\d{3,}$/;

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

const FROZEN = ['q', 'split', 'form', 'block'] as const;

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
