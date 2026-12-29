---
title: No Caching
description: The same unchanged data is fetched from scratch on every request
area: hazards
owner: Oleksandr Derechei
tags: [performance, latency, throughput]
status: stable
aliases: [cacheless read path, no cache, uncached reads, missing cache layer, repeated identical reads]
solves: [the same query runs a quarter of a million times an hour, the database is busy answering a question that has not changed all day, load on the store grows with visitors instead of with edits, we are billed per call to a service that returns the same answer every time, throughput plateaus at the database while the app servers idle]
asks: [How do I spot reads that keep recomputing an identical result and should be kept in memory instead?, What is the performance antipattern where an app never remembers an answer it has already looked up?, Why does my site ask for the same thing again and again when nothing is different?, Profiling shows one parameterless SELECT eating most Postgres capacity although its rows change ten times daily; what is wrong?]
---

# No Caching

Every request pays the full price of an answer that has not changed since the last request asked for it. The same row is read, the same remote call made and the same result computed, thousands of times over. Nothing is wrong with any single request.

## What it is
<!--meta block=description-->

No caching is a system that fetches or computes the same unchanged answer again for every request. Each call is correct, and each repeats work already done. You recognise it when one query with the same parameters runs far more often than its data changes. Load on the source then follows your request rate. A busy query whose parameters rarely repeat is ordinary load, not this hazard.

## Explained
<!--meta block=explain-->

When nothing keeps an answer, each reader makes the database or remote service produce it again. Choose a cache for answers that are read far more often than they change, and whose readers accept a short lag. The usual start is [cache-aside](../patterns/caching/cache-aside.md). Look in the cache, and on a miss fetch from the source and store the value for the next reader. A cache that is down must not fail every read. Fall back to the source, but cap how many reads go through, because the full load can take the source down too.

- **Staleness.** The copy can lag the source. Set the expiry from the lag readers accept, and delete the entry on change to shorten it.
- **Expiry stampede.** When a popular entry expires, every reader that misses goes to the source at once.

**Example.** A shipping-rates query takes 5 ms and runs on every page view, 800 times a second. The database allows 1,000 queries a second, so this one query uses 80% of it. The answer changes about 10 times a day, and its owner accepts a lag of 60 s. You keep a 60 s copy in each of 20 app servers, so 20 queries a minute replace 48,000. The cost is that a rate change can take up to 60 s to show.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does load on the source grow with the number of readers? The app keeps no copy of the answer, so the next reader pays for it again."
flowchart TB
    A["A reader asks"] -->|"no stored copy"| B["App queries the source"]
    B -->|"full cost each time"| C["Source returns the same answer"]
    C -->|"answer not kept"| D["App replies and drops it"]
    D -->|"next reader, same question"| A
```

- **Not caching is simpler, and works at first.** A direct read is one line and adequate at the load the system had when it was written. A cache adds a second copy and a question about how long it can lag. That work has no visible benefit until the load grows.
- **The fear of old data decides.** It is easy to picture a user who sees an outdated value. The cost of not caching is harder to see, because it appears later as a bill or as a source at its limit.
- **The data moved, but the code stayed the same.** The code was written when the data was local and a read was cheap. The store then moved across a network or behind a quota, and the code still reads it every time.
- **The available caching layer goes unnoticed.** Teams think of a cache as a server they must run. So they never consider the ones that need no server. Examples are the process's own memory and an edge tier already in the path. Another is HTTP response headers that let a client reuse a copy or ask whether it changed (freshness headers and validators).
- **Nobody knows the read-to-write ratio.** Nothing measures which answers are requested repeatedly and how rarely they change. Without that number, nobody can show that a cache is worth its cost.

## What it costs
<!--meta block=cost-->

- **Every reader waits for the source.** Each request includes the full round trip, so no read is faster than the source, even when the answer is the same every time.
- **The source scales with traffic instead of with change.** Growth in readers turns directly into growth in the store or dependency, which is usually the hardest resource to add.
- **Repeated reads slow the writes too.** Repeated identical reads hold connections and CPU time that writes to the same store need. A query that scans more data than fits in memory also takes disk I/O. Near the store's limit, writes slow down because of reads they have nothing to do with.
- **Metered and quota-bound dependencies cost more.** A service that charges per call bills you for each repeat. A service with a quota starts to reject calls, which looks as if it is failing.
- **More app servers do not help.** Throughput stops growing at the source's limit while the app servers still have spare capacity. Adding app servers then brings little until the source gets less work.

## Getting out
<!--meta block=mitigation-->

Start with a measurement, not with a cache product. In the source's statistics, find the query or call that takes the largest share. Then count its calls by parameters in the application, because database statistics often merge different parameters. Check that the same answers repeat far more often than they change, and that their readers accept a short lag. If the source has spare capacity at your expected peak, the latency is acceptable and no call is billed, keep the direct read.

Then choose who fills the copy. The usual first move is **[Cache-Aside](../patterns/caching/cache-aside.md)**: the application checks the cache and loads on a miss, and the store stays the source of truth. When you do not want each caller to handle the miss, **[Read-Through](../patterns/caching/read-through.md)** moves the load behind the cache's interface. The cost is a cache component that must know how to load. When the cost is computing the answer, a **[Materialized View](../patterns/distributed/coordination/materialized-view.md)** stores the finished result. It refreshes on a schedule or on change, so reads stop repeating the work.

Next, decide where the copy lives. A copy in the process is the fastest hit on the server, but each instance holds its own, and the copies can disagree. A shared cache tier costs a network hop and gives all instances the same copy. A **[content delivery network (CDN)](../patterns/distributed/routing/cdn.md)** answers from its edge before the request reaches you, which saves most when many readers ask for the same answer. You can purge an edge copy after a change. A **[Client-Side Cache](../patterns/caching/client-side-cache.md)** saves only repeat requests from the same device, and you cannot recall that copy before it expires. HTTP response headers control both: `Cache-Control` sets how long a copy lives, and `ETag` lets its holder ask whether it changed. If an answer belongs to one user, put the user in the key of every cache on your servers. Do not store that answer at the edge.

A second copy can be wrong, which is [Stale Cache](./stale-cache.md). Ask the data owner for the longest lag they accept, and make that the ceiling for the expiry. A key that is written often can get a shorter expiry, but no key gets one above the ceiling. If one copy fills from another, their expiries add up, and the sum must stay under the ceiling. To show a change sooner, delete the entry when the source changes, and keep the expiry for a delete that fails. The delete must reach every copy: the shared cache, each app instance and the edge.

A popular entry that expires under load sends every reader to the source at once. That is a [Cache Stampede](./cache-stampede.md). [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) turns the concurrent misses into one load per app instance, or one in all with a lock in the shared cache. [Refresh-Ahead](../patterns/caching/refresh-ahead.md) reloads a busy entry before it expires.

When the cache cannot be reached, read from the source, but limit how many reads go through and reject the rest at once. Without a limit, the source gets the full load that the cache was absorbing, and it can fail too. Set the limit from the source's spare capacity: its capacity minus the load it carries while the cache works. A [Bulkhead](../patterns/distributed/resilience/bulkhead.md) enforces it, but it counts loads in progress, so multiply spare queries a second by the seconds one query takes. For example, 400 spare queries a second at 50 ms each are 20 loads at a time. Divide that total between the app instances.

Measure before and after the change. Track the hit rate and the ratio of reads to writes per key. They show whether an entry is worth its place, and whether a shorter expiry still gives enough hits. The ceiling stays the data owner's number. Then load-test the tier in front of the store, because it now handles more requests and can become the next limit.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Keep a short copy of a hot read in each server** — A shipping-rates query runs 800 times a second. Its answer changes about 10 times a day. The data owner accepts a lag of 60 s. Hold a 60 s [in-process copy](../patterns/caching/in-process-cache.md) in each of 20 app servers, and 20 queries a minute replace 48,000. Expect a hit rate above 99.9%. A far lower value points to a key that is too specific or to entries that are removed early.
- **Fill on a miss and cap the fall-through** — Use [cache-aside](../patterns/caching/cache-aside.md). On a miss, fetch from the source and store the value. When the cache is down, fall back to the source so reads within the cap keep working. Set the cap from the source's spare capacity: its capacity minus the load it carries while the cache works. Without a cap, the source gets the full load the cache was absorbing.
- **Invalidate on change, keep expiry as the backstop** — Delete every copy you can reach when the source changes. Readers then see a new value sooner. Keep an expiry set from the lag that readers accept. If a delete fails, the old value stays for one expiry window at most, not forever. The cost: the write path now has to know the cache exists.
- **Let one caller reload a popular entry** — A shared entry is read 800 times a second, and its query takes 2 s. When it expires, about 1,600 reads miss before the new value arrives. Take a lock per key in the shared cache, so one caller reloads while the rest wait for its value. Give the lock an expiry longer than the query, and give the wait a time limit. Or refresh the entry before it expires.

### Bad
<!--meta polarity=bad-->

- **Every page view hits the database** — A 5 ms shipping-rates query runs 800 times a second, against a database that allows 1,000. This one query uses 80% of the capacity for an answer that changes about 10 times a day. Each new visitor adds database load, and the database is the resource that is hardest to add.
- **Judging the read path at light traffic** — A direct read returns the current value, so it passes every test at low traffic. The repeated work usually shows only under concurrency or when a metered bill arrives. By then the dependency is near its limit in production, and you add the cache under pressure instead of by design.
- **A cache that takes the read path down with it** — Every read goes through the cache with no fallback. A cache outage then fails every read, even though the source is healthy. Fall back to the source on a cache failure, with a cap on the traffic that falls through.
- **Caching an answer readers need current** — A cache serves a copy that can lag the source. With expiry as the only refresh, readers can act on the old value for up to one expiry window. Invalidating on change narrows that window but does not close it, because a delete can fail. Cache only answers whose readers accept a short lag.

## Use cases
<!--meta block=usecases-->

- **Dependency traffic tracks your request rate** — Calls to a database or remote service rise and fall with your traffic. The data behind them rarely changes. That gap is repeated work. Put a [cache-aside](../patterns/caching/cache-aside.md) copy in front of the hottest reads, because each hit is a call the source no longer serves.
- **One query dominates the database statistics** — One query with the same parameters takes most of the database time. Writes to its tables are rare. Cache that one answer first: it frees nearly the share that query takes, close to 80% of the database's limit in the shipping-rates case.
- **A metered service bill grows with traffic** — You pay per call to a remote service and fetch the same unchanged answer for every request. A copy with an expiry turns that per-request cost into about one call per copy per expiry window, however many readers ask.
- **Many readers ask for the same public content** — A popular page or file goes to every visitor from the origin. Serve it from a [CDN](../patterns/distributed/routing/cdn.md) edge, so origin load tracks edge refreshes rather than visitors.
- **The answer can live on the device that asked** — A client asks again for data it already holds and that has not changed. Keep it in a [client-side cache](../patterns/caching/client-side-cache.md). While the copy is fresh, the device sends no request.
- **A fleet of servers must agree on one value** — Separate in-process copies on each server can disagree for an expiry window. When readers on different servers must see the same answer, use a [distributed cache](../patterns/caching/distributed-cache.md). You pay a network hop on every read, and the shared copy can still lag the source.

## In production
<!--meta block=wild-->

- **[Microsoft, No-Caching antipattern](https://learn.microsoft.com/en-us/azure/architecture/antipatterns/no-caching/)** — updated 2026; names the hazard and shows a sample application that ran one query over 250,000 times {#wild-azure-no-caching}
- **[Scaling Memcache at Facebook](https://www.usenix.org/conference/nsdi13/technical-sessions/presentation/nishtala)** — 2013; web servers read the cache first and query MySQL only on a miss, then fill the cache {#wild-memcache-fb-2013}
- **[HTTP Caching, Request for Comments (RFC) 9111](https://www.rfc-editor.org/info/rfc9111)** — 2022; the standard for the headers that let a client or edge reuse a response {#wild-rfc-9111}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Stale Cache](./stale-cache.md) — The cache that fixes this can serve old data
- [Cache Stampede](./cache-stampede.md) — The cache that fixes this can stampede on expiry

**Mitigated by**

- [Cache-Aside](../patterns/caching/cache-aside.md) — Check the cache first and fill it on a miss, leaving the source of truth exactly where it was
- [Read-Through](../patterns/caching/read-through.md) — Put the load behind the cache, so a repeated read is served there and no caller has to handle a miss
- [Client-Side Cache](../patterns/caching/client-side-cache.md) — Answers a repeat read on the device that asked, so no request is sent while the copy is fresh
- [CDN](../patterns/distributed/routing/cdn.md) — Serves repeated reads from the edge, so origin load follows edge refreshes instead of readers
- [Distributed Cache](../patterns/caching/distributed-cache.md) — A shared tier trades a network hop for one answer the whole fleet agrees on
- [In-Process Cache](../patterns/caching/in-process-cache.md) — Keeps the answer in the app's own memory, with a separate copy in every instance
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — Precompute the answer so reads stop recomputing it

<!-- relationships:end -->
