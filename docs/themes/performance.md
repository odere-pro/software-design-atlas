---
title: Performance
description: "Serving more, faster: load balancing, caching, and memory"
area: themes-scale
owner: Oleksandr Derechei
tags: [performance, latency, throughput, resource-management, load-balancing]
status: stable
aliases: [performance tuning, make it faster, speed up, latency tuning]
asks: [How do I work out which kind of bottleneck makes my application slow and which remedy fits it?, "Is there an overview of the ways to cut response time, from reusing results to pooling objects and spreading load?", "My website is slow when many people use it, so what are my options?", "p99 is climbing from repeated queries, GC churn and a saturated node; which families of techniques address each cause?"]
---

# Performance

Serve more requests, faster, without the cost growing in step: spread work across instances, keep hot data close, and use less memory.

## The question
<!--meta block=description-->

A busy system often repeats the same query or computation, or rebuilds the same object, for every request. Ask four questions. Is there more load than one interchangeable machine can serve (load balancing)? Is something recomputed without having changed (caching, precomputation)? Do objects cost too much to build or hold (pooling, sharing)? Does a request wait on work it could skip or delay? Symptoms: slow pages, repeated queries, cache misses, garbage collection churn.

## Explained
<!--meta block=explain-->

Performance work mostly means not repeating work: do it once and reuse the result, do it closer to the user, or rule it out cheaply. Start by measuring which of four bottlenecks you have, because each needs a different fix. Concentrated load is spread across interchangeable machines with a [load balancer](../patterns/distributed/routing/load-balancer.md). Repeated computation is saved with a [cache](../patterns/caching/cache-aside.md) or a [precomputed table](../patterns/distributed/coordination/materialized-view.md). Costly object setup is saved by reusing objects from an [object pool](../patterns/gof/extra/object-pool.md); resident memory, by sharing the heavy part of many objects ([flyweight](../patterns/gof/structural/flyweight.md)). For work a request could skip or delay, use [write-behind](../patterns/caching/write-behind.md) for slow writes, a [Bloom filter](../patterns/distributed/coordination/bloom-filter.md) for missing keys, [vertical partitioning](../patterns/distributed/routing/vertical-partitioning.md) for wide rows. When a cache spans several machines, place its keys with [consistent hashing](../patterns/distributed/routing/consistent-hashing.md), which moves only the keys nearest a changed machine.

- **Stale answers.** A cached answer can be out of date. Set each time limit to no more than the staleness the product owner accepts.
- **Upkeep.** A precomputed table costs storage and refreshes, and can lag its source. Assign an owner who keeps it in step.
- **Leaked state.** A reused object can carry state between callers. Reset it when it returns to the pool.

**Example.** A product page takes 2,000 reads a second, spread evenly over many products. Each is a 20 ms database query, so 40 queries run at once. A cache with a 90% hit rate and a 60 s limit cuts that to 200 queries a second, 4 at once. A price can then be up to 60 s old. The cache runs on 5 machines placed by key number modulo 5. Adding a sixth remaps about 83% of keys, so most entries miss at once. Consistent hashing with many ring points per machine remaps about 17%. Right after the change, the database sees about 500 queries a second, not about 1,700.

## The trade-space
<!--meta block=tradespace-->

Nearly every performance pattern buys speed by spending something else. Caching buys latency with **freshness**: a cached answer is sometimes wrong. On a [CDN](../patterns/distributed/routing/cdn.md), a stale copy stays at the edge until a time limit or a purge clears it. Precomputation buys read speed with **freshness, storage and update complexity**: a materialized view can be out of date between refreshes. Pooling saves setup and allocation, and risks **shared state** if a reused object is not reset. Flyweight shares only unchanging state; each call passes in the rest. [Write-behind](../patterns/caching/write-behind.md) buys write latency with **durability**: an acknowledged write can be lost before it is saved.

A [Bloom filter](../patterns/distributed/coordination/bloom-filter.md) spends memory, and an update for each new key. It still wastes a lookup on each false "maybe present", and its basic form cannot delete a key. [Vertical partitioning](../patterns/distributed/routing/vertical-partitioning.md) helps only where the store keeps a whole row or item together. A query needing both halves then pays a **join**. When an exact answer costs more than it is worth, [Approximate Answers](./approximate-answers.md) trades an error you can estimate for fixed memory.

Spreading load buys throughput with **routing complexity**: a balancer or hash ring that misses a pool change sends requests to dead or wrong nodes.

```mermaid caption="What does each lever spend to serve more requests, or serve them faster?"
flowchart LR
    S(["More or faster requests"])
    S -->|"spends freshness"| C["Cache, CDN"]
    S -->|"spends freshness, storage and upkeep"| MV["Materialized view"]
    S -->|"spends durability"| WB["Write-behind"]
    S -->|"spends routing upkeep"| LB["Load balancer, hash ring"]
    S -->|"risks state leaking between callers"| OP["Object pool"]
    S -->|"spends a parameter on every call"| FW["Flyweight"]
    S -->|"spends memory, and an update for each new key"| BF["Bloom filter"]
    S -->|"spends a join"| VP["Vertical partitioning"]
```

## Patterns that implement the choice
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Load Balancer](../patterns/distributed/routing/load-balancer.md) {#tour-load-balancer}

Distributes incoming requests across a pool of interchangeable instances. When the pool is too slow, add an instance and the balancer sends it a share. This helps only while the instances are the limit: a shared database behind them gets no relief.

**Runs as:** HAProxy, Application Load Balancer, NGINX, Azure Application Gateway, AWS Elastic Load Balancing.

### [Cache-Aside](../patterns/caching/cache-aside.md) {#tour-cache-aside}

The application checks the cache first, and on a miss reads the source of truth and fills the cache. It's the default read-cache strategy because the cache can lose any entry without losing data. While the cache is empty, the source must carry the full read rate. A stale entry is still a wrong answer, so delete it on each write and give it a time limit.

**Runs as:** Memcached, Amazon ElastiCache, Redis and Valkey, Memorystore, Facebook memcache.

### [Read-Through](../patterns/caching/read-through.md) {#tour-read-through}

Moves the loading logic of cache-aside into the caching layer: callers ask the cache, and the cache asks the backing store on a miss. Callers stop repeating that code. It covers reads only, so a write must still update or clear the entry.

**Runs as:** Caffeine (LoadingCache), Amazon DynamoDB Accelerator (DAX), Ehcache CacheLoaderWriter.

### [Write-Behind](../patterns/caching/write-behind.md) {#tour-write-behind}

Acknowledges a write once it is in the cache and saves it to the backing store later. The caller does not wait for the store while the queue has room. Until the save, the write is only as safe as the cache or queue that holds it.

**Runs as:** Hazelcast MapStore, Apache Ignite CacheStore, Linux page cache.

### [CDN](../patterns/distributed/routing/cdn.md) {#tour-cdn}

Keeps copies of static and semi-static content at points of presence near the requester. On a hit, the round trip goes to a nearby site instead of crossing a continent. A miss still goes to the origin.

**Runs as:** Akamai, Amazon CloudFront, Cloudflare, Azure Front Door, Fastly.

### [Materialized View](../patterns/distributed/coordination/materialized-view.md) {#tour-materialized-view}

Runs the expensive join or aggregation ahead of time and serves the stored result. The cost moves to keeping the view in sync with its source, so it pays when reads far outnumber refreshes.

**Runs as:** PostgreSQL, Amazon Redshift, ClickHouse, Azure Synapse, Oracle Database.

### [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) {#tour-consistent-hashing}

Maps keys and nodes onto the same ring, so adding or removing a node moves only the keys nearest to it. When a cache pool of several nodes changes by one, most entries stay and the hit rate drops only a little. One very popular key still overloads the node that owns it.

**Runs as:** Apache Cassandra, Akamai, Ketama, Envoy.

### [Object Pool](../patterns/gof/extra/object-pool.md) {#tour-object-pool}

Keeps objects that are costly to set up, such as connections, threads and large buffers, ready to reuse. For connections and threads it saves setup time; for buffers, allocation and garbage collection (GC). For small, cheap objects, a pool only adds overhead.

**Runs as:** HikariCP, PgBouncer, Apache Commons Pool, Go sync.Pool.

### [Flyweight](../patterns/gof/structural/flyweight.md) {#tour-flyweight}

Splits an object into shared state that never changes and small per-use state that the caller passes in. A million logical objects can then share one copy of the heavy part. Using less memory leaves more room for the working set.

**Runs as:** Java String pool, Python sys.intern, Unreal Engine Instanced Static Mesh.

### [Bloom Filter](../patterns/distributed/coordination/bloom-filter.md) {#tour-bloom-filter}

A compact structure that answers "definitely not present" or "maybe present" in constant time. Checking it before an expensive lookup skips most lookups for missing keys. Add each new key to the filter too, or it wrongly reports the key as absent.

**Runs as:** Apache Cassandra, RocksDB, PostgreSQL bloom extension, Redis.

### [Vertical Partitioning](../patterns/distributed/routing/vertical-partitioning.md) {#tour-vertical-partitioning}

Where a store keeps a whole row or item together, a query pays for the bulk it ignores. Splitting an entity by pattern of use packs more rows into each page and cached block. The same memory then gives a higher hit rate. A query that needs both halves pays a join or a second read.

**Runs as:** Amazon DynamoDB, Apache HBase, PostgreSQL TOAST.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Approach | Reach for |
| --- | --- | --- |
| More requests than one interchangeable instance can serve | Spread horizontally | [Load Balancer](../patterns/distributed/routing/load-balancer.md) |
| Cache keys that must mostly stay put as the pool changes | Move few keys | [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) |
| Read-heavy traffic hitting a slow source, and a slightly old answer is fine | Cache the read | [Cache-Aside](../patterns/caching/cache-aside.md), [Read-Through](../patterns/caching/read-through.md) |
| Writes that can't wait for the store, and a crash may lose the last unsaved ones | Buffer, save later | [Write-Behind](../patterns/caching/write-behind.md) |
| Static assets served to a global audience | Push to the edge | [CDN](../patterns/distributed/routing/cdn.md) |
| Expensive joins recomputed on every read, and a slightly old answer is fine | Precompute | [Materialized View](../patterns/distributed/coordination/materialized-view.md) |
| Costly objects set up again for each request | Reuse objects | [Object Pool](../patterns/gof/extra/object-pool.md) |
| Too many copies of the same heavy data in memory | Share one copy | [Flyweight](../patterns/gof/structural/flyweight.md) |
| Lookups wasted on keys that don't exist | Filter before you fetch | [Bloom Filter](../patterns/distributed/coordination/bloom-filter.md) |
| Hot queries paying for columns they never read | Try an index that holds every column they need, else split the entity by use | [Vertical Partitioning](../patterns/distributed/routing/vertical-partitioning.md) |

## Related areas
<!--meta block=siblings-->

- [Handling Spikes](./spike-handling.md) — Performance sets the steady-state baseline; spike handling holds when demand suddenly multiplies it.
- [Scalability](./scalability.md) — Splitting and replicating data, and stateless tiers, once a balanced pool and a cache no longer keep up.
- [Observability](./observability.md) — How to see a bottleneck before you tune it: latency and cache hit rates.
- [Scaling Reads](./scaling-reads.md) — Which step to take first as reads grow; this theme also covers writes and memory.
- [Caching](./caching.md) — Depth on cache strategies once you have chosen to cache.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Approximate Answers](./approximate-answers.md) — Trade an error you can estimate for fixed memory

<!-- relationships:end -->
