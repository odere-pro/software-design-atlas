---
title: Refresh-Ahead
description: Proactively refreshes hot entries before they expire
area: caching
owner: Oleksandr Derechei
tags: [caching, latency, read-optimization]
status: stable
aliases: [refresh-ahead cache, proactive cache refresh, refresh ahead, background cache refresh, early cache reload]
solves: [my latency graph has a sawtooth spike exactly on the expiry boundary every few minutes, one unlucky user every five minutes pays a two second query while everyone else gets an instant response, "the moment the homepage entry expires, a thousand requests hit the database at the same instant", I would rather hand back a slightly old value than make anyone wait for the reload, the source is fine with a steady trickle of queries but falls over when they all arrive together]
asks: [How do I reload popular cached items in the background so readers never hit an expired one?, Which caching technique renews a popular item shortly before its time runs out instead of after?, Can my site get a new copy of saved data before the old one gets too old?, Should a read at 80 percent of TTL trigger an asynchronous reload with jitter to prevent stampedes on hot keys?]
---

# Refresh-Ahead

Before a hot key's time to live (TTL) runs out, a background reload fetches its value from the source and swaps it in. While reloads succeed in time, no reader of a busy key waits.

## What it is
<!--meta block=description-->

Under a plain expiry time, the busiest keys expire under load, and every reader arriving during the reload misses together and queries the database. Refresh-ahead reloads a hot entry in the background shortly before it expires. Readers get the old value until the new one lands, so none waits while reloads finish in time.

## Explained
<!--meta block=explain-->

Refresh-ahead watches the remaining lifetime of an entry. Once it drops below a threshold, a background reload fetches the value from the source and swaps it in with a new lifetime. Without it, a busy key expires under load. The next reader then waits for the database, and every reader arriving meanwhile misses too (a stampede). Choose it over plain expiry (a TTL, a fixed lifetime per entry) when a few keys are read constantly and expiry itself hurts. It is an add-on to a [read-through](read-through.md) or [cache-aside](cache-aside.md) layer and uses the same load path. A read that finds the entry near expiry starts the reload, or a timer does. Skip it when traffic per key is thin, because each early reload then fetches data nobody reads.

- **Reloads burst together.** Keys loaded at the same moment expire together, so give each key a random reload point.
- **Needs a notion of hot keys.** Count reads and refresh only keys above a limit, or you reload data nobody asks for.
- **Failed reloads hide.** Readers see no error until the lifetime ends, then all miss on a broken source. Alert on reload failures.

**Example.** One key is read 500 times a second, has a 60 s lifetime and takes 200 ms to load. With plain expiry, 500 x 0.2 = 100 readers miss at the moment it expires and send 100 queries. With a reload once 20% of the lifetime remains (at 48 s), the first read after that starts 1 reload. Readers keep getting the old value for those 200 ms: 1 query, no waiting. The cost shows when 2,000 keys were loaded in the same second, as after a deploy. They all cross the line together. A random point between 10% and 20% remaining spreads the 2,000 reloads over 6 s, about 330 a second.

## How it works
<!--meta block=structure-->

```mermaid caption="Why does a hot key never make a reader wait? Step 2 answers from the value that is still there, before step 4 starts. If that reload fails, the old entry serves until its TTL runs out."
flowchart LR
    App["Reader"]
    subgraph Win["Refresh window — the last fifth of the TTL"]
        Entry[("Cache entry, TTL running down")]
        Ref["Background refresher"]
    end
    Src[("Source of record")]:::ext
    App -->|"1 get(key)"| Entry
    Entry -->|"2 old value, served immediately"| App
    Entry -->|"3 inside the window, so trigger"| Ref
    Ref -->|"4 reload(key), off the request path"| Src
    Src -->|"5 fresh value"| Ref
    Ref -->|"6 swap in, TTL reset"| Entry
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens on a read as a hot key nears expiry: return untouched, trigger a background reload, and what if that reload fails?"
sequenceDiagram
    autonumber
    participant App
    participant Cache
    participant Source
    App->>Cache: get(key)
    alt TTL above threshold
        Cache-->>App: cached value, untouched
    else TTL below threshold
        Cache-->>App: cached value, still fresh
        Cache->>Source: reload(key), in background
        alt reload succeeds
            Source-->>Cache: fresh value, entry swapped
        else reload fails
            Source--xCache: error, keep old entry until it expires
        end
    end
```

## Variations
<!--meta block=variations-->

- **Layered on [Read-Through](./read-through.md)** — The common form: reuse a read-through cache's load path, triggered by a background check instead of a miss.
- **Threshold-triggered refresh** — A read that finds less than a set share of the TTL left, say 10-20%, starts an async reload. The read does not wait for it.
- **Probabilistic early expiration (XFetch)** — Each read reloads early with a probability that rises as expiry nears and with the load time. Reloads spread out without a tuned threshold (Vattani and colleagues, Very Large Data Bases 2015). Prefer it when load times vary widely.
- **Scheduled background refresh** — A per-key or per-shard timer reloads on a fixed cadence, so a quiet key stays fresh. It needs an idle cutoff, or cold keys reload forever.
- **Hot-key gating** — Refresh only keys whose read count crosses a threshold; use it when most keys are cold.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Busy keys stay warm under load** — reloads run off the request path. Readers never wait on a slow source, as long as each reload succeeds before the old value expires.
- **Prevents the [hot-key](../../hazards/hot-key.md) stampede** — provided the key is read inside the refresh window and reloads succeed; cold-start misses still stampede.
- **Falls back to a plain TTL for free** — a key that cools off just expires.

### Cons
<!--meta polarity=con-->

- **Proactive reloads do real work, sometimes wasted** — a key refreshed once and never read again costs a load for nothing.
- **Needs bookkeeping a plain cache lacks:** which keys are hot, and how much TTL each has left.
- **A reload that keeps failing** shows readers no error until the TTL ends. Every read then waits on the broken source and gets its error.
- **Threshold and hotness cutoffs are tuning knobs**, not defaults that suit every workload.
- **Single-flight is per process** — it allows one reload at a time for a key. With a shared cache, N app instances can still reload it N times, unless one refresher or lock guards it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A known set of keys** is read constantly enough that an expiry-triggered miss would be visible latency or a stampede risk.
- **The source absorbs a steady** trickle of proactive reloads more easily than a burst of simultaneous misses at expiry.
- **You can identify "hot" cheaply** enough to gate refreshes to the keys worth it.

### Avoid when
<!--meta polarity=avoid-->

- **Traffic per key is sparse or unpredictable** — most reloads fetch data no one is about to read; plain [Read-Through](./read-through.md) is enough.
- **Data changes rarely** and the existing TTL is already generous relative to load on the source.
- **Readers must never see an outdated value** — like a plain TTL, refresh-ahead can serve a value up to one TTL old.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Reload one hot key at 20% lifetime left** — Start one background reload on the first read after 48 s of a 60 s lifetime. Keep serving the old value until it lands: 1 query, where plain expiry lets 100 readers miss together. Drop a reply that a newer value or a delete of the entry overtook. A delete during a cold load goes unnoticed, so delete again once the longest load has ended. Count failed reloads and alert on them.

  ```typescript
  async function fill(key: string, seen?: Entry): Promise<Value> {
    const ttl = 60_000, expiresAt = Date.now() + ttl, value = await load(key);
    const now = cache.get(key); // a newer value wins, or a delete of `seen`
    if (now === seen || (now && now.expiresAt < expiresAt)) cache.set(key, { value, expiresAt, ttl, refreshAt: 0.2 });
    return value;
  }
  async function get(key: string): Promise<Value> {
    const e = cache.get(key), left = e ? e.expiresAt - Date.now() : 0;
    if (!e || left <= 0) return fill(key, e); // cold or expired: a plain miss
    if (left < e.ttl * e.refreshAt && !e.reloading) {
      e.reloading = true;
      fill(key, e).catch(onReloadFailure).finally(() => { e.reloading = false; });
    }
    return e.value;
  }
  ```

- **Randomize the reload point after a deploy** — Keys loaded in the same second, as after a deploy, cross the reload line together. Give each key a random point between 10% and 20% of its lifetime remaining. The reloads then spread out.

- **Refresh only keys above a read count** — Count reads per key and reload early only the keys above a limit. Set the limit from expected misses at expiry: reads per second times load time. At 500 reads a second and 200 ms that is 100 misses; below 1, expiry sends one query, not a burst. Treat it as a tuning start. A cooled key expires on its plain TTL.

- **Hold a hot key to one reload across instances** — N app instances with a shared cache can reload the same hot key N times. Put one shared refresher or a lock in front of the reload. If each process has its own cache, each copy needs its own reload.

### Bad
<!--meta polarity=bad-->

- **Reloading every entry on a timer** — A per-key timer with no read-count gate or idle cutoff reloads cold keys forever. Source load then grows with the size of the cache, not with traffic.
- **Swallowing reload failures** — The old value hides the failing source. When its TTL ends, every reader misses and gets the error. Alert on reload failures before that.
- **Using it where a stale read is not allowed** — Refresh-ahead and a plain TTL can both serve a value up to one TTL old. If a reader must never see an outdated value, read the source instead.
- **Counting on it to stop a cold-start stampede** — Refresh-ahead acts only on keys already cached and read inside the reload window. After a restart or flush, every hot key misses at once and still stampedes. Guard that gap with [request-coalescing](../distributed/resilience/request-coalescing.md).

## Use cases
<!--meta block=usecases-->

- **A leaderboard read constantly** — Republish the ranking on a cadence, as [top-k](../../designs/top-k.md) does, so readers never hit a cold leaderboard.
- **A small, known set of hot keys** — When a few keys take most reads, an expiry miss slows users and risks a [cache stampede](../../hazards/cache-stampede.md). Reload those keys early.
- **A slow source that handles a trickle better than a burst** — When a load takes hundreds of milliseconds, misses at expiry queue up. One early reload per key replaces that burst.
- **An existing read-through or cache-aside layer** — Reuse the load path of a [read-through](read-through.md) or [cache-aside](cache-aside.md) cache. Trigger it from a near-expiry read instead of a miss. You add a threshold check, not a second loader. Drop a reload that a newer write or a delete overtook.
- **A hot entry whose stale window must stay bounded** — A reload renews a busy key before its TTL ends. If reloads fail, the TTL still limits how long readers see [stale cache](../../hazards/stale-cache.md) data.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal refresh-ahead cache"
interface Entry<V> { value: V; expiresAt: number; reloadBelowMs: number; reloading?: boolean; }

class RefreshAheadCache<K, V> {
  private store = new Map<K, Entry<V>>();
  constructor(
    private readonly load: (key: K) => Promise<V>,
    private readonly ttlMs = 60_000,
    private readonly refreshBelow = 0.2, // reload once at most 20% of TTL remains
  ) {}
  async get(key: K): Promise<V> {
    const entry = this.store.get(key);
    if (!entry || entry.expiresAt <= Date.now()) return this.populate(key, entry); // cold or expired: block, never serve past TTL
    if (entry.expiresAt - Date.now() < entry.reloadBelowMs) this.refresh(key, entry); // fire-and-forget
    return entry.value;
  }
  private async populate(key: K, seen?: Entry<V>): Promise<V> {
    const expiresAt = Date.now() + this.ttlMs;    // dated from the start of the load
    const value = await this.load(key);
    const now = this.store.get(key);
    if (now !== seen && !(now && now.expiresAt < expiresAt)) return value; // a newer load won, or `seen` was deleted
    const reloadBelowMs = this.ttlMs * this.refreshBelow * (0.5 + Math.random() / 2); // jitter: reload at 10-20% remaining
    this.store.set(key, { value, expiresAt, reloadBelowMs });
    return value;
  }
  private refresh(key: K, entry: Entry<V>): void {
    if (entry.reloading) return;                  // single-flight per entry, so a hung reload never blocks the next entry
    entry.reloading = true;
    this.populate(key, entry).catch(err => console.error("refresh failed", key, err)).finally(() => { entry.reloading = false; });
  }
}
```

## In the wild
<!--meta block=wild-->

- **Caffeine** — current (Java); `refreshAfterWrite` reloads asynchronously on the first read past the refresh duration while the old value keeps serving. {#wild-caffeine-refresh}
- **Oracle Coherence** — current; `refresh-ahead-factor` reloads an accessed entry from its CacheStore before expiry. {#wild-coherence-refresh-ahead}
- **FusionCache** — current (C#); `EagerRefreshThreshold` starts a background reload on the first read past a fraction of the entry duration. {#wild-fusioncache-eager-refresh}
- **cache-manager** — current (Node.js); `refreshThreshold` on `wrap()` reloads in the background once remaining TTL drops below it. {#wild-cache-manager-refresh-threshold}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Refresh threshold** — The remaining-TTL fraction (or lead time) at which a read triggers a background reload. Coherence's refresh-ahead-factor sets a fraction. Caffeine's refreshAfterWrite sets an age: 48 s to reload in the last 12 s of 60 s.
- **Base TTL / expiry** — The full lifetime that refresh-ahead only preempts. A key that stops being read still expires when it ends.
- **Hot-key gate** — The access-frequency cutoff that decides which keys get a proactive reload; refreshing every key wastes load.
- **Refresh single-flight** — Whether a key already refreshing suppresses a second trigger, so reloads for one key do not overlap. Without a load timeout, tie the mark to the entry, or one hung reload ends early reloads for that key.

### Signals to watch
<!--meta polarity=signal-->

- **Proactive refresh rate** — Background reloads per second; near the read rate, the hot-key gate is too loose and wastes load.
- **Refresh failure rate** — Background reloads that error; readers notice only when the TTL ends.
- **Served-value age** — How old the served value is; an age that keeps rising past the threshold means reloads fail or lag.
- **Residual miss rate on hot keys** — Misses on keys meant to be hot. Rule out failed or slow reloads and cold starts before you widen the threshold.

### Failure modes under load
<!--meta polarity=failure-->

- **Misses after repeated refresh failure** — Once the TTL ends, every reader misses on the broken source.
- **Wasted reloads on cooling keys** — A loose hot-key gate multiplies the wasted loads across the keyspace.
- **Refresh storm on the source** — Hot keys written at the same instant cross the threshold together. Their reloads can then reach the source as one burst.
- **Overlapping reloads for one key** — Without single-flight, each read inside the window can start another reload.

### Readiness checklist
<!--meta polarity=check-->

- Refreshes are gated to hot keys, not applied to every key
- A refresh already in flight for a key suppresses duplicate reloads (single-flight)
- Refresh failures raise an alert before the TTL ends and readers miss
- The base TTL still expires cooled-off keys so bookkeeping stays bounded
- Refresh triggers are jittered so hot keys do not reload in the same instant

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Caching](../../themes/caching.md) — Reload hot keys before they expire {#fluency-caching}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Read-Through](./read-through.md) — Refresh hot keys before they expire
- [Cache-Aside](./cache-aside.md) — Cache-aside reloads on a miss, and refresh-ahead reloads hot keys before they expire so readers skip the miss
- [Request Coalescing](../distributed/resilience/request-coalescing.md) — Coalescing guards the cold miss after a restart or flush; refresh-ahead keeps warm hot keys from expiring

**Prevents**

- [Cache Stampede](../../hazards/cache-stampede.md) — Reload the hot key before its time to live (TTL) expires, so readers do not miss while reloads succeed
- [Stale Cache](../../hazards/stale-cache.md) — Renews a busy entry before its TTL ends; the TTL still bounds the stale window

**Demonstrated by**

- [Top-K](../../designs/top-k.md) — the leaderboard stays permanently warm: lists are republished every 10 s and never expire, avoiding cold-miss stampedes

<!-- relationships:end -->
