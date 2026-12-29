---
title: Distributed Cache
description: "A shared cache in its own tier, so every app instance sees the same entries"
area: caching
owner: Oleksandr Derechei
tags: [caching, read-optimization, latency]
status: stable
aliases: [external cache, remote cache, shared cache, cache tier, centralized cache, out-of-process cache, cache cluster]
solves: [each of my app servers has its own cache and they keep disagreeing, my cache gets wiped every time a server restarts or deploys, I need more cache than fits in one process's memory, every instance I add spends its first minutes warming up its own copy of the same data, I cannot grow the memory available for hot data without also adding application servers]
asks: [How do I let all my application servers reuse the same cached results so that deploys do not empty them?, What is it called when cached data sits on separate dedicated machines that the whole fleet reads from?, How can all copies of my app quickly look up saved answers in one common place?, Forty stateless pods each load hot product rows from the database; should they read one networked in-memory store first?]
---

# Distributed Cache

A caching service that runs as its own tier, such as Redis or Memcached, so every application instance reads and writes the same entries over the network.

## What it is
<!--meta block=description-->

Many application instances that each keep their own cache waste memory on duplicate copies and disagree about the same key. A distributed cache is one separate service, such as Redis or Memcached, that every instance reads before the database. Once any instance fills a key, all the others get a hit, and the cache survives deploys and restarts.

## Explained
<!--meta block=explain-->

A distributed cache is one shared cache tier, such as Redis or Memcached, between the application and the database. Every copy of the application asks the shared tier first over the network, and only a miss falls through to the database, whose value is then written back. Its capacity and lifetime no longer depend on any one process, so it is the usual choice when several copies must agree or the data is too big for one process. Keep data local instead when one copy serves the traffic or the data is tiny.

- **Network cost on every hit.** Each hit pays a round trip plus byte conversion, so keep the few dominant keys in a small local cache.
- **Hot key overloads one node.** One popular key lives on a single node while the rest idle, so cache that key locally too.
- **Every read depends on it.** Give each caller a timeout and a fallback to the database.

**Example.** You run 10 copies of an app and 1,000 hot product keys. With a cache inside each copy, warming takes 10 x 1,000 = 10,000 database loads, and a deploy that replaces every copy repeats them. With a shared cache it takes 1,000 loads, and a deploy takes none. One key draws 20,000 reads a second, but the node holding it handles 15,000, so that node overloads while the others idle. Keep a local copy of that key for 1 s inside each of the 10 app copies. Each refetches once a second, so the key draws at most 10 shared reads a second. The price is a value up to 1 s old.

## How it works
<!--meta block=structure-->

```mermaid caption="Which instance pays for the fill? Only the first one — instance 1 misses at step 1 and populates at step 3, and every instance after it gets that entry back for one network hop instead of a database query."
flowchart LR
    A1["App instance 1"]
    A2["App instance 2"]
    A3["App instance 3"]
    subgraph Tier["Shared cache tier — one network hop from every instance"]
        C[("Cache node holding user:42")]
    end
    DB[("Database")]:::ext
    A1 -->|"1 get(user:42), miss"| C
    A1 -->|"2 load from the source"| DB
    A1 -->|"3 set(user:42) with a TTL"| C
    A2 -->|"4 get(user:42), hit"| C
    A3 -->|"5 same entry, same value"| C
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Single node or clustered** — One cache node is simplest. Past its capacity or throughput, shard the cache across a cluster and let clients pick the owning node, commonly by [consistent hashing](../distributed/routing/consistent-hashing.md) so a node change reshuffles the fewest keys.
- **[Replicated](../distributed/coordination/replication.md) for availability** — Each shard keeps replicas, so a node failure does not cold-start that slice of the cache. When clients may read from replicas, reads of a [hot key](../../hazards/hot-key.md) also spread across copies, at the cost of replica lag.
- **[Near cache](./in-process-cache.md) (L1 + L2)** — A small in-process cache sits in front of the distributed cache. The local copy answers the hottest reads and the shared tier backs the rest, trading a little cross-instance staleness for fewer network hops.
- **Strategy on top** — The distributed cache is only the store; how reads and writes flow through it is a separate choice. [Cache-aside](./cache-aside.md) (app-managed) is the default, and [read-through](./read-through.md) or [write-through](./write-through.md) move that logic into the cache layer.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One shared view**: every instance sees the same entries, with no duplicate copies in memory.
- **Outlives the app**: the cache survives instance restarts and deploys, so a rollout does not cold-start it. A restarted cache node comes back cold, and the database absorbs its misses.
- **Scales independently**: cache capacity and throughput grow by scaling the cache tier, not the app, and you size and tune it as its own component.

### Cons
<!--meta polarity=con-->

- **Every hit pays a network round trip** — slower than an in-process cache that has no hop at all.
- **It is another component to run, monitor, secure**, and keep available.
- **A single very popular key** still lands on one node, so it can hot-spot even though the cluster looks healthy.
- **Values must be serialized** and deserialized across the wire, adding CPU and latency per operation.
- **The tier is a remote** dependency on the read path, so every caller needs a route that still answers from the source of truth when the cache is slow or unreachable.
- **Stale entries** — a database write does not update the cache. Readers see the old value until the time to live (TTL) ends or the key is deleted, and a delete racing a fill can restore it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several application instances** must share one consistent cache.
- **The cache must outlive individual processes** — surviving restarts, deploys, and [autoscaling](../distributed/routing/autoscaling.md).
- **Working set too big for one process** — it is larger than any single process can comfortably hold in memory.
- **You want to scale cache** capacity or throughput independently of the application tier.

### Avoid when
<!--meta polarity=avoid-->

- **One process reads the data**: an in-process cache has no network hop, no serialization and no extra component to run.
- **You need microsecond reads**, or a request budget that cannot absorb even one network round trip — only an in-process cache answers that fast.
- **The data is so cheap to recompute** that running a whole cache tier is not worth the operational cost.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One shared tier for ten app copies** — With 10 app copies over 1,000 hot product keys, one shared cache warms with 1,000 database loads instead of 10,000, and a deploy costs no reloads. Every hit pays a network round trip.

- **A short local copy in front of the hot key** — One key draws 20,000 reads a second on a node that handles 15,000. Keep it in an [in-process cache](./in-process-cache.md) for 1 s in each of the 10 app copies, and the shared tier sees at most 10 reads a second for it. Readers accept a value up to 1 s old.

- **A timeout and a database fallback on every read** — Time out each cache call just above its p99 read latency. Fall back to the database, so a slow node costs latency, not failed requests. Write the filled value back without waiting.

  ```typescript
  // Try the shared tier first; a slow or failed cache falls through to the database.
  async function getProduct(id: string): Promise<Product> {
    const key = `product:${id}`;
    try {
      // 50 ms is a placeholder: set it just above the cache's p99 read latency
      const hit = await withTimeout(cache.get(key), 50);
      if (hit) return JSON.parse(hit);
    } catch { /* cache slow or down: read the source of truth */ }
    const row = await db.loadProduct(id);
    // 300 s is a placeholder TTL; add jitter so keys filled together do not expire together
    cache.set(key, JSON.stringify(row), { ttlSeconds: 300 }).catch(() => {});
    return row;
  }
  ```

- **Consistent hashing when the cluster grows** — Once one node runs out of memory or throughput, shard the keys across a cluster and route them with [consistent hashing](../distributed/routing/consistent-hashing.md). Adding a node then moves only a small share of the keys, so most entries keep hitting.

### Bad
<!--meta polarity=bad-->

- **A shared tier for one instance and a tiny table** — A single app copy reads a small config table on every request. A distributed cache adds a network hop and byte conversion to every read and one more component to run, yet shares nothing. Keep the table in process.
- **Updating the database and leaving the cached entry** — A price change writes the database but leaves the shared entry. Every instance then reads the old price until the TTL ends: a [stale cache](../../hazards/stale-cache.md) across the fleet. Delete the key on write and keep a TTL on every entry, because a delete racing a fill can restore the old value.
- **Callers that wait on the cache with no way out** — Each read calls the cache with no timeout and no route to the database. When one cache node slows, every request queues behind it while the database sits healthy, so the cache becomes a single point of failure.
- **One fixed TTL on every key** — You fill a whole catalogue at once with one TTL, so every entry expires in the same instant and the herd of misses hits the database together. Jitter each TTL and coalesce concurrent misses for one key.

## Use cases
<!--meta block=usecases-->

- **A stateless read tier behind a load balancer** — Any request can land on any instance, so a cache inside each instance fills separately and misses often. A shared tier lets one instance's fill serve every other instance.
- **A fleet that autoscales or deploys often** — New app copies start against a warm cache, so a scale-out or a rollout sends no reload burst to the database. A lost cache node still does unless a replica takes its shard. A node added under client-side hashing starts cold, so warm it first; Redis Cluster moves keys with their slots.
- **A working set larger than one process's memory** — Shard the data across cache nodes and add nodes to grow capacity, without growing the app tier's memory.
- **State the whole fleet must agree on** — Counters or flags kept per instance disagree, so N replicas act as N separate deciders. One shared store with expiring keys gives every replica the same value, but each read and write pays a network round trip.
- **Identical, non-personalised reads** — When many users send the same query and get the same answer, cache that answer once in the shared tier. Every instance reuses it within a short staleness budget instead of recomputing it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — cache-aside over a shared cache client, reachable by every instance"
// `cache` is a client to a shared tier (e.g. Redis) that every
// app instance connects to — so they all read and write one view.
// helpers assumed: a timeout wrapper and a TTL jitter
async function getUser(id: string): Promise<User> {
  const key = `user:${id}`;
  let hit: string | null = null;
  try {
    hit = await withTimeout(cache.get(key));   // network hop; slow or down counts as a miss
  } catch { /* fall through to the source of truth */ }
  if (hit !== null) return JSON.parse(hit);

  const user = await db.users.findById(id);    // miss → source of truth
  // bounded wait, unlike a fire-and-forget set: the entry is in place before the next reader asks
  try {
    await withTimeout(cache.set(key, JSON.stringify(user), { ttlSeconds: withJitter(300) })); // jitter spreads expiry
  } catch { /* the read still succeeds */ }
  return user;
}

```

## In the wild
<!--meta block=wild-->

- **Redis** — Since 2009; RSALv2 or SSPL from 2024, with an AGPLv3 option since Redis 8 (2025); Redis Cluster spreads keys over 16,384 hash slots with replicas. {#wild-redis}
- **Valkey** — BSD-licensed Linux Foundation fork of Redis, 2024; same protocol and commands, and the engine behind Amazon ElastiCache for Valkey. {#wild-valkey}
- **Memcached** — 2003, built for LiveJournal; a multithreaded in-memory cache whose clients shard keys across nodes. {#wild-memcached}
- **Hazelcast** — Open source since 2009; a data grid whose partitioned map serves as a clustered cache across application nodes. {#wild-hazelcast}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Per-key time to live (TTL) & eviction policy** — How long entries live and what is dropped at capacity — least recently used (LRU) or least frequently used (LFU), such as the Redis maxmemory-policy allkeys-lru
- **Max memory per node** — The per-node memory ceiling at which eviction begins (such as Redis maxmemory)
- **Shard count & key routing** — How many nodes and how keys map to them — consistent hashing or a fixed slot map (Redis Cluster uses 16,384 hash slots)
- **Replication mode** — Async primary-to-replica, or the Redis `WAIT` command, which blocks until N replicas acknowledge: it narrows the loss window but does not remove it, and costs latency
- **Connection pool size** — Client connections held per node, so a burst does not exhaust the server connection budget

### Signals to watch
<!--meta polarity=signal-->

- **Hit rate** — Fraction of reads served from cache — the number that justifies the cache existing at all
- **Per-node request skew** — Requests per second per node; a spike concentrated on one node is a hot key forming
- **Memory used against maximum and eviction rate** — How close each node is to its ceiling and how fast it evicts — rising evictions mean the working set no longer fits
- **p99 read latency** — Tail latency of a cache read; a cache slow at the tail is buying little

### Failure modes under load
<!--meta polarity=failure-->

- **Node loss under async replication** — A node dying before its writes replicate loses those entries, and the load lands on the origin
- **Hot key overloads one node** — A single popular key sends all of its traffic to one node unless replicas serve its reads
- **Stampede on synchronized expiry** — Many keys expiring at the same instant send a herd of misses to the origin at once
- **Cold cache after restart** — A restarted node with no replica, or one added under client-side hashing, serves nothing until it warms, so the origin absorbs the miss storm

### Readiness checklist
<!--meta polarity=check-->

- Set a max-memory ceiling and an eviction policy so a node degrades gracefully instead of running out of memory
- Route keys with consistent hashing or a managed slot map so adding a node reshuffles few keys
- Replicate each shard and enable automatic failover so losing a node does not drop a whole slice
- Mitigate hot keys with a local in-process cache, key replication, or request coalescing
- Add jitter to TTLs and coalesce concurrent misses to avoid a synchronized stampede on the origin
- Size connection pools so a traffic burst cannot exhaust a node's connection budget

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Caching](../../themes/caching.md) — The default placement: a shared cache tier {#fluency-caching}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Design to Scale Out](../../principles/scale-out.md) — A shared tier is what lets app instances scale out
- [Cache-Aside](./cache-aside.md) — The app-managed read strategy that typically fronts a shared cache
- [Consistent Hashing](../distributed/routing/consistent-hashing.md) — Spread keys across cache nodes so a node change reshuffles the fewest
- [Prefer Managed Services](../../principles/managed-services.md) — A hosted cache removes the failover you would otherwise own
- [Count-Min Sketch](../distributed/coordination/count-min-sketch.md) — Can embed a count-min sketch to find hot keys and decide which keys to admit
- [Layered / N-Tier](../architecture/layered.md) — Often runs as its own tier in a layered stack
- [Stateless Service](../distributed/routing/stateless-service.md) — Holds the shared state so any instance can serve any request
- [Sharding](../distributed/routing/sharding.md) — Splits cache keys across nodes once one node runs out of memory or throughput
- [Replication](../distributed/coordination/replication.md) — Replicas keep a shard warm when its node fails or restarts
- [Read-Through](./read-through.md) — Moves miss loading from the app into the cache layer
- [Write-Through](./write-through.md) — Writes reach the cache and the store together
- [Request Coalescing](../distributed/resilience/request-coalescing.md) — One fill serves every waiting miss on a hot or expiring key

**Alternative to**

- [In-Process Cache](./in-process-cache.md) — Shared across instances, one network hop away

**Often confused with**

- [CDN](../distributed/routing/cdn.md) — A CDN is the same idea pushed out to the edge

**Prevents**

- [No Caching](../../hazards/no-caching.md) — A shared cache tier lets every instance reuse one stored answer instead of re-fetching unchanged data
- [Hot Partition](../../hazards/hot-partition.md) — Hot-value reads reach one shard unless a cache takes them

**Exposed to**

- [Hot Key](../../hazards/hot-key.md) — Can fall into hot key when one viral key lives on the single node of the shared tier that owns it
- [Stale Cache](../../hazards/stale-cache.md) — Can fall into stale cache when a database write leaves the shared entry in place, so every instance reads the same old value until expiry or invalidation
- [Cache Stampede](../../hazards/cache-stampede.md) — A hot-key expiry sends every instance's misses to one source at once; coalesce misses and jitter TTLs

**Demonstrated by**

- [Distributed Cache](../../designs/design-distributed-cache.md) — it is the reference worked build of the pattern, from a static ring to a sharded cluster that refills instead of replicating
- [Distributed Rate Limiter](../../designs/distributed-rate-limiter.md) — a distributed in-memory store used as the authoritative, sub-millisecond, self-expiring state layer for the whole fleet
- [Bitly](../../designs/bitly.md) — A stateless read tier needs its cache in its own tier, or each instance fills it separately

**Implemented by**

- [Databases](../../capabilities/databases.md) — Available as a managed service on every cloud.
- [Key-value & cache stores](../../comparisons/key-value-stores.md) — Which cache store to run — Redis, Valkey, Memcached and Dragonfly, licenses included.

<!-- relationships:end -->
