/**
 * kb.mjs `find`'s ranking, case by case: weights, stems, synonyms, the one
 * solves phrase, prose deflation. The corpus-wide rates are
 * tools/src/kb/relevance.test.ts's.
 */
import { describe, expect, it } from 'vitest';

import {
  ADJACENT_BONUS,
  CASE_STUDY_DAMP,
  SYSTEM_VERBS,
  asksForSystem,
  CATEGORY_BONUS,
  DESCRIPTION_WEIGHTS,
  EXACT_BONUS,
  NAME_PART_MIN,
  PROSE_CAP,
  START_RATE,
  STOP,
  TIE_SHARE,
  TIERS,
  bareWord,
  indexProse,
  isLookup,
  kindOfArea,
  kindWord,
  namedBy,
  own,
  pageCategories,
  proseCount,
  queryTerms,
  rankItems,
  stemVariant,
  termRarity,
  termVariants,
  wordHit,
  type Facts,
} from './search-score.js';

const facts = (over: Partial<Facts> = {}): Facts => ({
  id: 'x',
  title: 'X',
  description: '',
  aliases: [],
  tags: [],
  categories: [],
  solves: [],
  ...over,
});
const self = (f: Facts): Facts => f;
const rankFacts = (items: Facts[], q: string, extra: { syn?: Record<string, string[]>; limit?: number } = {}) =>
  rankItems(items, { q, factsOf: self, ...extra });

describe('a tie', () => {
  const tied = (id: string, tags: string[] = []): Facts => ({ id, title: 'Breaker', description: '', aliases: [], tags, categories: [], solves: [] });

  it('goes to the item with fewer facts, then the smaller id, whatever order the items arrive in', () => {
    const wide = tied('a-wide', ['one', 'two']);
    const small = tied('m-small');
    const twin = tied('b-small');
    for (const items of [[wide, small, twin], [twin, small, wide], [small, wide, twin]]) {
      const got = rankItems(items, { q: 'breaker', factsOf: self });
      expect(new Set(got.map((s) => s.score)).size).toBe(1);
      expect(got.map((s) => s.item.id)).toEqual(['b-small', 'm-small', 'a-wide']);
    }
  });

  it('keeps the arrival order of two items alike in score, size and id', () => {
    const first = tied('same');
    const second = { ...tied('same'), description: '' };
    const got = rankItems([first, second], { q: 'breaker', factsOf: self });
    expect(got.map((s) => s.item)).toEqual([first, second]);
  });
});

describe('the words of a query', () => {
  it('keeps words of two letters or more, drops stopwords, counts each once', () => {
    expect(queryTerms('The CB breaker and the Breaker for   retries')).toEqual(['cb', 'breaker', 'retries']);
    expect(queryTerms('ai')).toEqual(['ai']);
    expect(queryTerms('a b')).toEqual([]);
    expect(STOP.has('with')).toBe(true);
  });

  it('reads a word without the punctuation around it, so a question typed as a sentence scores its last word', () => {
    expect(queryTerms('Who takes over the duty, and when? "Failover" (or takeover)...')).toEqual(['who', 'takes', 'over', 'duty', 'failover', 'takeover']);
    expect(queryTerms('retries — backoff; retries!')).toEqual(['retries', 'backoff']);
    expect(isLookup('circuit breaker?')).toBe(true);
  });

  it('drops a closing possessive, straight or curly, and then a stopword or a lone letter it leaves', () => {
    expect(queryTerms("the service's queue, the queue\u2019s consumer")).toEqual(['service', 'queue', 'consumer']);
    expect(queryTerms("what's in node b's log")).toEqual(['node', 'log']);
  });

  it('keeps the marks that are part of a name, and the ones inside a word', () => {
    expect(['c++', 'c#', '.net', 'hll++', '(c++)', 'c#,', 'write-ahead', 'ci/cd.'].map(bareWord)).toEqual(['c++', 'c#', '.net', 'hll++', 'c++', 'c#', 'write-ahead', 'ci/cd']);
    expect(['1000+', '#1', '...and', '\u2014', '+', "don't"].map(bareWord)).toEqual(['1000', '1', 'and', '', '', "don't"]);
    expect(bareWord('caf\u00e9,')).toBe('caf\u00e9');
  });

  it('drops the two-letter function words and keeps the two-letter names', () => {
    for (const w of ['is', 'to', 'of', 'in', 'on', 'my', 'it', 'an', 'or', 'be', 'do', 'as', 'at', 'by', 'if', 'we', 'no', 'so', 'up', 'me', 'us', 'he']) expect(STOP.has(w), w).toBe(true);
    expect(queryTerms('my ml db is up')).toEqual(['ml', 'db']);
  });

  it('weighs a description by where a word is found, the `solves` phrase most of all', () => {
    expect(DESCRIPTION_WEIGHTS.solves).toBeGreaterThan(DESCRIPTION_WEIGHTS.name);
    expect(DESCRIPTION_WEIGHTS.categories).toBeGreaterThan(DESCRIPTION_WEIGHTS.curated);
  });

  it('keeps every lookup tier above the one under it, even at a word start against a whole word plus the tie-break', () => {
    const order = [TIERS.title, TIERS.alias, TIERS.category, TIERS.tag, TIERS.solves, TIERS.description, TIERS.headings, TIERS.body];
    order.slice(0, -1).forEach((t, i) => {
      const next = order[i + 1] as number;
      const below = order.slice(i + 2).reduce((a, b) => a + b, 0);
      expect(t * START_RATE, `tier ${String(i)}`).toBeGreaterThan(next + TIE_SHARE * below);
    });
    expect(TIERS.body * 3).toBeLessThan(TIERS.headings * START_RATE);
    expect(EXACT_BONUS).toBeGreaterThan(CATEGORY_BONUS);
  });

  it('reads only its own synonyms, never an inherited property', () => {
    expect(own({ cache: ['memo'] }, 'cache')).toEqual(['memo']);
    expect(own({}, 'constructor')).toEqual([]);
  });

  it('stems by the first of six suffix rules that fits', () => {
    expect(stemVariant('queries')).toBe('query');
    expect(stemVariant('batches')).toBe('batch');
    expect(stemVariant('threads')).toBe('thread');
    expect(stemVariant('blocking')).toBe('block');
    expect(stemVariant('retried')).toBe('retry');
    expect(stemVariant('blocked')).toBe('block');
    expect(stemVariant('class')).toBeNull();
    expect(stemVariant('lock')).toBeNull();
  });

  it('lists a term, its synonyms, then its stem once', () => {
    expect(termVariants('threads', { threads: ['workers'] })).toEqual(['threads', 'workers', 'thread']);
    expect(termVariants('threads', { threads: ['thread'] })).toEqual(['threads', 'thread']);
    expect(termVariants('lock', {})).toEqual(['lock']);
  });
});

describe('wordHit', () => {
  it('is 2 for a whole word, 1 for a word start, and inside a word only from four letters', () => {
    expect(wordHit('unique id generation', 'id')).toBe(2);
    expect(wordHit('half-open probes', 'half')).toBe(2);
    expect(wordHit('unique id generation', 'gen')).toBe(1);
    expect(wordHit('a coding agent', 'gen')).toBe(0);
    expect(wordHit('microservices', 'service')).toBe(1);
    expect(wordHit('', 'x')).toBe(0);
    expect(wordHit('text', '')).toBe(0);
  });

  it('counts a word of one or two letters whole only, so "ai" never marks "maintain" or "aim"', () => {
    expect(wordHit('how to maintain it', 'ai')).toBe(0);
    expect(wordHit('aim high', 'ai')).toBe(0);
    expect(wordHit('the ai agent', 'ai')).toBe(2);
    expect(wordHit('ai-agent', 'ai')).toBe(2);
    expect(wordHit('gen ai at scale', 'ai')).toBe(2);
  });

  it('takes the best occurrence of several', () => {
    expect(wordHit('agent generation gen', 'gen')).toBe(2);
    expect(wordHit('agent generation', 'gen')).toBe(1);
  });
});

describe('namedBy', () => {
  it('takes a whole word of any length, and part of a word from NAME_PART_MIN letters', () => {
    expect(NAME_PART_MIN).toBe(4);
    expect(namedBy('bit map', 'map')).toBe(true);
    expect(namedBy('mapreduce', 'map')).toBe(false);
    expect(namedBy('batching', 'batch')).toBe(true);
    expect(namedBy('microservices', 'service')).toBe(true);
    expect(namedBy('mapreduce', 'geohash')).toBe(false);
  });
});

describe('the categories', () => {
  it('words a kind the way a reader types it, from a kb kind or a top area id', () => {
    expect(kindWord('design')).toBe('case study');
    expect(kindWord('designs')).toBe('case study');
    expect(kindWord('pattern')).toBe('pattern');
    expect(kindWord('reference')).toBe('');
    expect(kindOfArea('designs')).toBe('design');
    expect(kindOfArea('map')).toBe('map');
  });

  it('lists an area chain outermost first and then the kind', () => {
    expect(pageCategories(['Patterns', 'Network', 'Resilience'], 'patterns')).toEqual(['Patterns', 'Network', 'Resilience', 'pattern']);
    expect(pageCategories(['Case Studies', 'Foundational'], 'design')).toEqual(['Case Studies', 'Foundational', 'case study']);
    expect(pageCategories(['Map'], 'map')).toEqual(['Map']);
  });
});

describe('a lookup', () => {
  const pages = {
    cb: facts({ id: 'circuit-breaker', title: 'Circuit Breaker', aliases: ['CB'], tags: ['resilience'], categories: ['Patterns', 'Resilience', 'pattern'], solves: ['a failing dependency'] }),
    retry: facts({ id: 'retry', title: 'Retry', tags: ['resilience'], categories: ['Patterns', 'Resilience', 'pattern'], description: 'Try a failed call again' }),
    tagged: facts({ id: 'outage-notes', title: 'Outage notes', tags: ['resilience'], categories: ['Reference'] }),
    described: facts({ id: 'caching', title: 'Caching', description: 'Buys resilience with memory', categories: ['Patterns', 'pattern'] }),
    titled: facts({ id: 'resilience-guide', title: 'Resilience guide', categories: ['Reference'] }),
    design: facts({ id: 'bitly', title: 'Bitly', categories: ['Case Studies', 'Foundational', 'case study'], description: 'A case to study' }),
  };
  const order = (q: string, list: Facts[]): string[] => rankFacts(list, q).map((s) => s.item.id);

  it('puts a title hit above a category hit, a category hit above a tag hit, a tag above a description', () => {
    expect(order('resilience', [pages.described, pages.tagged, pages.titled].map((f) => ({ ...f })))).toEqual(['resilience-guide', 'outage-notes', 'caching']);
    const shelf = facts({ id: 'shelf', title: 'Shelf', categories: ['Resilience'] });
    const tag = facts({ id: 'tag', title: 'Tag', tags: ['resilience'] });
    const desc = facts({ id: 'desc', title: 'Desc', description: 'about resilience' });
    const solves = facts({ id: 'solves', title: 'Solves', solves: ['my resilience is gone'] });
    expect(order('resilience', [desc, solves, tag, shelf].map((f) => ({ ...f, categories: f.categories })))).toEqual(['shelf', 'tag', 'solves', 'desc']);
  });

  it('puts an alias or id hit between the title and the category', () => {
    const alias = facts({ id: 'alias', title: 'Alias', aliases: ['resilience kit'] });
    const shelf = facts({ id: 'shelf', title: 'Shelf', categories: ['Resilience patterns'] });
    const named = facts({ id: 'named', title: 'Resilience' });
    expect(order('resilience', [shelf, alias, named])).toEqual(['named', 'alias', 'shelf']);
    expect(order('resilience', [shelf, facts({ id: 'resilience-kit', title: 'Kit' })])).toEqual(['resilience-kit', 'shelf']);
  });

  it('keeps the tiers when the higher hit is only a word start', () => {
    const start = facts({ id: 'start', title: 'Resilience' });
    const shelf = facts({ id: 'shelf', title: 'Shelf', categories: ['Resilience'] });
    expect(order('resil', [shelf, start])).toEqual(['start', 'shelf']);
    expect(order('resilience', [shelf, facts({ id: 'start', title: 'Resiliency' })])).toEqual(['shelf']);
  });

  it('adds the exact bonus for a whole query equal to an id, title or alias, before any tier', () => {
    const named = facts({ id: 'circuit-breaker', title: 'Circuit Breaker', aliases: ['CB'] });
    const other = facts({ id: 'circuit-notes', title: 'Circuit notes about a breaker', tags: ['circuit', 'breaker'] });
    expect(order('circuit breaker', [other, named])).toEqual(['circuit-breaker', 'circuit-notes']);
    for (const q of ['circuit-breaker', 'Circuit Breaker', 'cb']) expect(rankFacts([named], q)[0]?.score).toBeGreaterThanOrEqual(EXACT_BONUS);
  });

  it('lists a category phrase\'s pages first: "case study" gives the case studies', () => {
    const principle = facts({ id: 'yagni', title: 'YAGNI', description: 'A case where you should study what you need', categories: ['Principles', 'principle'] });
    expect(order('case study', [principle, pages.design])).toEqual(['bitly', 'yagni']);
    expect(order('resilience', [pages.described, pages.retry, pages.cb])).toEqual(['retry', 'circuit-breaker', 'caching']);
    expect(rankFacts([pages.design], 'case study')[0]?.score).toBeGreaterThanOrEqual(CATEGORY_BONUS);
  });

  it('breaks a category tie by the fewer facts, then the id', () => {
    expect(order('resilience', [pages.retry, pages.cb]).slice(0, 2)).toEqual(['retry', 'circuit-breaker']);
  });

  it('reads a two-letter name: "ai" finds the ai page and not "maintain"', () => {
    const ai = facts({ id: 'ai-agent', title: 'AI Agent' });
    const plain = facts({ id: 'maintainability', title: 'Maintainability', description: 'How to maintain and aim' });
    expect(order('ai', [plain, ai])).toEqual(['ai-agent']);
  });

  it('reads a short word as a start, not inside a word: "gen" finds "generation" and not "agent"', () => {
    const gen = facts({ id: 'unique-id-generation', title: 'Unique ID Generation' });
    const agent = facts({ id: 'agent-loop', title: 'Agent loop' });
    expect(order('gen', [agent, gen])).toEqual(['unique-id-generation']);
  });

  it('scores a synonym and a stem at half of the word itself', () => {
    const page = facts({ id: 'p', title: 'Stale reads' });
    const direct = rankFacts([page], 'stale')[0]?.score as number;
    const viaSyn = rankFacts([page], 'outdated', { syn: { outdated: ['stale'] } })[0]?.score as number;
    const viaStem = rankFacts([facts({ id: 'q', title: 'Threads' })], 'threaded')[0]?.score as number;
    expect(viaSyn).toBeCloseTo(direct / 2, 5);
    expect(viaStem).toBeGreaterThan(0);
  });

  it('reads the tag label and a heading as facts', () => {
    const labelled = facts({ id: 'l', title: 'Learner', tags: ['machine-learning', 'Machine learning'] });
    expect(rankFacts([labelled], 'machine learning')).toHaveLength(1);
    const headed = facts({ id: 'h', title: 'Headed', headings: ['Half-open probes'] });
    expect(rankFacts([headed], 'probes')).toHaveLength(1);
  });

  it('takes prose as the last tier', () => {
    const page = facts({ id: 'p', title: 'Xyz' });
    const bodies = new Map([[page, indexProse(['The zebra crossing is where the herd waits for its turn.'])]]);
    const got = rankItems([page], { q: 'zebra', factsOf: self, bodyOf: (f) => bodies.get(f) as ReturnType<typeof indexProse> });
    expect(got[0]?.score).toBeLessThan(TIERS.headings);
    expect(got[0]?.why).toContain('zebra');
  });
});

describe('indexProse', () => {
  it('counts each word once per line of more than 25 characters, sentences split', () => {
    const prose = indexProse(['A breaker opens after failures pile up. A breaker closes after a probe works.', 'too short']);
    expect(prose.hits.get('breaker')).toEqual({ n: 2, line: 'A breaker opens after failures pile up.' });
    expect(prose.hits.has('short')).toBe(false);
    expect(prose.tokens).toBe(12);
  });
});

describe('proseCount', () => {
  it('caps after the deflation, so a long page keeps the full count for the word it is about', () => {
    expect(proseCount(1, 1)).toBe(1);
    expect(proseCount(30, 1)).toBe(PROSE_CAP);
    expect(proseCount(30, 1.5)).toBe(PROSE_CAP);
    expect(proseCount(3, 1.5)).toBe(2);
  });
});

describe('termRarity', () => {
  const said = (...lines: string[]): ReturnType<typeof indexProse> => indexProse(lines);

  it('is the share of pages that do not say the word', () => {
    const bodies = [said('Every herd waits for its turn at the crossing.'), said('Every zebra waits for its turn at the crossing.')];
    expect(termRarity('every', bodies)).toBe(0);
    expect(termRarity('zebra', bodies)).toBe(0.5);
    expect(termRarity('walrus', bodies)).toBe(1);
  });

  it('is 1 for every word when there is no prose to count', () => {
    expect(termRarity('every', null)).toBe(1);
    expect(termRarity('every', [])).toBe(1);
  });
});

describe('rankItems — the rule', () => {
  const breaker = facts({
    id: 'circuit-breaker',
    title: 'Circuit Breaker',
    description: 'Stops calling a service that is already failing',
    aliases: ['CB'],
    tags: ['resilience'],
    solves: ['one failing dependency took down my whole service', 'retries are making an outage worse'],
  });
  const retry = facts({ id: 'retry', title: 'Retry', description: 'Try a failed call again', tags: ['resilience'] });

  it('adds the exact bonus for an id, title or alias', () => {
    for (const q of ['circuit-breaker', 'Circuit Breaker', 'cb']) {
      expect((rankFacts([breaker], q)[0] as { score: number }).score).toBeGreaterThanOrEqual(EXACT_BONUS);
    }
  });

  it('ranks the page whose symptom the query is above one that shares a word', () => {
    const got = rankFacts([retry, breaker], 'one failing dependency took down my service');
    expect(got.map((s) => s.item.id)).toEqual(['circuit-breaker', 'retry']);
  });

  it('scores a stem at half, so a flipped plural still finds the page', () => {
    const exact = rankFacts([breaker], 'outage worse')[0]?.score as number;
    const plural = rankFacts([breaker], 'outages worse')[0]?.score as number;
    expect(plural).toBeGreaterThan(0);
    expect(plural).toBeLessThan(exact);
  });

  it('scores a synonym at half', () => {
    expect(rankFacts([breaker], 'fuse')).toEqual([]);
    expect(rankFacts([breaker], 'fuse', { syn: { fuse: ['breaker'] } })).toHaveLength(1);
    expect(rankFacts([breaker], 'fuse one failing dependency', { syn: { fuse: ['breaker'] } })).toHaveLength(1);
  });

  it('reads a description\'s category at its own weight, and a word inside another only from four letters', () => {
    const shelf = facts({ id: 'shelf', title: 'Shelf', categories: ['Resilience'] });
    const none = facts({ id: 'none', title: 'None' });
    expect(rankFacts([shelf, none], 'one more resilience question here').map((s) => s.item.id)).toEqual(['shelf']);
    const bulk = facts({ id: 'bulk', title: 'Bulkhead', description: 'Isolates pools per dependency', solves: ['microservices share one pool'] });
    expect(rankFacts([bulk], 'the service one pool shares')).toHaveLength(1);
    expect(rankFacts([bulk], 'the pla one pool shares').length).toBe(1);
  });

  it('takes no three-letter word of a description for the start of a page name, and a lookup does', () => {
    const page = (id: string, title: string): Facts => facts({ id, title, solves: ['places near one point'] });
    const score = (f: Facts, q: string): number => (rankFacts([f], q)[0] as { score: number }).score;
    const q = 'places near a map point';
    const W = DESCRIPTION_WEIGHTS;
    // Four words asked and four matched on both pages, so the full coverage doubles the difference.
    expect(score(page('map', 'Map'), q) - score(page('mapreduce', 'MapReduce'), q)).toBeCloseTo((W.id + W.name) * 2);
    expect(score(page('mapreduce', 'MapReduce'), 'map')).toBeGreaterThan(TIERS.title * START_RATE);
  });

  it('scores one solves phrase, the first of the ones covering the most terms', () => {
    // "service" is in the first phrase only; "outage" and "worse" in the second.
    // The second covers more, so the page scores that one at the solves weight.
    const both = rankFacts([breaker], 'service outage worse')[0]?.score as number;
    const one = rankFacts([facts({ ...breaker, solves: ['service outage worse'] })], 'service outage worse')[0]?.score as number;
    expect(one).toBeGreaterThan(both);
  });

  it('scores the description at the solves weight on a page with no solves', () => {
    const withSolves = rankFacts([facts({ description: 'about caching', solves: ['something else'] })], 'caching layer design')[0];
    const without = rankFacts([facts({ description: 'about caching' })], 'caching layer design')[0];
    expect(without?.score).toBeGreaterThan(withSolves?.score as number);
  });

  it('scores a description\'s words in the questions a page lists, and a lookup never reads them', () => {
    const asked = facts({ id: 'asked', title: 'Asked', asks: ['how do I keep a flaky vendor from freezing checkout?'] });
    const plain = facts({ id: 'plain', title: 'Plain', description: 'a flaky vendor' });
    expect(DESCRIPTION_WEIGHTS.asks).toBeGreaterThan(DESCRIPTION_WEIGHTS.essence);
    expect(DESCRIPTION_WEIGHTS.asks).toBeLessThan(DESCRIPTION_WEIGHTS.solves);
    expect(rankFacts([plain, asked], 'flaky vendor freezing checkout').map((s) => s.item.id)).toEqual(['asked', 'plain']);
    expect(rankFacts([asked], 'checkout')).toEqual([]);
    // The questions are no declared fact, so they do not make a page the longer one in a tie.
    const short = facts({ id: 'b', title: 'Queue', asks: ['what holds work until a worker is free, in the order it came?'] });
    const long = facts({ id: 'a', title: 'Queue', tags: ['messaging'] });
    expect(rankFacts([long, short], 'queue').map((s) => s.item.id)).toEqual(['b', 'a']);
  });

  it('lists nothing that matched nothing, and reads no stopword', () => {
    expect(rankFacts([breaker, retry], 'zebra')).toEqual([]);
    expect(rankFacts([breaker], 'my')).toEqual([]);
  });

  it('keeps the first `limit` results', () => {
    expect(rankFacts([retry, breaker], 'resilience', { limit: 1 })).toHaveLength(1);
  });

  it('adds prose mentions, up to three, deflated on a page longer than the average', () => {
    const short = facts({ id: 'short' });
    const long = facts({ id: 'long' });
    const bodies = new Map<Facts, ReturnType<typeof indexProse>>([
      [short, indexProse(['The zebra crossing is where the herd waits for its turn.'])],
      [long, indexProse([`The zebra crossing is where the herd waits for its turn. ${'Filler words go on and on here. '.repeat(40)}`])],
    ]);
    const got = rankItems([short, long], { q: 'zebra', factsOf: self, bodyOf: (f) => bodies.get(f) as ReturnType<typeof indexProse> });
    expect(got.map((s) => s.item.id)).toEqual(['short', 'long']);
    expect(got[0]?.why).toBe('The zebra crossing is where the herd waits for its turn.');
  });

  it('gains nothing in coverage from a word every page says', () => {
    const page = facts({ id: 'page', title: 'Page' });
    const other = facts({ id: 'other', title: 'Other' });
    const bodies = new Map<Facts, ReturnType<typeof indexProse>>([
      [page, indexProse(['Every zebra waits for its turn at the crossing.'])],
      [other, indexProse(['Every horse waits for its turn at the crossing.'])],
    ]);
    const score = (q: string): number => (rankItems([page, other], { q, factsOf: self, bodyOf: (f) => bodies.get(f) as ReturnType<typeof indexProse> }).find((s) => s.item === page) as { score: number }).score;
    // "every" and "crossing" are on both pages and weigh 0, "zebra" on one of two weighs 0.5, "walrus" on none weighs 1.
    const prose = DESCRIPTION_WEIGHTS.body;
    expect(score('every zebra walrus crossing')).toBeCloseTo(3 * prose * (1 + 0.5 / 1.5));
    // Words every page says are the whole query: they still list the page, with no raise.
    expect(score('every turn crossing')).toBeCloseTo(3 * prose);
  });

  it('adds a bonus for each pair of query words one solves phrase says side by side', () => {
    const says = facts({ id: 'says', title: 'Says', solves: ['one slow dependency ate the pool'] });
    const apart = facts({ id: 'apart', title: 'Apart', solves: ['one dependency ate the slow pool'] });
    const got = rankFacts([apart, says], 'one slow dependency');
    expect(got.map((s) => s.item.id)).toEqual(['says', 'apart']);
    // Two pairs, each raised by the full coverage.
    expect((got[0] as { score: number }).score - (got[1] as { score: number }).score).toBeCloseTo(2 * ADJACENT_BONUS * 2);
  });

  it('reads a pair past a stopword and a plural, and only in the order the query has', () => {
    const page = (solves: string): number => (rankFacts([facts({ id: 'p', title: 'P', solves: [solves] })], 'threads wait on locks')[0] as { score: number }).score;
    expect(page('a thread wait for the lock')).toBeCloseTo(page('lock then wait then thread') + 2 * ADJACENT_BONUS * 2);
  });

  it('gives no why when the prose never matched, and takes an empty list', () => {
    const got = rankItems([retry], { q: 'retry', factsOf: self, bodyOf: () => indexProse([]) });
    expect(got[0]?.why).toBeNull();
    expect(rankItems([], { q: 'retry', factsOf: self, bodyOf: () => indexProse([]) })).toEqual([]);
  });

  describe('a symptom', () => {
    const q = 'one slow dependency blocks my threads';
    const order = (list: Facts[]): string[] => rankFacts(list, q).map((s) => s.item.id);
    const pattern = facts({
      id: 'cb',
      title: 'Breaker',
      categories: ['pattern'],
      solves: ['one failing dependency took down my whole service', 'my thread pool is exhausted', 'a slow downstream makes latency explode'],
    });
    const study = (solves: string): Facts => facts({ id: 'logger', title: 'Logger', categories: ['Case Studies', 'case study'], solves: [solves] });

    it('counts a word found in another solves phrase, at a share of the best phrase', () => {
      const one = facts({ id: 'one', title: 'One', solves: ['one failing dependency took down my whole service'] });
      const three = facts({ id: 'three', title: 'Three', solves: ['one failing dependency took down my whole service', 'my thread pool is exhausted', 'a slow downstream makes latency explode'] });
      const scores = (f: Facts): number => (rankFacts([f], q)[0] as { score: number }).score;
      expect(scores(three)).toBeGreaterThan(scores(one));
    });

    it('damps a case study whose best phrase covers few of the words, and not one that covers them', () => {
      const brushed = study('one slow file write blocks my console output because a lock guards everything');
      const covered = study('one slow dependency blocks my threads and the pool runs dry');
      expect(order([brushed, pattern])).toEqual(['cb', 'logger']);
      expect(order([covered, pattern])[0]).toBe('logger');
      const damped = (rankFacts([brushed, pattern], q).find((r) => r.item.id === 'logger') as { score: number }).score;
      const full = (rankFacts([{ ...brushed, categories: ['pattern'] }], q)[0] as { score: number }).score;
      // The pattern leads, so the case study is scaled by DESIGN_DAMP and CASE_STUDY_DAMP both.
      expect(damped).toBeCloseTo(full * 0.5 * CASE_STUDY_DAMP, 5);
    });

    describe('CASE_STUDY_DAMP', () => {
      const own = study('one slow dependency blocks my threads and the pool runs dry');
      const score = (list: Facts[], query: string, id: string): number => (rankFacts(list, query).find((s) => s.item.id === id) as { score: number }).score;

      it('scales a case study by it when the best item is not a case study', () => {
        const lone = { ...own, id: 'lone', categories: ['pattern'] };
        const weak = facts({ id: 'weak', title: 'Weak', categories: ['pattern'], solves: ['my thread pool is exhausted'] });
        const strong = facts({ id: 'strong', title: 'Strong', categories: ['pattern'], solves: ['one slow dependency blocks my threads and the pool runs dry', 'one slow dependency blocks my threads'], tags: ['threads'], description: 'slow dependency blocks threads' });
        const undamped = score([own], q, 'logger');
        expect(rankFacts([strong, own, weak], q)[0]?.item.id).toBe('strong');
        expect(score([strong, own, weak], q, 'logger')).toBeCloseTo(undamped * CASE_STUDY_DAMP, 5);
        expect(score([lone], q, 'lone')).toBeCloseTo(undamped, 5);
      });

      it('leaves case studies alone when the best item is a case study', () => {
        const weak = facts({ id: 'weak', title: 'Weak', categories: ['pattern'], solves: ['my thread pool is exhausted'] });
        const other = { ...own, id: 'other', title: 'Other' };
        const got = rankFacts([weak, own, other], q);
        expect(got[0]?.item.categories).toContain('case study');
        expect(score([weak, own, other], q, 'logger')).toBeCloseTo(score([own], q, 'logger'), 5);
      });

      it('does not apply, nor DESIGN_DAMP, to a request to design a system', () => {
        expect(SYSTEM_VERBS.has('design')).toBe(true);
        expect(asksForSystem(['design', 'ticket', 'seller'])).toBe(true);
        expect(asksForSystem(['ticket', 'design', 'seller'])).toBe(false);
        // The other openings of a system request, as the stopwords leave them.
        for (const verb of ['build', 'architect', 'sketch']) expect(asksForSystem([verb, 'ticket', 'seller'])).toBe(true);
        // "I need …" opens a pattern's symptom as often as a request, "put together" is as loose.
        expect(asksForSystem(['need', 'one', 'thread'])).toBe(false);
        expect(asksForSystem(['put', 'together', 'tickets'])).toBe(false);
        // Two scored words are a lookup, which the damps never touch anyway.
        expect(asksForSystem(['design', 'tickets'])).toBe(false);
        const seats = study('sell each concert seat once while thousands of fans click at the same moment');
        const lock = facts({ id: 'lock', title: 'Lock', categories: ['pattern'], solves: ['two writers race for one seat'], description: 'a seat sold once under contention', tags: ['seat', 'fans'] });
        const symptom = 'fans click and a seat is sold twice';
        const request = 'design a site that sells each seat to fans once';
        // On the symptom the pattern leads and the case study is damped twice.
        expect(rankFacts([seats, lock], symptom)[0]?.item.id).toBe('lock');
        expect(score([seats, lock], symptom, 'logger')).toBeCloseTo(score([{ ...seats, categories: ['pattern'] }], symptom, 'logger') * 0.5 * CASE_STUDY_DAMP, 5);
        // On the request the case study scores as a pattern would.
        expect(score([seats, lock], request, 'logger')).toBeCloseTo(score([{ ...seats, categories: ['pattern'] }], request, 'logger'), 5);
      });

      it('does not apply to a lookup of two words', () => {
        const pat = facts({ id: 'pat', title: 'Zed', categories: ['pattern'], tags: ['thread'] });
        const cs = facts({ id: 'cs', title: 'Zed Study', categories: ['case study'], tags: ['thread'] });
        expect(score([pat, cs], 'zed thread', 'cs')).toBeCloseTo(score([cs], 'zed thread', 'cs'), 5);
      });
    });
  });
});
