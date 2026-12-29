---
title: Hot Key
description: One key draws so much traffic it overloads the single node that owns it
area: hazards
owner: Oleksandr Derechei
tags: [caching, load-balancing, throughput]
status: stable
aliases: [celebrity problem, hot key, hotspot key, popular key problem, viral key]
solves: [one popular record takes millions of reads while every other key sees a handful, adding cache nodes does not help because the traffic all lands on one of them, a single celebrity account overloads the one node that owns it, load is spread evenly except for the one entry everybody wants]
asks: [How do I spread the traffic for a single viral post when its cache entry lives on just one shard?, What is the name for the problem where a single famous profile gets most of the cache traffic?, Why is one of our servers overwhelmed by a famous person's page while the other servers do nothing?, One cache shard sits at full CPU over one entry; should we add in-process copies or suffixed copies?]
---

# Hot Key

One cache key is so much more popular than the rest that the node holding it is swamped. The overall hit rate can stay high while the rest of the cluster sits nearly idle.

## What it is
<!--meta block=description-->

A **hot key** is one cache entry that draws far more reads or writes than the rest. The one node that owns it saturates while its neighbours idle. You recognise it when one node runs hot, latency rises for every key on that node, and adding nodes changes nothing. The defining trait is that one entry causes the load, for as long as the entry stays popular. A [cache stampede](cache-stampede.md) is brief and ends when the value reloads.

## Explained
<!--meta block=explain-->

A sharded cache places each key on one node by hashing. Hashing balances the number of keys, not the traffic. So the node that owns a popular key saturates while the rest sit idle. You meet it with a celebrity profile, a viral post, a global setting or a like counter. Adding nodes does not divide that key: it still has one owner. The same overload on one storage or stream partition is a [hot partition](./hot-partition.md). A read-hot key needs copies, and a write-hot key needs fewer or divided writes. The "How to avoid it" section gives the fixes for each case, and which to try first for reads.

- **Staleness.** A local copy can stay old for one expiry, so set the expiry to the staleness you can tolerate.
- **Write fan-out.** Each edit must update every shared copy, so more copies mean more writes.

**Example.** A cache cluster has 10 nodes, each able to serve 100,000 reads a second. One celebrity profile gets 400,000 reads a second. Its owner node gets 4 times its limit while the other 9 nodes sit near idle. Fix one, the cheaper one: add a 2 s copy in each of 200 app servers, one process each. Together they read the cache about 100 times a second for that key. A profile edit takes up to 2 s to appear. Fix two, needed here only if no local copy is allowed: store the profile under 5 suffixed keys on 5 different nodes. Each node then takes 80,000 reads a second.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does one popular key overload one node, however many nodes the cluster has?"
flowchart TB
    A["Access is skewed: one key draws far more requests than the rest"] -->|"each of those requests names the same key"| C["All of the hot key's traffic lands on its one owner node"]
    B["Hashing places each key on exactly one node, however many nodes there are"] -->|"placement ignores popularity"| C
    C -->|"no copy shares the load"| D["That node saturates while its peers sit idle"]
```

- Naturally skewed popularity. Real access often follows a power law: a few keys draw far more traffic than the rest. Examples are a celebrity, a viral post and a trending product.
- Key-to-node placement by hashing. A sharded cache, with or without [consistent hashing](../patterns/distributed/routing/consistent-hashing.md), assigns each key to one owner, and popularity is not part of that assignment.
- Scaling out does not divide it. Adding cache nodes rebalances the key count, but the hot key still lives on one of them.
- One entity that everyone needs at once, read on nearly every request: a global config, a live scoreboard or a pinned announcement. A counter is hot on the write side instead: a viral post's like counter is written on every like.

## What it costs
<!--meta block=cost-->

- **One node becomes the bottleneck.** The owner node saturates its CPU or network. The rest of the cluster is nearly idle, and that idle capacity cannot help it.
- **The damage is wider than the key.** A saturated node also serves every other key that hashes to it, so unrelated data behind the same node gets slow or unavailable too.
- **Good averages do not show it.** Cluster-wide hit rate and average latency can look healthy. The slow requests are all on one node, easy to miss until that node fails.
- **It caps the design.** Traffic for that key can grow only to what one node can serve, however large the cache tier is.
- **Failure moves to the next node.** If the saturated node fails, consistent hashing gives its keys to other nodes. The node that receives the hot key then overloads.

## How to avoid it
<!--meta block=mitigation-->

Find the key first. Take the node whose load is far above the cluster median, and count its reads and writes per key, or sample its access logs. If no single key dominates, look for another cause, such as an uneven share of keys. The fix then depends on whether reads or writes are hot.

For a read-hot key, start with an [in-process cache](../patterns/caching/in-process-cache.md) in front of the [shared cache](../patterns/caching/distributed-cache.md). Repeated reads are then answered from the application's own memory. When the local copy expires, let one request per process reload it ([request coalescing](../patterns/distributed/resilience/request-coalescing.md)). The node then gets about one read per process per expiry. An edit can take one expiry to show, so set the expiry to the staleness you can tolerate.

Local copies with only an expiry are not enough in two cases. Either no expiry is short enough for your edits, or a node is still over its limit. In the first case, use a cache that tells each process to drop its copy when the value changes, such as Redis with client-side caching. This suits a key that is read far more often than it is edited. Keep an expiry on the copy, and clear the copies when the connection drops, because a lost message leaves an old value. If your cache cannot do that, or its message can arrive too late for you, stop keeping that key in process memory. All reads of the key then reach the shared cache again.

If a node is over its limit, with or without local copies, **replicate the hot entry** across several cache nodes ([replication](../patterns/distributed/coordination/replication.md)). Store the copies under suffixed keys (key#1 to key#n), and have each reader pick a suffix at random. Each edit changes the store first, then writes every copy. A reader that misses reloads that copy from the store, with one reload per process at a time. The reload must not overwrite a copy that an edit has just written. Give each copy a different expiry, so that they do not all miss together.

Two suffixes can hash to the same node: 5 random suffixes on 10 nodes do so about 70% of the time. Choose suffixes that map to different nodes, and check them again when the number of nodes changes. Use the fewest copies that bring each node under its limit, with the load of its other keys included.

Replication does not fix a write-hot key, because every copy takes every write. If the value is a count or a sum, split it into sub-keys on different nodes and add them up on read. These are called sharded counters; the [Scaling Writes](../themes/scaling-writes.md) theme explains when to use them. Each read of the total then reads every sub-key, so use the fewest that bring each node under its limit. If updates can merge into one, as counts can, you can also [batch](../patterns/concurrency/batching.md) them. Each process then sends one write per interval, so 200 processes send 200 writes per interval. This helps only when each process gets several updates per interval. A crash loses the updates still in the buffer.

The writes can also overload the store behind the cache. [Write-behind](../patterns/caching/write-behind.md) collects the updates in the cache and saves them to the store at intervals; each save is a flush. The store then takes one write per flush instead of one per update. The cache node still takes every write, and a crash loses the updates not yet flushed.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Read the symptom before you pick a fix** — One cache node runs hot, and latency rises for every key on it. The other nodes idle. The per-key counts show one key with most of the reads, and the load stays high between reloads. That is a hot key. This load does not end at a reload, so work on the reload logic leaves the node saturated.

- **Put a short-lived copy in each app server first** — A celebrity profile draws 400,000 reads a second against nodes that can each serve 100,000. Each of 200 app servers keeps a 2 s copy and reloads it once per expiry. Cache reads for that key fall to about 100 a second. Edits take up to 2 s to appear, which is acceptable here.

- **Replicate with the fewest copies that fit** — Now edits to that profile must show at once. This cache cannot tell app servers to drop a copy, so they keep none. Store the profile under 5 suffixed keys, and check that they map to 5 different nodes. Each node then takes 80,000 reads a second, under its 100,000 limit. Five is the minimum that fits, which keeps write fan-out at five updates per edit.

  ```typescript
  const SUFFIXES = [0, 1, 2, 3, 4]; // for one hot id: the fewest copies that fit; if two of the keys map to one node, change a suffix
  const copyKey = (id: string, n: number) => `profile:${id}#${n}`;
  const ttl = () => 60 + Math.floor(Math.random() * 60); // seconds; random, so the copies do not all expire together. A copy that an edit failed to write can stay old for up to this long

  async function readProfile(id: string): Promise<Profile> {
    const key = copyKey(id, SUFFIXES[Math.floor(Math.random() * SUFFIXES.length)]);
    return (await cache.get(key)) ?? coalesce(key, async () => { // on a miss: one reload per process at a time
      const p = await store.load(id);
      await cache.setIfAbsent(key, p, ttl()); // does not overwrite a copy that an edit has just written
      return p;
    });
  }
  async function writeProfile(id: string, p: Profile): Promise<void> { // call after the store has the edit, one edit per profile at a time; if a copy fails, retry with the current profile
    await Promise.all(SUFFIXES.map((n) => cache.set(copyKey(id, n), p, ttl())));
  }
  ```

### Bad
<!--meta polarity=bad-->

- **Adding cache nodes to cool one hot node** — Hashing places the hot key on exactly one node, however many nodes the cluster has. Growing from 10 nodes to 20 leaves the owner node at 400,000 reads a second, still 4 times its limit. The resize can move the key to a new node, but it never divides the reads. You pay for nodes that do not help.
- **Replicating a key that everyone writes** — When every client writes the key, each edit must update every copy. With 5 copies, one write becomes 5, and each copy's node takes the full write rate. Split a count into sharded counters, or batch the writes.
- **Fixing the reload when the reads are the problem** — A stampede ends once the value reloads; a hot key stays. If you guard the reload but leave every reader on one key, the owner node stays saturated at its normal read rate. Serve the reads from app memory first, then spread them across copies if the node is still over its limit.

## Use cases
<!--meta block=usecases-->

- **A celebrity profile** — One account draws reads from far more users than any other, so its cache node saturates. Serve it from a short-lived copy in each app server, then replicate if the node is still over its limit.
- **A viral post** — A post that spreads concentrates reads on one cache key for as long as it stays popular. Keep a local copy in each app server first. Add shared copies of that one key only if the node is still over its limit.
- **A global setting read on every request** — Every request reads the same entry, so one node carries the traffic of every app server. The setting changes rarely, so keep a local copy in each process with a short expiry. The node then gets about one read per process per expiry.
- **A live scoreboard** — Many viewers read one score that changes often. Start with a local copy whose expiry is the staleness your viewers accept. If you must add shared copies, keep them few, because every change updates each one.
- **One node hot after a scale-out** — You added nodes and one node still runs hot while the rest idle. Hashing keeps the hot key on its one owner, so change how the key is read or written, not the cluster size.

## In production
<!--meta block=wild-->

- **[Small Cache, Big Effect](https://www.cs.cmu.edu/~dga/papers/loadbal-socc2011-abstract.html)** — Fan and others, 2011; proves a small, fast front-end cache can balance load across a randomly partitioned cluster {#wild-fan-small-cache-2011}
- **[Facebook mcrouter replicated pools](https://engineering.fb.com/2014/09/15/web/introducing-mcrouter-a-memcached-protocol-router-for-scaling-memcached-deployments/)** — 2014, open source; reads go to one replica, for a read rate a sharded pool cannot take {#wild-mcrouter-replicated-pools-2014}
- **[Redis HOTKEYS command](https://redis.io/docs/latest/commands/hotkeys/)** — since Redis 8.6, 2026; reports the keys that use the most CPU time and network bytes on a server {#wild-redis-hotkeys-8-6}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Scaling Reads](../themes/scaling-reads.md) — Hazard met when caching skewed read traffic

**Often confused with**

- [Hot Partition](./hot-partition.md) — Usually in the storage tier: one key or key range overloads a database shard, not a cache node
- [Cache Stampede](./cache-stampede.md) — A hot key is a popular entry overloading one node; a stampede is that entry expiring so every reader rebuilds it

**Mitigated by**

- [Replication](../patterns/distributed/coordination/replication.md) — Copy the hot entry onto several nodes and spread reads across them
- [In-Process Cache](../patterns/caching/in-process-cache.md) — A local cache answers repeat reads of the hottest key from the app's own memory, off the shared node
- [Partition Around Limits](../principles/partition-around-limits.md) — Partitioning alone moves a hot key; splitting or caching the key relieves it
- [Batching](../patterns/concurrency/batching.md) — Merges updates to a write-hot key, so its owner node takes one write per process per interval
- [Write-Behind](../patterns/caching/write-behind.md) — Helps only when the store behind the cache is overloaded: it takes one write per flush, while the cache node still takes every write
- [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) — Merges reads of the hot key that overlap in one process; each process still sends one at a time

**Threatens**

- [Cache-Aside](../patterns/caching/cache-aside.md) — One popular key lives on a single cache node, and every reader goes to it
- [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) — Placement by hash balances key count, not traffic
- [Sharding](../patterns/distributed/routing/sharding.md) — A sharded cache puts a viral key on exactly one shard
- [Read-Through](../patterns/caching/read-through.md) — One popular key lives on a single cache node, and every read goes through that node
- [Distributed Cache](../patterns/caching/distributed-cache.md) — One node of the shared tier takes all of a viral key's reads while the rest idle
- [Bitly](../designs/bitly.md) — One link carries most of the read load
- [Instagram](../designs/instagram.md) — A design where one celebrity post concentrates reads on one key.
- [Ad Click Aggregator](../designs/ad-click-aggregator.md) — The stream form, also a hot partition: one ad draws 4,000 clicks a second, and one ad-keyed shard takes 1,000.
- [Facebook News Feed](../designs/fb-news-feed.md) — A design where one viral post concentrates reads on one cache key.
- [Distributed Rate Limiter](../designs/distributed-rate-limiter.md) — One client's counter lives on one shard, so adding shards does not raise that client's ceiling.
- [Distributed Cache](../designs/design-distributed-cache.md) — A sharded cache places each key on one node, so one hot key still saturates that node.
- [Top-K](../designs/top-k.md) — The stream form, also a hot partition: sent one by one, a viral video's views would overload the task that owns its count.
- [Job Scheduler](../designs/job-scheduler.md) — The storage form, also a hot partition: keyed only by hour, all writes for the current hour would go to one partition.

<!-- relationships:end -->
