/**
 * The search oracle: docs/data/search-oracle.json lists queries and what a
 * reader must see for each, and this gate runs every one through kb.mjs
 * `find` (`Session.search` over the markdown), unless the case says
 * `via: "hybrid"` (below). The site's search box is not asked: it matches
 * titles and tags alone (tools/src/lib/site-search.ts), and these cases are
 * questions in a person's words. The rates over every page's own symptom text
 * are the relevance fixture's; this file holds the named queries a person
 * typed and saw go wrong.
 *
 * A case is an object with a query `q` and one or more expectations:
 *
 *   top     [ids]   the first hit is one of these
 *   kind    kind    each of the first `n` hits is a page of this kind (design, pattern, …)
 *   band    band    each of the first `n` hits is in this band (`ml`, `distributed`, …)
 *   n       number  how many hits `kind` and `band` look at; 3 when absent
 *   within  {id: n} the page is among the first n hits
 *   covers  {ids, n, min}
 *                   at least `min` of the `ids` are among the first `n` hits
 *
 * and one option:
 *
 *   via     "cli"     kb.mjs `find` answers the case, as it does a case with no `via`
 *           "hybrid"  `find` is not asked: a paraphrase the keyword lane is not
 *                     expected to hold, judged only by `make rag-eval` (tools/src/rag/eval.ts)
 *
 * and one label every case carries:
 *
 *   set     the batch the case was written in, one of `SETS`: `core` for the
 *           oracle's own cases, `paraphrase` for the first paraphrases,
 *           `blind-1` to `blind-5` for the held-out sets written
 *           without running a search. rag-eval counts each lane per set and
 *           holds each count to its floor in docs/data/rag-floors.json. A
 *           `via: hybrid` case is never `core`: the core set is the one the
 *           keyword lane must answer.
 *
 * `covers` is for a problem that several pages answer together, such as a
 * case study's problem in a person's words and the patterns it demonstrates:
 * no single page is "the" answer, so the case asks for enough of them.
 * `via: "hybrid"` is for a question worded the way a reader who cannot name
 * the page asks it, with none of the page's words: the gap a vector lane fused
 * with the scorer is meant to close. This gate checks such a case's shape and
 * skips its ranking, so the oracle can record the gap before any lane closes it.
 *
 * The data file also holds `version`, `updated` and `note`. Every id a case
 * names must be a page; a misspelt id is a finding, not a case that can never
 * pass, and so is a `covers` whose `min` is more than its ids or its `n`. A
 * missed query is recorded here first: add the case, watch this gate go red,
 * then fix the ranking or the synonym table until it is green.
 *
 * A blind set is append-only. Every case whose `set` is `blind-*` in the
 * committed oracle (`git show HEAD:docs/data/search-oracle.json`) must still be
 * in the file, byte for byte as JSON; a removed or edited blind case is a
 * finding, and a new blind case appended is not. A held-out set measures a
 * ranking only while nobody tunes its wording to the ranking, so a blind case
 * that needs changing is retired by appending its successor, never in place.
 * Cases carry no id, so they are paired by order: the committed blind cases
 * are aligned with the file's cases by their longest common run of identical
 * cases, and a committed case left over is paired, within its gap of the
 * alignment, with a case of the same `q` or else with the next blind case
 * there (edited, naming the fields that differ), or with nothing (removed).
 *
 * The golden set, docs/data/search-golden.json, is held here too: its shape
 * (every id a page, every `block` a block of its page) and its committed
 * cases, which are frozen: a case may only gain an answer or be retired
 * (tools/src/lib/search-golden.ts).
 * This gate ranks none of its cases; `make rag-golden` (tools/src/rag/golden.ts)
 * measures them. A tree with no golden set is not asked for one, unless HEAD
 * holds it.
 *
 * HEAD is the root's own when it has a commit. The pre-commit hook runs the
 * gates in an extract of the index with a fresh `git init` and no commit, and
 * sets `KB_HEAD_REPO` to the working tree the index came from; with no commit
 * at the root, the gate reads that repository's HEAD, the commit the staged
 * change lands on. With neither, the check is skipped with a note.
 *
 * Usage: check-search-oracle   (no arguments)
 */

import fs from 'node:fs';
import path from 'node:path';

import { isObject } from '../lib/data-json.js';
import { run } from '../lib/exec.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { GOLDEN_SRC, goldenFrozenFindings, goldenShapeFindings } from '../lib/search-golden.js';
import { searchTree, type PageMeta } from '../lib/search-tree.js';
import { parseArgs } from '../kb/args.js';
import { Session } from '../kb/cli.js';
import { Corpus } from '../kb/corpus.js';

export const SRC = 'docs/data/search-oracle.json';

/** How many first hits `kind` and `band` look at when a case gives no `n`. */
export const DEFAULT_N = 3;

/** How many hits `find` is asked for: enough for any `n` or `within` a case names. */
const DEPTH = 50;

/** What a case's `covers` asks: at least `min` of `ids` among the first `n` hits. */
export interface OracleCovers {
  readonly ids: readonly string[];
  readonly n: number;
  readonly min: number;
}

/** The paths a case may name: `cli` is kb.mjs `find`, where every case with no `via` runs too; `hybrid` is the rag-eval's fused lane alone. */
export const VIAS = ['cli', 'hybrid'] as const;

/** The batches a case may belong to, in the order rag-eval prints them. */
export const SETS = ['core', 'paraphrase', 'blind-1', 'blind-2', 'blind-3', 'blind-4', 'blind-5'] as const;

/** A batch of the oracle's cases. */
export type OracleSet = (typeof SETS)[number];

/** One case of the oracle. */
export interface OracleCase {
  readonly q: string;
  readonly top?: readonly string[];
  readonly kind?: string;
  readonly band?: string;
  readonly n?: number;
  readonly within?: Readonly<Record<string, number>>;
  readonly covers?: OracleCovers;
  readonly via?: (typeof VIAS)[number];
  readonly set: OracleSet;
}

/** A hit as `find` reports it: the page's id, kind and band. */
export type Hit = PageMeta;

const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1;
const KEYS = new Set(['q', 'top', 'kind', 'band', 'n', 'within', 'covers', 'via', 'set']);
const COVERS_KEYS = new Set(['ids', 'n', 'min']);

/** Every way a case's `covers` is wrong, one message each, in the order its keys are read; empty when it holds. */
function coversFindings(covers: unknown, name: string, known: ReadonlySet<string>): string[] {
  if (!isObject(covers)) return [`${name}: \`covers\` is not an object of ids, n and min`];
  const out = Object.keys(covers)
    .filter((k) => !COVERS_KEYS.has(k))
    .map((k) => `${name}: \`covers\` has an unknown key \`${k}\``);
  const list = covers['ids'];
  const distinct = new Set<string>();
  if (!Array.isArray(list) || list.length === 0 || !list.every((x) => typeof x === 'string')) out.push(`${name}: \`covers.ids\` is not a list of ids`);
  else {
    for (const id of list as string[]) {
      if (distinct.has(id)) out.push(`${name}: \`covers.ids\` names "${id}" twice`);
      else if (!known.has(id)) out.push(`${name}: \`covers.ids\` names "${id}", which is no page`);
      distinct.add(id);
    }
  }
  const { n, min } = covers;
  if (!isCount(n)) out.push(`${name}: \`covers.n\` is not a whole number from 1`);
  if (!isCount(min)) out.push(`${name}: \`covers.min\` is not a whole number from 1`);
  else {
    if (distinct.size > 0 && min > distinct.size) out.push(`${name}: \`covers.min\` is ${String(min)}, more than its ${String(distinct.size)} ids`);
    if (isCount(n) && min > n) out.push(`${name}: \`covers.min\` is ${String(min)}, more than the ${String(n)} hits \`covers.n\` looks at`);
  }
  return out;
}

/** Every way the data file's shape is wrong, one message each, in file order; empty when it holds. */
export function shapeFindings(data: unknown, known: ReadonlySet<string>): string[] {
  if (!isObject(data)) return ['is not a JSON object'];
  const out: string[] = [];
  for (const key of ['version', 'updated', 'note']) if (data[key] === undefined) out.push(`lacks \`${key}\``);
  const cases = data['cases'];
  if (!Array.isArray(cases)) return [...out, '`cases` is missing or is not a list'];
  cases.forEach((c: unknown, i: number) => {
    const at = `case ${String(i + 1)}`;
    if (!isObject(c)) {
      out.push(`${at}: is not an object`);
      return;
    }
    const name = typeof c['q'] === 'string' ? `${at} "${c['q']}"` : at;
    if (typeof c['q'] !== 'string' || c['q'].trim() === '') out.push(`${name}: \`q\` is not a query`);
    for (const k of Object.keys(c)) if (!KEYS.has(k)) out.push(`${name}: unknown key \`${k}\``);
    const ids = (list: unknown, what: string): void => {
      if (!Array.isArray(list) || list.length === 0 || !list.every((x) => typeof x === 'string')) out.push(`${name}: \`${what}\` is not a list of ids`);
      else for (const id of list as string[]) if (!known.has(id)) out.push(`${name}: \`${what}\` names "${id}", which is no page`);
    };
    if (c['top'] !== undefined) ids(c['top'], 'top');
    if (c['within'] !== undefined) {
      const within = c['within'];
      if (!isObject(within) || Object.keys(within).length === 0) out.push(`${name}: \`within\` is not an object of id → rank`);
      else {
        ids(Object.keys(within), 'within');
        for (const [id, n] of Object.entries(within)) if (!Number.isInteger(n) || (n as number) < 1) out.push(`${name}: \`within\` gives "${id}" the rank ${String(n)}, not a whole number from 1`);
      }
    }
    if (c['covers'] !== undefined) out.push(...coversFindings(c['covers'], name, known));
    for (const k of ['kind', 'band']) if (c[k] !== undefined && (typeof c[k] !== 'string' || c[k] === '')) out.push(`${name}: \`${k}\` is not a word`);
    if (c['n'] !== undefined && (!Number.isInteger(c['n']) || (c['n'] as number) < 1)) out.push(`${name}: \`n\` is not a whole number from 1`);
    if (c['n'] !== undefined && c['kind'] === undefined && c['band'] === undefined) out.push(`${name}: \`n\` means something only beside \`kind\` or \`band\``);
    if (c['via'] !== undefined && !(VIAS as readonly unknown[]).includes(c['via'])) out.push(`${name}: \`via\` is not one of ${VIAS.join(', ')}`);
    if (!(SETS as readonly unknown[]).includes(c['set'])) out.push(`${name}: \`set\` is not one of ${SETS.join(', ')}`);
    else if (c['set'] === 'core' && c['via'] === 'hybrid') out.push(`${name}: a \`via: hybrid\` case is not \`core\`; give it the set it was written in`);
    if (c['top'] === undefined && c['kind'] === undefined && c['band'] === undefined && c['within'] === undefined && c['covers'] === undefined) {
      out.push(`${name}: expects nothing — give \`top\`, \`kind\`, \`band\`, \`within\` or \`covers\``);
    }
  });
  return out;
}

const isBlind = (c: unknown): boolean => isObject(c) && typeof c['set'] === 'string' && c['set'].startsWith('blind-');
const queryOf = (c: unknown): string | undefined => (isObject(c) && typeof c['q'] === 'string' ? c['q'] : undefined);

/** The keys whose values differ between two cases, in the committed case's key order, then the file's. */
function changedKeys(was: unknown, is: unknown): string[] {
  const a = isObject(was) ? was : {};
  const b = isObject(is) ? is : {};
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return keys.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/**
 * Every committed blind case the file no longer holds byte for byte, one
 * message each, in committed order; empty when the blind sets only grew.
 * `head` and `now` are the `cases` lists of the committed and the current file.
 */
export function appendOnlyFindings(head: readonly unknown[], now: readonly unknown[]): string[] {
  const blind = head.map((c, i) => ({ c, i })).filter((x) => isBlind(x.c));
  const was = blind.map((x) => JSON.stringify(x.c));
  const cur = now.map((c) => JSON.stringify(c));
  // Longest common subsequence of identical cases: the committed blind cases the file still holds, in order.
  const m = was.length;
  const n = cur.length;
  const lcs = new Int32Array((m + 1) * (n + 1));
  const at = (a: number, b: number): number => lcs[a * (n + 1) + b] ?? 0;
  for (let a = m - 1; a >= 0; a--) {
    for (let b = n - 1; b >= 0; b--) lcs[a * (n + 1) + b] = was[a] === cur[b] ? at(a + 1, b + 1) + 1 : Math.max(at(a + 1, b), at(a, b + 1));
  }
  const kept: [number, number][] = [];
  for (let a = 0, b = 0; a < m && b < n; ) {
    if (was[a] === cur[b]) kept.push([a++, b++]);
    else if (at(a + 1, b) >= at(a, b + 1)) a++;
    else b++;
  }
  const out: string[] = [];
  kept.push([m, n]);
  let a0 = 0;
  let b0 = 0;
  for (const [a1, b1] of kept) {
    const free = new Set<number>();
    for (let b = b0; b < b1; b++) free.add(b);
    for (let a = a0; a < a1; a++) {
      const { c, i } = blind[a] as { c: unknown; i: number };
      const q = queryOf(c);
      const name = `case ${String(i + 1)}${q === undefined ? '' : ` "${q}"`} (${String((c as Record<string, unknown>)['set'])})`;
      const same = [...free].find((b) => q !== undefined && queryOf(now[b]) === q);
      const next = same ?? [...free].find((b) => isBlind(now[b]));
      if (next === undefined) {
        out.push(`${name} is removed since HEAD; a blind set is append-only: restore the case from \`git show HEAD:${SRC}\``);
        continue;
      }
      free.delete(next);
      const keys = changedKeys(c, now[next]);
      const what = keys.length === 0 ? 'its keys are in another order' : `${keys.map((k) => `\`${k}\``).join(', ')} ${keys.length === 1 ? 'differs' : 'differ'}`;
      out.push(`${name} is edited since HEAD (case ${String(next + 1)} now): ${what}; a blind set is append-only: restore the case and append the change as a new one`);
    }
    a0 = a1 + 1;
    b0 = b1 + 1;
  }
  return out;
}

/** The directory whose HEAD holds the committed oracle: the root's own, else the git top level `KB_HEAD_REPO` names; undefined when neither has a commit. */
export function headRepo(root: string): string | undefined {
  const hasHead = (dir: string): boolean => fs.existsSync(dir) && run('git', ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], dir).status === 0;
  if (hasHead(root)) return root;
  const named = process.env['KB_HEAD_REPO'];
  if (named === undefined || named === '' || !hasHead(named)) return undefined;
  const top = run('git', ['rev-parse', '--show-toplevel'], named).stdout.trim();
  return top !== '' && fs.realpathSync(top) === fs.realpathSync(named) ? named : undefined;
}

/** `file` as committed at HEAD: its text, null when HEAD does not hold the file, undefined when there is no HEAD to read. */
function committedText(root: string, file: string): string | null | undefined {
  const repo = headRepo(root);
  if (repo === undefined) return undefined;
  const shown = run('git', ['show', `HEAD:${file}`], repo);
  return shown.status === 0 ? shown.stdout : null;
}

/**
 * The `cases` list of `file` as committed at HEAD; undefined when there is no
 * HEAD to read, HEAD does not hold the file, or it holds no such list there.
 * `what` names the check in the note a missing HEAD or an unreadable commit
 * leaves.
 */
function committedCases(ctx: GateContext, file: string, what: string): readonly unknown[] | undefined {
  const text = committedText(ctx.root, file);
  if (text === undefined) ctx.note(`no git HEAD here and KB_HEAD_REPO names none: the append-only check of ${what} is skipped`);
  if (text === undefined || text === null) return undefined;
  let head: unknown;
  try {
    head = JSON.parse(text);
  } catch {
    ctx.note(`HEAD:${file} is not valid JSON: the append-only check of ${what} is skipped`);
    return undefined;
  }
  const cases = isObject(head) ? head['cases'] : undefined;
  return Array.isArray(cases) ? cases : undefined;
}

/** Hold the file's blind cases to the committed ones: a finding for each removed or edited one, a note when there is no HEAD to read. */
function holdBlindSets(ctx: GateContext, data: unknown): void {
  const now = isObject(data) ? data['cases'] : undefined;
  if (!Array.isArray(now)) return;
  const cases = committedCases(ctx, SRC, 'the blind sets');
  if (cases === undefined) return;
  for (const what of appendOnlyFindings(cases, now)) ctx.fail(SRC, what);
}

/**
 * Hold the golden set, docs/data/search-golden.json, to its shape and to its
 * committed cases (tools/src/lib/search-golden.ts). The count of its cases;
 * null when the tree holds no golden set, which is a finding only when HEAD
 * holds one.
 */
function holdGolden(ctx: GateContext, known: ReadonlySet<string>, session: Session): number | null {
  const src = path.join(ctx.root, GOLDEN_SRC);
  if (!fs.existsSync(src)) {
    if (typeof committedText(ctx.root, GOLDEN_SRC) === 'string') ctx.fail(GOLDEN_SRC, `is removed since HEAD; the golden set is append-only: restore it from \`git show HEAD:${GOLDEN_SRC}\``);
    return null;
  }
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(src, 'utf8'));
  } catch {
    ctx.fail(GOLDEN_SRC, 'is not valid JSON');
    return null;
  }
  const blocksOf = (page: string): ReadonlySet<string> => new Set(Object.keys(session.blocks(session.corpus.need(page))));
  const shape = goldenShapeFindings(data, known, blocksOf);
  for (const what of shape) ctx.fail(GOLDEN_SRC, what);
  if (shape.length > 0) return null;
  const now = (data as { cases: unknown[] }).cases;
  for (const what of goldenFrozenFindings(committedCases(ctx, GOLDEN_SRC, 'the golden set') ?? [], now)) ctx.fail(GOLDEN_SRC, what);
  return now.length;
}

const show = (hits: readonly Hit[], n: number): string => (hits.length === 0 ? 'nothing' : hits.slice(0, n).map((h) => h.id).join(', '));

/** What a path got that breaks a case, one line each, in the order the expectations are listed; empty when it holds. */
export function judge(c: OracleCase, hits: readonly Hit[]): string[] {
  const out: string[] = [];
  const n = c.n ?? DEFAULT_N;
  if (c.top !== undefined && !c.top.includes(hits[0]?.id ?? '')) out.push(`got ${show(hits, 1)}, wanted ${c.top.join(' or ')}`);
  for (const key of ['kind', 'band'] as const) {
    const want = c[key];
    if (want === undefined) continue;
    const first = hits.slice(0, n);
    const wrong = first.filter((h) => h[key] !== want);
    if (first.length < n) out.push(`got ${String(first.length)} hits (${show(hits, n)}), wanted ${String(n)} of ${key} ${want}`);
    else if (wrong.length > 0) out.push(`got ${first.map((h) => `${h.id} (${h[key]})`).join(', ')}, wanted the first ${String(n)} of ${key} ${want}`);
  }
  for (const [id, rank] of Object.entries(c.within ?? {})) {
    const at = hits.findIndex((h) => h.id === id) + 1;
    if (at === 0 || at > rank) out.push(`got ${id} ${at === 0 ? 'absent' : `at ${String(at)}`} (${show(hits, rank)}), wanted it within the first ${String(rank)}`);
  }
  if (c.covers !== undefined) {
    const { ids, n: window, min } = c.covers;
    const first = hits.slice(0, window).map((h) => h.id);
    const missing = ids.filter((id) => !first.includes(id));
    const found = ids.length - missing.length;
    if (found < min) out.push(`got ${String(found)} of ${String(ids.length)} in the first ${String(window)} (${show(hits, window)}), wanted ${String(min)}; missing ${missing.join(', ')}`);
  }
  return out;
}

export const spec: GateSpec = {
  name: 'search-oracle',
  usage: 'usage: check-search-oracle   (no arguments)',
  async run(ctx: GateContext): Promise<string> {
    const src = path.join(ctx.root, SRC);
    if (!fs.existsSync(src)) {
      ctx.fail(SRC, 'is missing — it lists the queries the search must answer (restore it from git)');
      return '';
    }
    let data: unknown;
    try {
      data = JSON.parse(fs.readFileSync(src, 'utf8'));
    } catch {
      ctx.fail(SRC, 'is not valid JSON');
      return '';
    }
    const tree = searchTree(ctx.root);
    const metaOf = new Map([...tree.meta.values()].map((m) => [m.id, m]));
    const known = new Set(metaOf.keys());
    for (const what of shapeFindings(data, known)) ctx.fail(SRC, what);
    holdBlindSets(ctx, data);
    const session = new Session(new Corpus(ctx.root), parseArgs([]));
    const golden = holdGolden(ctx, known, session);
    if (ctx.findings > 0) return '';

    const cases = (data as { cases: OracleCase[] }).cases;
    const nodes = session.candidates();
    const ranked = cases.filter((c) => c.via !== 'hybrid');
    for (const c of ranked) {
      const hits = (await session.search(c.q, nodes, DEPTH)).map((s): Hit => ({ id: s.n.id, kind: s.n.kind, band: s.n.band }));
      for (const what of judge(c, hits)) ctx.fail(SRC, `${c.q} → ${what}`);
    }
    if (ctx.findings > 0) return '';
    const left = cases.length - ranked.length;
    const hybrid = left === 0 ? '' : `; ${String(left)} via hybrid left to make rag-eval`;
    const kept = golden === null ? '' : `; ${String(golden)} golden cases hold their shape`;
    return `[search-oracle] ${String(ranked.length)} queries hold on kb.mjs find${hybrid}${kept}`;
  },
};

main(spec, import.meta.url);
