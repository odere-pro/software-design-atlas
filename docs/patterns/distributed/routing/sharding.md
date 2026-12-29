---
title: Sharding
description: Splits data across nodes by a partition key
area: distributed-scale
owner: Oleksandr Derechei
tags: [partitioning, throughput, isolation]
status: stable
aliases: [horizontal partitioning, database sharding, data partitioning, shard key]
solves: [our database has outgrown the biggest disk we can attach to one machine, the primary cannot keep up with writes no matter how much we tune it, we added read replicas but writes are still the bottleneck, we ran out of database instance sizes and nothing bigger is left to buy, one enormous customer is slowing the database down for everybody else]
asks: [How do I spread one huge table over several servers so each one stores and writes only its own part?, "What is it called when every customer's records live on just one of many databases, picked by customer number?", "My data is too big for one computer, so how do I share it out between many?", Write throughput exceeds a single primary; how do I choose a tenant or user key that avoids hotspots?]
---

# Sharding

Splits a dataset across many independent nodes by a partition key. Each shard owns only a slice, so no single machine has to store or serve it all.

## What it is
<!--meta block=description-->

Sharding splits a dataset into disjoint subsets, called shards, and places each on a different node. A key in each record, such as a user, tenant or order ID, picks its shard. It resolves the single-node ceiling: a dataset outgrowing one disk, or writes outgrowing one primary. Adding a node adds storage and write capacity, provided the key spreads load evenly. The price is cross-shard queries and a key choice that is hard to undo.

## Explained
<!--meta block=explain-->

No machine holds everything. A key on each record, such as a user ID, picks the one shard that owns it, small lookup tables aside. That shard may itself be replicated. You need it when the data outgrows one disk or the writes outgrow one primary database (the copy that accepts writes). One machine reaches a maximum size and costs more at each step. Adding a machine adds storage and write capacity. Choose it over [replication](../coordination/replication.md) when writes are the problem, since replication copies the same data everywhere. Replication adds read capacity and availability, but no write capacity.

- **Scattered queries.** A query across many keys hits every shard and a cross-shard transaction turns distributed, so design queries around one key.
- **Key choice.** A bad key makes one shard hot and changing it moves live data, so pick a key with many evenly used values.
- **Rebalancing.** Adding a shard moves live data: copy it, replay later writes, then switch reads and writes once the copy has caught up.
- **Lookup tables.** Small shared tables are copied to every shard, so accept brief staleness there.

**Example.** A 2-terabyte orders table takes 30,000 writes a second, but its one primary saturates at 20,000. Shard it by customer ID across 4 machines: each holds 500 gigabytes and takes about 7,500 writes a second, well under the ceiling. Sharding by order date would send every new write to the newest shard, which runs hot while the rest idle. A report of the top 10 customers by spend must query all 4 shards. Adding a fifth shard moves at least 400 gigabytes while the table stays live.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a request find its data when no node holds all of it? The router turns the key into exactly one shard, so the other two never see the query and never spend work on it."
flowchart LR
    C["Client"]
    R["Router"]
    Map[("Shard map")]
    subgraph Space["One key space, split with no overlap"]
        S1[("Shard 1 · hash 00-54")]
        S2[("Shard 2 · hash 55-A9")]
        S3[("Shard 3 · hash AA-FF")]
    end
    C -->|"1 read orders for user u42"| R
    R -->|"2 hash u42 to C7, look up its shard"| Map
    R -->|"3 query that shard alone"| S3
    S3 -->|"4 return the rows"| R
    R -->|"5 return the result"| C
```

## Variations
<!--meta block=variations-->

- **Range-based sharding** — Each shard owns a contiguous range of key values. Cheap range scans, but keys clustered in time (such as sequential IDs or timestamps) pile onto the newest shard.
- **Hash-based sharding** — A hash function scatters keys evenly across shards regardless of their natural order. This removes range-clustering hotspots but not a single hot key, which still sits on one shard. Range scans are lost: a query for "all of last week" now hits every shard.
- **[Consistent hashing](./consistent-hashing.md)** — Places shards and keys on the same hash ring. Adding or removing a shard then remaps only its neighbours' keys, not the whole dataset.
- **Directory-based (lookup service)** — An explicit key-to-shard mapping table, looked up on every routing decision. Flexible and rebalance-friendly, but every request depends on the directory, so it must scale and stay available as the data grows.
- **Entity / tenant sharding** — Shard by tenant ID or account ID so one customer's data never crosses shard boundaries. This simplifies isolation, backup and per-tenant data residency.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Scales storage** and write throughput horizontally by adding more shards.
- **Each shard is smaller**, so its working set and indexes are more likely to fit in memory. Queries that carry the shard key stay on one shard; queries without it fan out.
- **A failure or maintenance window** on one shard affects only its slice of the data, not the whole dataset.
- **Lets data** be placed by geography or tenant to satisfy residency and isolation requirements.

### Cons
<!--meta polarity=con-->

- **Cross-shard joins**, aggregations, and transactions become distributed and slow, if they are possible at all.
- **Rebalancing an unevenly loaded key** space means moving live data between nodes without downtime.
- **The shard key is hard to change later**, and a poor early choice leaves one shard hot.
- **Sharding adds a routing layer** and more nodes to provision, monitor, back up, and upgrade.
- **Small lookup tables the shard** key does not cover get copied onto every shard to keep queries single-shard. Each copy is briefly stale while an update propagates.
- **Unique constraints, auto-increment IDs** and secondary indexes on non-key columns each cover one shard only. Across all shards you need generated IDs or a separate index.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Data volume** or write throughput has outgrown what one node can hold or absorb.
- **Access is mostly keyed** by a natural partition key, like a user ID or tenant ID.
- **You need to scale writes**, not just reads.

### Avoid when
<!--meta polarity=avoid-->

- **The dataset comfortably fits** and performs on a single, well-tuned node or replica set.
- **Queries routinely join** or aggregate across entities that a shard key would split apart.
- **You do not yet have a stable**, evenly-distributed shard key — sharding on the wrong one is costly to undo.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Shard an orders table by customer ID.** — A 2-terabyte orders table takes 30,000 writes a second, but its one primary saturates at 20,000. Split it by customer ID across 4 machines: each holds 500 gigabytes and takes about 7,500 writes a second. The costs: a top-10-by-spend report queries all 4 shards, and adding a fifth moves at least 400 gigabytes of live data. Copy it, replay later writes, then switch reads and writes.
- **Shard a multi-tenant store by tenant ID.** — Almost every query in your service carries a tenant ID. Shard on it, and one customer's data never crosses a shard boundary. You can back up, isolate or place each tenant's shard in the region its residency rule demands. A failure on one shard touches only the tenants on it, not the whole dataset.
- **Copy small lookup tables to every shard.** — Your orders join a small currency table the shard key does not cover. Copy that table onto every shard, and the join stays on one shard. Each copy is briefly stale while an update propagates, so keep the copied tables small and slow to change.
- **Generate IDs outside any one shard.** — One shard cannot enforce a global auto-increment ID or a unique constraint on a non-key column. Generate IDs with a scheme that carries the shard key, and keep a separate index for uniqueness on other columns. Without that, two shards hand out the same ID.

### Bad
<!--meta polarity=bad-->

- **Range-shard new writes by date.** — Sharding events on a timestamp or a sequential ID sends every new write to the newest shard. That shard runs hot while the rest idle, so you bought more machines and kept one primary's write ceiling. Shard on a key with many evenly used values, or hash the key to scatter writes. Hashing gives up range scans, so a query for last week then hits every shard.
- **Hash-shard a cache with one viral key.** — A sharded cache hashes keys across nodes, and one viral key draws most of the reads. Hashing spreads distinct keys evenly but still puts that one key on exactly one shard. That node saturates while the others idle, and adding shards does not move the load. Split or copy the hot key itself.
- **Shard data your reports join across.** — Your reports routinely join and aggregate across customers, products and regions. Any shard key splits some of those joins apart. Each report then fans out to every shard, and cross-shard transactions turn distributed and slow. Keep that workload on one node until a key exists that keeps it local.
- **Shard a dataset that fits on one node.** — Your dataset fits and performs on one well-tuned node or replica set. Sharding it now adds a routing layer and more nodes to provision, monitor, back up and upgrade. You also commit to a shard key before the access pattern is known, and a wrong key is costly to undo. Stay on that node, adding replicas for reads, until size or writes outgrow it.

## Use cases
<!--meta block=usecases-->

- **Writes outgrow one primary.** — Your write rate passes what one primary absorbs, and a bigger machine costs more at each step. Shard by a key that spreads writes, and each added node adds write capacity. Pre-split the key space so a new deployment does not start on one hot shard. Replication adds no write capacity.
- **A table outgrows one disk.** — Your table no longer fits on one node. Shard it, and add shards until each one's working set and indexes fit in memory. Queries that carry the shard key stay on one machine; queries without it fan out. Watch each shard's disk headroom, since one near its ceiling forces a split.
- **Data must stay in a region or a tenant boundary.** — A residency or isolation rule says a customer's data stays in one place. Shard by tenant or geography, and put each shard where its rule requires.
- **Queries ask for points near a location.** — Partition the space by region or geohash prefix so each shard owns an area. A nearby search then stays on one shard or a few, instead of scanning every node.
- **A model is too big for one graphics processing unit (GPU).** — Its parameters, gradients and optimizer state exceed one device's memory. Shard them across the GPUs of a data-parallel group, as PyTorch Fully Sharded Data Parallel (FSDP) and DeepSpeed ZeRO do. Each device keeps a slice and gathers the rest on demand.
- **A vector index reaches billions of embeddings.** — Partition the vectors across nodes so each holds a slice. A query fans out to every shard and merges the nearest-neighbour results, so every search pays the fan-out cost.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal hash-based shard router"
class ShardRouter<T> {
  constructor(private readonly shards: readonly T[]) {}

  private hash(key: string): number {
    let h = 0;
    for (let i = 0; i < key.length; i++) {
      h = (h * 31 + key.charCodeAt(i)) >>> 0; // unsigned 32-bit
    }
    return h;
  }

  connectionFor(key: string): T {
    // Modulo remaps most keys when the shard count changes; production uses consistent hashing or a directory.
    const index = this.hash(key) % this.shards.length;
    return this.shards[index];
  }
}

// One router instance per process, wrapping live DB connections.
const router = new ShardRouter([shardA, shardB, shardC]);

async function ordersFor(userId: string) {
  const conn = router.connectionFor(userId);
  return conn.query("SELECT * FROM orders WHERE user_id = $1", [userId]);
}
```

## In the wild
<!--meta block=wild-->

- **Vitess** — current; shards MySQL. A vindex maps a column value to a keyspace ID, and each shard owns a range of those IDs. {#wild-vitess}
- **MongoDB** — sharding since 1.6 (2010); mongos routes on the shard key, and a balancer migrates ranges to even out data per shard. {#wild-mongodb}
- **Citus** — PostgreSQL extension, open source since 2016; `create_distributed_table` shards a table by one column, and `rebalance_table_shards` moves shards to even the load. {#wild-citus}
- **Elasticsearch** — current; hashes the document ID to pick a primary shard. A kNN query merges each shard's nearest vectors into one result. {#wild-elasticsearch-knn}
- **PyTorch FSDP** — in PyTorch since 1.11 (2022); each device keeps one slice of a model's training state and gathers the rest on demand. {#wild-pytorch-fsdp}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Shard key** — The field that records are partitioned on. It matters most and is hardest to change. It must spread evenly and match the dominant access pattern.
- **Shard count and pre-splitting** — How many shards the key space is divided into up front. Pre-split the ranges, so a new deployment does not start with one hot shard.
- **Rebalancing throttle** — The rate at which live data moves between nodes. A faster move ends sooner but adds more latency to foreground traffic while it runs.
- **Per-shard replication factor** — How many copies of each shard are kept, so losing one node does not make that slice of data unavailable.

### Signals to watch
<!--meta polarity=signal-->

- **Per-shard load skew** — Queries per second, connection count and stored bytes per shard. A shard far hotter than its peers signals a poor key, or a monotonic key on range sharding.
- **Cross-shard query proportion** — Share of queries that fan out to more than one shard (Scatter-Gather). A rising share means the shard key no longer matches the queries.
- **Rebalancing progress** — Data still in flight and chunks pending during a rebalance, watched alongside foreground latency to catch migration starving live traffic.
- **Per-shard storage headroom** — Disk utilization on each node; a shard approaching its ceiling forces a split or move before it runs out of space.

### Failure modes under load
<!--meta polarity=failure-->

- **Hot shard** — One shard takes a disproportionate share of reads or writes while the others sit idle. The cause is a skewed key, or sequential keys landing on the newest range.
- **Cross-shard fan-out** — Queries that span shards slow down as the shard count grows.
- **Rebalance contention** — Moving live data to even out the key space competes with foreground traffic for I/O and CPU. Latency degrades while it runs.
- **Single-shard outage** — A node failure takes its whole slice offline; without per-shard replication that slice is simply unavailable until it recovers.

### Readiness checklist
<!--meta polarity=check-->

- Shard key distributes evenly and matches the dominant access pattern, validated against real data before committing
- Each shard is replicated so losing one node does not lose or block its slice of the data
- The routing or directory layer is itself highly available and not a throughput bottleneck
- Rebalancing is throttled and proven to run online, moving live data without downtime
- Backups, restores, and schema migrations are exercised across every shard, not just one

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [System Design Interview](../../../themes/system-design-interview.md) — Split data when one database won't fit {#fluency-system-design-interview}
- [Scalability](../../../themes/scalability.md) — Partition data to scale writes {#fluency-scalability}
- [Proximity Search](../../../themes/proximity-search.md) — Partition the space by region or prefix so each shard owns an area {#fluency-proximity-search}
- [Scaling Reads](../../../themes/scaling-reads.md) — Partition data so reads spread across nodes {#fluency-scaling-reads}
- [Scaling Writes](../../../themes/scaling-writes.md) — Partition writes across nodes by key {#fluency-scaling-writes}
- [Gen AI at Scale](../../../themes/genai-scale.md) — Split a model too big for one device {#fluency-genai-scale}
- [Scale Units & Stamps](../../../themes/scale-units-and-stamps.md) — The data ceilings a compute boundary does not cover {#fluency-scale-units-and-stamps}
- [Data Platform](../../../themes/data-platform.md) — The partition key, and the ceiling it commits you to {#fluency-data-platform}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Replication](../coordination/replication.md) — Partition for scale, replicate each shard for safety
- [MapReduce](../coordination/mapreduce.md) — Each shard is processed in place by its own map task
- [Geohash](./geohash.md) — Geospatial data shards cleanly by geohash prefix, colocating nearby points
- [Design to Scale Out](../../../principles/scale-out.md) — Sharding is what stops the database capping the instance count
- [Partition Around Limits](../../../principles/partition-around-limits.md) — Sharding is this principle applied to a data store
- [Index Table](../coordination/index-table.md) — Hashing destroys ordered access, and an index table is how you get range queries back
- [Relational databases](../../../comparisons/relational-databases.md) — Distributed SQL shards the data for you. The cost is higher commit latency and, for a large company that self-hosts CockroachDB, a license.
- [Unique ID Generation](../coordination/unique-id-generation.md) — The partition key is often carved out of the identifier itself
- [Consistent Hashing](./consistent-hashing.md) — One way to place shards: adding a shard moves only a small part of the keys
- [Multi-Tenancy](./multi-tenancy.md) — The tenant id is a natural shard key.
- [Minimize Coordination](../../../principles/minimize-coordination.md) — A key that spreads writes across shards removes the agreement between them
- [Inverted Index](../coordination/inverted-index.md) — Search indexes are sharded by document or by term
- [Trie](../coordination/trie.md) — A prefix trie is one structure sharded by leading characters
- [Event Sourcing](../../architecture/event-sourcing.md) — Event stores shard streams by key
- [Regions & Availability](../../../capabilities/regions.md) — Put the copies of one shard in different zones or regions, so one failure does not take them all
- [Aggregator](../../messaging/aggregator.md) — An aggregator scales out by sharding its open groups on the correlation id
- [Scatter-Gather](../../messaging/scatter-gather.md) — A query that spans partitions needs a scatter-gather
- [Distributed Cache](../../caching/distributed-cache.md) — A distributed cache is a common home for sharded keys

**Alternative to**

- [Vertical Partitioning](./vertical-partitioning.md) — Splits rows across nodes and keeps each row whole; the column split is the axis at right angles to it
- [Functional Partitioning](./functional-partitioning.md) — Splits one area by key; when the pressure is several unrelated areas sharing a store, the functional split is the axis
- [Leader Election](../coordination/leader-election.md) — Sharding needs no leader when the work splits cleanly
- [Distributed Lock](../coordination/distributed-lock.md) — A lock guards one shared item when partitioning by key is not possible
- [Load Balancer](./load-balancer.md) — Requests for one key must reach its shard, so an even-spread balancer does not fit

**Often confused with**

- [Replication](../coordination/replication.md) — Split data vs. copy data
- [Make Everything Redundant](../../../principles/redundancy.md) — Sharding buys capacity, not availability; the copies are a separate decision

**Prevents**

- [Hot Partition](../../../hazards/hot-partition.md) — A shard key with many evenly used values spreads the load; a badly chosen key causes a hot partition instead

**Exposed to**

- [Hot Key](../../../hazards/hot-key.md) — Can fall into hot key when a sharded cache puts a viral key on exactly one shard

**Demonstrated by**

- [Distributed Cache](../../../designs/design-distributed-cache.md) — shows partitioning turn an unservable dataset into per-node slices that scale by adding nodes
- [Distributed Rate Limiter](../../../designs/distributed-rate-limiter.md) — Redis Cluster's hash slots spread many per-client counters across nodes, while one counter still lives on one node
- [Top-K](../../../designs/top-k.md) — billions of distinct keys and a 230× single-node write overload are split across shards so each stays within node limits
- [Ad Click Aggregator](../../../designs/ad-click-aggregator.md) — both throughput and hot-shard mitigation come down to choosing the partition key
- [Instagram](../../../designs/instagram.md) — horizontal scale of the feed cache comes from partitioning by user id, the core of sharding
- [Facebook Post Search](../../../designs/fb-post-search.md) — keyword sharding is how the design spreads a 3.15M ops/s write fan-out across the cluster
- [Gopuff](../../../designs/gopuff.md) — region-keyed horizontal partitioning of the inventory table keeps each query local to a shard
- [Uber](../../../designs/uber.md) — partitioning by geography co-locates related data and bounds cross-shard scatter-gather
- [Tinder](../../../designs/tinder.md) — partitioning is chosen here for atomicity — co-locating related rows — not merely to spread load
- [Strava](../../../designs/strava.md) — user-hash sharding spreads uploads and reads; sharding by date would send every upload to today's shard
- [Online Auction](../../../designs/online-auction.md) — auction-keyed sharding is the case where each entity's whole read/write traffic stays on a single shard
- [Robinhood](../../../designs/robinhood.md) — partitioning by the access key keeps every read and update for an order on a single shard
- [Payment System](../../../designs/payment-system.md) — the 10k-transactions per second (TPS) write pressure is exactly the condition that forces horizontal partitioning of the store
- [Job Scheduler](../../../designs/job-scheduler.md) — the hot-partition bottleneck is dissolved by spreading writes across a suffixed key space
- [YouTube](../../../designs/youtube.md) — A video catalogue's metadata is sharded while its bytes live in object storage

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Automatically sharded databases do the split and the rebalancing for you.

<!-- relationships:end -->
