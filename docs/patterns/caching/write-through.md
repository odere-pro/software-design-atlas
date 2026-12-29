---
title: Write-Through
description: "Writes hit the cache and the store together, synchronously"
area: caching
owner: Oleksandr Derechei
tags: [caching, durability]
status: stable
aliases: [write-through cache, write through caching, synchronous cache write]
solves: ["a user saves a change, the page reloads, and the old value comes back", "I save to the database and then clear the cache as two separate steps, and they keep racing each other", "the process died between the database write and the invalidation, so the stale value stuck around until the TTL", someone added a third place that writes this record and forgot to bust the cache, the first read after every save is slow because nothing warm is sitting in memory yet]
asks: ["How do I make every save update the cached entry right after the database accepts it, before answering the user?", Which caching strategy refreshes the cached entry as part of each save instead of deleting it or flushing it later?, "When someone changes their name, how can the fast copy be updated at the same moment as the main one?", "For a read-heavy profile service with slow reloads, should writes populate the cache in-line rather than invalidate the key?"]
---

# Write-Through

Every write goes to the backing store and then the cache, in one synchronous call. A read after a write sees the new value, if every writer takes this path and writes to one key do not race.

## What it is
<!--meta block=description-->

Write-through puts the cache in the write path, so no writer has to remember a separate delete. With a delete step, one writer that skips it leaves stale data, and the first reader after each save waits on a cold miss. The cache saves to the database first, waits for it to accept, then updates its own entry and reports success.

## Explained
<!--meta block=explain-->

Every write passes through the cache, so a read right after a write sees the new value. No reader pays a cold miss after a save. This holds only while every write takes that path and both steps succeed. A race between writes to one key, or a slow load after a miss, can cache the older value unless the cache rejects older versions. Choose it over [cache-aside](cache-aside.md) when reads far outnumber writes and a reload is slow. Cache-aside deletes the cached key on each write, and the next reader reloads it. Its opposite is write-behind, which trades that safety for write speed.

- **Every write pays both.** Each write waits for the database plus the cache update; for bursts use write-behind and accept unsaved data.
- **Unread keys fill the cache.** Skip caching keys written once and never read, and let a later read load them.
- **Two places must succeed.** Save to the database first and cache only after that works. If the cache update fails, delete the key.

**Example.** A profile service takes 10,000 reads and 100 writes a second. A database write takes 8 ms and a cache update 1 ms, so each write takes 9 ms. A user renames their account and reloads: the cache already holds the new name. With cache-aside, the write deletes the key, so that reload misses and waits on the database. The cost: if 90 of the 100 writes go to accounts nobody reads soon, each spends 1 ms on a cache update nobody uses. Those entries also take cache space. Both patterns share one gap. A crash between the database write and the cache step leaves the old name until the 300 s time to live (TTL) ends.

## How it works
<!--meta block=structure-->

```mermaid caption="When is a write finished? The value is durable at step 3, and the call returns at step 5. The cache does not update its own entry until the database has taken the value. A write that failed to persist never leaves a fresh-looking copy behind. The reader at step 6 gets an entry that is already warm."
flowchart LR
    App["Application code"]:::ext
    subgraph Sync["One write call — the store goes first"]
        Cache[("Cache")]
        Store[("Database")]
    end
    Reader["Next reader"]:::ext
    App -->|"1 set price:42"| Cache
    Cache -->|"2 persist, and wait"| Store
    Store -->|"3 durable ack"| Cache
    Cache -->|"4 update the entry"| Cache
    Cache -->|"5 ack — now it is saved"| App
    Reader -->|"6 read hits the warm entry"| Cache
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How does writing the store first keep an unsaved value out of the cache?"
sequenceDiagram
    autonumber
    participant C as Client
    participant Ca as Cache
    participant St as Store
    C->>Ca: write(key, value)
    Ca->>St: write(key, value)
    alt store persists
        St-->>Ca: ack, durable
        Ca->>Ca: update entry
        Ca-->>C: ack
    else store write fails
        St--xCa: error
        Ca-->>C: error, entry not updated
    end
```

## Variations
<!--meta block=variations-->

- **Store first or cache first** — Write to the store first and only then update the cache. Or update the cache first, then write to the store before returning. Store-first never lets a value that failed to persist sit in the cache. Cache-first leaves a value that never persisted readable if the store write fails, so it needs rollback.
- **[Paired with Read-Through](./read-through.md)** — On a miss, the cache itself loads the value from the store. The application then calls only the cache, for reads and for writes.
- **Selective write-through (write-around for cold keys)** — Skip caching keys unlikely to be read again, and let a later read load them.
- **[Replicated](../distributed/coordination/replication.md) / distributed write-through** — In a clustered cache, the node that takes the write must also send it, or an invalidation, to its peers. The node does so before it acknowledges the write. This adds write latency and keeps the cluster consistent.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Cache and store agree after each write** — a read right after a write sees the fresh value. This needs every write to go through the cache, and no race between writes to one key.
- **Removes the cold-read penalty**: data is warm in the cache the instant it is written.
- **Fewer refill races** — a write leaves the entry in place, so later readers hit it. A miss fill already in flight can still overwrite the newer value, unless a version check or TTL bounds it.
- **A failed persist is caught synchronously**, at the write call, not discovered later.

### Cons
<!--meta polarity=con-->

- **Every write pays the store's** latency plus the cache update, in sequence: 8 ms + 1 ms = 9 ms in the example.
- **Write-heavy, rarely-read keys** still get cached, wasting space on data nobody reads back.
- **Cache and store must both succeed** — if the cache update fails, the cache can keep the older value. The same happens when a write bypasses the cache or two writers race on one key.
- **Does nothing for write throughput** — for that, look at Write-Behind instead.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Reads vastly outnumber writes** and stale data right after a write is unacceptable.
- **A cache miss is expensive** — a slow recompute or a cold store hit — so keeping the cache warm on write matters.
- **You need read-your-writes consistency** without bolting on separate invalidation logic.

### Avoid when
<!--meta polarity=avoid-->

- **Writes are frequent or bursty** and write latency has to stay low — see [Write-Behind](./write-behind.md).
- **Most written keys** are rarely or never read back — caching them on write is wasted work.
- **The backing store already** serves fast, consistent reads on its own — caching adds no value.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A profile service that takes 10,000 reads and 100 writes a second** — A user renames their account and reloads the page. The cache already holds the new name. You pay 9 ms per write, cheap at 100 writes against 10,000 reads a second.

- **Save to the database first, and delete the key if the cache update fails** — The delete sends the next read to the database. If the delete also fails, the old value stays until its TTL ends. So log that failure, and set a TTL on every entry. The save still succeeds, because the database holds the value.

  ```typescript
  async function save(key: string, value: Profile) {
    await db.put(key, value); // a failed save never reaches the cache
    try {
      await cache.set(key, value, { ttlSeconds: 300 });
    } catch {
      try {
        await cache.delete(key); // the next read loads from the database
      } catch (error) {
        log.error("old value stays until its TTL ends", key, error);
      }
    }
  }
  ```

- **Paired with read-through, so the application calls only the cache** — Writes go through the cache into the store. On a miss, the cache loads the value from the store. Readers after a write hit the entry instead of refilling it.

- **Write around the cache for cold, write-once keys** — Suppose 90 of 100 writes a second go to accounts nobody reads soon. Write those to the database and delete any cached copy. Each write saves 1 ms and a cache entry nobody uses. A low post-write hit ratio shows which keys qualify.

### Bad
<!--meta polarity=bad-->

- **Write-through on a bursty, write-heavy path** — Every write waits for the database plus the cache update, in sequence. Write latency climbs with the burst, and write throughput gains nothing. Use write-behind there and accept that a crash can lose unsaved data.
- **Update the cache first and the database second, with no rollback** — If the database write fails, the cache serves a value that never persisted. Readers see data the database does not have, and the next eviction makes it vanish. Save to the store first, or roll back the cache entry on failure.
- **A nightly job that writes the database directly** — The job bypasses the cache. The cache keeps the older value for every key the job touched. A read after the job sees stale data until the entry expires. Route every writer through the cache, or have the job delete the keys it changes.
- **A cache in front of a store that already serves fast, consistent reads** — Each write now takes a second step. That step can also fail. Reads gain nothing, because the store already answered them fast and fresh. Read from the store and drop the cache.

## Use cases
<!--meta block=usecases-->

- **Settings and profiles that users edit, then reload** — Reads far outnumber writes. Users report a bug when they save a change and still see the old value. Write-through gives read-your-writes with no separate invalidation step.
- **Data with an expensive cache miss** — A miss here means a slow recompute or a cold store hit. With cache-aside, the first reader after each write pays for it, because the write deletes the key. Writing the cache on every save keeps the entry warm.
- **A cache-aside setup where each writer must remember the delete** — Every writer deletes the key as its own step. The next reader then reloads from the database. Write-through drops that step and the cold read, at the cost of a slower write.
- **A caller that must know the save failed before it moves on** — The database write happens inside the call. A failed save is reported by that call. You handle it at the call, not later when a reader finds missing data.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal write-through cache"
interface Store<K, V> {
  read(key: K): Promise<V | undefined>;
  write(key: K, value: V): Promise<void>;
}

// Writers are not serialised per key: a racing set() or miss fill can
// leave the older value cached, and the TTL bounds how long it stays.
class WriteThroughCache<K, V> {
  private cache = new Map<K, { value: V; expires: number }>();

  constructor(private readonly store: Store<K, V>, private readonly ttlMs = 300_000) {}

  async get(key: K): Promise<V | undefined> {
    const hit = this.cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    const value = await this.store.read(key);
    if (value !== undefined) this.put(key, value);
    return value;
  }

  async set(key: K, value: V): Promise<void> {
    await this.store.write(key, value); // durable first
    this.put(key, value);               // only cache once persisted
  }

  private put(key: K, value: V): void {
    this.cache.set(key, { value, expires: Date.now() + this.ttlMs });
  }
}
```

## In the wild
<!--meta block=wild-->

- **Amazon DynamoDB Accelerator (DAX)** — generally available 2017; writes go to DynamoDB first, and the item cache updates only after DynamoDB accepts them. {#wild-dynamodb-dax}
- **Hazelcast MapStore** — current; with `write-delay-seconds` at 0, an IMap `put()` returns only after the MapStore has stored the entry. {#wild-hazelcast-mapstore}
- **Ehcache CacheLoaderWriter** — Ehcache 3, current; one interface loads on a miss and writes through on put and delete. {#wild-ehcache-writer}
- **Apache Ignite CacheStore** — Ignite 2.x; with `writeThrough` set, each put and remove also writes to the external store. {#wild-ignite-cachestore}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Write ordering** — Persist to the store then update the cache (store first), or the reverse. Set it in the write path.
- **Entry time to live (TTL)** — A backstop lifetime, so a change that bypasses the write path stays stale only until expiry.
- **Write-around threshold** — A rule for which keys skip the cache on write: cold, write-once keys. Set it from the post-write hit ratio.
- **Propagation before ack** — In a clustered cache, whether the write, or an invalidation, reaches peer nodes before the write is acknowledged. Waiting keeps the cluster consistent and adds write latency.

### Signals to watch
<!--meta polarity=signal-->

- **Write latency p99** — The tail of the write path: the store round trip plus the cache update, so any store slowdown shows here.
- **Write error rate** — Writes where the store or cache update failed.
- **Post-write hit ratio** — How often written keys are actually read back; a low ratio means write-through is caching data nobody reads, wasting space.
- **Cache-store divergence** — The share of sampled keys whose cache and store values differ. It is near zero when every write uses the cache and writes to one key do not race. A higher share means a partial write, a bypass, two racing writers or a late miss fill.

### Failure modes under load
<!--meta polarity=failure-->

- **Partial write splits cache and store** — The store succeeds but the cache update fails. The cache then keeps the old value while the store holds the new one. Delete the key so the next read loads from the store, and log a delete that fails.
- **Write latency dominated by a slow store** — Every write waits on the store's full round trip. A slow or overloaded store makes all writes slow, with no throughput relief.
- **Cache pollution by write-once keys** — Keys written and never read still occupy cache space, evicting hotter entries and lowering the overall hit rate.
- **Out-of-band store change goes unseen** — A value changed directly in the store leaves the cache serving a stale copy until its TTL.

### Readiness checklist
<!--meta polarity=check-->

- Write ordering is store-first so an unpersisted value never lands in the cache
- When the cache update fails, the write path deletes the key, logs a failed delete and relies on the TTL
- Every entry carries a TTL backstop in case an out-of-band change bypasses the write path
- Write-once and cold keys are written around the cache rather than polluting it
- Write latency p99 is monitored, since it tracks the backing store's own write latency

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Caching](../../themes/caching.md) — Keep the cache and store in lockstep {#fluency-caching}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Read-Through](./read-through.md) — Read-through paired with write-through keeps sync
- [Replication](../distributed/coordination/replication.md) — Clustered form propagates each write to peer nodes before acking
- [Distributed Cache](./distributed-cache.md) — Runs in a shared cache tier across nodes

**Alternative to**

- [Write-Behind](./write-behind.md) — Write now, consistent vs. write later, faster
- [Cache-Aside](./cache-aside.md) — Write-through updates the entry on each write, so the next read hits. Cache-aside deletes the entry, so the next read misses. A crash or a race can leave either one stale

**Prevents**

- [Stale Cache](../../hazards/stale-cache.md) — Write the cache and store together; with concurrent writers, pair it with a versioned set and a TTL backstop

**Exposed to**

- [Dual-Write Inconsistency](../../hazards/dual-write-inconsistency.md) — Can fall into dual write inconsistency when the cache and store are written by two calls with no shared transaction

**Implemented by**

- [Databases](../../capabilities/databases.md) — Some caches write every update through to the database before returning.

<!-- relationships:end -->
