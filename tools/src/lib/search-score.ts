export interface Facts {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly aliases: readonly string[];
  readonly tags: readonly string[];
  readonly categories: readonly string[];
  readonly solves: readonly string[];
  readonly asks?: readonly string[];
  readonly headings?: readonly string[];
}

export interface Prose {
  readonly hits: ReadonlyMap<string, { n: number; line: string }>;
  readonly tokens: number;
}

export type Synonyms = Readonly<Record<string, readonly string[]>>;

export interface Scored<T> {
  readonly item: T;
  readonly score: number;
  readonly why: string | null;
}

export const STOP: ReadonlySet<string> = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'any', 'can',
  'with', 'that', 'this', 'from', 'into', 'when', 'what', 'why', 'how', 'does', 'has', 'have',
  'its', 'his', 'her', 'their', 'them', 'they', 'was', 'were', 'will', 'would', 'should',
  'is', 'to', 'of', 'in', 'on', 'my', 'it', 'an', 'or', 'be', 'do', 'as', 'at', 'by', 'if', 'we', 'no', 'so', 'up', 'me', 'us', 'he',
]);

export function own(map: Synonyms, key: string): readonly string[] {
  return Object.prototype.hasOwnProperty.call(map, key) ? (map[key] as readonly string[]) : [];
}

export function bareWord(word: string): string {
  const s = word.replace(/^(?!\.\p{L})[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}+#]+$/u, '');
  const named = /\p{L}(?:\+\+|#)$/u.test(s) ? s : s.replace(/[+#]+$/, '');
  return named.replace(/['\u2019]s$/, '');
}

export function queryTerms(q: string): string[] {
  return [...new Set(q.toLowerCase().split(/\s+/).map(bareWord).filter((t) => t.length > 1 && !STOP.has(t)))];
}

const WORD_CHAR = /[a-z0-9]/;

function strengthAt(text: string, i: number, v: string): 0 | 1 | 2 {
  const before = i === 0 || !WORD_CHAR.test(text.charAt(i - 1));
  const after = i + v.length >= text.length || !WORD_CHAR.test(text.charAt(i + v.length));
  if (before && after) return 2;
  if (v.length <= 2) return 0;
  return before || v.length >= 4 ? 1 : 0;
}

export function wordHit(text: string, v: string): 0 | 1 | 2 {
  if (v === '') return 0;
  let best: 0 | 1 | 2 = 0;
  for (let i = text.indexOf(v); i >= 0; i = text.indexOf(v, i + 1)) {
    const s = strengthAt(text, i, v);
    if (s === 2) return 2;
    if (s > best) best = s;
  }
  return best;
}

export const NAME_PART_MIN = 4;

export function namedBy(text: string, v: string): boolean {
  const hit = wordHit(text, v);
  return hit === 2 || (hit === 1 && v.length >= NAME_PART_MIN);
}

function bestHit(list: readonly string[], v: string): 0 | 1 | 2 {
  let best: 0 | 1 | 2 = 0;
  for (const text of list) {
    const h = wordHit(text, v);
    if (h > best) best = h;
    if (best === 2) break;
  }
  return best;
}

export const LOOKUP_MAX_TERMS = 2;

export function isLookup(q: string): boolean {
  return queryTerms(q.toLowerCase()).length <= LOOKUP_MAX_TERMS;
}

export const EXACT_BONUS = 1000;

export const CATEGORY_BONUS = 700;

export const TIERS = { title: 100, alias: 60, category: 30, tag: 15, solves: 8, description: 4, headings: 2, body: 0.3 } as const;

export const TIE_SHARE = 0.1;

export const START_RATE = 0.7;

export const DESCRIPTION_WEIGHTS = { id: 2, name: 2, solves: 6, asks: 4, tags: 3, categories: 2, essence: 3, curated: 1, body: 2 } as const;

export const OTHER_SOLVES_SHARE = 0.5;

export const DESIGN_COVER = 0.75;

export const ADJACENT_BONUS = 1.5;

export const DESIGN_DAMP = 0.5;

export const CASE_STUDY_DAMP = 0.3;

export const SYSTEM_VERBS: ReadonlySet<string> = new Set(['design', 'build', 'architect', 'sketch']);

export function asksForSystem(terms: readonly string[]): boolean {
  return terms.length > LOOKUP_MAX_TERMS && SYSTEM_VERBS.has(terms[0] as string);
}

const STEM_RULES: readonly (readonly [RegExp, number, (w: string) => string])[] = [
  [/ies$/, 6, (w) => `${w.slice(0, -3)}y`],
  [/(?:ss|sh|ch|x|z)es$/, 6, (w) => w.slice(0, -2)],
  [/[^s]s$/, 5, (w) => w.slice(0, -1)],
  [/ing$/, 7, (w) => w.slice(0, -3)],
  [/ied$/, 6, (w) => `${w.slice(0, -3)}y`],
  [/ed$/, 6, (w) => w.slice(0, -2)],
];

export function stemVariant(term: string): string | null {
  const rule = STEM_RULES.find(([re, min]) => term.length >= min && re.test(term));
  return rule === undefined ? null : rule[2](term);
}

export function termVariants(term: string, syn: Synonyms): string[] {
  const out = [term, ...own(syn, term)];
  const stem = stemVariant(term);
  if (stem !== null && !out.includes(stem)) out.push(stem);
  return out;
}

export const UNMEASURED_HIT = 0.5;

export function indexProse(lines: readonly string[], unmeasured: readonly string[] = []): Prose {
  const measured = lines.join('\n').replace(/[ \t]+/g, ' ');
  const hits = new Map<string, { n: number; line: string }>();
  const count = (text: string, amplify: boolean): void => {
    for (const raw of text.split(/\n|(?<=[.!?])\s+/)) {
      const line = raw.trim();
      if (line.length <= 25) continue;
      for (const w of new Set(line.toLowerCase().split(/[^a-z]+/).filter((x) => x.length > 2))) {
        const cur = hits.get(w);
        if (cur === undefined) hits.set(w, { n: amplify ? 1 : UNMEASURED_HIT, line });
        else if (amplify) cur.n += 1;
      }
    }
  };
  count(measured, true);
  if (unmeasured.length > 0) count(unmeasured.join('\n').replace(/[ \t]+/g, ' '), false);
  return { hits, tokens: (measured.toLowerCase().match(/[a-z]{3,}/g) ?? []).length };
}

export const PROSE_CAP = 3;

export const proseCount = (n: number, norm: number): number => Math.min(n / norm, PROSE_CAP);

export function termRarity(term: string, bodies: readonly Prose[] | null): number {
  if (bodies === null || bodies.length === 0) return 1;
  return 1 - bodies.filter((b) => b.hits.has(term)).length / bodies.length;
}

export const normalize = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

interface Indexed<T> {
  readonly item: T;
  readonly id: string;
  readonly name: string;
  readonly essence: string;
  readonly aliases: readonly string[];
  readonly tags: readonly string[];
  readonly categories: readonly string[];
  readonly solves: readonly string[];
  readonly headings: readonly string[];
  readonly solvesText: string;
  readonly asksText: string;
  readonly hay: string;
  readonly size: number;
  readonly names: ReadonlySet<string>;
  readonly shelves: ReadonlySet<string>;
}

function indexFacts<T>(items: readonly T[], factsOf: (item: T) => Facts): Indexed<T>[] {
  return items.map((item) => {
    const f = factsOf(item);
    const declared = [f.id, f.title, f.description, ...f.aliases, ...f.tags, ...f.solves, ...(f.headings ?? [])].join(' ').toLowerCase();
    const asks = (f.asks ?? []).join(' ').toLowerCase();
    return {
      item,
      id: f.id,
      name: f.title.toLowerCase(),
      essence: f.description.toLowerCase(),
      aliases: f.aliases.map((a) => a.toLowerCase()),
      tags: f.tags.map((t) => t.toLowerCase()),
      categories: f.categories.map((c) => c.toLowerCase()),
      solves: f.solves.map((s) => s.toLowerCase()),
      headings: (f.headings ?? []).map((h) => h.toLowerCase()),
      solvesText: f.solves.join(' ').toLowerCase(),
      asksText: asks,
      hay: `${declared} ${f.categories.join(' ').toLowerCase()}${asks === '' ? '' : ` ${asks}`}`,
      size: declared.length,
      names: new Set([f.id, f.title, ...f.aliases].map(normalize)),
      shelves: new Set(f.categories.map(normalize)),
    };
  });
}

function bestSolvesPhrase(solves: readonly string[], variantsByTerm: readonly string[][], curatedHit: Uint8Array, offset: readonly number[]): string | null {
  let best: string | null = null;
  let bestN = 0;
  for (const phrase of solves) {
    let n = 0;
    variantsByTerm.forEach((vs, j) => {
      const base = offset[j] as number;
      if (vs.some((v, k) => curatedHit[base + k] === 1 && wordHit(phrase, v) > 0)) n += 1;
    });
    if (n > bestN) {
      bestN = n;
      best = phrase;
    }
  }
  return best;
}

const stemOf = (word: string): string => stemVariant(word) ?? word;

function adjacentPairs(solves: readonly string[], stems: readonly string[]): number {
  let best = 0;
  for (const phrase of solves) {
    const said = phrase.split(/[^a-z0-9+-]+/).filter((w) => w.length > 1 && !STOP.has(w)).map(stemOf);
    const pairs = new Set(said.slice(1).map((w, i) => `${said[i] as string} ${w}`));
    best = Math.max(best, stems.slice(1).filter((w, i) => pairs.has(`${stems[i] as string} ${w}`)).length);
  }
  return best;
}

const strength = (h: 0 | 1 | 2): number => (h === 2 ? 1 : h === 1 ? START_RATE : 0);

function lookupValue<T>(e: Indexed<T>, v: string): number {
  const tiers = [
    TIERS.title * strength(wordHit(e.name, v)),
    TIERS.alias * strength(Math.max(wordHit(e.id, v), bestHit(e.aliases, v)) as 0 | 1 | 2),
    TIERS.category * strength(bestHit(e.categories, v)),
    TIERS.tag * strength(bestHit(e.tags, v)),
    TIERS.solves * strength(bestHit(e.solves, v)),
    TIERS.description * strength(wordHit(e.essence, v)),
    TIERS.headings * strength(bestHit(e.headings, v)),
  ];
  const top = Math.max(...tiers);
  return top + (TIE_SHARE * (tiers.reduce((a, b) => a + b, 0) - top));
}

export interface RankInput<T> {
  readonly q: string;
  readonly factsOf: (item: T) => Facts;
  readonly syn?: Synonyms;
  readonly bodyOf?: (item: T) => Prose;
  readonly limit?: number;
}

export function rankItems<T>(items: readonly T[], { q, factsOf, syn = {}, bodyOf, limit }: RankInput<T>): Scored<T>[] {
  const index = indexFacts(items, factsOf);
  const whole = normalize(q);
  const terms = queryTerms(q.toLowerCase());
  const lookup = isLookup(q);
  const system = asksForSystem(terms);
  const W = DESCRIPTION_WEIGHTS;
  const variantsByTerm = terms.map((t) => termVariants(t, syn));
  const flat: string[] = [];
  const offset: number[] = [];
  for (const vs of variantsByTerm) {
    offset.push(flat.length);
    flat.push(...vs);
  }
  const curatedHit = new Uint8Array(flat.length);
  const bodies = bodyOf === undefined ? null : index.map((e) => bodyOf(e.item));
  const Lavg = bodies !== null && bodies.length > 0 ? bodies.reduce((a, b) => a + b.tokens, 0) / bodies.length : 0;

  const rarity = terms.map((t) => termRarity(t, bodies));
  const asked = rarity.reduce((a, b) => a + b, 0);
  const stems = terms.map(stemOf);

  const out: { item: T; score: number; why: string | null; readonly size: number; readonly id: string; readonly study: boolean }[] = [];
  index.forEach((e, i) => {
    const body = bodies?.[i] ?? null;
    const norm = body !== null && Lavg > 0 ? Math.max(1, 0.25 + (0.75 * body.tokens) / Lavg) : 1;
    let bonus = 0;
    if (whole !== '' && e.names.has(whole)) bonus += EXACT_BONUS;
    if (whole !== '' && e.shelves.has(whole)) bonus += CATEGORY_BONUS;
    let phrase: string | null = null;
    let adjacent = 0;
    if (!lookup) {
      let touchesSolves = false;
      flat.forEach((v, k) => {
        const h = wordHit(e.hay, v) > 0;
        curatedHit[k] = h ? 1 : 0;
        if (h && wordHit(e.solvesText, v) > 0) touchesSolves = true;
      });
      phrase = touchesSolves ? bestSolvesPhrase(e.solves, variantsByTerm, curatedHit, offset) : null;
      adjacent = touchesSolves ? adjacentPairs(e.solves, stems) : 0;
    }

    let why: string | null = null;
    let matched = 0;
    let sum = 0;
    let covered = 0;
    terms.forEach((_, ti) => {
      const variants = variantsByTerm[ti] as string[];
      let best = 0;
      let bestWhy: string | null = null;
      variants.forEach((t, vi) => {
        const mult = vi === 0 ? 1 : 0.5;
        let s = 0;
        let line: string | null = null;
        const hits = body?.hits.get(t);
        if (lookup) {
          s = lookupValue(e, t);
          if (hits !== undefined) s += proseCount(hits.n, norm) * TIERS.body;
        } else {
          if (curatedHit[(offset[ti] as number) + vi] === 1) {
            if (namedBy(e.id, t)) s += W.id;
            if (namedBy(e.name, t)) s += W.name;
            if (phrase !== null && wordHit(phrase, t) > 0) s += W.solves;
            else if (phrase !== null && (vi === 0 || t === stemVariant(terms[ti] as string)) && wordHit(e.solvesText, t) > 0) s += W.solves * OTHER_SOLVES_SHARE;
            if (e.asksText !== '' && wordHit(e.asksText, t) > 0) s += W.asks;
            if (bestHit(e.tags, t) > 0) s += W.tags;
            if (bestHit(e.categories, t) > 0) s += W.categories;
            if (wordHit(e.essence, t) > 0) s += e.solves.length > 0 ? W.essence : W.solves;
            else s += W.curated;
          }
          if (hits !== undefined) s += proseCount(hits.n, norm) * W.body;
        }
        if (hits !== undefined) line = hits.line;
        if (s * mult > best) {
          best = s * mult;
          bestWhy = line;
        }
      });
      if (best > 0) {
        sum += best;
        matched += rarity[ti] as number;
        why ??= bestWhy;
      }
      if (phrase !== null && variants.some((v) => wordHit(phrase as string, v) > 0)) covered += 1;
    });
    const study = e.categories.includes('case study');
    let score = (sum + adjacent * ADJACENT_BONUS) * (1 + (asked > 0 ? matched / asked : 0));
    if (!lookup && !system && study && covered < DESIGN_COVER * terms.length) score *= DESIGN_DAMP;
    score += bonus;
    if (score > 0) out.push({ item: e.item, score, why, size: e.size, id: e.id, study });
  });
  if (!lookup && !system) {
    const best = (studies: boolean): number => out.reduce((m, o) => (o.study === studies && o.score > m ? o.score : m), 0);
    if (best(true) <= best(false)) for (const o of out) if (o.study) o.score *= CASE_STUDY_DAMP;
  }
  out.sort((a, b) => b.score - a.score || a.size - b.size || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ranked = out.map(({ item, score, why }) => ({ item, score, why }));
  return limit === undefined ? ranked : ranked.slice(0, limit);
}

export type TagLabels = Readonly<Record<string, string>>;

const KINDS: readonly (readonly [area: string, kind: string, word: string])[] = [
  ['patterns', 'pattern', 'pattern'],
  ['hazards', 'hazard', 'hazard'],
  ['designs', 'design', 'case study'],
  ['themes', 'theme', 'theme'],
  ['principles', 'principle', 'principle'],
  ['capabilities', 'capability', 'capability'],
  ['comparisons', 'comparison', 'comparison'],
];

export function kindWord(kind: string): string {
  return KINDS.find(([area, id]) => area === kind || id === kind)?.[2] ?? '';
}

export function kindOfArea(area: string): string {
  return KINDS.find(([id]) => id === area)?.[1] ?? area;
}

export function pageCategories(chainLabels: readonly string[], kind: string): string[] {
  const word = kindWord(kind);
  return word === '' ? [...chainLabels] : [...chainLabels, word];
}
