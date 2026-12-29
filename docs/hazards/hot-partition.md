---
title: Hot Partition
description: One shard takes most of the traffic while its peers sit idle
area: hazards
owner: Oleksandr Derechei
tags: [partitioning, throughput, load-balancing]
status: stable
aliases: [hot shard, partition skew, hotspot, hot spot, data skew, skewed partition, hot range]
solves: [one shard is pinned at its ceiling while its peers sit near idle, cluster utilisation looks comfortable but one node is throttling writes, adding shards changed nothing because the busy key still resolves to one of them, throughput is capped by a single node no matter how far we scale out]
asks: [How do I spread out writes when events are keyed by date and today's all go to the same machine?, What is it called when a single key draws most requests and overloads one node of a sharded database?, Why is one of my ten database servers overloaded when the other nine have almost nothing to do?, "Should I salt a celebrity's partition key into sub-keys, and what does that cost when I read everything back?"]
---

# Hot Partition

A partition key that does not spread the load, even where it spreads the data. One shard runs at its limit while its peers idle, and their capacity goes unused.

## What it is
<!--meta block=description-->

A **hot partition** is a shard that receives far more traffic than the others, so one machine is full while its neighbours idle. You recognise it when requests are throttled while total cluster load is low, and one shard is at its limit. The defining trait is that one key value, or one range of neighbouring keys, draws the load. Adding shards alone does not spread it.

## Explained
<!--meta block=explain-->

A partitioned store places every row by its partition key. Requests for one key value normally land on one shard. In a range-partitioned store, values that sort next to each other do too. You build the hazard early, by choosing the key for query convenience and not for load. Adding shards does not help, because the busy key still lands on one of them. Suspect it when one shard is throttled while the others idle. The fixes are under Getting out, below.

- **Read fan-out.** Splitting a hot value into sub-keys (salting) turns each read of the whole value into one read per sub-key.
- **Special cases.** A tenant on its own shard needs its own routing and monitoring.

**Example.** A store has 10 shards, each limited to 1,000 writes a second. Events are keyed by date, so today's 6,000 writes a second all go to one shard. It accepts 1,000, and 5,000 a second are throttled while the other 9 shards idle. Adding 10 more shards changes nothing. You salt the key into 8 sub-keys, because 6 leave no headroom, and place them on 8 different shards. Each shard then takes 750 writes a second. Hashing alone rarely gives that placement: 8 sub-keys on 10 shards all land apart about 2% of the time. A report on one day now queries 8 sub-keys and merges the results, which is the permanent read cost.

## How it happens
<!--meta block=causes-->

It comes from one decision made early: which field splits the data. A review that checks only whether the query works and the write succeeds does not find the problem. Ask how much load one key value, or one run of neighbouring values, will receive. That question finds a key with few values and a key that counts upward. One popular value under an even key often shows only when the traffic arrives.

The key decides where a row goes, but not how much load the row gets. A hash-partitioned store spreads distinct key values evenly, so skew stays only where a few values carry most of the load. A range-partitioned store keeps neighbouring keys together. A key that starts with a timestamp or a counter therefore sends every new write to the last partition. The three causes below are the usual ways a key gets one of those properties.

```mermaid caption="Why does adding shards not help? The key decides placement, so today's writes still go to one shard."
flowchart LR
    K["Partition key carries today's date"] -->|"placement follows the key"| P["Every new write lands on one shard"]
    P -->|"per-shard throughput limit"| T["That shard throttles and queues"]
    T -->|"the other shards stay idle"| A["Cluster average still looks healthy"]
    A -->|"operator adds shards"| S["New shards take none of today's writes"]
    S -->|"key unchanged, placement unchanged"| P
```

- A key with few busy values. Status and region have few values, so some partitions can hold nothing while one takes most of the load. A date has many values, but all of today's writes carry the same one.
- A key that only counts upward: a timestamp, an auto-increment id or any sequential prefix. Consecutive writes stay next to each other, so a range-partitioned store puts every insert on the last partition.
- One popular value under an evenly hashed key. One tenant, one seller or one group of devices produces a large part of the traffic, and hashing spreads values, not load.

## What it costs
<!--meta block=cost-->

- **The cluster's ceiling becomes one shard's ceiling.** You pay for the throughput of all shards but can use only the fraction that the busiest shard allows. The idle shards are capacity that this traffic cannot reach.
- **Requests to that partition degrade or fail.** Queues build, the slowest requests get slower, and per-partition limits throttle writes. Retries land on the same shard, so they cannot clear a sustained overload.
- **The blast radius is the whole partition.** Every unrelated key on that partition slows down with the hot one. The incident looks broader than its cause, so you can lose hours on the wrong keys.
- **Averages conceal it.** Cluster utilisation looks healthy, because one full shard in ten adds only 10 points to the average load. Mean latency looks healthy too when that shard serves a small part of the requests. The signal is in the load per partition.

The largest cost comes when the partition key itself must change. That key is in the queries that use it, in the secondary indexes and in every row already written. A change means a backfill, a time when both keys are written, and a cutover, on a system that is already overloaded. Teams put it off while caches, batching or a split still cover the gap, and each delay adds rows to the backfill.

## Getting out
<!--meta block=mitigation-->

Look at the load per shard and per key first. Find out whether one value, one range of keys or one tenant is hot, and whether by reads or by writes. Then fix the key, not the cluster. Pick a partition key with enough distinct values to keep every partition busy, and with no value that draws far more load than the rest. Do not use a date alone as the key, because one day is one value. In a range-partitioned store, keep timestamps and sequences out of the first position too, or hash them and lose cheap range scans. Where one value has to stay hot, **salt** it: write it under a fixed set of sub-keys, and read all of them back. Writers and readers must agree on which values are salted, or a read misses rows.

Choose the number of sub-keys with care, because each read of the whole value pays for it. Ten sub-keys turn one such read into ten. They divide the write load by ten only if they land on different partitions and the writes spread evenly. Take the hot value's write rate divided by the per-partition limit, rounded up, plus headroom: 6,000 / 1,000 gives 6, and the example uses 8. Then check where the sub-keys land, because two on one shard double its load. Choose salt values that map to different shards, and check again after you add shards. If you change the salt values, keep reading the old ones until their rows are moved or expire. In a range-partitioned store, put the salt first in the key, because keys that differ only at the end stay neighbours. If the store does not show the mapping, use many small sub-keys and watch the busiest shard. Take the example's 6,000 writes on 10 shards that carry no other load. With 16 sub-keys, each takes 375 writes a second, so three on one shard overload it. Hashed at random, that happens about 99% of the time. With 200, each takes 30, and it takes 34 on one shard: about 2%. Other load raises both. A full read then takes 200 queries.

If the skew is one tenant, you also have a [noisy neighbour](./noisy-neighbour.md). Isolate that tenant behind a [bulkhead](../patterns/distributed/resilience/bulkhead.md), on its own partition or its own cluster. The shared shards then serve only the smaller tenants. If the tenant alone needs more than one partition can give, split its key too.

Check what your store already splits for you. DynamoDB adaptive capacity moves busy items onto partitions of their own. It can also divide the items of one partition key by sort key. A local secondary index on the table prevents that division. A sort key that only rises or falls, such as a timestamp, prevents it too. Spanner splits busy key ranges by load. Neither divides a single row. On DynamoDB, one item stops at 1,000 write units a second, and a unit is one write of up to 1 KB.

Where the store does not split by load, split the hot range by hand and move one part to another node. This helps only when the range holds several busy keys. One [hot key](./hot-key.md) stays whole on one side of the split, and a key that counts upward sends all new writes to the last part.

Other moves buy time while the key stays as it is. Serve reads of one popular value from a [distributed cache](../patterns/caching/distributed-cache.md) or from read replicas ([replication](../patterns/distributed/coordination/replication.md)). The cache node that holds the value can then become the next hot spot. [Request coalescing](../patterns/distributed/resilience/request-coalescing.md) turns concurrent reads of one key into one query per process. For writes, [batching](../patterns/concurrency/batching.md) helps when several updates can merge into one write, as counts can. The buffer then holds data that the store does not, so plan how to recover it when the process dies.

Put the load per partition on your dashboard before you need it, and alarm on the busiest partition, not the mean. When a change of key is unavoidable, relieve the shard first with a move above. Then write under both keys, and backfill the old rows at a limited rate. Move reads over once the backfill has caught up. Last, stop the writes under the old key: a shard that is hot from writes stays hot until then. Switching everyone at once, on a store already at its limit, can turn a capacity problem into an outage.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Salt the one value that must stay hot** — Events keyed by date send today's 6,000 writes a second to one shard limited to 1,000. Write each event under one of 8 sub-keys instead, with salt values that you checked map to 8 different shards. Each shard then takes 750 a second, with headroom left. The cost is permanent: a report on one day now queries 8 sub-keys and merges them.
- **Move the timestamp out of the first key position** — Put a key with many values first and the date after it. Placement follows the first part, so today's writes spread across shards. The price is that a query for a single day now touches every shard. This does not help if one value of the leading key is itself hot; salt that value instead.
- **Give the oversized tenant its own shard** — Take a [payment system](../designs/payment-system.md) keyed by merchant. One large merchant's burst fills the shard it shares with small merchants. Move that merchant to a shard of its own, and it no longer throttles the small ones. This works while the merchant's load fits on one shard. You now maintain a special case with its own routing and monitoring.
- **Alarm on the busiest shard, not the average** — One shard is at its limit and nine idle. The average says the cluster is 10% busy, so an alarm on the average stays silent. Alarm on the busiest shard's load and throttling instead. You see the skew when it starts, before users report the throttled writes.

### Bad
<!--meta polarity=bad-->

- **Add shards to cure the throttling** — A 10-shard store throttles 5,000 writes a second while 9 shards idle. Doubling to 20 shards changes nothing, because the date key still sends today to exactly one shard. You pay for 10 more machines and the throttling continues.
- **Pick the key for query convenience** — Keying orders by status makes "show me pending orders" one cheap lookup. Every new order is pending, so every insert lands on the same shard. The cluster can then take only as many new orders as one machine can, whatever its size.
- **Trust even hashing to spread one hot value** — [Consistent hashing](../patterns/distributed/routing/consistent-hashing.md) spreads many keys evenly. One key value still maps to one place. With hashing alone, a [live-comment design](../designs/fb-live-comments.md) keyed by video id sends every comment on a viral stream to one server. Even placement fixes many-key imbalance, not single-value skew.
- **Salt every key with a large sub-key count** — This multiplies the reads of every value, also of values that were never hot. You pay the read cost everywhere to fix skew on one value. Salt only the value that must stay hot, with the smallest count that works.

## Use cases
<!--meta block=usecases-->

- **Writes are throttled while the cluster looks idle** — Check load per shard before you buy capacity. If one shard sits at its limit and the rest idle, more shards will not help. Find what is hot on it: one value, one range of keys or one tenant. Each has its own fix under Getting out.
- **A table keyed by a date or an auto-counting id** — A range-partitioned store keeps sequential values together. Every new write then lands on the last shard. Hashing spreads the ids, but a date still sends one day to one shard. Review the key before launch, while a change is cheap, as [partition around limits](../principles/partition-around-limits.md) advises.
- **A multi-tenant store where one tenant can grow huge** — A tenant key places a whole tenant on one shard. Plan where the largest tenant moves before it outgrows its share and throttles its neighbours.
- **Aggregating counts keyed by one entity** — Clicks keyed by ad_id overload one shard when a single ad turns hot. You cannot always name the hot ads before launch. The [ad click aggregator](../designs/ad-click-aggregator.md) therefore keys the stream by impression id, which spreads every ad, and a later step adds up the clicks per ad.
- **A batch job where one reducer runs long after the rest finish** — This is the same hazard in batch form. In [MapReduce](../patterns/distributed/coordination/mapreduce.md), one reducer owns all the values of a skewed key, and the whole job waits for it.
- **Telling a shard problem from a cache problem** — Look at the overloaded machine. If it is a cache node that owns one popular entry, you have a hot key. Copies of the entry relieve its reads. In the store, look at the partition key first.

## In production
<!--meta block=wild-->

- **[Designing Data-Intensive Applications, Kleppmann](https://www.oreilly.com/library/view/designing-data-intensive-applications/9781491903063/ch06.html)** — 2017; chapter 6 covers hot spots under key-range partitioning, and a random suffix that splits a hot key {#wild-ddia-2017}
- **[Discord messages on Cassandra](https://discord.com/blog/how-discord-stores-trillions-of-messages)** — 2023 write-up; hot partitions slowed the whole cluster, and request coalescing in front of it cut the traffic spikes {#wild-discord-2023}
- **[DynamoDB adaptive capacity, hot-item isolation](https://aws.amazon.com/about-aws/whats-new/2019/11/amazon-dynamodb-adaptive-capacity-now-handles-imbalanced-workloads-better-by-isolating-frequently-accessed-items-automatically)** — November 2019; moves frequently accessed items onto partitions of their own, each still capped at one partition's throughput {#wild-dynamodb-isolation-2019}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Hot Key](./hot-key.md) — Usually in the cache tier: one popular entry overloads the cache node that owns it
- [Noisy Neighbour](./noisy-neighbour.md) — Both slow the others on a shared resource; here the cause is load on one key or key range, which can be one tenant's

**Mitigated by**

- [Sharding](../patterns/distributed/routing/sharding.md) — Choose a partition key for load, not only for storage
- [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) — Hashing spreads sequential keys over all shards; one hot value still needs salting
- [Partition Around Limits](../principles/partition-around-limits.md) — Choosing the key against the limit is what stops one partition carrying everything
- [Replication](../patterns/distributed/coordination/replication.md) — Read replicas absorb read-heavy skew on one popular value
- [Distributed Cache](../patterns/caching/distributed-cache.md) — A cache in front absorbs reads of one popular value
- [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) — Concurrent reads of one hot key become one store query per process
- [Batching](../patterns/concurrency/batching.md) — Updates to one key that can merge into one write load the shard less, which buys time before a re-key
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Its own partition or cluster keeps an oversized tenant off the shared shards

**Threatens**

- [MapReduce](../patterns/distributed/coordination/mapreduce.md) — A reducer owning a skewed key is the batch form of one overloaded shard.
- [Ad Click Aggregator](../designs/ad-click-aggregator.md) — A click stream keyed by ad_id hits it when one ad is hot.
- [Facebook Live Comments](../designs/fb-live-comments.md) — a live-comment design that hashes on video id piles one viral stream on one server until bounded load spreads it
- [Payment System](../designs/payment-system.md) — Sharded by merchant, one large merchant's burst fills the shard it shares with small ones
- [Index Table](../patterns/distributed/coordination/index-table.md) — Hand-built index tables on skewed keys can create it
- [Thread Confinement](../patterns/concurrency/thread-confinement.md) — Under thread confinement no other thread may help the owner of a hot key

<!-- relationships:end -->
