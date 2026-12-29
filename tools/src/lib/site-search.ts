export interface SearchPage {
  route: string;
  title: string;
  kind: string;
  description: string;
  area: string;
  status: string;
  tags: string[];
  categories: string[];
  requires?: string[];
  related?: string[];
  favourite?: true;
}

export interface SearchTerm {
  id: string;
  term: string;
  definition: string;
  aliases: string[];
}

export type TagLabels = Readonly<Record<string, string>>;

export interface SearchPayload {
  pages: SearchPage[];
  terms: SearchTerm[];
  tagLabels: Record<string, string>;
}

export const normalize = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export const STEP = { exact: 4, starts: 3, title: 2, tag: 1 } as const;

export interface PageHit {
  page: SearchPage;
  score: number;
}

const startsWord = (text: string, word: string): boolean => ` ${text}`.includes(` ${word}`);

function tagTexts(page: SearchPage, tagLabels: TagLabels): string[] {
  return page.tags.flatMap((t) => (Object.prototype.hasOwnProperty.call(tagLabels, t) ? [t, tagLabels[t] as string] : [t])).map(normalize);
}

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

export interface TermMatches {
  readonly exact: SearchTerm[];
  readonly loose: SearchTerm[];
}

export function matchTerms(query: string, terms: readonly SearchTerm[]): TermMatches {
  const q = normalize(query);
  if (q.length < 2) return { exact: [], loose: [] };
  const names = (term: SearchTerm): string[] => [term.term, ...term.aliases].map(normalize);
  const exact = terms.filter((term) => names(term).some((name) => name === q || q.startsWith(`${name} `)));
  const loose = terms.filter((term) => !exact.includes(term) && names(term).some((name) => name.startsWith(q)));
  return { exact, loose };
}
