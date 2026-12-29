---
title: Key-value & cache stores
description: "An in-memory cache you can lose and recompute, or a durable key-value database you cannot"
area: comparisons
owner: Oleksandr Derechei
tags: [persistence, latency, durability, data-access, cloud]
status: stable
aliases: [redis, valkey, memcached, dragonfly, dynamodb, elasticache, cassandra, memorystore, kv store, key value database]
solves: ["I cannot tell whether we need a cache, a key-value database, or a wide-column store", our cache software changed its license and our legal team will not approve it, we need a cache but nobody here wants to run one, our key-value data has to survive a restart, a node fell over and half the keys vanished with it]
asks: ["How do I choose between Redis, Valkey, Memcached and DynamoDB for fast lookups by a single key?", "Which products give me quick lookups by key, and which are safe as the only copy of my data?", What should I use to save a value under a name and get it back very fast?, "Is Valkey a safe replacement for Redis after the relicensing, or should durable session records go to DynamoDB or Cassandra?"]
---

# Key-value & cache stores

Redis, Valkey, Memcached, Dragonfly, DynamoDB and Cassandra side by side. See which of them you can lose without consequence, what each license commits you to, and who will run it for you.

## What this compares
<!--meta block=description-->

Decide first whether you can lose the data. A [distributed cache](../patterns/caching/distributed-cache.md) holds a copy you can recompute, and a durable key-value database holds the only copy. Then compare licenses, which changed for Redis in 2024 and for Dragonfly in 2026, and who operates the store.
## Explained
<!--meta block=explain-->

A key-value store answers one question fast: give me the value filed under this key. The price is no joins or ad-hoc filters. First decide between a cache and a database, then choose a product. An in-memory cache holds a copy of something you can compute again, so losing it costs a slow few minutes, not a customer's data. A durable key-value database, such as DynamoDB or Cassandra, is the record itself, so losing it is an incident. For a cache, start with Valkey, an open engine.

- **Licenses differ by engine.** Redis is tri-licensed with AGPLv3 since 8.0, Valkey is BSD-3-Clause, and Dragonfly is source-available with a production cap.
- **A cache that restarts empty sends every read to the database.** Warm it or size the database for it.
- **DynamoDB ties you to one vendor.** Budget on requests and keep the access patterns written down.
- **A full cache can refuse writes.** Self-run Redis and Valkey evict nothing by default. Set a limit, policy and time to live (TTL).

**Example.** A cache fronts a database. Traffic is 1,000 reads a second and the hit rate is 90 percent. The database then sees 100 a second and handles up to 300. The cache node restarts empty. For the next few minutes every read misses. The database sees up to 1,000 a second, over three times its limit, and slows for everyone. Warm the cache first with keys that serve more than 70 percent of reads, and the load stays under 300.

## The contenders
<!--meta block=contenders-->

- **Redis** — Rich in-memory data structures from Redis Ltd., such as hashes, sorted sets and streams. Commands run on one thread, with optional I/O threads, and persistence is an optional snapshot or append-only file. Version 8.12 (November 2026) is current. Since Redis 8 (2025) you pick one of three licenses: RSALv2 and SSPLv1 restrict selling it as a service, and AGPLv3 is open source. Under AGPLv3, if you modify Redis and serve it over a network, you must offer its users the complete source of your modified version. Redis Ltd. sells Redis 8 as Redis Cloud. Amazon ElastiCache stops at Redis 7.1 and Google Memorystore at 7.2. Azure Managed Redis runs 7.4, with 8.2 in preview. Its predecessor, Azure Cache for Redis, retires in March 2027 (Enterprise tiers) and September 2028 (the rest).
- **Valkey** — The community fork of Redis 7.2.4, created after the 2024 relicense and hosted by the Linux Foundation. It is BSD-3-Clause, and version 9.2 (November 2026) is current. It is a drop-in for Redis 7.2 and earlier, so existing clients keep working. Data files from Redis 7.4 and later do not load. ElastiCache and Memorystore both sell a Valkey engine.
- **Memcached** — A multithreaded cache and nothing more: no persistence, no replication, no data structures other than an opaque value under a key. BSD-3-Clause. ElastiCache runs it for you. Google shuts down Memorystore for Memcached in January 2029, so on Google Cloud take Valkey.
- **Amazon DynamoDB** — A partitioned key-value and document store that only AWS runs. It is proprietary, with single-digit-millisecond reads, autoscaling partitions and pay-per-request billing. A write is acknowledged once durable on a quorum of replicas across availability zones. Reads are eventually consistent unless you request strong consistency. Azure Cosmos DB and Google Cloud Bigtable fill the same role on their clouds, each as tied to its vendor. Amazon MemoryDB sits between a cache and a record: it speaks the Valkey and Redis API, and logs data durably across availability zones. It suits a record that fits in memory, and bills for nodes and data written. From Valkey 9.0, ElastiCache can also log writes this way. This option needs a node-based cluster in cluster mode, with each shard replicated in a second zone, and raises the node price.
- **Dragonfly** — A multithreaded engine from DragonflyDB Ltd. that speaks the Redis API. Since version 2.1 (November 2026) it ships under the Dragonfly Source-Available License, which is not open source. Production use is free up to 100 virtual CPUs (vCPUs) across your whole company, replicas included; above that you buy a license. You cannot offer it as a standalone data store or cache. No major cloud sells it, so run it yourself or buy Dragonfly Cloud.
- **Apache Cassandra** — A wide-column store with leaderless replication. Each write goes to an append-only log and a table in memory, which keeps writes cheap. Every replica can accept writes, and multi-region is part of the design. Apache-2.0, from the Apache Software Foundation. Start on release 5.0. Azure Managed Instance for Apache Cassandra runs the open-source engine. Astra DB, from International Business Machines (IBM) since it bought DataStax, is built on Cassandra. It runs on AWS, Google Cloud or Azure, but one database cannot span clouds. Amazon Keyspaces is an AWS service with a compatible API, but no secondary indexes. On Keyspaces, every write waits for a quorum in the local region.

## How they compare
<!--meta block=matrix-->

| Criterion | Redis | Valkey | Memcached | DynamoDB | Dragonfly | Cassandra |
| --- | --- | --- | --- | --- | --- | --- |
| Survives a restart | Optional snapshot or append-only file; a snapshot loses writes since the last one, and append-only with the default per-second sync can lose about a second | Same options as Redis; ElastiCache can add a log across availability zones | No — cache only; optional warm restart after a clean shutdown | Yes, by design | Snapshot at a clean shutdown; schedule more, because a crash loses later writes. An append-only file is off by default and not available in cluster mode | Yes; a node syncs its log every 10 seconds by default, and replicas cover a crash |
| Data model | Structures: hashes, sorted sets, streams | Same structures | Opaque bytes under a key | Item with attributes, partition and sort key | Redis structures and API | Wide-column rows under a partition key |
| Scaling shape | One command thread per node; cluster mode spreads keys over 16,384 hash slots, and a new node takes load only once slots move to it | Same as Redis | Multithreaded, sharded by the client, usually on a consistent-hash ring | Repartitioned for you | Multithreaded, scale up first | Add nodes to a leaderless ring |
| License | RSALv2 / SSPLv1 / AGPLv3 | BSD-3-Clause | BSD-3-Clause | Proprietary, service only | Dragonfly Source-Available License; free in production up to 100 vCPUs | Apache-2.0 |
| Who runs it for you | Redis Cloud; Azure Managed Redis (Redis 8 in preview); ElastiCache and Memorystore run older versions only | ElastiCache, Memorystore | ElastiCache; Memorystore until its January 2029 shutdown | AWS only | Dragonfly Cloud, or you operate it | Azure Managed Instance; Astra DB on AWS, Google Cloud or Azure; Keyspaces, a compatible API with fewer features |
| Typical role | Cache; also sessions, queues and leaderboards that can lose recent writes | Same, on a permissive license | Cache-aside and nothing else | System of record | Drop-in cache at higher throughput | Write-heavy system of record |
| Replication and failover | Primary-replica, plus cluster mode; replication is asynchronous, so a failover can lose recent acknowledged writes | Same; ElastiCache's synchronous log keeps acknowledged writes | None — a lost node is lost keys | Multi-AZ; global tables take writes in every region and replicate asynchronously by default | Primary-replica, asynchronous, so a failover can lose recent writes; you, Sentinel or the Kubernetes operator promote the replica | Leaderless, multi-region; tunable quorum, but not for writes on Keyspaces |
| What you pay for | Node or memory hours; ElastiCache Serverless also bills requests | Same units as Redis; ElastiCache charges less for Valkey, 20% on nodes and 33% on Serverless | Same as Redis | Requests or provisioned capacity | Memory hours on fewer, larger nodes | Nodes and disks you keep running; Keyspaces bills requests or capacity, plus storage; Astra DB bills requests plus an hourly usage tier, or provisioned capacity; storage and data transfer are extra |
| Reads that are not by key | Sorted-set ranges and scans; secondary indexes through Redis Search, built in from Redis 8 | Same ranges and scans; secondary indexes through the valkey-search module | None | Secondary indexes and sort-key queries | Sorted-set ranges and scans; built-in search indexes | Clustering-key ranges, secondary indexes (none on Keyspaces) |

## Choosing between them
<!--meta block=choosing-->

Default to a managed cache running an open engine. ElastiCache or Memorystore with the Valkey engine gives you [cache-aside](../patterns/caching/cache-aside.md) today, and ElastiCache charges less for Valkey than for its other engines. If the terms or the bill change, the same BSD-3-Clause engine runs on your own machines. Azure's managed choice, Azure Managed Redis, is not an open engine. Take Redis instead when you need what Redis 8 builds in and Valkey's official bundle lacks, such as the vector-set and time-series types. ElastiCache and Memorystore do not run Redis 8, so use Redis Cloud or run it yourself. Azure Managed Redis has time series as a module. Take Memcached when a plain multithreaded cache is the whole job; it has fewer features, so there is less to operate.

Move from a cache to a durable key-value database the moment the store becomes the record. On AWS, a record that fits in memory can stay on the Valkey API: use MemoryDB, or turn on ElastiCache's synchronous durability. Choose DynamoDB when you want zero operations and can accept one vendor, and budget on requests rather than memory. Its global tables take writes in every region. Choose Cassandra for heavy multi-region writes across clouds, or to avoid depending on one vendor. An Astra DB database stays on one cloud. For one cluster across clouds, run the nodes yourself. Or first confirm that a managed provider, such as NetApp Instaclustr, supports one cluster on two clouds. If two regions write at once, by default DynamoDB keeps the later item and Cassandra keeps the later value of each column. DynamoDB's strong-consistency mode rejects the conflicting write instead. If you run Cassandra yourself, staff for its nodes and repairs.

Choose Dragonfly when you need Redis structures, one command thread is too slow, and you prefer more cores to sharding. Stay within 100 vCPUs in production, or budget for its commercial license.

Before you choose any of these, check whether you need a separate store at all. An in-process map with a TTL (time to live) needs no service, no network hop and no failover plan. It fits when one node's memory holds the working set and each node can keep its own copy. Move to a shared store when users notice the copies disagree, or the working set stops fitting.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Warm the cache before it takes traffic.** — A cache fronts a database at 1,000 reads a second with a 90 percent hit rate. The database sees 100 a second against a limit of 300. Load the hot keys into a restarted node before it joins. If they serve more than 70 percent of reads, the database stays under 300. The cost is a longer restart.
- **Memcached when a plain cache is the whole job.** — A shop serves 5,000 product pages a second. It caches each finished page as one value with a 60-second TTL, as in [cache-aside](../patterns/caching/cache-aside.md). Memcached is enough. If one of four nodes fails, about a quarter of the pages must be built again.
- **Redis when you need a type Valkey lacks.** — A monitoring service on AWS writes 2,000 sensor readings a second. Its code uses the time-series type built into Redis 8. The cost: ElastiCache does not run Redis 8, so the team adds Redis Cloud or its own servers.
- **A memory limit, an eviction policy and a TTL on every cache.** — A team caches search results on its own 8-gigabyte Valkey node. It sets a 6-gigabyte limit, the allkeys-lru policy and a ten-minute TTL. A full node then evicts the least recently used keys. With a limit alone, it refuses writes. Managed ElastiCache and Memorystore set the limit, and by default evict only keys with a TTL.

### Bad
<!--meta polarity=bad-->

- **A cache that quietly became the record.** — A shop keeps carts only in the cache and never in a database. The node fails and every cart is gone. Move data that is the record to a durable key-value database.
- **A cold cache restarted under full load.** — The node restarts empty, so every read misses. At a 90 percent hit rate, the database load rises tenfold and every caller slows. Warm the cache first, or cap the rate of misses sent to the database.
- **Ad-hoc filters on a key-value store.** — A shop keeps 10 million orders in DynamoDB, each under its order number. Finance asks for every order above 500 euros last month. No index covers that, so the query reads all 10 million. Send such reports to a [database](../capabilities/databases.md) built for filters.
- **An engine adopted without reading its license.** — A company runs Dragonfly on 160 vCPUs in production. It upgrades to version 2.1 without reading the new license. Free production use stops at 100 vCPUs, so it must buy a license or migrate. Read the terms first, or run Valkey, which is BSD-3-Clause.

## Use cases
<!--meta block=usecases-->

- **A read-heavy service in front of a database.** — Most reads ask for one value by key that the database can compute again. A shared cache absorbs those reads, so the database sees only the misses. If each node can hold its own copy, use an in-process map.
- **A store that is the record, read by key.** — Take DynamoDB for zero operations, if one vendor is acceptable. Budget on requests. Take Cassandra for multi-region writes across clouds or without one vendor. Staff for its nodes and repairs if you run it.
- **A cache spread across many nodes.** — One node cannot hold the working set, or copies on different nodes disagree in ways users notice. You run a [distributed cache](../patterns/caching/distributed-cache.md). Take Valkey in cluster mode by default, or Memcached for plain values. With a Memcached client that uses [consistent hashing](../patterns/distributed/routing/consistent-hashing.md), adding a node moves one node's share of keys.
- **A team that wants a way off its vendor.** — Run ElastiCache or Memorystore with the Valkey engine. Valkey is BSD-3-Clause. If the terms or the bill change, the same engine runs on your own machines.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Prefer Managed Services](../principles/managed-services.md) — The default here is a managed cache on an open engine, so another provider can run the same engine

**Specializes**

- [Databases](../capabilities/databases.md) — Narrows the database choice to key-access stores, where the split is whether losing the data means recomputing it or losing it.

**Implements**

- [Distributed Cache](../patterns/caching/distributed-cache.md) — Redis, Valkey and Memcached are what a distributed cache is usually made of; the license and the operator differ more than the mechanism does.
- [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) — Where the product places a key decides what adding a node costs: a consistent-hash ring moves one node's share of the keys, while a hash modulo the node count moves nearly all of them.
- [Cache-Aside](../patterns/caching/cache-aside.md) — Most of these stores are used as the cache in cache-aside.
- [Bloom Filter](../patterns/distributed/coordination/bloom-filter.md) — Redis 8 ships Bloom filter commands (BF.ADD, BF.EXISTS), and Valkey has them in its valkey-bloom module, so you get a shared filter without writing one
- [Index Table](../patterns/distributed/coordination/index-table.md) — DynamoDB's global secondary indexes are the managed index table, maintained asynchronously with a chosen projection
- [Merkle Tree](../patterns/distributed/coordination/merkle-tree.md) — Cassandra ships Merkle-tree anti-entropy repair through nodetool repair
- [Replication](../patterns/distributed/coordination/replication.md) — Each store's replication shape decides what a failover loses: Redis primary-replica is asynchronous, Cassandra replicates leaderless with a tunable quorum.
- [Sliding Window](../patterns/distributed/coordination/sliding-window.md) — Sorted sets scored by timestamp give an exact sliding-log rate limit with ZREMRANGEBYSCORE, ZCARD and ZADD
- [Hedged Request](../patterns/distributed/resilience/hedged-request.md) — Cassandra's speculative_retry sends a read to another replica once the first is slower than a percentile

<!-- relationships:end -->
