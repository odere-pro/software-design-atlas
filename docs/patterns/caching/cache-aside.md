---
title: Cache-Aside
description: "The app checks the cache first, fills it on a miss"
area: caching
owner: Oleksandr Derechei
tags: [caching, read-optimization, latency]
status: stable
aliases: [lazy loading, look-aside cache, cache aside pattern, load on miss, lazy cache]
solves: [the same database query runs on every request for data that barely ever changes, my database is falling over from thousands of identical reads a second, I put Redis in front of Postgres but I have no idea where the loading logic should live, I updated a database row and my cache kept serving the old value for ten minutes, I do not want to preload everything into memory when only a handful of records ever get read]
asks: ["How do I write code that looks in Redis, falls back to the database, then saves the result there?", Which caching strategy has my own code load missing entries and delete the key after a write?, "How do I keep a quick copy of things people ask for often, and only save them once someone asks?", "Should our service own the Redis get, SQL load and set with a TTL, and invalidate keys after updates?"]
---

# Cache-Aside

On every read the application checks the cache first. A hit returns straight away. Only a miss sends it to the source of truth, and it then writes that value back into the cache for next time.

## What it is
<!--meta block=description-->

A generic cache such as Redis does not know what an order is, how to load one, or when its copy has gone stale. In cache-aside your code does all of that. On a read it checks the cache, and on a miss it loads from the database and stores the value. On a write it updates the database and deletes the cached key.

## Explained
<!--meta block=explain-->

Cache-aside, also called lazy loading, keeps a copy of hot data in a fast key-value store (the cache) and leaves your code in charge of it. On a read you check the cache first. On a miss you load the value from the database, store it in the cache and return it. On a write you update the database and delete the cached key, so the next read reloads it. A hit costs one memory lookup instead of a query, and entries exist only for data actually requested. If the cache is down you read the database directly, slower but correct, only while the database can carry the full read rate; past that, a cache outage becomes a database outage. Choose it over [read-through](read-through.md), where the cache library loads misses for you, when you use a plain store such as Redis, Valkey or Memcached that knows nothing about your tables.

- **Stale window.** A reader can get the old value after the write, or refill it after the delete, so keep expiries short.
- **Stampede on expiry.** When a popular key expires, its readers miss together, so let one reader reload while the others wait.
- **Repeated read steps.** Every read site repeats check, load and store, so keep them in one helper.

**Example.** A product page takes 2,000 reads a second and the database handles 500 queries a second. At a 95% hit ratio only 100 reads a second reach the database. One hot product draws 1,000 of the 2,000 reads a second. When its entry expires and a reload takes 50 ms, about 50 readers miss together and send 50 identical queries at once. Letting one reload while the rest wait turns that into 1 query. The cost shows after a price change: if the database write succeeds but the delete fails, readers see the old price until the 300 s time-to-live (TTL) ends.

## How it works
<!--meta block=structure-->

```mermaid caption="Who puts the value in the cache? The application does. Steps 4–6 run only on a miss, and there is no arrow from the cache to the database — the cache never loads anything by itself, so it needs to know nothing about your schema."
flowchart LR
    Caller["Request handler"]:::ext
    subgraph Own["The app owns the fill"]
        App["Application code"]
        Cache[("Cache")]
    end
    DB[("Database")]
    Caller -->|"1 get user 42"| App
    App -->|"2 look up user:42"| Cache
    Cache -->|"3 hit — value, done"| App
    App -->|"4 miss — read the row"| DB
    DB -->|"5 row"| App
    App -->|"6 set user:42 with a TTL"| Cache
    App -->|"7 answer"| Caller
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How does a stale value outlive the delete? A reader that missed before the write sets the old row after the writer's delete, and the cache serves it until the TTL ends."
sequenceDiagram
    autonumber
    participant R as Reader
    participant W as Writer
    participant Cache
    participant DB as Database
    R->>Cache: get(key)
    Cache--xR: miss
    R->>DB: read(key)
    DB-->>R: old value
    W->>DB: update(key)
    W->>Cache: delete(key)
    R->>Cache: set(key, old value, TTL)
    Note over Cache: old value served until the TTL ends
```

## Variations
<!--meta block=variations-->

- **Write-invalidate on update** — A write deletes the cache key rather than updating it, so the next read repopulates from the source of truth instead of risking a bad overwrite.
- **TTL / lazy expiration** — Entries expire after a fixed time-to-live in addition to (or instead of) explicit invalidation, bounding staleness cheaply when writes are hard to track.
- **Negative caching** — Cache a "not found" marker too, so repeated lookups for a key that does not exist do not hit the database on every single request. Give the marker a short TTL and delete it when the key is created.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **The cache holds only data** that has actually been requested, so it stays small and relevant.
- **A generic key-value cache** needs zero knowledge of the backing store or domain model.
- **A cache outage degrades gracefully** — reads fall through to the source, slower but correct, as long as the source can carry the full read rate.
- **The read path is simple to reason about**: check, miss, load, populate, return.

### Cons
<!--meta polarity=con-->

- **Repeated read logic** — every call site that reads must repeat the check-miss-load-populate logic, or share a helper that does.
- **Slow first read after eviction** — the first reader pays the full latency of the source, the "cache penalty."
- **There is a stale window** between a write to the source and the cache entry being invalidated, and a failed delete or a late refill stretches it to the TTL.
- **No built-in protection** against a [hot key](../../hazards/hot-key.md) expiring under load and a herd of misses hitting the source at once.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Reads vastly outnumber writes** and the same keys get requested repeatedly.
- **Access is sparse or unpredictable**, so pre-warming or caching everything would waste memory.
- **You are using a generic cache** that has no knowledge of your data model or loading logic.

### Avoid when
<!--meta polarity=avoid-->

- **Data changes so often** the hit rate would stay low anyway — caching adds complexity for little gain.
- **Every read needs a guarantee** of the freshest value — the cache can be stale between a write and its invalidation.
- **The loading and invalidation logic** belongs with the storage layer itself — reach for [Read-Through](./read-through.md) instead.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A product page read through one helper** — The page takes 2,000 reads a second and the database handles 500 queries a second. At a 95% hit ratio only 100 reads a second reach the database. Put check, load and store in one helper, so every call site gets the same key and TTL. Treat a cache error as a miss, so an outage slows reads instead of failing them.

  ```typescript
  async function getProduct(id: string): Promise<Product> {
    const key = `product:${id}`;
    try {
      const hit = await cache.get(key);
      if (hit) return JSON.parse(hit);
    } catch { /* cache down: read the database */ }
    const row = await db.loadProduct(id);
    cache.set(key, JSON.stringify(row), { ttlSeconds: 300 }).catch(() => {});
    return row;
  }
  ```

- **A price change that deletes the key** — Update the database first, then delete the cached key, so the next read reloads the new price from the source of truth. Keep the 300 s TTL as a backstop. If the delete fails, readers see the old price only until the TTL ends, which bounds the [stale window](../../hazards/stale-cache.md).

- **A hot product that reloads once** — One product draws 1,000 of 2,000 reads a second. When its entry expires and a reload takes 50 ms, about 50 readers miss together and send 50 identical queries. Take a per-key lock so one reader reloads while the rest wait, and the database sees 1 query instead of a [stampede](../../hazards/cache-stampede.md) of 50. To skip the wait, refresh the entry before it expires, as [refresh-ahead](refresh-ahead.md) does.

- **A lookup for keys that do not exist** — Cache a not-found marker too, so repeated lookups for a missing key stop hitting the database on every request. Give the marker a short TTL and delete it when the key is created. Until that delete or the TTL, readers still see not-found, the same stale window as any entry.

### Bad
<!--meta polarity=bad-->

- **Writing the new value into the cache on update** — You update the database, then set the cached entry with a separate call. If that call fails, or two writers' sets land in the other order, the cache holds a value the database no longer has until the TTL ends. Delete the key on write instead, so the next read reloads from the source of truth.
- **Sizing the database for the hit traffic only** — The product page sends 100 reads a second to a database that handles 500, so the team stops planning for more. Then the cache goes down. All 2,000 reads a second fall through to the database, four times what it can carry, and the fallback that was meant to be slower but correct becomes an outage.
- **Caching data that changes on almost every read** — Each write deletes the key, so the next read misses and reloads. When writes come about as often as reads, the hit rate stays low. You pay for the extra store, the extra round-trip and the invalidation code, and the database load barely drops.
- **Serving a read that must see the latest write** — A reader can get the old value between the database write and the key delete, or refill it after the delete. A read that needs a guarantee of the freshest value cannot accept that window. Send that read to the database, and keep the cache for reads that tolerate a short lag.

## Use cases
<!--meta block=usecases-->

- **A read-heavy catalog on a plain key-value store** — Reads far outnumber writes and the same keys repeat. You run Redis or Memcached, which knows nothing about your tables, so your code has to own the load on a miss. Choose [read-through](read-through.md) instead when a cache library can own that loading.
- **A long tail of keys nobody can predict** — Access is sparse, so pre-warming or caching everything would fill memory with keys that are never read. Loading on a miss keeps the cache to what was asked for. The cost: the first read of each key pays the full source latency.
- **Short-code lookups in a link shortener** — Each short code resolves to the same long URL on every click and rarely changes. The [Bitly design](../../designs/bitly.md) serves those lookups from memory and falls through to the store only on a miss.
- **Feed hydration in a social app** — A feed renders posts that are read many times and edited rarely. The [Instagram design](../../designs/instagram.md) reads the cache first and populates it on a miss, so repeated feed loads stay off the database.
- **Reference lookups in a message pipeline** — A [content enricher](../messaging/content-enricher.md) looks up the same reference data for many messages. Caching each lookup lets repeated lookups skip the data source, provided the reference data changes rarely enough that a short stale window is acceptable.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a cache-aside read and write path"
async function getUser(id: string): Promise<User> {
  // a cache error here should be caught and fall through to db; stampede guard omitted
  const cached = await cache.get<User | typeof NOT_FOUND>(`user:${id}`);
  if (cached === NOT_FOUND) throw new NotFoundError(id); // cached not-found
  if (cached !== null) return cached; // hit, database untouched

  const user = await db.query<User>(
    "SELECT * FROM users WHERE id = $1", [id],
  );
  if (user === null) {
    await cache.set(`user:${id}`, NOT_FOUND, { ttlSeconds: 30 });
    throw new NotFoundError(id);
  }

  await cache.set(`user:${id}`, user, { ttlSeconds: 300 });
  return user;
}

async function updateUser(id: string, patch: Partial<User>): Promise<void> {
  await db.update("users", id, patch);
  await cache.delete(`user:${id}`); // invalidate, next read repopulates
}
```

## In the wild
<!--meta block=wild-->

- **Memcached** — since 2003; it has no loader, so the app calls `get`, reads the source on a miss and fills the entry with `set`. {#wild-memcached}
- **Redis and Valkey** — Valkey forked Redis in 2024; on both the app runs `GET`, the query on a miss, `SET` with `EX`, and `DEL` on write. {#wild-redis}
- **Amazon ElastiCache** — managed Valkey, Redis OSS and Memcached; its docs teach this pattern as lazy loading, with a TTL to bound stale entries. {#wild-elasticache}
- **Facebook memcache** — described 2013; a demand-filled look-aside cache that deletes on write and uses leases against stale sets and herds. {#wild-facebook-memcache}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Entry TTL** — Time-to-live per key bounds how long a stale value can serve after the source changes; a shorter TTL trades hit rate for freshness.
- **Negative-cache TTL** — A separate, usually shorter lifetime for cached not-found markers, so repeated lookups for an absent key do not round-trip the store every time.
- **Eviction policy and memory cap** — The memory ceiling and reclaim policy decide which keys drop once the cache fills. Use `maxmemory` with a least recently used (LRU) or least frequently used (LFU) `maxmemory-policy` on Redis or Valkey, or the `-m` limit on Memcached.
- **Serialization format** — How values are encoded before the cache write; a compact encoding shrinks memory and network cost but adds CPU on every populate.

### Signals to watch
<!--meta polarity=signal-->

- **Hit ratio** — Hits over total lookups; a falling ratio means the working set no longer fits or the TTL is too short to pay off.
- **Source read rate on miss** — Queries per second reaching the backing store; a spike reveals mass evictions or a stale-key stampede.
- **Eviction rate** — Keys evicted per second; sustained eviction means the cache is undersized for its working set.
- **Read latency p99** — Tail latency separates cheap hits from the full source round trip a miss pays.

### Failure modes under load
<!--meta polarity=failure-->

- **Stale read after write** — Between a source write and the cache invalidation, readers see the old value; a crash between the two steps can leave it stale until the TTL fires.
- **Thundering herd on hot-key expiry** — A popular key expires and every concurrent reader misses at once, all hitting the source together.
- **Cache-penalty latency spike** — The first reader after an eviction pays the full source latency; a wave of evictions surfaces as a tail-latency spike.
- **Unbounded growth** — Without a memory cap and eviction policy, populated entries accumulate until the cache exhausts memory.

### Readiness checklist
<!--meta polarity=check-->

- Every write path deletes the cache key after the database write, never overwrites it
- A TTL backs every entry even where explicit invalidation already exists
- An eviction policy and memory cap are set so the cache cannot grow unbounded
- The read path degrades to a direct source read when the cache is unavailable
- Each hot key has stampede protection: coalescing, a lock or a refresh before expiry. Keys written together have a jittered TTL

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [System Design Interview](../../themes/system-design-interview.md) — Serve hot reads from memory {#fluency-system-design-interview}
- [Handling Spikes](../../themes/spike-handling.md) — Take read pressure off the origin {#fluency-spike-handling}
- [Performance](../../themes/performance.md) — The default read-cache strategy {#fluency-performance}
- [Scaling Reads](../../themes/scaling-reads.md) — Serve hot reads from an in-memory cache {#fluency-scaling-reads}
- [Caching](../../themes/caching.md) — The default read-cache strategy {#fluency-caching}

<!-- fluency:end -->

## Check yourself
<!--meta block=selfcheck-->

> **What stays stale after a write, and for how long?**
>
> The cache entry, from the write to the source until it is invalidated or expires, see [con 3](cache-aside.md#tradeoffs-con-3).

> **What happens when a hot key expires under load?**
>
> Many readers miss at once and all hit the source, because the pattern has no herd protection, see [con 4](cache-aside.md#tradeoffs-con-4).

> **When does a cache outage degrade gracefully here?**
>
> Reads fall through to the source, slower but still correct, only while the source can carry the full read rate; past that the outage moves to the database, see [pro 3](cache-aside.md#tradeoffs-pro-3).

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [CDN](../distributed/routing/cdn.md) — The edge caches; origin fills on a miss
- [Bloom Filter](../distributed/coordination/bloom-filter.md) — Skip a lookup the filter says will miss
- [Distributed Cache](./distributed-cache.md) — The shared store cache-aside usually runs against
- [Index Table](../distributed/coordination/index-table.md) — The same bargain at a different layer: a copy built from its source that can lag it
- [External Configuration Store](../distributed/coordination/external-configuration-store.md) — The caching layer a configuration client puts in front of a remote store
- [Refresh-Ahead](./refresh-ahead.md) — Add refresh-ahead when one expiring hot key would send a burst of misses to the source
- [Content Enricher](../messaging/content-enricher.md) — Each lookup an enricher makes is a read worth caching, so most messages skip the data source
- [Change Data Capture](../distributed/coordination/change-data-capture.md) — A change stream evicts stale entries even when the writer forgets to
- [Request Coalescing](../distributed/resilience/request-coalescing.md) — Collapse concurrent misses on a hot key into one load
- [Client-Side Cache](./client-side-cache.md) — Can run on the client, not only in a server tier

**Alternative to**

- [Read-Through](./read-through.md) — App fills the cache vs. the cache fills itself
- [Write-Through](./write-through.md) — Invalidate and reload on the next read, accepting a stale window vs. write both stores now

**Often confused with**

- [Materialized View](../distributed/coordination/materialized-view.md) — Lazy cache vs. eagerly-maintained projection

**Prevents**

- [No Caching](../../hazards/no-caching.md) — The usual first answer when the same unchanged value is fetched on every request
- [Stale Cache](../../hazards/stale-cache.md) — Delete the key on write so the next read reloads; a late refill can still re-cache the old value until the TTL ends
- [Chatty I/O](../../hazards/chatty-io.md) — A hit saves the trip to the database; a shared cache still costs one round trip per lookup, unless one lookup reads many keys

**Exposed to**

- [Cache Stampede](../../hazards/cache-stampede.md) — Can fall into cache stampede when a miss makes each caller rebuild the value, so concurrent misses on a hot key all hit the source
- [Dual-Write Inconsistency](../../hazards/dual-write-inconsistency.md) — Can fall into dual write inconsistency when the app updates the store and then the cache with separate calls, so a failed second call leaves a stale entry
- [Hot Key](../../hazards/hot-key.md) — Can fall into hot key when one popular key lives on a single cache node, and every reader goes to it
- [Race Condition](../../hazards/race-condition.md) — Can fall into race condition when a read that reloaded an old value can re-cache it just after a write's invalidation
- [Thundering Herd](../../hazards/thundering-herd.md) — Can fall into thundering herd when entries written together expire together, so every miss recomputes at once
- [Metastable Failure](../../hazards/metastable-failure.md) — Can fall into metastable failure when a cold cache after a flush sends every read to the database, and reads that time out do not refill it

**Demonstrated by**

- [Bitly](../../designs/bitly.md) — Bitly caches short-code → long-URL lookups to take 80% of origin reads off the store
- [Metrics & Monitoring](../../designs/metrics-monitoring.md) — hot, repeatedly-requested panels are served from cache with misses falling through to the store
- [Facebook News Feed](../../designs/fb-news-feed.md) — read-heavy, never-edited posts are the ideal cache-aside workload, misses falling through to the key-value store
- [Instagram](../../designs/instagram.md) — feed hydration reads the cache first and populates it on miss, the defining cache-aside loop
- [Google News](../../designs/google-news.md) — reading the hot feed from a cache, touching the database only on a miss, is the rejected cache-aside read path in its plain form
- [Gopuff](../../designs/gopuff.md) — inventory is read from cache first, populated on miss, and expired by TTL instead of invalidated on write — the cache-aside loop
- [YouTube](../../designs/youtube.md) — populating the cache on a miss to shield a hot database read path is precisely cache-aside

**Implemented by**

- [Databases](../../capabilities/databases.md) — Managed in-memory caches give you the store; you still write the load-on-miss logic.
- [Key-value & cache stores](../../comparisons/key-value-stores.md) — Which store suits the cache role, and which does more than cache.

<!-- relationships:end -->
