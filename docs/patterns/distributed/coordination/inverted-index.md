---
title: Inverted Index
description: "Maps each term to the documents that contain it, so text search reads a short list instead of scanning every document"
area: distributed-data
owner: Oleksandr Derechei
tags: [persistence, data-access, read-optimization]
status: stable
aliases: [posting list index, inverted file, full-text index, search index]
solves: [searching text with LIKE percent word percent scans the whole table and gets slower as rows grow, a keyword search over millions of documents takes seconds, I need to find every document that contains all of several words, filtering by many tags with AND and OR is slow on my table, a normal database index cannot find a word in the middle of a text column]
asks: [How do I build a lookup from words to article ids so typing two words returns the matching articles instantly?, "What is the data structure that works like the back of a book, listing the pages where each word appears?", How can a computer find a word in millions of pages without reading every page?, "Which structure tokenizes text at write time and intersects sorted, delta-compressed lists of document ids to answer boolean queries?"]
---

# Inverted Index

An index keyed by term rather than by document. Each term points to a sorted list of the documents that contain it, so a query touches only the lists of its words.

## What it is
<!--meta block=description-->

To find the documents containing a word, a plain table makes you read every row. At 10 million documents that is a full scan per query, and the cost grows with every document you add. An inverted index flips the lookup: each term gets a list of its documents, and a query reads only the lists for its words. Search engines, many log-search tools and many database full-text indexes rest on it.

## Explained
<!--meta block=explain-->

An inverted index answers "which documents contain this word" without reading the documents. At write time an analyzer splits each document into terms. For each term, the index keeps a sorted list of the ids of documents that contain it (a posting list). A query is analyzed the same way. Its lists are then intersected for `AND` or merged for `OR`, and the matching ids are scored and returned. Choose it over a scan or an ordinary B-tree index when users type free text. A B-tree orders whole values, so it cannot find a word in the middle of a field. Lucene-based search engines add small immutable segments and merge them later, so writes stay sequential. An index inside a database, such as the PostgreSQL Generalized Inverted Index (GIN), shows a new row at commit.

- **Write cost.** One document updates many lists, so you batch writes. A separate search engine also hides a new document until a refresh.
- **Size.** Uncompressed lists with positions can rival the text itself, so store ids as compressed gaps.
- **Lazy deletes.** Deleted documents take disk until a merge.
- **Analyzer lock-in.** A wrong tokenizer hides documents, and fixing it means a reindex.

**Example.** You hold 10 million product descriptions of about 50 words each. A scan reads 500 million words per query, on the order of a second. The index holds about 2 million distinct terms: "waterproof" has a list of 80,000 ids and "jacket" has 120,000. A query for both intersects those two lists, at most 200,000 small integers, in milliseconds. One new description touches about 40 lists, so you write in batches. In a search engine such as Elasticsearch, a new product shows up only after the next refresh. You set that interval; the default is one second.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a text query avoid scanning every document? Documents are split into terms at write time, and each term owns a sorted list of document ids. A query merges only the lists of its words."
flowchart LR
    Doc["New document"]
    Q["Query: two words"]
    subgraph IDX["Inverted index"]
        An["Analyzer: split, lowercase, stem"]
        Dict[("Term dictionary")]
        Post[("Posting lists: sorted document ids")]
    end
    Docs[("Document store")]
    Doc -->|"1 text"| An
    An -->|"2 terms"| Dict
    Dict -->|"3 term points to its list"| Post
    Q -->|"4 query text, same analyzer"| An
    An -->|"5 query terms"| Dict
    Post -->|"6 intersect or union lists"| Post
    Post -->|"7 ranked ids"| Docs
```

```mermaid caption="Why does a new document show up only after a refresh? In a segmented index it waits in a memory buffer until a refresh writes it out as a segment and opens that segment to readers."
sequenceDiagram
    participant W as Writer
    participant B as In-memory buffer
    participant S as Segments
    participant R as Reader
    W->>B: add document, update term lists
    B->>S: refresh writes a new segment and opens it to readers
    S->>S: merge small segments in the background
    R->>S: look up each query term in every segment
    S-->>R: merged posting lists, then scores
```

## Variations
<!--meta block=variations-->

- **Positional postings** — Each entry also stores the word's position in the document. Phrase queries ("red wine") and proximity queries then check how close the words are. It costs extra space per entry.
- **Boolean versus ranked retrieval** — Boolean retrieval returns every document matching an `AND`, `OR` or `NOT` expression. Ranked retrieval scores the matches by term frequency and rarity, and returns the top few.
- **Segmented and merged** — Writers never edit a list in place. They add a small immutable segment and merge segments later, which keeps writes sequential. A [log-structured merge (LSM) tree](lsm-tree.md) uses the same idea.
- **[Sharded](../routing/sharding.md) by document or by term** — By document, each shard indexes its slice in full. A query then fans out to all shards. By term, a query goes to few shards, but one hot word overloads its shard.
- **Skip lists and compression** — Lists store id gaps in compressed blocks with skip pointers. An intersection then jumps past ids that it cannot match instead of reading them all.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Query cost follows the list sizes** — a query reads only its terms' lists, not the corpus. Latency grows with the length of those lists, so rare terms stay fast as documents are added.
- **Boolean logic is cheap** — `AND` is an intersection of sorted lists, `OR` is a union and `AND NOT` is a difference, all single passes.
- **Ranking inputs sit in the index** — a search engine stores term counts and document lengths, so it scores without opening documents. PostgreSQL GIN does not store them, and ranking reads each matching row.
- **Lists compress well** — sorted ids stored as small gaps take far fewer bytes than raw ids. Lucene quotes a whole index at 20-30% of the text's size.

### Cons
<!--meta polarity=con-->

- **Writes touch many lists** — one document updates a list per distinct term, so batch the writes. In a segmented index, accept a short delay before new documents show.
- **Deletes and updates are lazy** — a segmented index only marks a deleted document, and its entries stay until a merge rewrites the segment. Budget disk for that.
- **A common word makes a huge list** — a query on a very frequent term reads millions of ids. Cap candidates, or let a rarer term drive and skip through the long list. If you drop stop words (very common words such as "the"), phrase queries that contain them lose accuracy.
- **It answers only what you analyzed** — a wrong tokenizer or stemmer hides documents silently. A stemmer cuts words to a root, so "running" matches "run". To change the index-time analyzer, reindex everything.
- **A separate engine is a second copy of your data** — it lags the source of truth. Feed it by [change data capture](change-data-capture.md) and be ready to rebuild it. An index inside the database needs no feed.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Users search free text** across many documents and expect results in tens of milliseconds.
- **A `LIKE '%word%'` scan** has become your slowest query and users search for whole words. To match parts of words, index trigrams (three-letter pieces).
- **You filter by many tags or terms** and combine them with `AND` and `OR`.
- **You need ranked results**, not just a yes or no per document.

### Avoid when
<!--meta polarity=avoid-->

- **Lookups are by exact key or by a range of values**; an ordinary B-tree index is smaller and cheaper.
- **The corpus is small**, a few thousand rows, where a scan finishes in milliseconds.
- **You need new writes visible at once** and plan a separate search engine; its refresh delay usually breaks that. An index inside the database has no such delay.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Product search over 10 million descriptions** — A scan reads about 500 million words per query, on the order of a second. With the index, a query for "waterproof jacket" intersects two lists of 80,000 and 120,000 ids in milliseconds.
- **Batched writes behind a refresh interval** — In a search engine, write documents in batches into small immutable segments. Writes stay sequential, and the engine merges segments later. The cost: a new product shows up only after the next refresh.
- **Phrase search with positional postings** — Store each word position beside the document id. A query for "red wine" then matches only documents where the two words sit next to each other. Each entry costs extra space, so add positions only when users run such queries.
- **An index fed from the change log** — A separate search index is a second copy of your data. Feed it from the source database change log, so every write reaches it without dual writes in the application. To rebuild a lost index, load a snapshot of the source and then follow the log, because databases purge old log entries.

### Bad
<!--meta polarity=bad-->

- **A search index for exact-key lookups** — Your queries fetch an order by its id or a range of dates. An ordinary B-tree index answers both and is smaller and cheaper.
- **Read-your-write through the index** — A user saves a document and at once searches for it in a separate search engine. The refresh delay hides it. Measure the time from write to first visible hit, and serve the fresh read from the source of truth when it exceeds your freshness budget.
- **Swapping the stemmer without reindexing** — You change the analyzer so that "running" matches "run". Old documents keep the terms that the old analyzer produced, so they vanish from results with no error. Reindex everything after a change to the index-time analyzer.
- **Letting a common word drive the query** — A query pairs "the" with a rarer word. When the common word drives, the query reads millions of ids. Let the rarest term drive, and skip ids that cannot match.

## Use cases
<!--meta block=usecases-->

- **A LIKE scan that tops your slow-query log** — A B-tree index cannot find a word mid-field, so every row is scanned. An inverted index reads only the lists for its words, but matches whole words only.
- **Filters that combine many tags** — Users narrow results by several tags or terms joined with AND, OR and NOT. Each added filter costs one more list read, not another scan of the corpus.
- **Ranked free-text results** — Users expect the best matches first. A search engine keeps term counts and document lengths in the index, so it scores matches without opening the documents.
- **Log search across a growing volume** — Engineers search log lines by the words they contain. Rare terms stay fast as volume grows, because a query reads only its own lists.
- **Typeahead followed by full search** — A prefix structure such as a trie completes the word as the user types. The inverted index then finds the documents that hold the finished words.
- **Local search with a name filter** — A query matches a business name and a category at once. The inverted index finds the businesses whose name holds the words, and the category terms join as one more list in the same AND.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a tiny in-memory inverted index: add documents, then AND-query by intersecting sorted lists"
const postings = new Map<string, number[]>();                // term -> sorted doc ids
const analyze = (text: string) =>
  [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]; // split, lowercase, dedupe

function add(docId: number, text: string) {                 // ids arrive in increasing order
  for (const term of analyze(text)) {
    const list = postings.get(term) ?? [];
    list.push(docId);                                        // appending keeps the list sorted
    postings.set(term, list);
  }
}

function intersect(a: number[], b: number[]): number[] {
  const out: number[] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) { out.push(a[i]); i++; j++; }
    else if (a[i] < b[j]) i++;
    else j++;                                                // advance the list that is behind
  }
  return out;
}

function search(query: string): number[] {
  const lists = analyze(query).map(t => postings.get(t) ?? []);
  lists.sort((x, y) => x.length - y.length);                 // start with the rarest term
  if (lists.length === 0) return [];  // empty query: reduce has no seed
  return [...lists.reduce(intersect)];  // a copy
}

add(1, "Waterproof rain jacket"); add(2, "Wool jacket"); add(3, "Waterproof boots");
search("waterproof jacket");                                 // [1]
```

## In the wild
<!--meta block=wild-->

- **Apache Lucene** — Java search library, an Apache project since 2001; the inverted-index engine inside Solr, Elasticsearch and OpenSearch. {#wild-wild-lucene}
- **Elasticsearch and OpenSearch** — OpenSearch is the 2021 Apache-2.0 fork; each shard is a Lucene index; by default a query reaches every shard. {#wild-wild-elasticsearch}
- **PostgreSQL GIN index** — in core since 8.2 (2006); maps each lexeme or element to its rows for `tsvector` search, arrays and `jsonb`. {#wild-wild-postgres-gin}

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Scaling Reads](../../../themes/scaling-reads.md) — Answer keyword searches from a prebuilt term-to-document index instead of scanning. {#fluency-scaling-reads}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [LSM Tree](./lsm-tree.md) — Writes go to small immutable segments that merge in the background, the same way a log-structured merge tree (LSM tree) works
- [Change Data Capture](./change-data-capture.md) — Feed the index from the source database's change log. To rebuild it, load a snapshot, then follow the log.
- [Trie](./trie.md) — A trie finds terms by prefix, the inverted index finds documents by whole term; together they give typeahead then search
- [Sharding](../routing/sharding.md) — Split the index by document or by term across shards

**Demonstrated by**

- [Facebook Post Search](../../../designs/fb-post-search.md) — Shows the index at work, with in-memory lists for a write-heavy firehose of posts and likes
- [Yelp](../../../designs/yelp.md) — the name leg of a three-filter local search: match, geo and category in one query

**Implemented by**

- [Search engines](../../../comparisons/search-engines.md) — Runnable products that provide this index
- [Data & Analytics](../../../capabilities/data-analytics.md) — Managed search is an inverted index you rent rather than build.

<!-- relationships:end -->
