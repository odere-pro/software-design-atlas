---
title: Scaling Writes
description: "Escalating write capacity past a single primary with partitioning, queues, and batching"
area: themes-scale
owner: Oleksandr Derechei
tags: [scalability, throughput, batching]
status: stable
aliases: [write scaling, scale writes, write throughput, write bottleneck, write-heavy workload, database cannot keep up with writes]
asks: ["How do I choose between sharding, buffering and batching when inserts exceed what one primary can take?", What are the options for handling far more incoming updates than one database server can save?, "My app saves so much new data every second that the database falls behind, so what can I do?", "Read replicas did not help because our primary is saturated by INSERTs at 12,000 per second, so what comes next?"]
---

# Scaling Writes

How to raise write capacity past one primary: a write-optimized engine, shards, queues with load shedding, batching and aggregation.

## The question
<!--meta block=description-->

Scaling writes is the harder half of scaling. Copies serve reads, but they add no write capacity, because each copy must apply every write too. Start when writes, not reads, exceed one primary. Get more from one server first. Then pick by the load. Shard when the average is too high, queue short bursts that can wait, and batch or aggregate many small writes. If the queue fills, refuse new writes, the least valuable first.

## Explained
<!--meta block=explain-->

Scaling writes means keeping the writes per second on each component below what it can sustain. First do the arithmetic to confirm a real limit exists. Then get more from one server: a bigger box, or an engine that suits writes. After that, let the load choose. If many small writes each pay the same overhead, batch them into fewer big ones. If a short burst exceeds the limit but the average does not, put a queue in front. A queue confirms that the write was accepted, not yet applied, so readers see old data for a while. If callers need the result at once, or readers cannot accept old data, size the shards for the peak instead. If the average itself exceeds one primary, partition by key, so each shard owns part of the stream. Use an id that spreads evenly, such as the user or post. A single viral key can exceed any shard. If it is a count, batch its updates, or split it across sub-keys and sum on read.

**Example.** One primary handles 5,000 writes a second. Traffic is normally 3,000 and peaks at 12,000 for 10 minutes. A queue accepts the peak: the backlog grows by 7,000 a second for 600 s, to 4.2 million writes. It then drains at 2,000 a second net, which takes 2,100 s, or 35 minutes. Readers can see old data from the start of the peak until the backlog is gone, about 45 minutes. Three shards instead take 4,000 each at peak and need no queue. But you must choose a key that spreads writes evenly, and accept that a query across shards asks all three.

## The tradespace
<!--meta block=tradespace-->

A write-optimized engine, such as the log-structured engine in many time-series and wide-column stores, buys throughput by writing sequentially. It pays in read amplification (extra reads per lookup) and in compaction, which rewrites data and can stall writes if it falls behind. A queue buys burst tolerance by acknowledging the write as accepted, not yet applied to the store. It pays in eventual consistency, and in a backlog that keeps growing while inflow outpaces drain. Batching pays in delay, and a crash loses the buffer unless its source can send the data again. The [Metrics & Monitoring](../designs/metrics-monitoring.md) case study uses all three. Agents batch five million points a second, a log buffers them, and a time-series store keeps them. The [Strava](../designs/strava.md) case study records a run on the phone and uploads it once, not point by point.

The key you insert under is a write cost too. In a B-tree, a random primary key sends each insert to a different page, and inserts slow down once the index outgrows memory. A time-ordered id from [Unique ID Generation](../patterns/distributed/coordination/unique-id-generation.md) keeps inserts at the tail of the index. If shards are ranges of that id, all new inserts go to one shard, so shard by a hash of the id instead.

Partitioning's central trade is the key. A good one hashes a primary identifier such as a user or post id, so load spreads evenly. A bad one, such as the raw country, concentrates load on one shard while another idles. A query that does not carry the key must ask every shard. One way to go from eight shards to sixteen without downtime is a **dual-write migration**. Write to both old and new locations, and backfill the existing rows without overwriting newer ones. When the two match, move the reads, then stop the old writes. The price is double writes during the move. Some sharded databases, such as Vitess, copy the rows and switch the traffic for you.

Even a key that spreads well gives a **[hot partition](../hazards/hot-partition.md)** when one value is hot. A viral post may take 100,000 likes a second, more than its shard can hold. (The cache-side twin is [hot key](../hazards/hot-key.md).) Counts have two fixes. One is to add up a key's updates and write the total: the [Facebook Post Search](../designs/fb-post-search.md) case study batches each post's likes for 10 seconds. The other is to split the counter across sub-keys and sum on read, for every key or only for keys detected as hot. Readers must sum all sub-keys, or the count is wrong, and that costs extra reads. Batch if the count may lag and the source can send its updates again. Split if each update must be stored at once, or if one worker cannot add them all up. Separate rows under one hot key, such as events, can be split the same way and merged on read. One row that must stay atomic, such as an auction's highest bid, cannot: see [Dealing with Contention](./dealing-with-contention.md).

```mermaid caption="Which lever fits the write load? Get more from one server first, then follow the pressure that remains."
flowchart TB
    Q["Writes outgrow one primary"] -->|"first"| A["Bigger box; write-optimized engine if writes dominate"]
    A -->|"still too much"| P{"What is the pressure?"}
    P -->|"average too high, or bursts that cannot wait"| B["Shard writes by key"]
    P -->|"short bursts that can wait"| C["Queue the burst; if it fills, refuse low-value writes first"]
    P -->|"many tiny writes"| D["Batch writes; add up events first"]
    P -->|"random keys slow a B-tree"| I["Time-ordered ids"]
    P -->|"reads need another shape"| R["Separate read and write models"]
    B -->|"one key too hot"| E["Count: batch or split. Separate rows: split. One atomic row: see Dealing with Contention"]
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Sharding](../patterns/distributed/routing/sharding.md) {#tour-sharding}

The default move once average writes exceed one primary, even on a write-optimized engine. Sharding partitions the data across nodes by key. If one server sustains 1,000 writes a second, ten shards approach 10,000, provided the key spreads the load. So hash a primary identifier, not a skewed key such as the country. Weigh reads too: a read that must ask every shard adds overhead to each request, which can cancel the gain.

**Runs as:** Vitess, Spanner, MongoDB, Citus, Elasticsearch.

### [log-structured merge tree (LSM tree)](../patterns/distributed/coordination/lsm-tree.md) {#tour-lsm-tree}

Before adding nodes, consider a storage engine built for writes. A log-structured merge (LSM) tree appends each write to a log and holds it in a sorted in-memory table. It flushes that table to disk as one sorted file and later merges the files. Random in-place updates become sequential writes, so inserts run far faster than in a B-tree that no longer fits in memory. The price is that a lookup may check several files, and that merging takes disk I/O and can stall writes. It is worth it when writes dominate the workload.

**Runs as:** Apache Cassandra, Amazon Keyspaces, RocksDB / LevelDB, Apache HBase, Bigtable.

### [Unique ID Generation](../patterns/distributed/coordination/unique-id-generation.md) {#tour-unique-id-generation}

In a B-tree index, random keys send each insert to a different page, while a time-ordered key keeps inserts at the tail. Any node can generate such ids without a central allocator, so writers do not wait for one. If shards are ranges of the id, that tail is one hot shard: shard by a hash of the id instead.

**Runs as:** PostgreSQL 18, Python 3.14, Snowflake, MongoDB ObjectId, ULID.

### [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) {#tour-load-leveling}

Write traffic often comes in bursts, such as holiday orders, and capacity for the peak sits idle the rest of the year. Load leveling puts a queue between accepting a write and applying it. The database drains it at a steady rate while the queue absorbs the burst. The client learns only that the write was accepted, not yet applied, so it often needs a callback or poll to confirm. If the caller needs the result at once, add capacity for the peak instead. If average writes exceed the drain rate, the backlog keeps growing, so shard instead. Limit the queue in any case. At the limit, use [load shedding](../patterns/distributed/resilience/load-shedding.md): refuse new writes before you confirm them, the least valuable first, such as one of many location pings. If no write may be lost, as with orders, return an error so that the client retries later.

**Runs as:** Amazon Simple Queue Service (SQS), Amazon SQS, Apache Kafka, Azure Service Bus, Celery.

### [Batching](../patterns/concurrency/batching.md) {#tour-batching}

Each write carries fixed overhead, such as a round trip and a commit. Most stores handle one large write far more efficiently than many small ones. Batching merges them in the application or in a processor before the store. It can also add up a stream first: a hundred likes on a post in one minute become one increment. It only pays when the window matches the traffic: a one-minute batch on a post that gets a like an hour buys nothing. If the batcher crashes, it loses the writes it holds, unless it can replay its source.

**Runs as:** Java Database Connectivity (JDBC) addBatch/executeBatch, AWS Glue, Apache Kafka producer, Azure Data Factory, Nagle's algorithm in Transmission Control Protocol (TCP).

### [CQRS](../patterns/architecture/cqrs.md) {#tour-cqrs}

When writes and reads need different schemas or a different scale, give them separate models. Command query responsibility segregation (CQRS) splits the command side from the query side. With a store for each, writes land in a normalized, lightly indexed schema, and a separate read model is built from them for queries. Each side then scales on its own. It is the heavier option: you keep two models in sync, and with two stores the read side is usually a little behind. So it pays off when the two loads need different shapes, not when they are only large.

**Runs as:** Axon Framework, Marten, KurrentDB, eShopOnContainers.

<!-- tour:end -->

## How to decide
<!--meta block=decide-->

| When you see… | Lean | Reach for |
| --- | --- | --- |
| Average writes above what one tuned primary sustains | Partition by key | [Sharding](../patterns/distributed/routing/sharding.md) |
| A write-dominated workload fighting a B-tree store | Switch the engine | [LSM-Tree](../patterns/distributed/coordination/lsm-tree.md) |
| Short bursts above capacity, an average below it, and callers that can wait | Buffer, and shed if needed | [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) |
| Inserts into a B-tree slowing down because the primary key is random | Time-ordered ids, but not as a range shard key | [Unique ID Generation](../patterns/distributed/coordination/unique-id-generation.md) |
| Many tiny writes with fixed per-write overhead | Coalesce them | [Batching](../patterns/concurrency/batching.md) |
| Write and read load shapes diverging | Split the models | [CQRS](../patterns/architecture/cqrs.md) |
| A single key too hot for even its own shard | Batch its updates, or split it (counts, or rows you can merge on read) | [Batching](../patterns/concurrency/batching.md), or sub-keys on top of [Sharding](../patterns/distributed/routing/sharding.md), to relieve a [hot partition](../hazards/hot-partition.md) |

## Sibling themes
<!--meta block=siblings-->

- [Scalability](./scalability.md) — The general capacity theme; this page covers only the write path.
- [Handling Spikes](./spike-handling.md) — Bursts of any traffic; the queue and load shedding here cover only the writes.
- [Consistency & Replication](./consistency-and-replication.md) — Queues delay a write and shards make cross-shard transactions harder; that theme weighs the cost.
- [Scaling Reads](./scaling-reads.md) — Copies and caches for reads; they add no write capacity.
- [Dealing with Contention](./dealing-with-contention.md) — Writers fighting over the same row; sharding spreads different keys, not one contended one.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Workload Composition](./workload-composition.md) — It shows how to put a queue in front of slow writes, and what to tell the caller while a write waits.

<!-- relationships:end -->
