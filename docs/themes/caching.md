---
title: Caching
description: "Where to place a cache, how reads and writes flow, and what to evict"
area: themes-data
owner: Oleksandr Derechei
tags: [caching, latency, read-optimization]
status: stable
aliases: [cache design, caching strategies, cache placement, cache invalidation and eviction]
asks: ["How do I decide between keeping copies in process memory, Redis, or at the CDN, and when they expire?", "Is there an overview comparing cache-aside, write-through and write-behind, together with LRU and LFU?", "Where should I keep a quick copy of my data, and when should I throw that copy away?", "Which mix of TTL, write policy and cache tier suits a read-heavy service that tolerates a minute of staleness?"]
favourite: true
---

# Caching

Caching trades a little storage and some staleness for faster reads of data that is asked for again. Three questions shape it: where the cache sits, how reads and writes move through it, and what it evicts.

## The question
<!--meta block=description-->

A cache is a faster copy of data, kept as a bet that the same data will be asked for again soon. A memory read takes about 100 ns, a database read by key a few milliseconds, and a round trip between continents about 150 ms. But every copy can go stale or vanish. So "add a cache" is three decisions: where the copy lives, how reads and writes flow through it, and what is evicted when memory fills.

## Explained
<!--meta block=explain-->

A cache keeps a copy of data somewhere faster than where it normally lives, so repeated reads skip the slow trip. Without one, every read reaches the source, and the source can fall over when traffic grows. Each copy can also go stale, so you decide three things. Where it lives: on the [user's device](../patterns/caching/client-side-cache.md), with no network trip but the least control, or at the [network edge](../patterns/distributed/routing/cdn.md) near the user. It can also live [in your process](../patterns/caching/in-process-cache.md), where each instance has its own entries. A [shared store](../patterns/caching/distributed-cache.md) such as Redis is one network hop away, with one view for all. How data flows: the safe default is [cache-aside](../patterns/caching/cache-aside.md). You fill the cache after a miss and, on a write, update the store and then delete the entry. Use [write-through](../patterns/caching/write-through.md) when a read right after a write should find the new value in the cache: you write store and cache together. What leaves when memory is full: the entry unused longest or the least often read. Separately, an expiry time caps how long any entry lives.

- **Staleness.** A copy can lag its source ([stale cache](../hazards/stale-cache.md)), so keep its expiry, summed over every cache it passes through, within the lag you accept.
- **Stampedes.** When a popular entry expires, a crowd hits the source, so let one request refill while others wait ([request coalescing](../patterns/distributed/resilience/request-coalescing.md)), or [refresh it ahead](../patterns/caching/refresh-ahead.md).
- **Extra hop.** A shared store adds a hop per read; hot entries kept in process skip it but can diverge between instances.

**Example.** A product page gets 1,000 reads a second, and building its data from the database takes 50 ms. A shared cache with a 90% hit rate sends only 100 reads a second to the database, a tenfold cut. Writes do not delete entries, which expire after 60 s, so a price change can show about a minute late. One hot product takes 300 reads a second. When its entry expires, about 15 requests (300 × 0.05 s) reach the database. If one request refills for all instances while the others wait, it is 1. The 100 misses a second add up to 6,000 entries in 60 s. Memory holds 5,000, so the cache also drops the least recently used.

## The trade-space
<!--meta block=tradespace-->

**Where to place it** is a spectrum from nearest the user to nearest the origin store. A client-side cache is fastest for the user, since a hit needs no network, but you control its freshness least. A content delivery network (CDN) edge cache answers a hit in a few tens of milliseconds instead of a round trip between continents. An in-process cache needs no hop from your server. But each instance holds its own copy, so entries diverge and memory is duplicated. An external shared cache runs as its own service, so every application instance sees the same entries, at the cost of one network hop. Examples are Redis, Memcached and Valkey, an open-source fork of Redis from 2024. The [Instagram](../designs/instagram.md) case study serves media from the edge, and [Bitly](../designs/bitly.md) answers popular links from the edge, with a shared Valkey cache behind it.

**How a cache handles reads and writes** is the second axis. On reads, the cache can be filled lazily, only after a miss, or eagerly refreshed before entries expire. On writes there are three choices. Update the store and delete the entry (cache-aside), update both at once (write-through), or update the cache first and the store later (write-behind). Eager refresh avoids slow misses but reloads entries nobody may read again. Deleting the entry makes the next read a miss. Write-through costs write latency and needs every writer to use the cache. Two racing writers can still leave an old value there, so a step that must have the current value reads the store. Write-behind makes writes faster but can lose acknowledged writes if the cache dies before the flush.

**What a cache evicts** is the third axis. Least Recently Used (LRU) drops the entry unused longest. It is a good first choice, since recent use often predicts the next. On Redis and Valkey, set both a memory limit and this policy. By default they have no limit on 64-bit systems, and at a limit they refuse new entries. Least Frequently Used (LFU) drops the entry read least often. It fits when the same keys stay popular and a scan of cold keys would push them out of an LRU cache. First-In-First-Out (FIFO) drops the oldest entry, even a hot one. Time-To-Live (TTL) expires each entry after a set time. That bounds staleness but not memory, so pair a TTL with LRU or LFU.

**To keep cached copies fresh,** a TTL alone is simple but leaves an entry stale for up to the TTL. When one cache fills from another, their TTLs add up. Deleting the entry on every write is fresher but needs every writer to do it. A delete on a change event from the store is also fresher and asks nothing of the writers. Either delete reaches the shared cache. In-process copies need it sent to every instance, or a short TTL. Edge copies need a purge, and only expiry bounds a copy on a device. A lost delete, or a slow reader that stores the old value after the delete, leaves the entry stale until its TTL runs out.

```mermaid caption="Where can a cache sit, from nearest the user to nearest the origin? Each miss goes to the next tier and ends at the store."
flowchart LR
    Req["Incoming request"] -->|"check on device first"| CC["Client-side cache"]
    CC -->|"miss, go to nearest edge"| CDN["CDN / edge cache"]
    CDN -->|"miss, reach app server memory"| IP["In-process cache — no hop"]
    IP -->|"miss, one network hop"| Shared["Shared cache — Redis / Memcached"]
    Shared -->|"miss, authoritative read"| Store[("Origin store")]
```

## Patterns that implement the choice
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Distributed Cache](../patterns/caching/distributed-cache.md) {#tour-distributed-cache}

A caching service in its own tier, such as Redis or Memcached, that every application instance reaches over the network. They all share one view of the cached data. The entries survive an application restart, but a cache node that restarts with no replica and no copy on disk comes back empty.

**Runs as:** Redis, Amazon ElastiCache, Valkey, Memorystore, Memcached.

### [In-Process Cache](../patterns/caching/in-process-cache.md) {#tour-in-process-cache}

Keeps the hottest, smallest data in the application process's own memory, so a hit needs no network hop from the server. It is the fastest server-side cache, but each instance holds its own copy. It can also be a first level (L1) in front of a shared tier.

**Runs as:** Caffeine, Microsoft HybridCache, Ehcache.

### [Client-Side Cache](../patterns/caching/client-side-cache.md) {#tour-client-side-cache}

Stores data on the user's own device, for example in the browser's HTTP cache. A repeated read makes no network request while the copy is fresh. It is the fastest cache for the user, with the least control over freshness. To work offline, a web app also needs a service worker.

**Runs as:** Browser HTTP cache, Workbox, TanStack Query, Firestore offline persistence.

### [Cache-Aside](../patterns/caching/cache-aside.md) {#tour-cache-aside}

The application checks the cache first, and on a miss reads the source and fills the cache itself. It's the default read strategy because an empty cache does not break correctness. Reads fall back to the source, if it can carry the load. A write updates the source and deletes the entry. A TTL bounds the staleness when a delete is missed, or when a slow reader stores the old value after the delete.

**Runs as:** Memcached, Amazon ElastiCache, Redis and Valkey, Memorystore, Facebook memcache.

### [Read-Through](../patterns/caching/read-through.md) {#tour-read-through}

Moves the miss handling into the caching layer: callers ask the cache, and the cache asks the backing store on a miss. Call sites stop repeating the same logic. The single load path is also where [request coalescing](../patterns/distributed/resilience/request-coalescing.md) can turn simultaneous misses into one load, or one per instance for an in-process cache.

**Runs as:** Caffeine (LoadingCache), Amazon DynamoDB Accelerator (DAX), Ehcache CacheLoaderWriter.

### [Write-Through](../patterns/caching/write-through.md) {#tour-write-through}

Every write updates the backing store and the cache together, synchronously. A read that follows then finds the new value, provided every writer goes through the cache. A racing write or a lagging cache replica can still leave an older one. The price is write latency and a cache that fills with entries nobody reads back.

**Runs as:** Amazon DynamoDB Accelerator (DAX), Hazelcast MapStore, Ehcache CacheLoaderWriter, Apache Ignite CacheStore.

### [Write-Behind](../patterns/caching/write-behind.md) {#tour-write-behind}

Acknowledges a write the moment it lands in the cache and flushes it to the store asynchronously, usually in batches. The caller does not wait for the store. A crash before the flush loses data, unless the queue of unsaved writes is itself on disk or replicated.

**Runs as:** Hazelcast MapStore, Apache Ignite CacheStore, Linux page cache.

### [Refresh-Ahead](../patterns/caching/refresh-ahead.md) {#tour-refresh-ahead}

Reloads a [hot key](../hazards/hot-key.md) in the background just before its time to live (TTL) runs out. Readers keep getting the old value until the new one lands, so a popular key does not expire into a stampede. That holds only while each reload finishes before the expiry.

**Runs as:** Caffeine, Oracle Coherence, FusionCache, cache-manager.

### [CDN](../patterns/distributed/routing/cdn.md) {#tour-cdn}

Keeps copies of static and semi-static content on edge nodes near the requester. A hit takes tens of milliseconds instead of a trip across a continent to the origin. By default the edge fills on the first request. Content made for one user gains little.

**Runs as:** Akamai, Amazon CloudFront, Cloudflare, Azure Front Door, Fastly.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Approach | Reach for |
| --- | --- | --- |
| A shared cache across many app instances | Put it in its own tier | [Distributed Cache](../patterns/caching/distributed-cache.md) |
| Reads of small, hot data that cannot spare a network hop | Keep it in the process | [In-Process Cache](../patterns/caching/in-process-cache.md) |
| Zero network calls, offline support | Cache on the device | [Client-Side Cache](../patterns/caching/client-side-cache.md) |
| Read-heavy traffic hitting a slow source | Fill on a miss, in your code or in the cache itself | [Cache-Aside](../patterns/caching/cache-aside.md), [Read-Through](../patterns/caching/read-through.md) |
| Reads right after a write that should find the new value in a shared cache | Write both, synchronously | [Write-Through](../patterns/caching/write-through.md) |
| Writes that can't wait for the store, where losing the latest ones is acceptable | Buffer, flush async | [Write-Behind](../patterns/caching/write-behind.md) |
| A hot key whose expiry sends many requests to the source at once | Refresh before expiry | [Refresh-Ahead](../patterns/caching/refresh-ahead.md) |
| Static assets served to a global audience | Cache at the edge | [CDN](../patterns/distributed/routing/cdn.md) |
| A general-purpose eviction default | Drop what's gone unused longest (LRU) | [Distributed Cache](../patterns/caching/distributed-cache.md), [In-Process Cache](../patterns/caching/in-process-cache.md) |
| Keys that stay popular, and scans that would push them out | Keep the frequently-read (LFU) | [Distributed Cache](../patterns/caching/distributed-cache.md), [In-Process Cache](../patterns/caching/in-process-cache.md) |
| A limit on how old a copy can get | Expire on a timer (TTL) | [Distributed Cache](../patterns/caching/distributed-cache.md), [In-Process Cache](../patterns/caching/in-process-cache.md), [CDN](../patterns/distributed/routing/cdn.md) |

## Related areas
<!--meta block=siblings-->

- [Performance](./performance.md) — Caching is one part of performance; that theme also covers load balancing and reuse of memory.
- [Handling Spikes](./spike-handling.md) — A cache absorbs a surge of reads for the same data; go there for surges that it cannot absorb.
- [Consistency & Replication](./consistency-and-replication.md) — How a store keeps its own replicas in agreement; this theme covers copies outside the store.
- [Scaling Reads](./scaling-reads.md) — The steps for growing reads, in order, with caches last; start here once you have decided to cache.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Approximate Answers](./approximate-answers.md) — A Bloom filter can skip misses before the cache lookup
- [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) — One request refills an expired hot entry while the others wait
- [Stale Cache](../hazards/stale-cache.md) — The staleness window every cached copy opens; expiry bounds it

<!-- relationships:end -->
