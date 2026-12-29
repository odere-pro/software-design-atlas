---
title: Search engines
description: "Eight ways to answer a text query: a Lucene cluster, a single typo-tolerant binary, a hosted service, or the index already inside your database"
area: comparisons
owner: Oleksandr Derechei
tags: [persistence, read-optimization, data-access, cloud]
status: stable
aliases: [elasticsearch, opensearch, solr, meilisearch, typesense, lucene, algolia, azure ai search, full text search, postgres full text search, elastic, azure cognitive search, foundry iq]
solves: [I cannot tell which self-hosted search engine to pick when several are near copies, LIKE queries on the database are too slow and the matches come back in no useful order, users mistype the product name and get zero results, our search engine changed its license and we do not know what to replace it with, we are running a three-node cluster to power one search box]
asks: ["How do I choose between Elasticsearch, OpenSearch, Typesense, Meilisearch and Algolia for searching my product catalog?", "Which product should power the search box on my shop: a hosted service, a single binary, or Postgres itself?", What should I use so people can find things on my site even when they spell the words wrong?, "When do BM25 ranking, facet counts and typo tolerance justify running OpenSearch beside Postgres instead of using tsvector and pg_trgm?"]
---

# Search engines

Eight engines compared on relevance tuning, cluster size and license.

## What this compares
<!--meta block=description-->

A search engine answers one question: which documents match this text, and in what order. When a `LIKE` scan in your [database](../capabilities/databases.md) slows with every row, try the database's own text index first. A separate engine is a second copy of your data. Reach for one when the database falls short on typos, ranking or facet counts. You pay by keeping that copy in sync yourself.

## Explained
<!--meta block=explain-->

Try your database's own full-text search first: it adds no system to run and no copy to keep in step. In Postgres you add typo tolerance yourself with the trigram extension. Leave Postgres when every search must forgive typos without that work. An extension such as pg_textsearch makes rare words count more, as Lucene does. Leave Postgres if you need that ranking and your managed service has no such extension. Leave it too when four field-weight classes are too few, or facet counts must stay fast as the matched set grows. OpenSearch split from Elasticsearch over Elastic's 2021 license change. Both keep Lucene and the JSON query language, so basic queries carry over. Their newer piped languages do not. OpenSearch includes single sign-on and rank fusion, which merges keyword and vector results by position. Elastic sells those in higher tiers, or includes them in its serverless cloud. Choose on those features, ecosystem and license: Elasticsearch added AGPLv3 in 2024. A single-binary engine has fewer ranking controls and is simpler to run.

- **A separate index is a copy of your database.** A write that never reaches it leaves stale answers silently. Compare it against the source nightly.
- **A cluster has heap, shards and node roles to run.** Buy it managed unless you have the team.
- **An in-memory engine is capped by RAM.** For keyword search, Typesense needs two to three times the size of the fields you search.
- **Writes show after a refresh.** Elasticsearch and OpenSearch clusters default to one second. Changing an analyzer forces a full reindex.

**Example.** A shop has 100,000 products and 2,000 price changes a day. A sync bug loses 0.5 percent of them, which is 10 a day. After 30 days, up to 300 products show a wrong price in search, and nothing flags it. A nightly job compares each product's price and update time in the index against the database. It re-indexes the mismatches but never overwrites a newer document, which holds the stale count to at most 10. The cost is a job that reads all 100,000 rows each night, plus an alert when the mismatch count rises.

## The contenders
<!--meta block=contenders-->

- **Elasticsearch** — Lucene behind a JSON query language, and a newer piped one named `ES|QL`. Its ecosystem includes Kibana and ingest pipelines. Since September 2024 its free source code is under AGPLv3, ELv2 or SSPLv1. The default download is under ELv2, which forbids offering it to others as a managed service. Elastic Cloud is the vendor's managed service, and its serverless option includes single sign-on and rank fusion. Elsewhere rank fusion needs the Enterprise tier, and so does single sign-on for a new self-managed customer.
- **OpenSearch** — The Apache-2.0 fork of Elasticsearch 7.10.2, still Lucene-based, with the same JSON query language and its own Piped Processing Language (PPL). Its security and hybrid search plugins are Apache-2.0 too. Governed since September 2024 by the OpenSearch Software Foundation under the Linux Foundation; Amazon OpenSearch Service runs it for you.
- **Meilisearch** — A single binary aimed at instant search-as-you-type, with typo tolerance on by default and a short list of ranking rules you reorder. The Community Edition uses the MIT (Massachusetts Institute of Technology) license. Sharding and replication need the Enterprise Edition, under BUSL-1.1 and not free in production, or an Enterprise plan on Meilisearch Cloud, the managed service.
- **Typesense** — A single binary that holds its index in memory and is typo-tolerant by default. RAM is the limit on how much you can index. GPL-3. Typesense Cloud runs it for you.
- **PostgreSQL full-text search** — A `tsvector` column and an index inside the database you already operate, under the permissive PostgreSQL license. It matches whole words and prefixes, not text inside a word. You tune relevance with field weights, dictionaries and the `ts_rank` function. That function uses no statistics from the whole table, so a rare word counts no more than a common one.
- **Apache Solr** — The older Lucene server, Apache-2.0, from the Apache Software Foundation. It returns facet counts by term, range or nested field. It ranks by Lucene's text score, and you weight fields per query. Typo tolerance is opt-in per term. Since 9.11 and 10.1 it combines keyword and vector results by rank fusion. SolrCloud adds shards and replicas, and needs ZooKeeper. You run its Java servers, or rent it managed, for example from SearchStax.
- **Hosted-only services** — Azure AI Search and Algolia are proprietary and sold only as managed services, so you run no servers. Azure AI Search, which Microsoft renamed `Foundry IQ`, has Lucene query syntax and analyzers, opt-in typo tolerance, scoring profiles, and hybrid keyword and vector ranking. On its dedicated tiers you set the replicas and partitions, and pay by the hour even when idle. Its serverless tier scales itself and bills for compute used and storage, but a service cannot move between the two. Algolia is a search-as-you-type service, billed per search request and per record. It scales by itself on its dynamic infrastructure; on the classic one, you ask Algolia's support team. Typo tolerance is on by default, vector search needs the Elevate plan, and ranking follows a list of criteria plus fields you choose. Both return facet counts and keep the index in the vendor's cloud.

## How they compare
<!--meta block=matrix-->

The table compares engines that you can run in a new project. Azure AI Search and Algolia have no column: you can only rent them. Solr has none: choose it only if you already run it. Their cards above cover ranking, typo tolerance, facets, scale, vectors and operation.

| Criterion | Elasticsearch | OpenSearch | Meilisearch | Typesense | Postgres FTS |
| --- | --- | --- | --- | --- | --- |
| Relevance tooling | Full Lucene analyzer chain and custom scoring | The same Lucene analyzers and custom scoring | A short list of ranking rules you reorder | Field weights, and a sort order you set per query | `ts_rank` with four classes of field weight, and dictionaries; rare words count no more than common ones |
| Typo tolerance | Opt in per query with a fuzziness setting | Opt in per query with a fuzziness setting | On by default | On by default | You add it with the trigram extension: fuzzy match on an indexed column, or suggestions from a word table you refresh |
| Scale shape | Cluster of shards and replicas | Cluster of shards and replicas | One process; sharding and replication need the Enterprise Edition or an Enterprise plan on Meilisearch Cloud | One process, or three or more nodes that each hold the full index | One primary server; read replicas also answer searches |
| License | Free source code: AGPLv3, ELv2 or SSPLv1; default download: ELv2 | Apache-2.0 | MIT Community Edition; Enterprise Edition under BUSL-1.1 | GPL-3 | PostgreSQL license |
| Managed offering | Elastic Cloud | Amazon OpenSearch Service | Meilisearch Cloud | Typesense Cloud | Any managed Postgres, such as Amazon RDS; check which extensions it allows |
| Ops burden | Java virtual machine (JVM) cluster: heap, shards, node roles | JVM cluster: heap, shards, node roles | One binary to run and back up | One binary to run and back up, sized against RAM | No new system; one more index to maintain |
| Aggregations and analytics | Aggregations over the matched set; doubles as a log store | The same aggregations | Facet counts, not an analytics engine | Facet counts, not an analytics engine | Plain SQL with `GROUP BY`; slows as the matched set grows |
| Vector and hybrid search | Vector fields; rank fusion needs the Enterprise tier or Elastic Cloud Serverless | Vector fields with rank fusion included | Hybrid ranking; one ratio balances keywords and meaning | Hybrid ranking by rank fusion; vectors add to RAM | Via the `pgvector` extension; you combine the rankings in SQL |
| Where the index lives | On disk, memory-mapped; page cache sets latency | On disk, memory-mapped; page cache sets latency | On disk, memory-mapped; fastest when it fits in RAM | In memory; RAM caps the corpus | On disk, as a GIN index; shares the database's cache |
| Who steers it | Elastic, the vendor | OpenSearch Software Foundation (Linux Foundation) | Meili, the vendor | Typesense, Inc., the vendor | PostgreSQL Global Development Group |

## Choosing between them
<!--meta block=choosing-->

Start with your database's own full-text search. In Postgres it runs on the same server as your transactional load and shares its CPU and I/O, so watch both.

Take OpenSearch when you want Lucene's power under a permissive license, with single sign-on and rank fusion included. It also suits you when you want AWS itself to run it. Take Elasticsearch when you need its own ecosystem, such as Kibana, your legal team accepts its license, and you have priced the tier you need.

Take Meilisearch or Typesense for product search-as-you-type over a catalogue whose size you know, when you want to run one program and not a cluster. Typesense replicates at no license fee but is capped by RAM, so measure the corpus before you pick it. Meilisearch keeps its index on disk, but replicas need its Enterprise Edition or Enterprise cloud plan.

Buy a hosted-only service when you want to run nothing. Algolia fits search-as-you-type. Azure AI Search fits when staying inside Azure's identity and billing outweighs portability. Take its serverless tier for rare or bursty traffic, because a dedicated tier costs the same when idle. You cannot move either index to another host, so keep the source data able to rebuild it.

Take Solr when you already run it. It is mature and good at faceting, but that is no reason to add ZooKeeper to a new project.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Start with the full-text index your database already has** — Search over 100,000 products runs a slow LIKE (SQL pattern match) scan. Replace it with a GIN (Generalized Inverted Index) [full-text index](../patterns/distributed/coordination/inverted-index.md) in PostgreSQL: ranked matches with no second system. It matches whole words and prefixes. For text inside a word, keep LIKE and add a trigram index.

- **Reconcile the index against the source every night** — A shop syncs 2,000 price changes a day into its search index. A nightly job re-indexes products whose document is missing, older, or wrong on price, and deletes index documents whose product is gone. A lost write now lives at most one day. The cost is a full read of the table and the index each night.

  ```typescript
  async function reconcile(db: Db, index: SearchIndex): Promise<number> {
    let mismatches = 0;
    for await (const p of db.allProducts()) {
      const doc = await index.get(p.id);
      if (doc && doc.updatedAt > p.updatedAt) continue; // live sync wrote it since the scan
      if (!doc || doc.price !== p.price || doc.updatedAt < p.updatedAt) {
        await index.putUnlessNewer(p.id, toDocument(p)); // compares updatedAt
        mismatches++;
      }
    }
    for await (const id of index.allIds()) {
      if (!(await db.hasProduct(id))) { await index.delete(id); mismatches++; }
    }
    return mismatches; // alert when this rises night over night
  }
  ```

- **Size the corpus before you pick Typesense** — You want search-as-you-type over a product catalogue. Typesense needs RAM of two to three times the text you search. Take 500,000 products with 1,000 bytes of searched text each: 500 megabytes, so plan 1 to 1.5 gigabytes. Vectors of 384 dimensions add about 1.3 gigabytes. If that is too much, Meilisearch keeps its index on disk.

- **Keep the database able to rebuild the whole index** — A shop changes the analyzer for 500,000 product titles. Its database holds every field the index needs, so one job rebuilds the index. Elasticsearch and OpenSearch can also reindex from the document copy they keep by default. That copy lacks fields you never sent, and it is lost with the index.

### Bad
<!--meta polarity=bad-->

- **Writing to the index as if it were the record** — A service writes 2,000 price changes a day only to the search index. If the index is lost, there is no source to rebuild from. A dropped write is gone for good, and search returns wrong answers silently.
- **Standing up a cluster to fix one slow LIKE query** — A team runs its own Elasticsearch cluster because one screen searches 50,000 orders slowly. The database's full-text index was enough. Now the team runs heap, shards and node roles, and keeps a second copy in sync.
- **Expecting a write to show in search at once** — A seller saves a new product, and the page searches for it at once. Elasticsearch and OpenSearch show writes only after a refresh, one second by default. The product is missing, so the seller saves it again. Read the fresh record from the database.

## Use cases
<!--meta block=usecases-->

- **A text search that slows as the table grows** — Your LIKE scan gets slower with every row and returns matches in no useful order. Try the database's own full-text index first, or a trigram index when users search for text inside a word.
- **Product search-as-you-type** — Shoppers type a few letters and expect results that forgive typos. A single-binary engine such as Meilisearch or Typesense serves it as one process. Typesense needs RAM for its whole index.
- **Browse pages with facet counts and boosted fields** — You show counts per brand and rank a title match above a description match. Postgres handles that ranking with two of its four weight classes. Leave it when facet counts slow down over a large matched set, or when you need more than four weights.
- **Search and analytics over the same documents** — You need text search plus aggregations over logs or events. OpenSearch or Elasticsearch gives Lucene's relevance control and wider analytics in one cluster, at the cost of heap, shards and node roles to run.
- **Text search beside meaning search** — You want keyword matches and similar-meaning matches from one query. Every engine in the matrix stores [embedding](../patterns/ml/embeddings.md) vectors beside the text, Postgres through the pgvector extension. Check how each combines the rankings. Elasticsearch can add the two scores with weights that you tune; rank fusion needs its Enterprise tier or serverless cloud.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Specializes**

- [Databases](../capabilities/databases.md) — Search is a read-optimized index beside your database, not a replacement for it

**Implements**

- [Inverted Index](../patterns/distributed/coordination/inverted-index.md) — Lucene-based engines and the index inside a database such as PostgreSQL (GIN, the Generalized Inverted Index) are ready-made inverted indexes
- [Embeddings](../patterns/ml/embeddings.md) — Which engines store and search embedding vectors beside text.

<!-- relationships:end -->
