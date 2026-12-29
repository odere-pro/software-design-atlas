---
title: Scaling Reads
description: "Scaling reads from one database: escalate from indexes and replicas to caches and the edge as reads grow"
area: themes-scale
owner: Oleksandr Derechei
tags: [scalability, read-optimization, latency]
status: stable
aliases: [read scaling, scale reads, read-heavy workload, database read bottleneck, scaling database reads, read replicas and caching]
asks: [How do I serve far more page views when my only relational server is maxed out answering queries?, "What is the usual order for adding materialized views, followers, shards and caching as lookups outgrow one machine?", Too many people are looking at my site and the database is slow; what should I try first?, "With a hundred SELECTs per INSERT and the primary's CPU saturated, should we add followers or an in-memory store?"]
---

# Scaling Reads

The read-path ladder: indexes and materialized views first, then read replicas and shards, then an application cache and the content delivery network (CDN) edge. Each rung, or step, adds read capacity and operational work, so stop climbing when the load fits.

## The question
<!--meta block=description-->

Scaling reads means serving more read traffic than one database can answer, because CPU, memory and disk I/O have hard ceilings. Keep reads inside the database while it can serve them: indexes and materialized views, then replicas, then shards once data outgrows one machine. Cache-aside and a CDN come last: your code keeps their copies fresh, and they bring hot keys and expiry stampedes.

## Explained
<!--meta block=explain-->

Scaling reads means serving the same data to more people without sending every request to your one database. Read-heavy is the common shape: content-heavy apps start near 10 reads per write and often pass 100. Keep reads inside the database as long as it can serve them, because there the database, not your code, updates the copies. Do less work inside the database: index the columns you filter on, or store joined results in a [materialized view](../patterns/distributed/coordination/materialized-view.md). If the store cannot index a field, your code must maintain an [index table](../patterns/distributed/coordination/index-table.md). Then add [replicas](../patterns/distributed/coordination/replication.md), extra copies that serve reads, and [shard](../patterns/distributed/routing/sharding.md) mainly when the dataset outgrows one machine. Reach for a cache ([cache-aside](../patterns/caching/cache-aside.md) in the app, a [CDN](../patterns/distributed/routing/cdn.md) at the edge) last, because your code must then keep every copy fresh.

- **Replica lag.** Replicas trail the primary. Decide how many seconds old a read may be, and alert on lag past it.
- **Invalidation.** A cache serves stale data. Give entries a time limit or a version in the key.
- **Stampede on expiry.** A hot entry expiring makes every reader miss at once. Let one request rebuild it while the rest wait.

**Example.** A listing page takes 20,000 reads a second, with few writes. The primary serves 4,000, so 4 alike replicas plus the primary just carry it. A fifth replica covers one lost machine. The price is reads a few seconds old. A cache with a 90% hit rate would send the primary only 2,000 reads a second. Staleness and stampede risk still put the cache last. Suppose you add it later, and the hottest listing expires while 10,000 readers a second want it. A rebuild takes 200 ms, so 2,000 requests miss together and hit the database at once. If one request per app server rebuilds and the others wait, 20 servers send 20 queries, not 2,000.

## The tradespace
<!--meta block=tradespace-->

Every rung trades something. Indexing and denormalization trade write cost and storage for faster reads. A compound index mainly helps queries whose leading columns it matches. An index on `(status, created_at)` speeds a filter on `status`, or on both. It usually cannot seek on `created_at` alone (some engines can skip it at extra cost). Put the column you always filter on first. Replication trades freshness. Decide how many seconds a follower can lag before a stale read becomes a bug. If the answer is zero, read from the primary, or make each write wait until the followers have applied it. Send a user's reads to the primary for a short window after their write, so they see it. Sharding trades query locality: pick a key that keeps each request on one shard, or pay fan-out on every read.

Caching also trades freshness, and your code must manage it. It adds a new failure: one [hot key](../hazards/hot-key.md) can overload a single cache node. That node's CPU and network become the bottleneck, though the value sits in memory. Two answers relieve that node. A short-lived **[in-process copy](../patterns/caching/in-process-cache.md)** in each app server answers repeat reads from local memory. The node then sees about one read per server per expiry, and each server shows edits only after its copy expires. **Cache-key fan-out** stores identical copies of a very hot value under several suffixed keys, chosen to hash to different nodes. Each reader picks one at random, so ten copies turn 500k req/s on one node into 50k on each of ten. It costs multiplied memory and harder [invalidation](../hazards/stale-cache.md). **[Request coalescing](../patterns/distributed/resilience/request-coalescing.md)** (single-flight) guards the miss side. Concurrent misses for one key collapse into one backend fetch per app server, and the other callers wait for its result. A cold or failed cache sends the full read load to the database, so cap or shed it.

An expiry [stampede](../hazards/cache-stampede.md) is the miss storm when a hot entry's time to live (TTL) lapses. Two fixes tame it. The first lets one request rebuild: coalescing does this per app server, and a lock does it for the whole fleet. Give the lock a timeout in case the rebuilder dies, but longer than the slowest rebuild you expect. Keep the old value past its TTL, so the others can be served meanwhile. Facebook's memcache builds this lock into the cache as a **lease**. By default, the cache gives out a rebuild token at most once every 10 seconds per key. The other clients wait briefly and retry. The second fix, **probabilistic early refresh**, gives each request a small chance of refreshing in the background, which rises as the TTL nears. It costs some early rebuilds. Random jitter on TTLs solves a different case: many entries that expire together.

Invalidation is the hard part. **Versioned cache keys** hold a version number that you raise in the row's own transaction. Readers then move to a fresh key with no delete to lose. They suit single entities like a profile. Readers need a cheap lookup of the current version, and superseded keys wait out their TTL. Load each miss from the primary, because a lagging replica can put the old row under the new key. Feeds and search results are costly to rebuild for each deletion. Keep a small **deleted-items cache**, and filter results through it until the big entry is rebuilt.

```mermaid caption="Which rung comes next when reads still saturate the store? Do less work inside the database first, then add copies the database keeps (replicas for read volume, shards for dataset size), and cache last, climbing only as far as the load demands."
flowchart TB
    Q["Reads outgrowing one database"]
    Q -->|"do less work first"| A["Index, denormalize, materialized views"]
    A -->|"still saturated"| B{"Read volume or dataset size"}
    B -->|"Read volume"| C["Read replicas: multiply copies"]
    B -->|"Dataset size"| D["Shard: split data across nodes"]
    C -->|"still too slow"| G{"What do readers repeat?"}
    D -->|"still too slow"| G
    G -->|"the same rows"| E["Cache hot keys in memory (cache-aside)"]
    G -->|"whole responses, many distant users"| F["Push shared responses to the CDN edge"]
    G -->|"little: each read differs"| B
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Materialized View](../patterns/distributed/coordination/materialized-view.md) {#tour-materialized-view}

The first rung is to do less work per read. A materialized view stores the result of an expensive query, such as a multi-table join or the average rating per product. A page load then reads the stored rows. You pay in storage and refresh work, and the view is only as fresh as its last refresh. PostgreSQL refreshes on command, Oracle can also refresh at commit, and ClickHouse can update as rows arrive. Denormalization, such as copying a joined column into the row that needs it, does the same on a smaller scale.

**Runs as:** PostgreSQL, Amazon Redshift, ClickHouse, Azure Synapse, Oracle Database.

### [Index Table](../patterns/distributed/coordination/index-table.md) {#tour-index-table}

When the store cannot index the field you filter on, keep a second table keyed by that field. A full scan becomes two cheap lookups, or one if the table holds every column you need. You pay in storage and in an extra write per change. If your code maintains the table, you own its staleness. Some stores do this for you: DynamoDB updates a global secondary index asynchronously.

**Runs as:** Amazon DynamoDB global secondary indexes, Apache Cassandra, Azure Table Storage, Google Cloud Bigtable continuous materialized views.

### [Inverted Index](../patterns/distributed/coordination/inverted-index.md) {#tour-inverted-index}

Reads for a keyword avoid scanning the documents. The index lists the documents for each term, so the search reads only the lists for its terms. The write cost is paid when a document is indexed.

**Runs as:** Apache Lucene, Amazon S3, Elasticsearch and OpenSearch, Vector Search, PostgreSQL GIN index.

### [Replication](../patterns/distributed/coordination/replication.md) {#tour-replication}

When one primary can no longer serve the read volume, copy it. The limit is your primary's measured peak at target latency, and heavy queries lower it. Leader–follower replication sends every write to the primary and spreads reads across read-only followers. Read capacity grows with each follower, but by less as writes rise, because every follower replays every write. A follower can also replace a failed primary. An asynchronous follower can be seconds behind, so users can miss their own change. Making each write wait until the followers apply it removes that lag but slows the write. The write can also hang if one of those followers is down.

**Runs as:** PostgreSQL streaming replication, S3, MongoDB replica sets, Ceph, Apache Kafka.

### [Sharding](../patterns/distributed/routing/sharding.md) {#tour-sharding}

Replicas multiply reads, but every copy still holds the whole dataset. Sharding splits the data across nodes by key, so each node answers from a smaller slice. For reads, it helps mainly when the dataset is too big for one machine. It also helps when a natural key, such as a region, keeps most queries on a single shard. A query that must ask every shard gives much of the gain back.

**Runs as:** Vitess, Spanner, MongoDB, Citus, Elasticsearch.

### [Cache-Aside](../patterns/caching/cache-aside.md) {#tour-cache-aside}

Read traffic is often skewed: many readers want the same post or product page. A cache-aside layer checks an in-memory store first, falls back to the database on a miss, and fills the cache on the way back. When memory fills, an eviction policy such as least recently used (LRU) drops cold entries first. A time to live (TTL) ends every entry, hot ones too. Set the TTL to how many seconds old a read can be, and track the hit rate for each kind of key. The hard part is invalidation. Use short TTLs as a safety net. For data that must stay fresh, also delete the key on each write, use [write-through](../patterns/caching/write-through.md), or put a version in the key. After a delete, load misses from the primary, because a lagging replica can put the old row back.

**Runs as:** Memcached, Amazon ElastiCache, Redis and Valkey, Memorystore, Facebook memcache.

### [CDN](../patterns/distributed/routing/cdn.md) {#tour-cdn}

A content delivery network (CDN) keeps copies of responses at edge locations near the user. A hit skips the trip to a distant origin and cuts origin load. A CDN can cache application programming interface (API) responses as well as static files, but check the defaults: Cloudflare does not cache JSON until you configure it. Edge caching pays off for data shared across users. Keep personal data out of a shared edge cache: it gets no shared hits, and one user could receive another user's response.

**Runs as:** Akamai, Amazon CloudFront, Cloudflare, Azure Front Door, Fastly.

<!-- tour:end -->

## How to decide
<!--meta block=decide-->

| If you need… | Lean | Reach for |
| --- | --- | --- |
| Queries slowing as the dataset grows | Do less work per read | Indexing + [Materialized View](../patterns/distributed/coordination/materialized-view.md) |
| Lookups by another field are full scans, and the store cannot index that field | Build the index yourself | [Index Table](../patterns/distributed/coordination/index-table.md) |
| Read volume outgrowing one primary | Multiply copies | [Replication](../patterns/distributed/coordination/replication.md) |
| Dataset too big for one node, or reads keyed to a region or domain | Partition it | [Sharding](../patterns/distributed/routing/sharding.md) |
| The same hot rows re-fetched endlessly | Cache in memory | [Cache-Aside](../patterns/caching/cache-aside.md) |
| Shared responses served to a global audience | Push to the edge | [CDN](../patterns/distributed/routing/cdn.md) |
| A single key too hot for one cache node | Copy it locally and fan out | In-process cache + key fan-out (within [Cache-Aside](../patterns/caching/cache-aside.md)) |
| A hot entry's expiry floods the database with misses | Let one request rebuild | Request coalescing (within [Cache-Aside](../patterns/caching/cache-aside.md)) |
| Keyword reads that scan every document | Index terms | [Inverted Index](../patterns/distributed/coordination/inverted-index.md) |

## Sibling themes
<!--meta block=siblings-->

- [Scalability](./scalability.md) — The general capacity theme; here the read-path patterns form one ladder, climbed as reads grow.
- [Caching](./caching.md) — The caching rungs this ladder ends on, treated in depth — invalidation strategies, stampede protection, and the cache patterns themselves.
- [Consistency & Replication](./consistency-and-replication.md) — Replicas and caches buy read capacity by trading freshness; that theme covers how stale a read can be.
- [Scaling Writes](./scaling-writes.md) — The write-path ladder (partitioning, queues, batching); read replicas and cache-aside add no write capacity, so start there when writes are the limit.
- [Handling Spikes](./spike-handling.md) — Absorb, shed or scale when traffic suddenly surges; an expiry stampede is such a spike, made by your own cache.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) — Collapses concurrent misses on one key into one fetch per app server
- [Cache Stampede](../hazards/cache-stampede.md) — A hot entry's expiry floods the database with misses
- [Hot Key](../hazards/hot-key.md) — One key overloads a single cache node
- [Stale Cache](../hazards/stale-cache.md) — Cached reads trail the store: the freshness cost of caching

<!-- relationships:end -->
