/**
 * The search box's rule and the payload it reads: a page is found by its title
 * and its tags, and by nothing else. Pure functions, no DOM, no file system
 * and no imports, because the search box bundles this file into kb.js and runs
 * it from a folder (site/src/components/Search/search.client.ts).
 *
 * The rule, `searchPages`: the query is cut into words, and a page is listed
 * when every word starts a word of its title or of one of its tags (a tag is
 * read as its id and as its label). "gen" finds "Unique ID Generation" and not
 * "AI Agent"; "circuit breaker" needs both words. The pages come in four
 * steps, best first, and by title within a step:
 *
 *   4  the title is the query
 *   3  the title starts with the query
 *   2  every word is in the title
 *   1  a tag supplied a word
 *
 * It reads no description, alias, heading or prose, has no synonyms, no
 * stemming and no typo correction: a query that names neither a title word
 * nor a tag lists nothing. A reader who can only describe a problem uses
 * kb.mjs `find`, whose scorer (tools/src/lib/search-score.ts) reads the pages'
 * words.
 *
 * The shapes are the site's contract with tools/src/site/gen-search-index.ts,
 * which writes `window.kb`.
 */

/** One page in the payload, as gen-search-index.ts writes it. */
export interface SearchPage {
  /** Path from the built site's root, e.g. `/patterns/gof/creational/builder.html`. */
  route: string;
  title: string;
  /**
   * What sort of page it is: the id of the top area its own area nests under
   * in docs/data/site-structure.json (`patterns`, `hazards`, `designs`, …,
   * `reference`, `map`), which is its own area for a top area's page.
   */
  kind: string;
  /** Shown under the title of a result row; never searched. */
  description: string;
  area: string;
  /** The page's declared status: draft, stable or deprecated (maturity-C6). */
  status: string;
  tags: string[];
  /** The shelves the page sits on: its area chain's labels, then its kind's word. A row's kind badge reads the last one; never searched. */
  categories: string[];
  /**
   * The page's prerequisite edges (prerequisites-C9), each the neighbour
   * pages' routes in docs/data/prerequisites.json's order; absent on a page
   * with no edge.
   */
  requires?: string[];
  related?: string[];
  /** The page's own `favourite: true` (an editors' pick); absent otherwise. The marks page lists these as "Suggested". */
  favourite?: true;
}

/** One glossary term, as gen-search-index.ts copies it from docs/data/glossary.json. */
export interface SearchTerm {
  id: string;
  term: string;
  definition: string;
  aliases: string[];
}

/** Tag id → label. */
export type TagLabels = Readonly<Record<string, string>>;

/** What `window.kb` holds. */
export interface SearchPayload {
  pages: SearchPage[];
  terms: SearchTerm[];
  /** Tag id → label, so a reader who types the label finds the tag's pages. */
  tagLabels: Record<string, string>;
}

/** Lower-cased, every run of anything but a letter or digit one space. */
export const normalize = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The steps a listed page can stand on, best first. */
export const STEP = { exact: 4, starts: 3, title: 2, tag: 1 } as const;

/** One listed page and the step it stands on. */
export interface PageHit {
  page: SearchPage;
  score: number;
}

/** Whether `word` starts a word of `text`; both are normalized. */
const startsWord = (text: string, word: string): boolean => ` ${text}`.includes(` ${word}`);

/** A page's tags as searched: each id and, where it has one, its label, normalized. */
function tagTexts(page: SearchPage, tagLabels: TagLabels): string[] {
  return page.tags.flatMap((t) => (Object.prototype.hasOwnProperty.call(tagLabels, t) ? [t, tagLabels[t] as string] : [t])).map(normalize);
}

/**
 * The pages `q` finds, best first: every page whose title and tags hold each
 * word of the query at a word start. An empty query lists nothing.
 */
export function searchPages(q: string, pages: readonly SearchPage[], tagLabels: TagLabels = {}): PageHit[] {
  const query = normalize(q);
  if (query === '') return [];
  const words = query.split(' ');
  const hits: PageHit[] = [];
  for (const page of pages) {
    const title = normalize(page.title);
    const inTitle = words.map((w) => startsWord(title, w));
    let score: number;
    if (title === query) score = STEP.exact;
    else if (title.startsWith(query)) score = STEP.starts;
    else if (inTitle.every(Boolean)) score = STEP.title;
    else {
      const tags = tagTexts(page, tagLabels);
      if (!words.every((w, i) => inTitle[i] === true || tags.some((t) => startsWord(t, w)))) continue;
      score = STEP.tag;
    }
    hits.push({ page, score });
  }
  return hits.sort((a, b) => b.score - a.score || a.page.title.localeCompare(b.page.title, 'en'));
}

/** The glossary terms a query asks for: the ones it names, and the ones it only begins to type. */
export interface TermMatches {
  /** The query is the term or one of its aliases, or that name followed by more words. */
  readonly exact: SearchTerm[];
  /** The query is the start of a name ("gen" → "generalizes"): a guess, which a reader may not want above the pages. */
  readonly loose: SearchTerm[];
}

/**
 * Glossary terms the query asks for. A definition card says "this is what the
 * word means", and a loose overlap would put the wrong one above the right
 * page, so the two kinds are told apart and the caller places them: exact
 * above the pages, loose below. A term is exact when the query equals its name
 * or an alias, or is that name followed by more words; loose when the query
 * is only the start of a name.
 */
export function matchTerms(query: string, terms: readonly SearchTerm[]): TermMatches {
  const q = normalize(query);
  if (q.length < 2) return { exact: [], loose: [] };
  const names = (term: SearchTerm): string[] => [term.term, ...term.aliases].map(normalize);
  const exact = terms.filter((term) => names(term).some((name) => name === q || q.startsWith(`${name} `)));
  const loose = terms.filter((term) => !exact.includes(term) && names(term).some((name) => name.startsWith(q)));
  return { exact, loose };
}
