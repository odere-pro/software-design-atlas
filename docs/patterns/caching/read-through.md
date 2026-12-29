---
title: Read-Through
description: "The cache loads on a miss, the app never sees the gap"
area: caching
owner: Oleksandr Derechei
tags: [caching, read-optimization, encapsulation, latency]
status: stable
aliases: [loading cache, LoadingCache, cache loader, read-through caching, self-loading cache]
solves: [six different services each wrote their own check-then-load-then-store dance and they have all drifted apart, half the codebase expires this cached data after five minutes and the other half after an hour, "someone fetched a record and forgot to put it back in memory, so it was slow forever and nobody noticed", when a hot key expires a hundred requests all pile onto the database at the same instant, I want callers to just ask for the value without knowing whether it came from memory or the database]
asks: ["How do I have the cache fetch missing entries from the database itself, instead of coding that in every caller?", Which caching strategy hides the database behind a single get call and fills itself when an entry is absent?, "Can the fast memory store go and get missing data on its own, so my code need not?", How do I register a loader function so concurrent misses on one key collapse into a single query?]
---

# Read-Through

On a cache miss, the cache loads the value from the backing store itself, stores the entry and returns the value. The application only calls `get()` and never sees the miss.

## What it is
<!--meta block=description-->

With a plain cache, every caller runs its own check, load and store steps. The copies drift apart, with different time-to-live (TTL) values, forgotten stores and double loads. A read-through cache does the loading itself. You call one get, and on a miss the cache runs a loader you gave it, stores the result and returns it.

## Explained
<!--meta block=explain-->

A read-through cache loads missing values itself, through a loader function bound to the backing store. A hit returns the stored value with no store call. Your callers never branch on hit or miss, so the check, load and store steps live in one place. They cannot drift apart across call sites with different TTLs. Because the cache owns the load, callers that ask for the same missing key can wait for one load. The cache can also hold a marker for a key known to be absent, so repeat lookups stop hitting the store. Choose it over [cache-aside](cache-aside.md) when many call sites share one loading rule; keep the fill in your own code where callers need different fallbacks.

- **Slow miss.** The reader waits for the load, so reload hot keys shortly before they expire.
- **Shared slow load.** All waiters share one load, so cap the loader with a timeout.
- **Reads only.** Pair it with a write rule or the cache goes stale.
- **Coupled to the loader.** The cache must be wired to a loader function or data source, tighter than a plain key-value store.

**Example.** User 42 is read 7,500 times a second, and loading it from the database takes 40 ms. When its entry expires, 7,500 x 0.04 = 300 readers arrive during the load. A plain cache sends 300 identical queries. A read-through cache with waiting sends 1 and hands the result to all 300. The cost is a wait: readers wait up to 40 ms, about 20 ms on average if they arrive evenly. If the database stalls, readers keep arriving: at a 2 s loader timeout, 7,500 x 2 = 15,000 fail together. Reloading the key at second 290 of a 300 s TTL lets most readers skip the wait, but a stalled store fails that reload too.

## How it works
<!--meta block=structure-->

```mermaid caption="Who fills the cache? The cache does, through the loader wired into it. The application makes one call and never branches. The cache and its loader run steps 3–6, and only steps 4 and 5 leave the box to reach the store. When the cache coalesces loads, a thousand simultaneous misses for one key share a single trip to the store."
flowchart LR
    App["Application code"]:::ext
    subgraph Owned["One get() — the cache owns the fill"]
        Cache[("Cache")]
        Loader["Bound loader"]
    end
    Store[("Backing store")]
    App -->|"1 get user:42"| Cache
    Cache -->|"2 hit — value, done"| App
    Cache -->|"3 miss — load (one per key if coalesced)"| Loader
    Loader -->|"4 read the row"| Store
    Store -->|"5 row"| Loader
    Loader -->|"6 populate with a TTL"| Cache
    Cache -->|"7 the same call returns the value"| App
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How is a read served: a cache hit that skips the store, a miss that loads behind the scenes, and a backing load that fails?"
sequenceDiagram
    autonumber
    participant App
    participant Cache
    participant Store
    App->>Cache: get(key)
    alt entry cached (hit)
        Cache-->>App: value, store untouched
    else missing (miss)
        Cache->>Store: load(key)
        alt load succeeds
            Store-->>Cache: value from source
            Cache->>Cache: populate entry
            Cache-->>App: value
        else load fails
            Store--xCache: error
            Cache-->>App: error, entry left empty
        end
    end
```

## Variations
<!--meta block=variations-->

- **Synchronous load** — The cache blocks the caller until the loader returns. Simplest to reason about, but every concurrent caller on a miss waits for the same round trip.
- **[Request coalescing](../distributed/resilience/request-coalescing.md) / single-flight** — Concurrent misses for the same key share one in-flight load instead of each triggering its own call. A failed or timed-out load fails every waiter, so decide whether to cache the failure briefly.
- **Negative caching** — Cache a short-lived "not found" marker for missing keys. A flood of lookups for absent data then does not repeatedly reach the store.
- **[Refresh-Ahead](./refresh-ahead.md)** — Reload a [hot key](../../hazards/hot-key.md) shortly before its entry expires, instead of waiting for a miss. Readers of busy keys then rarely wait on a load.
- **Multi-level read-through** — A local [in-process cache](./in-process-cache.md) is itself read-through to a shared [distributed cache](./distributed-cache.md), which is read-through to the store. Each tier only loads from the one behind it.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Application code just calls** `get()` — no miss-handling branch scattered across callers.
- **Loading and population logic lives in one place**, so TTLs, serialization, and coalescing stay consistent for everyone.
- **Can collapse concurrent misses** into a single backing call, shielding the store from thundering herds.
- **Callers never talk to the store directly**, so the store's shape can change behind the loader.

### Cons
<!--meta polarity=con-->

- **Needs a cache** that supports a bound loader function — harder to add to an existing cache that only stores and returns values.
- **Cold reads are slow** — a cold cache or an evicted hot key makes the next read wait for the full synchronous load. That is 40 ms, for example, when the loader reads from the database.
- **Ties every caller to one loading rule**, which is awkward when different callers want different fallback logic.
- **Solves reads only** — writes still need a paired strategy or the cache goes stale silently.
- **The load happens inside** `get()`, so nothing at the call site shows a read reached the store. A latency regression looks like a slow cache until you read the cache's own hit and load statistics.
- **Single-flight is per process**, so a fleet of N instances sends up to N loads per expiry. Reaching one load needs a shared tier or a lock.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Multiple services or call sites** currently duplicate their own check-cache-else-load-else-populate logic.
- **Callers should be shielded entirely** from cache misses and the loading mechanics behind them.
- **The backing store benefits** from load coalescing under bursts of concurrent reads for the same key.

### Avoid when
<!--meta polarity=avoid-->

- **Different callers need genuinely different** loading or fallback logic for the same key — [Cache-Aside](./cache-aside.md) keeps that control in application code.
- **Writes are frequent and must be reflected immediately** — pair with [Write-Through](./write-through.md) on a shared cache tier. Stop a late load from restoring the old value. Per-instance caches also need invalidation.
- **You do not control the cache** client closely enough to wire in a loader function.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One load for a hot user record** — User 42 is read 7,500 times a second and loads in 40 ms. About 300 readers arrive during one load, and the cache sends 1 query for all 300. If the database stalls, readers keep arriving, and a 2 s loader cap fails about 15,000 of them together.

  ```typescript
  const inflight = new Map<string, Promise<User>>();
  async function get(key: string): Promise<User> {
    const hit = cache.get(key);
    if (hit) return hit;
    let p = inflight.get(key);
    if (!p) {
      p = withTimeout(loadUser(key), 2000)
        .then(u => { cache.set(key, u, 300); return u; })
        .finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    return p;
  }
  ```

- **Many call sites, one loading rule** — Several services each ran their own check, load and store steps. They drifted into different TTLs and a forgotten store. You move the rule into one loader, and every caller calls get(). TTLs, serialization and coalescing now match.

- **Paired with a write rule** — You pair read-through with write-through on one shared tier. Each write replaces the cached value as it reaches the store. A load that read the store before the write can still finish later and restore the old value. Give entries a version and refuse an older one. Per-instance caches update only the writer’s copy, so peers need an invalidation broadcast or a short TTL. A write that skips the cache leaves stale entries.

- **Absent keys cached briefly** — A flood of lookups asks for ids that do not exist. The loader stores a short-lived not-found marker, so repeats stop at the cache. Keep it short: a key created meanwhile reads as absent until the marker expires.

### Bad
<!--meta polarity=bad-->

- **Read-through with no write rule** — You bind a loader and let writes go straight to the store. An entry loaded before an update serves the old value until its TTL ends, and nothing at the call site shows it. Pair it with write-through.
- **One loader for callers that need different fallbacks** — One caller wants a default when the store fails; another wants the error. One bound loader gives both the same behaviour, so one gets the wrong answer. Use cache-aside when fallbacks differ.
- **Expecting one load per expiry across a fleet** — You run N instances and count on coalescing for one load per expiry. Single-flight works per process, so you get up to N loads. One load takes a shared tier or a lock.
- **A loader with no timeout** — A database stalls while a hot key is read 7,500 times a second. Every new reader joins the one shared load, so after 10 s about 75,000 are waiting. Cap the loader, such as at 2 s, to stop at about 15,000.

## Use cases
<!--meta block=usecases-->

- **A shared lookup read by many services** — Several services read the same records and each repeats the check, load and store steps. One loader keeps TTLs and serialization the same for all.
- **Hot keys read in bursts** — Many readers hit the same key the moment it expires. One coalesced load keeps the burst off the store.
- **Lookups for data that often does not exist** — Callers ask for keys the store does not hold. A short-lived not-found marker stops repeats from reaching the store.
- **A local cache in front of a shared remote cache** — An in-process cache reads through to a shared remote cache. The remote cache reads through to the store. The store then sees misses from the shared tier, not one load per instance.
- **A backing store whose shape is changing** — Callers read only through get(). You can move or reshape the store behind the loader if the loader still returns the same value type.
- **A high-read, low-change page keyed by id** — A hot event page is read far more often than it changes. Most reads hit, and each miss is one load by event id. To show a change at once, add write-through on a shared tier.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a coalescing read-through cache"
class ReadThroughCache<K, V> {
  private entries = new Map<K, V>();
  private inFlight = new Map<K, Promise<V>>();

  constructor(
    private readonly loader: (key: K) => Promise<V>,
    private readonly ttlMs = 30_000,
    private readonly timeoutMs = 2_000,
  ) {}

  async get(key: K): Promise<V> {
    const hit = this.entries.get(key);
    if (hit !== undefined) return hit;          // no store call

    const pending = this.inFlight.get(key);
    if (pending) return pending;                 // coalesce concurrent misses

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("loader timeout")), this.timeoutMs);
    });
    const load = Promise.race([this.loader(key), timeout])
      .then((value) => {
        this.entries.set(key, value);
        setTimeout(() => this.entries.delete(key), this.ttlMs);
        return value;
      })
      .finally(() => {
        clearTimeout(timer);
        this.inFlight.delete(key);   // success and failure: a rejection is not cached
      });
    this.inFlight.set(key, load);
    return load;
  }
}

// Caller never branches on hit vs. miss
const users = new ReadThroughCache((id: string) => db.findUser(id));
const u = await users.get("42");
```

## In the wild
<!--meta block=wild-->

- **Caffeine (LoadingCache)** — active, 3.x; built from a CacheLoader, its get() loads an absent key once while concurrent callers for that key wait. {#wild-caffeine}
- **Amazon DynamoDB Accelerator (DAX)** — a managed shared tier in front of DynamoDB that loads GetItem misses from the table and caches the item. {#wild-dynamodb-accelerator}
- **Ehcache CacheLoaderWriter** — in Ehcache 3, the registered loader fills misses from the system of record and writes puts through. {#wild-ehcache}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Entry TTL (expire-after-write)** — How long a loaded value stays valid before the next read reloads it; Caffeine's expireAfterWrite sets this directly.
- **Maximum size or weight** — The entry or memory ceiling that bounds the cache; Caffeine's maximumSize or maximumWeight decides when least-used entries are evicted.
- **Loader timeout** — A bound on how long the caller blocks waiting for the loader. Without it, a slow source stalls every coalesced waiter on that key.
- **Coalescing / single-flight** — Whether concurrent misses share one load; Caffeine's LoadingCache does this by default.
- **Negative-cache TTL** — A short lifetime for cached not-found results, so a flood of lookups for an absent key does not repeatedly hit the store.

### Signals to watch
<!--meta polarity=signal-->

- **Hit ratio** — Hits over total gets; the complement, misses over gets, is the miss ratio. With coalescing, many misses share one load, so loads over gets is lower than the miss ratio. Caffeine exposes hitRate and missRate directly once recordStats is enabled.
- **Load latency** — Time the loader takes; its p99 is the latency a slow miss adds to a read. A rising trend often means the store is struggling.
- **Load failure rate** — Loader calls that throw; a spike means the backing store is failing and misses are turning into errors for callers.
- **In-flight load count** — Concurrent loads outstanding; if coalescing works this stays near the number of distinct hot keys, not the request rate.

### Failure modes under load
<!--meta polarity=failure-->

- **Synchronous load penalty on cold or evicted key** — A miss blocks the caller for the full loader round trip. A cold start or a wave of evictions makes many reads wait at once.
- **Loader failure surfaces to callers** — Because the cache owns the load, a failing backing store turns into exceptions on get(). Unless you cache the failure briefly, apart from the not-found marker, later requests repeat the failed load.
- **Stale reads with no write path** — Read-through solves reads only. If writes do not invalidate or write through, entries serve old values silently until the TTL.
- **Coalesced waiters stall on one slow load** — Concurrent misses collapse into a single load. If that load hangs, every waiter on the key hangs with it.

### Readiness checklist
<!--meta polarity=check-->

- The loader has a timeout so a slow source cannot stall every waiter on a key
- Concurrent misses coalesce (single-flight) where the store cannot absorb a stampede
- A write strategy — write-through or invalidation — is paired so reads do not serve stale data forever
- Loader exceptions are surfaced, retried, or cached briefly as failures, never silently swallowed
- Cache stats (hit rate, load penalty, load-failure rate) are exported to monitoring

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Performance](../../themes/performance.md) — Cache reads transparently {#fluency-performance}
- [Caching](../../themes/caching.md) — Let the cache own the miss path {#fluency-caching}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Replication](../distributed/coordination/replication.md) — The loader can read misses from a replica, which may return data that lags the primary
- [Write-Through](./write-through.md) — Write-through updates the entry on each write, so later hits return the new value unless a late load overwrites it
- [Refresh-Ahead](./refresh-ahead.md) — Refresh hot keys before they expire
- [Request Coalescing](../distributed/resilience/request-coalescing.md) — One load path per key gives a single place to merge concurrent misses into one load
- [Write-Behind](./write-behind.md) — Pairs with write-behind so reads see unsaved writes
- [CDN](../distributed/routing/cdn.md) — A CDN edge is a read-through cache in front of the origin
- [In-Process Cache](./in-process-cache.md) — Local first tier that reads through to a shared one
- [Distributed Cache](./distributed-cache.md) — Typically runs over a shared cache tier

**Alternative to**

- [Cache-Aside](./cache-aside.md) — App fills the cache vs. the cache fills itself

**Prevents**

- [Cache Stampede](../../hazards/cache-stampede.md) — One load path lets each cache process merge concurrent misses for a key into a single fetch
- [No Caching](../../hazards/no-caching.md) — Removes the repeated source read without every caller having to implement the fill

**Exposed to**

- [Stale Cache](../../hazards/stale-cache.md) — Can fall into stale cache when a cached entry has no knowledge of writes made elsewhere
- [Hot Key](../../hazards/hot-key.md) — Can fall into hot key when one popular key lives on a single cache node, and every read goes through that node

**Demonstrated by**

- [Ticketmaster](../../designs/ticketmaster.md) — the hot event page is the archetypal read-through workload — high-read, low-change data fronted by a cache keyed by id

**Implemented by**

- [Databases](../../capabilities/databases.md) — Some caches load from the database on a miss so your code never does.

<!-- relationships:end -->
