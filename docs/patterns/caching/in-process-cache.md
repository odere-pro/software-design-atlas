---
title: In-Process Cache
description: "Cache in the app's own memory — fastest, but each instance has its own copy"
area: caching
owner: Oleksandr Derechei
tags: [caching, latency, read-optimization]
status: stable
aliases: [local cache, near cache, L1 cache, in-memory cache, per-instance cache, application-level cache]
solves: [calling the shared cache for the same config on every request adds latency, I need sub-millisecond reads for a tiny lookup table every request touches, one hugely popular key keeps overloading a single cache node, reading a feature flag costs a network hop even though the value changes twice a month, when the shared cache tier goes down every request falls all the way through to the database]
asks: [How do I keep frequently read settings inside my application's heap so reads skip the network entirely?, What do you call holding hot values in a map within the running program instead of on a separate server?, Can my program just remember small things itself so it does not have to ask another computer?, "Should each pod hold feature flags in an LRU map with a short TTL, accepting brief staleness between pods?"]
---

# In-Process Cache

Keeps cached data inside the application process's own memory, so a hit needs no network hop. It is the fastest cache there is, but each instance holds its own copy, and copies can diverge.

## What it is
<!--meta block=description-->

Paying a network hop to a shared cache for settings, flags or a small lookup table on every request is pure overhead. An in-process cache keeps those values in a map inside your running application's own memory. A hit is a plain memory read, with no network call and no conversion to bytes.

## Explained
<!--meta block=explain-->

It is the fastest cache by a wide margin. It removes the one cost even a [distributed cache](distributed-cache.md) cannot avoid: the round trip to reach it. Choose it over a shared cache for small, hot, mostly-read data where even one network hop dominates the request. Settings, feature flags and lookup tables are examples. It is a targeted optimisation, not the default, and a natural first layer in front of a shared cache for the very hottest keys.

- **Copies disagree.** Each copy holds its own entry, so set the expiry (TTL) to the disagreement you accept, or use a shared cache if none.
- **Memory multiplies.** Every copy stores the same data, so cap the size and drop the least recently used entries first.
- **Cold start.** A restart or new copy starts empty, so load the keys that matter before it takes traffic.

**Example.** Twenty copies of a service each hold the same 500 feature flags of 1 KB, so 500 KB per copy and 10 megabytes in all. A request checks 50 flags. From memory that costs microseconds; one 0.5 ms shared-cache hop per flag costs 25 ms, and even one batched multi-get costs a hop. The TTL is 60 s. You switch a flag off at 12:00:00, and some copies keep serving the old value until 12:01:00. If that minute is too long, a 5 s TTL narrows it. The price is 12 times as many reloads. The fleet makes 2,000 a second (20 × 500 ÷ 5 s) against about 167 at 60 s.

## How it works
<!--meta block=structure-->

```mermaid caption="Why can a hit be nearly free and still be out of date? It reads only the process's own memory (steps 4 and 5), while a miss pays one trip to the source (steps 1 to 3). Instance 2 filled its copy earlier and keeps answering v6 until step 6, because nothing carries a change from one process to the other."
flowchart LR
    H1["Request handler 1"]
    H2["Request handler 2"]
    subgraph P1["Instance 1's process — its own copy"]
        C1[("Local map, flags at v7")]
    end
    subgraph P2["Instance 2's process — a separate copy"]
        C2[("Local map, flags at v6")]
    end
    Src[("Source of truth, now at v7")]:::ext
    H1 -->|"1 look up flags, miss"| C1
    C1 -->|"2 load"| Src
    Src -->|"3 v7, stored locally"| C1
    H1 -->|"4 later reads until expiry: memory only, no network"| C1
    H2 -->|"5 hit, and it is still v6"| C2
    C2 -.->|"6 reloads only when its own TTL expires"| Src
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Bounded with eviction** — A size cap plus an eviction policy (usually least recently used) keeps the cache from filling the process's heap. It is the common form for anything but a tiny fixed table.
- **TTL-based expiry** — Each entry expires after a set time, so the local copy cannot drift too far from the source. The shorter the TTL, the shorter the time that instances can disagree.
- **Near cache (L1 in front of L2)** — The in-process cache fronts a shared [distributed cache](../../designs/design-distributed-cache.md). It answers the hottest reads locally and defers everything else to the shared tier.
- **Invalidation by broadcast** — A write publishes an invalidation, for example over a pub/sub channel, and every instance applies it to its local copy. You get tighter consistency and pay with more moving parts.
- **Server-assisted invalidation** — Let the data store drive it instead of building the [fan-out](../messaging/fan-out.md) yourself. The server tracks which keys each client has read and invalidates only the clients that may hold a copy. Redis ships this as client-side caching with tracking. The cost is server memory: one capped table records which clients read each key. Its broadcast mode keeps no such table, but sends a client a message for every changed key under its prefixes.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **The fastest cache possible**: a hit is an in-memory lookup with no network hop and no serialization.
- **No extra infrastructure** — it is a library or a plain map, with nothing new to deploy or operate.
- **No shared-cache dependency in the read path**, so cached keys keep serving through a shared-cache outage until their TTL ends. A miss still needs the source.

### Cons
<!--meta polarity=con-->

- **Each instance has its own copy**, so instances can serve different values for the same key.
- **The same data is duplicated across every instance**, wasting memory at scale.
- **Cold on every restart** — a restart or newly-scaled instance starts with an empty cache.
- **Invalidating a change across all instances** is hard — there is no single copy to update.
- **Shared references** — a caller that mutates a cached object changes it for every reader in that process. Store immutable values or copy on read.
- **Heap pressure** — cached objects live in the application heap, so a large cache raises garbage-collection time and slows every request in the process.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Small, hot, read-mostly data** — config, feature flags, a lookup table — is needed on nearly every request.
- **You need the lowest latency possible** and cannot spare even a shared-cache network hop.
- **You want an L1** in front of a distributed cache to shield the hottest keys from the network.

### Avoid when
<!--meta polarity=avoid-->

- **The data changes often** and must read consistently across all instances, because instances can serve different values for the same key.
- **The working set is large** and many instances would each hold it. A shared cache stores the data once. Even on one instance, a large set fills the heap and lengthens garbage collection.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Feature flags checked on every request** — Twenty copies of a service each hold the same 500 flags of 1 KB. That is 10 megabytes across the fleet. A request checks 50 flags in microseconds from memory, against 25 ms at one 0.5 ms shared-cache hop per flag. A 60 s TTL bounds how long a switched-off flag keeps serving in some copies.

- **A near cache in front of a shared cache** — Put a small in-process layer ahead of the distributed cache. Cap it by size and a short TTL. The hottest keys never leave the process, so they cost no network hop. A change in the shared tier reaches the local layer only when its TTL ends. Everything else falls through.

- **A slow-changing reference table, frozen and warmed** — Freeze each value, so a caller that edits one cannot change it for every other reader. Load the table before the copy takes traffic, so a restart does not serve its first requests cold. Reload it on a timer, so a changed rate arrives without a restart. If a reload fails, keep the old table and alert.

  ```typescript
  let table: ReadonlyMap<string, Readonly<Rate>> = new Map();

  async function load(): Promise<void> {
    const next = new Map<string, Readonly<Rate>>();
    for (const row of await source.loadRates()) {
      next.set(row.code, Object.freeze(row)); // shallow: freeze nested objects too
    }
    table = next; // swap only after a full load
  }

  await load();        // before the copy joins the load balancer
  setInterval(() => load().catch(alertStaleTable), 10 * 60_000); // a failure keeps the old table
  server.listen(port);
  ```

- **Broadcast invalidation when one TTL of drift is too long** — A write publishes an invalidation over a pub/sub channel. Every copy that receives it drops its local entry. Copies then agree about as fast as the message arrives, not after one TTL. Keep the TTL as a backstop, so a copy that misses a message is stale only until expiry. You pay with a channel to run and a listener in every copy.

### Bad
<!--meta polarity=bad-->

- **A large working set duplicated in every copy** — You cache a large catalogue inside each copy. Memory then grows with the copy count as well as the data. The objects live in the heap, so collection time rises and every request slows. Heap occupancy and collector pressure show it first. A shared cache holds the data once.
- **Balances that change often and must agree** — Each copy holds its own entry. After a write, two copies can serve different balances for the same key. There is no single copy to update, so invalidating the change across copies is hard. Keep data that changes often and must read the same everywhere in a shared cache or the source.
- **Handing callers the cached object itself** — A caller edits the returned object to build its response. The edit lands in the cache, so every reader in that process now sees the changed value. Store immutable values or copy on read.
- **A hand-rolled cache on a path that was fast enough** — You add a map in front of a read that was never slow. The cache adds staleness and an invalidation problem, and buys latency nobody needed. Measure the request first, and cache in process only where the network hop dominates it.

## Use cases
<!--meta block=usecases-->

- **Settings read on nearly every request** — Each request reads the same small set of configuration values. Keeping them in memory removes a network hop per read, and that hop would dominate a request that reads dozens of them.
- **One hot key overloading a shared-cache node** — One key draws most of the reads. A local copy in each instance keeps those reads off the network. The shared node then sees one reload per copy per TTL, not one read per request.
- **Riding out a shared-cache outage** — Cached keys keep serving from local memory while the shared cache is down, until their TTL ends. A miss still needs the source, so this covers the hottest keys, not the whole working set.
- **A rarely changing lookup table inside a service** — A small table that changes rarely fits in every copy at little memory cost. A TTL bounds how stale any copy gets, so you trade a short window of drift for no network call.
- **A latency budget with no room for a network hop** — When a lookup must cost microseconds, a memory read fits. A shared-cache hop at about 0.5 ms may exceed the budget. Measure the hop first, so you add the cache only where it pays.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a TTL cache with a size cap, living in the process's own memory"
// A plain Map in the app's own memory — no network hop on a hit.
// Each instance holds its own copy, so entries can diverge across the fleet.
// Every caller gets the same object, so set() freezes it. The freeze is shallow and is for
// plain objects and arrays: a cached Map stays editable, and freezing a Buffer throws.
type Entry<V> = { value: V; expiresAt: number };
const store = new Map<string, Entry<unknown>>();
const maxEntries = 1000; // illustrative cap; size it from your heap budget

function get<V>(key: string): Readonly<V> | undefined {
  const e = store.get(key);
  if (!e) return undefined;
  store.delete(key);
  if (Date.now() > e.expiresAt) return undefined;  // TTL expiry
  store.set(key, e);  // back in at the end: the first key is now the least recently used
  return e.value as Readonly<V>;
}

function set<V>(key: string, value: V, ttlMs: number): void {
  const frozen = Object.freeze(value);  // first, so a value that throws leaves the old entry
  store.delete(key);  // a rewritten key also moves to the end
  // evict the least recently used key; an expired key leaves only when read or evicted
  if (store.size >= maxEntries) store.delete(store.keys().next().value as string);
  store.set(key, { value: frozen, expiresAt: Date.now() + ttlMs });
}

```

## In the wild
<!--meta block=wild-->

- **Caffeine** — Java library, 3.x current; bounds by size and time, and Guava's own CacheBuilder docs name it the successor to Guava Cache. {#wild-caffeine}
- **Microsoft HybridCache** — C# library, generally available since March 2025. An in-process L1 in front of an optional distributed L2, with per-process stampede protection. {#wild-hybridcache}
- **Ehcache** — Java cache, 3.x current; an on-heap tier in each process, optionally fronting a shared Terracotta tier as a near cache. {#wild-ehcache}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Maximum size or weight** — The entry count, or weighted capacity, at which eviction begins — maximumSize and maximumWeight in Caffeine and Guava Cache
- **Expiry policy** — Time-to-live measured after write or after last access. The setting expireAfterWrite bounds how stale a value can get. The setting expireAfterAccess reclaims memory held by keys nobody reads any more
- **Eviction algorithm** — What is dropped at capacity — least-recently-used, least-frequently-used, or the W-TinyLFU admission policy Caffeine uses
- **Background refresh window** — Whether an ageing entry is reloaded in the background on access, not evicted and reloaded in the request (refreshAfterWrite). It is asynchronous in Caffeine; Guava Cache needs an overridden asynchronous reload.
- **Share of the heap budgeted to the cache** — How much process memory the cache may hold. Past that share it competes with request handling and makes the garbage collector work harder

### Signals to watch
<!--meta polarity=signal-->

- **Hit ratio** — Share of lookups served without a load; below the level that justifies the memory it occupies, the cache is pure overhead
- **Eviction rate** — How fast entries are dropped at capacity — a climbing rate means the working set no longer fits the bound you set
- **Load latency and concurrent loads** — How long a miss takes and how many loads run at once. The load time is what a miss adds to a request
- **Heap occupancy and collector pressure** — Memory held by cached objects, and the garbage-collection time it causes. A cache that is too large often raises collection time before any cache metric changes

### Failure modes under load
<!--meta polarity=failure-->

- **Instances answer the same question differently** — There is no shared copy. One instance picks up a change while the others keep serving their own entry until it expires
- **Cold caches on every deploy** — Each instance that restarts comes back empty. A rolling restart sends the source a wave of misses per batch, and a restart of all instances at once empties the whole fleet
- **Unbounded growth exhausts the heap** — A cache with no size bound behaves as a memory leak. It shows as constant garbage collection or an out-of-memory failure
- **The working set is paid for once per instance** — Every instance holds the same entries. Memory cost is the size of the data times the instance count
- **Concurrent misses each start their own load** — Without coalescing, several threads missing on the same key at the same moment all load it independently

### Readiness checklist
<!--meta polarity=check-->

- Bound every cache by size or weight — an unbounded map is a leak, not a cache
- Set an expiry that matches how stale the value may safely be, since expiry is the only invalidation you get for free
- Coalesce concurrent misses so one load serves every waiter in the process
- Decide what a divergent read costs before caching anything that changes; if it matters, keep the data in the shared tier
- Export hit ratio, eviction count and load latency — an unmeasured local cache hides both its value and its staleness
- Stagger restarts so the whole fleet does not cold-start onto the source at the same moment

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Caching](../../themes/caching.md) — Fastest placement: the app's own memory {#fluency-caching}
- [Health Modeling](../../themes/health-modeling.md) — Keep health probes from becoming the load {#fluency-health-modeling}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Vertical Partitioning](../distributed/routing/vertical-partitioning.md) — Caching an entity works far better once the constantly-changing fields have been split away from the stable ones
- [Fan-Out](../messaging/fan-out.md) — Broadcast invalidation fans a write out to every copy
- [Read-Through](./read-through.md) — Can read through to a shared tier on a miss

**Alternative to**

- [Distributed Cache](./distributed-cache.md) — Local to one instance, no network hop but per-instance copies
- [Identity Map](../enterprise/identity-map.md) — A cache serves repeat reads over time and does not guarantee one object per row.

**Often confused with**

- [Client-Side Cache](./client-side-cache.md) — Both keep a copy next to the reader; this one lives inside one server process and serves only that instance's callers, not the user's device

**Prevents**

- [Hot Key](../../hazards/hot-key.md) — A local cache in front of the shared one keeps the hottest key in the app's own memory
- [No Caching](../../hazards/no-caching.md) — Keeps the repeated read in the app's own memory, the fastest hit
- [Unbounded Queue](../../hazards/unbounded-queue.md) — One form of that hazard is a per-key map that only adds entries; a size cap with eviction bounds the cache's map

**Exposed to**

- [Premature Optimization](../../hazards/premature-optimization.md) — Can fall into premature optimization when a hand-rolled cache adds staleness and invalidation to a path that was fast enough
- [Stale Cache](../../hazards/stale-cache.md) — Each instance's copy can serve old data until its TTL ends

**Demonstrated by**

- [Gopuff](../../designs/gopuff.md) — a slow-changing reference table cached inside the service process is a classic in-process cache

<!-- relationships:end -->
