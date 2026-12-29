---
title: Cache Stampede
description: A popular key expires and a herd of misses hits the source at once
area: hazards
owner: Oleksandr Derechei
tags: [caching, latency, throughput]
status: stable
aliases: [dogpile, single-flight, cache miss storm, cache avalanche, dogpile effect, thundering herd on cache]
solves: [one popular entry expires and hundreds of identical queries hit the database at once, traffic is flat but the database sees a burst of duplicate reads on a regular clock, many requests rebuild the same expensive value in parallel, database load spikes every few minutes matching our expiry time]
asks: [How do I make only one request recompute a hot cached value while the others wait or get stale data?, What is it called when a busy cached item times out and everyone rushes to the backend together?, Why does my site get slow for a moment each time a saved copy of a page gets too old?, "Our hottest key hits its TTL and the primary gets thousands of recomputes, so should we coalesce or serve stale?"]
favourite: true
---

# Cache Stampede

A hot cache entry expires or is deleted, and every concurrent request misses at once. One query becomes thousands against the database the cache was there to protect.

## What it is
<!--meta block=description-->

A cache stampede, or dogpile, happens when a heavily read cache entry disappears and every request for it misses at once. Each request goes to the source and rebuilds the same value. You see a source that is quiet behind a 99% hit rate, then spikes when a busy key expires. The defining trait is an entry that is missing just when many requests want it. With a [hot key](./hot-key.md), the entry is present and readers overload the cache node.

## Explained
<!--meta block=explain-->

A cache stampede is a crowd of requests that all query the database at once, because a popular cached value has expired or been deleted. The cache answered 99% of reads, so the database was sized for the other 1%. When the entry goes missing, each request for that key misses and starts the same query. It gets worse by itself: the slower the database gets, the longer the entry stays missing and the more requests arrive. Build the protection into the cache layer instead of relying on each caller, because one unprotected service can still send the whole crowd. Start with [request coalescing](../patterns/distributed/resilience/request-coalescing.md), where only the first miss in each app instance runs the query. A [distributed lock](../patterns/distributed/coordination/distributed-lock.md) makes that one query for the whole fleet. After an expiry, if readers accept data a few seconds old, serve the old value during the rebuild, so nobody waits. A delete removes the old value too.

- **Stale reads.** For a busy key, the old value gets up to one rebuild time older. Failed rebuilds add more, so cap the extra time.
- **Waiting readers.** Every other reader waits for the one rebuild, so cap that wait.
- **Lock risk.** A crashed rebuilder can block the key forever, so give the lock a lease longer than the slowest expected rebuild.

**Example.** A product page key is read 2,000 times a second and rebuilt by a 3 s query. The database handles about 50 such queries a second, so 150 in 3 s. When the 60 s expiry comes, every read in the next 3 s misses and starts a query. That is 2,000 times 3, or 6,000 identical queries: 40 times capacity. The overload slows the first rebuild, so still more follow. With one rebuilder for the whole fleet, 1 query runs and the other readers wait up to 3 s. With the old value served as well, they get an answer at once. A price change can then show up to 3 s later than the expiry alone allows.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does the crowd grow? Every request in the gap between expiry and refill misses, and the overloaded source slows the refill, which widens the gap."
flowchart TB
    A["Hot key cached with a fixed TTL"] -->|"TTL elapses, entry evicted"| B["Key is missing"]
    B -->|"gap before any refill"| C["N concurrent requests all miss"]
    C -->|"no coordination between callers"| D["Every miss queries the source"]
    D -->|"duplicates not suppressed"| E["One query becomes thousands at once"]
    E -->|"source overloaded"| F["Latency climbs for everyone"]
    F -->|"slower rebuild widens the gap"| C
```

- A fixed time to live on a popular key: the busier the key, the more requests arrive between the expiry and the refill.
- [Cache-aside](../patterns/caching/cache-aside.md) reads with no coordination: each caller that misses loads the value itself, so nothing stops the duplicates.
- Shared expiry: many keys cached together with the same time to live expire together.
- An expensive source: one rebuild is slow, so more requests miss while the first rebuild runs.
- An empty cache: after a flush, a restart or a deploy that clears in-process caches, every entry is missing at once.
- A delete on write: cache-aside deletes the key after an update. A key that is read and written often then goes missing without any expiry.

## What it costs
<!--meta block=cost-->

- **The source takes the key's full read rate.** Queries queue, connections run out and callers time out, with no rise in user traffic to warn you.
- **Nearly all of the work is wasted.** Thousands of requests compute the same value at the same time, and one computation was enough.
- **Unrelated traffic slows too.** A saturated source slows every query it serves, so one expiry can grow into a wider outage. If the saturated source keeps the cache from refilling, the overload outlives its trigger as a [metastable failure](./metastable-failure.md).
- **It comes back.** The stampede can repeat at every expiry for as long as the key stays busy.

## How to avoid it
<!--meta block=mitigation-->

Start with **[request coalescing](../patterns/distributed/resilience/request-coalescing.md)** (single-flight). When several requests miss the same key, the first rebuilds the value and the rest wait for its result. Cap that wait with a timeout, and then fail the request or serve an old value. If each waiter queries the source after the timeout, the crowd is back.

Inside one process, coalescing still leaves one query per app instance. When that is too many for the source, take a [distributed lock](../patterns/distributed/coordination/distributed-lock.md) per key, so one instance rebuilds for the whole fleet. Set its lease longer than the slowest rebuild you expect, because a second rebuild starts when the lease ends first. After you get the lock, read the cache again, because another instance may have filled it. The price: if the holder crashes, the key stays missing until the lease ends.

**Serve the old value** (stale-while-revalidate) when readers must not wait and accept data a few seconds old. They read the old value while one coalesced rebuild runs. Give each entry two limits: a soft one that starts the rebuild, and a longer hard one that removes the entry. The time between them must be longer than the slowest rebuild, or readers miss again. Many HTTP caches support this through the `stale-while-revalidate` directive of `Cache-Control`.

**[Refresh-ahead](../patterns/caching/refresh-ahead.md)** reloads a hot key in the background shortly before its time to live runs out. Readers then do not miss, as long as the reloads succeed. Let one instance reload each key, or every instance sends its own query. Probabilistic early expiration (XFetch) needs no lock: each read can reload early, with a chance that rises near expiry, so usually only a few do.

When many keys expire together, use **expiry jitter**: add a random time to each expiry. Make the range wide enough that the source can handle the rebuilds that fall in each second. Jitter does nothing for one hot key. For a key deleted on write, use coalescing, because the delete also removes the old value.

An empty cache needs a plan of its own. At a planned flush or deploy, load the hot keys before traffic reaches the empty cache. If the cache empties under live traffic, coalesce each key and limit how many rebuilds run at once. Refuse or delay the other misses until the hot keys are back. Refresh-ahead and old values cannot help there, because nothing is cached yet.

A cheaper rebuild query shortens the gap in every case. To detect a stampede, compare the source's query rate with the expiry times of your busiest keys. Many identical queries in flight at once point to this hazard.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Let one miss rebuild a hot key for the whole fleet** — Put [request coalescing](../patterns/distributed/resilience/request-coalescing.md) behind a shared lock. One expiry of a product key read 2,000 times a second then sends 1 query to the database instead of 6,000 or more. The cost: a waiting reader pays up to the full 3 s rebuild.
- **Serve the old value while the rebuild runs** — Keep the single rebuilder and give every other reader the old value. They get an answer at once instead of waiting 3 s. The cost: a price change can show up to 3 s later than the 60 s expiry alone allows.
- **Reload a hot key before it expires** — Let one instance rebuild a busy key shortly before its time to live runs out, through [refresh-ahead](../patterns/caching/refresh-ahead.md). While each reload succeeds, the entry stays present, so readers do not miss together. The cost: some reloads are wasted, when nobody reads the key again.
- **Add a random time to each expiry** — Keys loaded together after a flush would also expire together. Add up to 10 s to each 60 s expiry, and 200 keys rebuild at about 20 a second instead of all at once. The database handles 50 a second. More keys need a wider range. The cost: some entries stay stale up to 10 s longer.

### Bad
<!--meta polarity=bad-->

- **Size the database only for the 99% hit rate** — The cache answers 99% of all reads, so you size the database for the rest. One 60 s expiry of a hot key then starts at least 6,000 queries, 40 times capacity, and unrelated pages slow down too.
- **Leave each caller to rebuild on a miss** — With [cache-aside](../patterns/caching/cache-aside.md), each service rebuilds the value itself, so one careless service brings the crowd back. Put the protection in the cache layer. One [read-through](../patterns/caching/read-through.md) load path that coalesces misses protects every caller, with at most one query per cache process.
- **Take a rebuild lock with no time limit** — If the lock holder crashes, the lock never releases and the key stays missing. Give the lock a lease longer than the slowest expected rebuild, so a later miss can take over.

## Use cases
<!--meta block=usecases-->

- **A shared cache in front of a database** — Each hot-key expiry becomes a crowd of misses on the database. Check a [distributed cache](../designs/design-distributed-cache.md) design for this before you size its source.
- **One cached ranking read by millions** — A [top-K](../designs/top-k.md) ranking sits in one cached list. If that list expired, every reader would miss together and start the same expensive query. The top-K design publishes each new list ahead of time, so no reader meets an expired one.
- **Redirects for a hot short link** — In a [URL shortener](../designs/bitly.md), the edge copies of a viral link can expire together. Without protection, every edge location then reads the same database row at once.
- **Entries that share one expiry** — Entries written together with the same 60 s time to live expire together and all miss at once. The [availability cache](../designs/gopuff.md) design avoids this with a random expiry of 40 to 45 s.
- **A regional feed cached with a fixed expiry** — A [news feed](../designs/google-news.md) is cached once per region. When a busy region's entry expires, every reader of that region starts the same rebuild. The news feed design serves the old page while one request refreshes it.
- **The first minutes after a cache restart or flush** — Every key is missing, and keys refilled together share one expiry. Expect a crowd of misses now, and a second one after one time to live unless you add jitter.

## In production
<!--meta block=wild-->

- **[Facebook outage](https://engineering.fb.com/2010/09/23/uncategorized/more-details-on-today-s-outage/)** — 2010, 2.5 hours; clients that saw an invalid cached value all queried the database, and each error deleted the key again {#wild-facebook-outage-2010}
- **[Optimal Probabilistic Cache Stampede Prevention](https://mail.vldb.org/pvldb/volumes/8/paper/Optimal%20Probabilistic%20Cache%20Stampede%20Prevention)** — Vattani, Chierichetti and Lowenstein, 2015; the paper behind XFetch, probabilistic early expiration {#wild-vattani-xfetch-2015}
- **[Facebook memcache leases](https://www.usenix.org/conference/nsdi13/technical-sessions/presentation/nishtala)** — 2013; a server gives one rebuild token per key every 10 s; other readers wait or read stale {#wild-memcache-leases-2013}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Scaling Reads](../themes/scaling-reads.md) — A cache added to scale reads brings this hazard: one hot entry expires and its readers all miss
- [No Caching](./no-caching.md) — The cache that fixes missing caching takes load off the source, until a popular entry expires

**Often confused with**

- [Thundering Herd](./thundering-herd.md) — The general form: any crowd that hits one resource at the same instant, not only cache missers
- [Hot Key](./hot-key.md) — A stampede is a hot entry vanishing and every reader rebuilding it; a hot key is that entry overloading its node
- [Metastable Failure](./metastable-failure.md) — A stampede that saturates the source can keep the cache from refilling, so the overload outlives its trigger

**Mitigated by**

- [Refresh-Ahead](../patterns/caching/refresh-ahead.md) — Reload the hot key before its time to live (TTL) expires, so readers do not miss while reloads succeed
- [Read-Through](../patterns/caching/read-through.md) — One load path lets each cache process merge concurrent misses for a key into a single fetch
- [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) — The first miss runs the query and the rest wait, so each app instance sends one query, not a crowd
- [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) — One lock per missing key, with a lease longer than the slowest rebuild, gives the whole fleet one rebuild

**Threatens**

- [Cache-Aside](../patterns/caching/cache-aside.md) — A miss makes each caller rebuild the value, so concurrent misses on a hot key all hit the source
- [Bitly](../designs/bitly.md) — A design where a hot code's edge copies can expire together; serving stale copies and merging misses protect the store.
- [Google News](../designs/google-news.md) — A design whose rejected 30-minute cache expires a hot region's feed at once; stale-while-revalidate avoids it.
- [Gopuff](../designs/gopuff.md) — A design whose availability entries would expire together without a jittered 40–45 s TTL.
- [Distributed Cache](../designs/design-distributed-cache.md) — A shared cache in front of a database turns each hot-key expiry into a herd of misses.
- [Top-K](../designs/top-k.md) — A design whose ranking list would stampede if it expired; it publishes new lists ahead of time instead.
- [Distributed Cache](../patterns/caching/distributed-cache.md) — A shared cache tier turns one hot-key expiry into a herd of misses on the source behind it

<!-- relationships:end -->
