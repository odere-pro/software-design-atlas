/**
 * The search box's rule: a page is found by its title and its tags alone, in
 * four steps, and a glossary term by its name.
 */
import { describe, expect, it } from 'vitest';

import { STEP, matchTerms, normalize, searchPages, type SearchPage, type SearchTerm } from './site-search.js';

const page = (over: Partial<SearchPage> = {}): SearchPage => ({
  route: '/x.html',
  title: 'X',
  kind: 'patterns',
  description: '',
  area: 'patterns',
  status: 'stable',
  tags: [],
  categories: [],
  ...over,
});

const breaker = page({ route: '/breaker.html', title: 'Circuit Breaker', description: 'Stops calling a failing service.', tags: ['resilience', 'fault-tolerance'] });
const retry = page({ route: '/retry.html', title: 'Retry', tags: ['resilience'] });
const agent = page({ route: '/agent.html', title: 'AI Agent', tags: ['ai'] });
const ids = page({ route: '/ids.html', title: 'Unique ID Generation', tags: ['api-design'] });
const pages = [breaker, retry, agent, ids];

const routes = (q: string, labels: Record<string, string> = {}): string[] => searchPages(q, pages, labels).map((h) => h.page.route);

describe('normalize', () => {
  it('lower-cases and turns every run of anything but a letter or digit into one space', () => {
    expect(normalize('  Circuit-Breaker,  v2! ')).toBe('circuit breaker v2');
  });
});

describe('searchPages', () => {
  it('lists nothing for an empty query or one of punctuation alone', () => {
    expect(searchPages('', pages)).toEqual([]);
    expect(searchPages(' -- ', pages)).toEqual([]);
  });

  it('finds a page by a word of its title, at the start of a word and never inside one', () => {
    expect(routes('breaker')).toEqual(['/breaker.html']);
    expect(routes('gen')).toEqual(['/ids.html']);
    expect(routes('ai')).toEqual(['/agent.html']);
    expect(routes('reaker')).toEqual([]);
  });

  it('needs every word of the query', () => {
    expect(routes('circuit breaker')).toEqual(['/breaker.html']);
    expect(routes('circuit retry')).toEqual([]);
  });

  it('finds a page by a tag id, read with its hyphens as spaces', () => {
    expect(routes('resilience')).toEqual(['/breaker.html', '/retry.html']);
    expect(routes('fault tolerance')).toEqual(['/breaker.html']);
    expect(routes('api')).toEqual(['/ids.html']);
  });

  it('finds a page by a tag label when the payload gives one', () => {
    expect(routes('interface')).toEqual([]);
    expect(routes('interface', { 'api-design': 'Interface design' })).toEqual(['/ids.html']);
  });

  it('lets the title give one word and a tag another', () => {
    expect(routes('retry resilience')).toEqual(['/retry.html']);
  });

  it('reads no description', () => {
    expect(routes('failing service')).toEqual([]);
  });

  it('ranks the title that is the query, then one that starts with it, then one that holds it, then a tag, and by title within a step', () => {
    const list = [
      page({ route: '/tagged-b.html', title: 'Zeta', tags: ['cache'] }),
      page({ route: '/tagged-a.html', title: 'Alpha', tags: ['cache'] }),
      page({ route: '/holds.html', title: 'Write-Through Cache' }),
      page({ route: '/starts.html', title: 'Cache Stampede' }),
      page({ route: '/exact.html', title: 'Cache' }),
    ];
    const hits = searchPages('cache', list);
    expect(hits.map((h) => h.page.route)).toEqual(['/exact.html', '/starts.html', '/holds.html', '/tagged-a.html', '/tagged-b.html']);
    expect(hits.map((h) => h.score)).toEqual([STEP.exact, STEP.starts, STEP.title, STEP.tag, STEP.tag]);
  });
});

describe('matchTerms', () => {
  const terms: SearchTerm[] = [
    { id: 'lens', term: 'Lens', definition: 'A reading level.', aliases: ['reading lens'] },
    { id: 'hub', term: 'Hub', definition: 'An area page.', aliases: [] },
  ];

  const names = (list: SearchTerm[]): string[] => list.map((t) => t.id);

  it('calls a term exact when the query is its name or alias, or the name followed by more words', () => {
    expect(names(matchTerms('lens', terms).exact)).toEqual(['lens']);
    expect(names(matchTerms('Reading  Lens', terms).exact)).toEqual(['lens']);
    expect(names(matchTerms('hub page', terms).exact)).toEqual(['hub']);
    expect(matchTerms('hub page', terms).loose).toEqual([]);
  });

  it('calls a term loose when the query only starts its name or alias', () => {
    expect(names(matchTerms('len', terms).loose)).toEqual(['lens']);
    expect(matchTerms('len', terms).exact).toEqual([]);
    expect(names(matchTerms('reading', terms).loose)).toEqual(['lens']);
    expect(matchTerms('ubiquitous', terms)).toEqual({ exact: [], loose: [] });
  });

  it('matches nothing for a one-character query', () => {
    expect(matchTerms('h', terms)).toEqual({ exact: [], loose: [] });
  });
});
