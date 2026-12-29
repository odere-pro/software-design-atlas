/**
 * The ranking kb.mjs `find` and `brief` run (tools/src/kb/**): how a query is
 * scored against pages. Pure functions, no DOM, no file system, no imports.
 * The site's search box does not run it: that box matches titles and tags
 * alone, by tools/src/lib/site-search.ts.
 *
 * `rankItems` is the rule. It is generic over what it ranks: kb.mjs hands it
 * its catalog rows and says through `factsOf` where a page's declared facts
 * are.
 *
 * What a reader expects, in order: the page with that name, then the pages
 * filed under that word (its category), then the pages tagged with it, and
 * last the pages that say it. Two kinds of query are typed, and they are
 * ranked differently:
 *
 *   A lookup, one or two words ("circuit breaker", "gen", "ai", "resilience",
 *   "case study"). Each word scores the best tier it is found in: the title,
 *   then an alias or the id, the category, a tag (its id or its label), a
 *   `solves` phrase, the description, a heading, the prose. A tier is worth
 *   more than the one under it even at its worst (a word start against a whole
 *   word), so a title hit always beats a category hit and a category hit
 *   always beats a tag hit; the other tiers a page also reaches add a tenth of
 *   their value, which orders pages of one tier. A query equal to a page's id,
 *   title or alias adds EXACT_BONUS, and one equal to a category (the word
 *   "case study" is the category of every case study) adds CATEGORY_BONUS. A
 *   lookup lists every page that has the word.
 *
 *   A description, three words or more ("one slow dependency blocks my
 *   threads"). A name match is usually by chance there, and what the page says
 *   matters more than what it is called, so the words score by DESCRIPTION_WEIGHTS
 *   with the `solves` phrase the query is about counted most.
 *
 * A word matches whole, at the start of a word, or inside one from four
 * letters (`wordHit`): "ai" is a word and never "maintain", and "gen" starts
 * "generation" and is not in "agent". A query keeps its two-letter words
 * ("ai", "ml", "cb"), and drops the function words in STOP. A synonym from
 * docs/data/search-synonyms.json or a stem scores half.
 *
 * Four rules keep a description's rank on what a page says and off how it is
 * worded, so a page rewritten in shorter sentences keeps about the rank it had:
 *
 *   the length deflates the COUNT of a word's lines, and the cap comes after
 *   (`proseCount`): a word a long page says thirty times is as sure a sign as
 *   one a short page says three times;
 *
 *   a query word weighs in the coverage by its rarity (`termRarity`): a page
 *   gains nothing by matching "one" or "every", which every page says;
 *
 *   query words that stand side by side in one `solves` phrase add
 *   ADJACENT_BONUS, so a phrase that says the query beats scattered words;
 *
 *   a word of three letters names a page only as a whole word (`namedBy`), so
 *   "a map location" is no nearer to MapReduce for the letters they share.
 *
 * Measured over the page tree (447 pages, 396 with `solves`), reading the
 * declared facts alone and no prose, in per cent:
 *
 *   query                                          top-1    top-3
 *   a page's first `solves` phrase, as written      99.7     100.0
 *   the same, each long word's plural flipped       99.7     100.0
 *   a page's title                                  99.3     100.0
 *   a one-word title with one adjacent swap         98.2      99.1
 *   an alias (2216 of them)                         99.2     100.0
 *
 * An alias counts as found when a page that owns the name is first: 80 names
 * belong to more than one page ("blob storage", "authn"), and only one of them
 * can lead. Each real miss ("pipeline", "message brokers") is also another
 * page's title. Through kb.mjs `find`, which reads the prose
 * too: the `solves` phrase as written 100.0, plural flipped 99.5, over both
 * 99.7 top-1 and 100.0 top-3.
 * A kind word ("case study", "pattern", "hazard", "principle", "theme",
 * "comparison", "capability") fills the first ten hits with that kind. The
 * search oracle (docs/data/search-oracle.json, check-search-oracle.ts) holds
 * the named queries. The spec's rule, one fuzzy subsequence of
 * the title, headings, tags and body, lists nothing for a sentence, which is
 * never a dense subsequence of anything but itself, and is not used.
 *
 * A case study never crowds a pattern out of a description's first hits: when
 * the best-scoring item for a description is not a case study, every case
 * study's score is multiplied by CASE_STUDY_DAMP. The query's words are the
 * ones `queryTerms` keeps (stopwords dropped), as for the split into lookup
 * and description. Over the CLI's solves phrases this takes the designs in the
 * top five from 1.2% to 0.0% and the hub's from 1.9% to 0.0%, top-1 unchanged.
 */

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------

/** A page's declared facts: all the rule reads besides its prose. */
export interface Facts {
  /** The page's slug. */
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly aliases: readonly string[];
  /** Tag ids and their labels: a reader types either ("machine-learning", "Machine learning"). */
  readonly tags: readonly string[];
  /**
   * The shelves the page sits on: its area chain's labels, outermost first,
   * then its kind in the words a reader uses ("Patterns", "Network",
   * "Resilience", "pattern"; "Case Studies", "Foundational", "case study").
   */
  readonly categories: readonly string[];
  /** Symptom phrases: what someone types when this page is the answer. */
  readonly solves: readonly string[];
  /**
   * Questions a reader asks that this page answers, in the reader's words.
   * A description's words score in them at DESCRIPTION_WEIGHTS.asks; a lookup
   * is a name and does not read them.
   */
  readonly asks?: readonly string[];
  /**
   * The page's headings and row labels. They score at the lowest weight, with
   * every other field a term is found in but no named one, so a query only a
   * heading answers still lists its page.
   */
  readonly headings?: readonly string[];
}

/** A page's prose, indexed: per word the number of lines holding it and the first of them, plus its length. */
export interface Prose {
  readonly hits: ReadonlyMap<string, { n: number; line: string }>;
  readonly tokens: number;
}

/** Query word → the words it also stands for. */
export type Synonyms = Readonly<Record<string, readonly string[]>>;

/** One ranked item: its score, and the prose line that matched when prose was read. */
export interface Scored<T> {
  readonly item: T;
  readonly score: number;
  readonly why: string | null;
}

/** The query words that are never scored. */
export const STOP: ReadonlySet<string> = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'any', 'can',
  'with', 'that', 'this', 'from', 'into', 'when', 'what', 'why', 'how', 'does', 'has', 'have',
  'its', 'his', 'her', 'their', 'them', 'they', 'was', 'were', 'will', 'would', 'should',
  'is', 'to', 'of', 'in', 'on', 'my', 'it', 'an', 'or', 'be', 'do', 'as', 'at', 'by', 'if', 'we', 'no', 'so', 'up', 'me', 'us', 'he',
]);

/** Own-property lookup, so a query word like `constructor` never reads Object.prototype. */
export function own(map: Synonyms, key: string): readonly string[] {
  return Object.prototype.hasOwnProperty.call(map, key) ? (map[key] as readonly string[]) : [];
}

/**
 * A lower-cased query word without the marks around it. A question is typed as
 * a sentence, so its words carry commas, quotes, brackets and a question mark,
 * and `duty,` is in no page while `duty` is in many. A closing `'s` goes too:
 * a page names the service, not the service's.
 *
 * A mark that is part of a name stays: the dot that opens `.net`, and the `++`
 * or `#` that closes `c++`, `hll++` and `c#`. A mark inside a word stays as
 * well, since `write-ahead` and `ci/cd` are how the pages write them.
 */
export function bareWord(word: string): string {
  const s = word.replace(/^(?!\.\p{L})[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}+#]+$/u, '');
  const named = /\p{L}(?:\+\+|#)$/u.test(s) ? s : s.replace(/[+#]+$/, '');
  return named.replace(/['\u2019]s$/, '');
}

/** Query words worth scoring: bare of the marks around them, two letters or more, not a stopword, each once. */
export function queryTerms(q: string): string[] {
  return [...new Set(q.toLowerCase().split(/\s+/).map(bareWord).filter((t) => t.length > 1 && !STOP.has(t)))];
}

const WORD_CHAR = /[a-z0-9]/;

/** How one occurrence of `v` at `i` in `text` counts: 2 whole word, 1 word start or long substring, 0 not at all. */
function strengthAt(text: string, i: number, v: string): 0 | 1 | 2 {
  const before = i === 0 || !WORD_CHAR.test(text.charAt(i - 1));
  const after = i + v.length >= text.length || !WORD_CHAR.test(text.charAt(i + v.length));
  if (before && after) return 2;
  if (v.length <= 2) return 0;
  return before || v.length >= 4 ? 1 : 0;
}

/**
 * How `v` is in `text` (both lower case): 2 when it is a whole word, 1 when
 * it starts a word, and inside a word only when `v` is four letters or more.
 * A word of one or two letters counts whole only, so "ai" never finds "maintain"
 * or "aim", and a three-letter word must start a word, so "gen" finds
 * "generation" and not "agent". Every field match in this file goes through it.
 */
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

/** The fewest letters a description's word needs to count as part of a word in a page's name. */
export const NAME_PART_MIN = 4;

/**
 * Does the description word `v` name the page whose id or title is `text`? As
 * a whole word always, and as part of one from NAME_PART_MIN letters. A lookup
 * is typed letter by letter, so there "gen" may well be the start of
 * "generation". A description's words are complete, and a short one starts too
 * many names it has nothing to do with: "map" is not MapReduce. The word still
 * scores wherever else the page says it.
 */
export function namedBy(text: string, v: string): boolean {
  const hit = wordHit(text, v);
  return hit === 2 || (hit === 1 && v.length >= NAME_PART_MIN);
}

/** The best `wordHit` of `v` over a list of texts. */
function bestHit(list: readonly string[], v: string): 0 | 1 | 2 {
  let best: 0 | 1 | 2 = 0;
  for (const text of list) {
    const h = wordHit(text, v);
    if (h > best) best = h;
    if (best === 2) break;
  }
  return best;
}

/** The most query terms a lookup has; a query of more is a description. */
export const LOOKUP_MAX_TERMS = 2;

/** Is `q` a lookup (a name, a shelf, a tag) and not a description of a symptom? */
export function isLookup(q: string): boolean {
  return queryTerms(q.toLowerCase()).length <= LOOKUP_MAX_TERMS;
}

/** The bonus a query equal to a page's id, title or alias adds: the named page comes first. */
export const EXACT_BONUS = 1000;

/**
 * The bonus a query equal to one of a page's categories adds: "case study"
 * lists every case study, "resilience" every page on that shelf, before a
 * page that only says the words. Low enough that the area boost (1.25 times)
 * never lifts a shelf page above the page the query names.
 */
export const CATEGORY_BONUS = 700;

/**
 * A lookup's tiers, the value of the best place a term is found in. A hit in
 * a tier at the word-start rate is worth more than a whole-word hit in the tier
 * under it plus the tie-break on top of that, so a title hit always beats a
 * category hit, a category hit any tag hit, and so on down. Prose counts up to
 * three mentions, which stay under the lowest named tier at its word-start rate.
 */
export const TIERS = { title: 100, alias: 60, category: 30, tag: 15, solves: 8, description: 4, headings: 2, body: 0.3 } as const;

/** A lookup term's value: its best tier plus this share of the other tiers it also reached. */
export const TIE_SHARE = 0.1;

/** What a word start is worth against a whole word in a lookup. */
export const START_RATE = 0.7;

/**
 * A description's weights: where a term was found, per field. A long query is
 * a symptom, where a name match is usually by chance and what the page says
 * matters more than what it is called. `id` and `name` are read
 * through `namedBy`, which asks more of a short word.
 */
export const DESCRIPTION_WEIGHTS = { id: 2, name: 2, solves: 6, asks: 4, tags: 3, categories: 2, essence: 3, curated: 1, body: 2 } as const;

/**
 * What a `solves` word is worth when it sits in a phrase other than the best
 * one, as a share of its worth in the best one. A symptom is often worded
 * differently from any one phrase of the page that answers it, so a page
 * whose phrases between them cover the words is still a fair answer, though
 * a weaker one than a page whose one phrase covers them. Only the word as
 * typed and its stem count there; a synonym never reaches into a phrase that
 * is not the best one.
 */
export const OTHER_SOLVES_SHARE = 0.5;

/**
 * The share of a symptom's words one `solves` phrase of a case study must
 * cover for the case study to be listed as an answer to it. A case study is
 * one worked system, and its phrases say what that system's design problems
 * are; a symptom that only brushes one of them ("one slow dependency blocks
 * my threads" against "one slow file write blocks my console output") is
 * answered by the pattern page, which comes first.
 */
export const DESIGN_COVER = 0.75;

/**
 * What each pair of neighbouring query words adds when the two also stand side
 * by side, in that order, in one `solves` phrase, stopwords dropped on both
 * sides. "one slow dependency blocks my threads" is nearer to "one slow
 * dependency ate every thread" than to a page whose phrases hold the same words
 * apart. A quarter of a `solves` word's weight: it orders pages that match the
 * same words, and never stands in for a word the page lacks.
 */
export const ADJACENT_BONUS = 1.5;

/** What a case study's score is multiplied by when its best phrase covers less than DESIGN_COVER. */
export const DESIGN_DAMP = 0.5;

/**
 * What every case study's score is multiplied by in a description (three query
 * terms or more, `isLookup` false) whose best item is not a case study. A
 * symptom is answered by a pattern, a hazard or a principle, and a case study
 * that merely mentions its words must not sit among the first five hits. When
 * the best item is itself a case study the query is about a system, and no
 * case study is damped. The best item is judged after DESIGN_DAMP and the
 * bonuses and before this damp; a tie between a case study and another item
 * counts as the other item leading.
 */
export const CASE_STUDY_DAMP = 0.3;

/**
 * The words that open a request for a whole system, as a system-design
 * question is posed ("design a ride-hailing service", "how would you
 * architect a web crawler", "build a parcel locker", "sketch a system for"):
 * when the first scored word of a description (the stopwords "how", "would",
 * "you" and "a" drop out first) is one of them, the query is about a system,
 * and no case study is damped. Only a verb that opens a request and not a
 * symptom belongs here: "need" opens "we need a service that" but also
 * sixty-odd pattern symptoms ("I need one thread inside this block at a
 * time"), and "put" ("put together") is as loose, so a case study would
 * crowd the first hits on a symptom; the relevance fixture holds that rate. The damps
 * exist because a symptom is answered by a pattern and a case study that
 * merely mentions its words must not crowd the first hits; a request to design
 * a system is the one shape of query a case study is written to answer, and
 * its `solves` phrases, which name the system's design problems, never cover
 * the request's own words, so DESIGN_DAMP and CASE_STUDY_DAMP together would
 * put every case study hundreds of places down. The first scored word, not
 * any word: "design for evolution" or "API design" in the middle of a symptom
 * names a principle or a theme, not a system.
 */
export const SYSTEM_VERBS: ReadonlySet<string> = new Set(['design', 'build', 'architect', 'sketch']);

/** Whether `terms` (a query's scored words, in order) ask for a whole system: see SYSTEM_VERBS. */
export function asksForSystem(terms: readonly string[]): boolean {
  return terms.length > LOOKUP_MAX_TERMS && SYSTEM_VERBS.has(terms[0] as string);
}

/**
 * Six suffix rules, the first that fits wins. Not a stemmer and not trying to
 * be one: it lets "threads" or "blocked" reach a page that says "thread" and
 * "blocks". A bad stem is cheap, because matching is by word and the word
 * as typed still scores in full; a stem scores half.
 */
const STEM_RULES: readonly (readonly [RegExp, number, (w: string) => string])[] = [
  [/ies$/, 6, (w) => `${w.slice(0, -3)}y`],
  [/(?:ss|sh|ch|x|z)es$/, 6, (w) => w.slice(0, -2)],
  [/[^s]s$/, 5, (w) => w.slice(0, -1)],
  [/ing$/, 7, (w) => w.slice(0, -3)],
  [/ied$/, 6, (w) => `${w.slice(0, -3)}y`],
  [/ed$/, 6, (w) => w.slice(0, -2)],
];

/**
 * The one suffix rule that fits, or null. Each rule's minimum length leaves at
 * least four letters and always changes the word, so no further guard is needed.
 */
export function stemVariant(term: string): string | null {
  const rule = STEM_RULES.find(([re, min]) => term.length >= min && re.test(term));
  return rule === undefined ? null : rule[2](term);
}

/** A term's variants in scoring order: itself in full, then its synonyms and its stem at half. */
export function termVariants(term: string, syn: Synonyms): string[] {
  const out = [term, ...own(syn, term)];
  const stem = stemVariant(term);
  if (stem !== null && !out.includes(stem)) out.push(stem);
  return out;
}

/**
 * Index prose lines for the rule: lines split again at sentence ends, only
 * lines longer than 25 characters, each word of three letters or more counted
 * once per line. `tokens` is the page's length, for the long-page deflation.
 *
 * `unmeasured` lines (a page's examples and use cases) neither count toward
 * that length nor raise a word's count: a word they say that the page already
 * says keeps the page's own count, and a word only they say counts for
 * UNMEASURED_HIT. So a page that gains the blocks keeps its rank, and never
 * climbs above a sibling because its examples repeat the symptom the sibling's
 * page is about, while a word new to the page still finds it.
 */
/** What a word only the unmeasured lines say counts for, against 1 for a word the page's own prose says. */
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

/** The most lines holding a word that count: past it a page is about the word, and more lines say nothing new. */
export const PROSE_CAP = 3;

/**
 * How many of a page's lines count for a word: `n`, deflated by `norm` on a
 * page longer than the average, then capped. The deflation is inside the cap
 * because it corrects for chance, and only a small count is chance: a long page
 * says a word once or twice more easily than a short one, and says it thirty
 * times only when it is about it. Deflating the capped value instead would mark
 * a long page down for its own subject.
 */
export const proseCount = (n: number, norm: number): number => Math.min(n / norm, PROSE_CAP);

/**
 * How much a query word tells pages apart: the share of `bodies` that do not
 * say it. A word every page says is 0, a word no page says is 1. With no prose
 * to count, every word is 1.
 */
export function termRarity(term: string, bodies: readonly Prose[] | null): number {
  if (bodies === null || bodies.length === 0) return 1;
  return 1 - bodies.filter((b) => b.hits.has(term)).length / bodies.length;
}

/** Lower-cased, every run of anything but a letter or digit one space. */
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
  /** Every `solves` phrase joined: whether looking for a best phrase is worth it. */
  readonly solvesText: string;
  /** Every question of `asks` joined. */
  readonly asksText: string;
  /** Every field joined, categories too: a variant absent here is absent from all of them. */
  readonly hay: string;
  /** The declared facts' length, for the tie-break: fewer facts is the more specific page. */
  readonly size: number;
  /** The normalized names a whole query may equal. */
  readonly names: ReadonlySet<string>;
  readonly shelves: ReadonlySet<string>;
}

function indexFacts<T>(items: readonly T[], factsOf: (item: T) => Facts): Indexed<T>[] {
  return items.map((item) => {
    const f = factsOf(item);
    const declared = [f.id, f.title, f.description, ...f.aliases, ...f.tags, ...f.solves, ...(f.headings ?? [])].join(' ').toLowerCase();
    // The questions stay out of `declared`, so the tie-break still reads a page's own facts.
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

/**
 * The one `solves` phrase the query is about: the one covering the most query
 * terms, the first winning a tie. Scoring every phrase would give a page with
 * five of them five times the surface, and let a long page collect one word
 * from one symptom and the next from another it never wrote together.
 */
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

/** A word reduced to its stem when a suffix rule fits it, so "dependencies" and "dependency" are one word. */
const stemOf = (word: string): string => stemVariant(word) ?? word;

/**
 * The most neighbouring pairs of `stems` (a query's scored words, stemmed, in
 * order) that one `solves` phrase also holds side by side in that order, its
 * stopwords dropped as the query's are.
 */
function adjacentPairs(solves: readonly string[], stems: readonly string[]): number {
  let best = 0;
  for (const phrase of solves) {
    const said = phrase.split(/[^a-z0-9+-]+/).filter((w) => w.length > 1 && !STOP.has(w)).map(stemOf);
    const pairs = new Set(said.slice(1).map((w, i) => `${said[i] as string} ${w}`));
    best = Math.max(best, stems.slice(1).filter((w, i) => pairs.has(`${stems[i] as string} ${w}`)).length);
  }
  return best;
}

/** A word start counts START_RATE of a whole word; no hit counts nothing. */
const strength = (h: 0 | 1 | 2): number => (h === 2 ? 1 : h === 1 ? START_RATE : 0);

/** One variant's value in a lookup: its best tier, plus TIE_SHARE of the other tiers it reached. */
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
  /** Where each item's declared facts are. */
  readonly factsOf: (item: T) => Facts;
  readonly syn?: Synonyms;
  /** An item's prose. Omit it and only the declared facts score. */
  readonly bodyOf?: (item: T) => Prose;
  readonly limit?: number;
}

/**
 * Score `q` against `items`, best first; an item that matched nothing is not
 * listed. A query equal to an item's id, title or alias adds EXACT_BONUS, and
 * one equal to a category CATEGORY_BONUS. The rest depends on how long the
 * query is, because two kinds of query are typed:
 *
 *   a lookup (one or two words) is a name, a shelf or a tag: each word scores
 *   its best place, by TIERS (title, then alias or id, category, tag,
 *   `solves`, description, headings, prose), so the page named by the word
 *   beats the page filed under it, which beats the page merely tagged with it;
 *
 *   a description (three words or more) is a symptom: each word scores its
 *   best variant by DESCRIPTION_WEIGHTS, the `solves` phrase most of all.
 *
 * Either way a word counts whole, at a word start, or inside a word when it
 * has four letters or more (`wordHit`); a synonym or a stem counts half; prose
 * mentions are deflated on pages longer than the average, then count up to
 * three (`proseCount`); and the sum is raised by the share of the query that
 * matched at all, each word weighing its rarity (`termRarity`): covering more
 * of what was asked beats saying one word a lot, and a word every page says
 * covers nothing. A description also adds ADJACENT_BONUS for each pair of its
 * words that one `solves` phrase says side by side, and then damps its case
 * studies by CASE_STUDY_DAMP unless one of them is its best item.
 *
 * A tie goes to the item with fewer declared facts (its joined facts are
 * shorter), then to the smaller id, so the order never depends on the order
 * items arrive in. A page that matched as
 * much while saying less is the more specific answer.
 */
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
            // A page with no solves carries its symptom words in the description.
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

// ---------------------------------------------------------------------------
// The page kinds
// ---------------------------------------------------------------------------

/** Tag id → label. */
export type TagLabels = Readonly<Record<string, string>>;

/** The page kinds: the top area's id, kb.mjs's kind, and the words a reader types for it. */
const KINDS: readonly (readonly [area: string, kind: string, word: string])[] = [
  ['patterns', 'pattern', 'pattern'],
  ['hazards', 'hazard', 'hazard'],
  ['designs', 'design', 'case study'],
  ['themes', 'theme', 'theme'],
  ['principles', 'principle', 'principle'],
  ['capabilities', 'capability', 'capability'],
  ['comparisons', 'comparison', 'comparison'],
];

/** The words a reader types for a kind, given its kb.mjs kind (`design`) or its top area id (`designs`); empty for neither. */
export function kindWord(kind: string): string {
  return KINDS.find(([area, id]) => area === kind || id === kind)?.[2] ?? '';
}

/** The kb.mjs kind of a top area id (`designs` → `design`), or the id itself when it names no kind. */
export function kindOfArea(area: string): string {
  return KINDS.find(([id]) => id === area)?.[1] ?? area;
}

/** A page's categories: its area chain's labels, outermost first, then its kind's word when it has one. */
export function pageCategories(chainLabels: readonly string[], kind: string): string[] {
  const word = kindWord(kind);
  return word === '' ? [...chainLabels] : [...chainLabels, word];
}
