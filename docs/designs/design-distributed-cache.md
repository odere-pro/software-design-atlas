---
title: Distributed Cache
description: Spread an in-memory key-value store across many nodes so it holds 1TB at 100k req/s in under 10ms
area: designs-foundational
owner: Oleksandr Derechei
tags: [caching, availability, latency, resource-management]
status: stable
aliases: [cache cluster, distributed KV cache]
solves: [my single cache server has run out of memory and the working set no longer fits on one box, one node holds a viral item and melts under read traffic while the rest of the fleet sits idle, every time I add a cache node almost every key moves and my hit rate falls off a cliff, I need sub-10ms key lookups but a single machine cannot absorb a hundred thousand requests a second, expired entries pile up in memory because nothing removes them until someone happens to read them]
asks: ["How do I build a sharded in-memory store with get, set, delete and expiry, sitting in front of a database?", Design a system where application servers save and fetch temporary values by key from the RAM of sixty machines., "How would you build a very big, very fast memory shared by many computers that forgets old things?", "How should I combine consistent hashing, LRU eviction, TTL and hot key replication to serve a terabyte from RAM?"]
favourite: true
---

# Distributed Cache

A distributed cache stores key-value pairs in memory across many machines. It is the reference build of the [distributed-cache](../patterns/caching/distributed-cache.md) pattern.

## Understanding the problem
<!--meta block=description-->

You build an in-memory store in front of a database. It answers get, set and delete within 10 ms for 1 terabyte (TB) of entries at 100,000 requests a second. The database holds the real data, so the cache may lose entries but must answer fast.

## Explained
<!--meta block=explain-->

A distributed cache spreads an in-memory key-value store over many machines. Each caller's library hashes the key onto a ring of machines. It calls the owner (the first machine clockwise from the key) directly, so a lookup costs one network round trip. A ring means a resize moves only a small share of the keys. Memory sets the machine count, and the hit ratio (the share of gets answered from the cache) sets the database load.

- **Stale values.** A delete can miss a copy, so every key carries a time-to-live (TTL).
- **Hot key.** One viral key lands on one machine; copy only that key.

**Example.** Key user:42 belongs to node 17 of 60. Node 17 dies and leaves the ring. The next get goes to the next node clockwise, misses, and refills from the database. At peak 1.5k gets a second do so.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Set, get and delete a value by key (key up to 250&nbsp;B, value up to 1&nbsp;megabyte (MB)). An absent key and an empty value give different answers.
2. Set a value with an optional TTL of up to 7 days. An expired entry is never returned.
3. When a node is full, a set still succeeds and removes the entries read longest ago. On a replayed trace the hit ratio is within 2 points of exact least-recently-used (LRU) eviction.
4. Set a key only if it is absent. While callers hold the same list of live nodes, exactly one concurrent caller succeeds. During a ring change (dive 2) two may, costing one extra database read.
5. Read up to 100 keys in one call. Absent keys are omitted from the answer.

Out of scope: durability, strong consistency, rich queries, transactions, restarting the whole fleet at once.

### Non-functional
<!--meta requirement=nfr-->

- **Scale** — 1&nbsp;TB of entries averaging 1&nbsp;KB. Peak load is 100k requests/s, the average 50k. 95% of requests are gets, the sets mostly refills after a miss.
- **Latency** — every call, single-key or multi-key, answers within 10&nbsp;ms at the 99th percentile, measured at the caller.
- **Origin load** — a 95% hit ratio on gets at peak; the database behind the cache serves up to 10k reads/s (given).
- **Availability** — 99.9% of calls a month get an answer, a miss included. A lost node adds at most one node's share of misses and leaves every caller's view within 20&nbsp;s.
- **Staleness** — a deleted or replaced value is served at most until its TTL ends, also after a ring change.
- **Restart safety** — one node restarts at a time, adding at most one node's share of misses.
- **Hot key** — one key may take 80k of the 100k requests/s at peak. Every call still meets the latency target, from 15&nbsp;s after the key turns hot.

## Right-sizing
<!--meta block=sizing-->

- **Peak** — average 50k requests/s × 2 = **100k**. Peak is 2 to 3× the daily average (conv-peak-daily).
- **Mix** — 95k gets/s, 5k sets/s.
- **Entries** — 1,000&nbsp;gigabytes (GB) ÷ 1&nbsp;KB = **1.0B**. An entry lives up to 7 days: 5% × 50k = 2.5k sets/s × 604,800&nbsp;s = 1.5B, so memory fills and eviction runs. Overhead 75&nbsp;B an entry (assumed): 75&nbsp;GB.
- **Memory** — (1,000 + 75)&nbsp;GB × 1.1 headroom = 1,183&nbsp;GB. A 26&nbsp;GiB-RAM node with a quarter reserved for the process (assumed) holds about 20&nbsp;GB. 1,183 ÷ 20 = 59.2, so **60 nodes**.
- **Node size** — 120 × r7g.large (13&nbsp;GiB) would lose 1/120 of the keys, not 1/60, at the same price per GB (ec-r7g-large, ec-r7g-xlarge). But a 100-key read touches 120 × (1 − (119/120)^100) = 68 owners, not 49. One lost node already fits the origin spare, so 60 stays.
- **Throughput** — 100k ÷ 72k (cache-node-ops, the load a node serves within its latency budget: the comfort line) = 1.4, so 2 nodes. Each of 60 takes 100k ÷ 60 = **1.7k requests/s**, 2% of the comfort line.
- **Origin** — 5% × 95k = **4.8k misses/s**. At a 90% hit ratio it is 9.5k, under the origin's 10k.
- **Node loss** — it takes 1,075 ÷ 60 = 18&nbsp;GB of keys. Its 95k ÷ 60 = 1.6k gets/s × 95% = **1.5k extra misses/s**: 6.3k in all, with 3.7k spare.
- **Hot key** — 80k + 1.7k = 82k requests/s on one node, past 72k. Three copies give 26.7k + 1.7k = **28k**, under half the comfort line (36k); with one copy lost, 41.7k, still under 72k.
- **Multi-key read** — 100 keys over 60 nodes touch 60 × (1 − (59/60)^100) = **49** owners.
- **Membership** — 2,000 client hosts (assumed) every 5&nbsp;s: 400 reads/s, each one query of about 6&nbsp;KB, so 1 read unit. Writes are rare: a node changing state, a hot key's lease.
- **Refill waiters** (dive 4) retry every 50&nbsp;ms: 2,000 hosts × 20 = 40k gets/s, under the key's 80k.

**Verdicts.**

- Replicas, one per node — **deferred**: they double the node bill to protect against 1.5k misses/s the origin can absorb. Trigger: two nodes down at once, which leaves 10k − 4.8k − 3.0k = 2.2k spare reads/s.
- Central routing proxy, dedicated hot-key tier, replica reads, near-cache — **deferred** (a near-cache outlives deletes). Trigger: over 10 keys hot at once.
- Durability, quorum writes, cross-region copies — **rejected**: the database has the data.

## Core entities
<!--meta block=entities-->

- **Key** — opaque string; its hash picks the owner. A name starting with `~` is reserved for copies and locks, which only the library writes.
- **Entry** — key, value, `expiry` (at most 7 days after the write), `last_read` (a timestamp written on each read); held by a cache node.
- **Member** — node id, address, one live-or-dead field per prober; one item per node (dive 2).
- **Hot key** — key, `expires_at`; written by clients. Clients ignore a hot item past `expires_at`; the store deletes it only later.

## The interface
<!--meta block=interface-->

Callers use a library; HTTP is shown for clarity. A call that times out at 8&nbsp;ms is a miss (dive 6).

```http summary="API — the cache calls"
PUT /{key}
{ "value": "…", "ttl_seconds": 604800 }  # optional; default and maximum 604800
→ 204 No Content  422 ttl over 604800, caller key starts with "~"    413 value over 1 MB

GET /{key}
→ 200 { "value": "" }  404 absent or expired

DELETE /{key}
→ 204 No Content  # also when the key is absent

POST /mget
{ "keys": ["a", "b"] }  # up to 100
→ 200 { "a": "…" }  # absent keys omitted  422 over 100 keys

PUT /{key}?if_absent=true
{ "value": "…", "ttl_seconds": 5 }
→ 201 Created  409 Conflict, the key exists
```

## How the system is built
<!--meta block=architecture-->

- **Client library** — hashes the key onto the ring and calls the owner over a pooled connection. On a miss it reads the source of truth and sets the value. A central proxy would add a hop to every call (NFR-2).
- **Cache node** — one of 60, each owning ring arcs. It serves the five calls, evicts by access stamp and expires entries itself (dive 3).
- **Membership store** — each node's state, and the hot-key list. Clients poll it, never per request. Without it a dead node times out until someone edits a config; etcd would be a cluster to run for 60 small items.
- **Prober** — two hosts that ping every node and each write its own field, because a managed node runs no code of ours (NFR-4).
- **Source of truth** — the database, given; no alternative exists.

```mermaid caption="Where does a call go?"
flowchart TB
    Client["Client library"]
    Node["Cache node · 1 of 60"]
    Members[("Membership store")]
    Prober["Prober"]
    Origin["Source of truth"]:::ext
    Client -->|"hash(key) picks owner"| Node
    Client -->|"poll ring and hot list, report hot keys"| Members
    Prober -->|"ping every 4 s"| Node
    Prober -->|"write state"| Members
    Client -->|"miss: read, then set"| Origin
    classDef ext stroke-dasharray:4 4;
```

**Where each requirement lands.**

- **FR-1, FR-2, FR-4** — Client library to Cache node.
- **FR-3** — Cache node eviction (dive 3).
- **FR-5** — Client library, one call per owner (dive 6).
- **NFR-1** — 60 Cache nodes on the ring (dive 1).
- **NFR-2** — Client library: local routing, pools, 8&nbsp;ms timeout (dive 6).
- **NFR-3** — 60 Cache nodes, sampled eviction (dive 3); skewed access (assumed) lets 1.0B entries serve 95% of gets.
- **NFR-4** — refill from the Source of truth, state in the Membership store, written by the Prober (dive 2). The 20&nbsp;s needs both prober hosts up.
- **NFR-5** — TTL cap, delete on write (dive 5).
- **NFR-6** — one-at-a-time restart gate (dive 2).
- **NFR-7** — hot list in the Membership store, three copies, refill lock (dive 4).

## Deep dives
<!--meta block=deepdives-->

### 1 · Splitting the keyspace so a resize moves one node's share → NFR-1

Nodes and keys share one ring; each key goes to the first node clockwise. This is [sharding](../patterns/distributed/routing/sharding.md); the choice is what a resize does.

- **Modulus, `hash(key) % N`.** Rejected: going from 60 to 61 nodes moves nearly every key, so gets reach the database.
- **A slot map.** Rejected: a lost shard with no replica keeps its slots until replaced, minutes later, missing NFR-4's 20&nbsp;s.
- **[Consistent hashing](../patterns/distributed/routing/consistent-hashing.md).** Chosen: a joining or leaving node moves only the keys in its arcs. Each node sits on the ring 100 times (assumed).

### 2 · Losing and restarting a node → NFR-3, NFR-4, NFR-6

Refill from the database, which has the spare for one node; do not replicate.

- **Detection.** Each prober marks a node dead in its own field after 3 failed pings in a row, 4&nbsp;s apart with a 1&nbsp;s timeout (13&nbsp;s). The first answer marks it live. A client treats the node as dead only when both fields say dead, so one prober's broken path removes nothing. A stopped prober's field keeps its last value. A node that dies before the prober restarts stays in the ring past 20&nbsp;s, which misses NFR-4. Clients poll every 5&nbsp;s and rebuild the ring, so with both probers up a dead node leaves every ring within 20&nbsp;s. A replaced managed node returns empty and rejoins as live.
- **Before then.** A client skips a node for 5&nbsp;s after 3 timeouts in a row; its keys are misses.
- **Ring disagreement.** For up to 20&nbsp;s two clients may name different owners and both store the key; the stale copy lasts until its TTL.
- **Restart rule.** The deploy tool reboots one node through the cloud API, then waits until the fleet hit ratio is within 0.5 point of its earlier value. Each node's weekly maintenance window gets its own hour, so the service restarts one node at a time too.

Synchronous replicas are rejected: they put a replica's latency inside 10&nbsp;ms. Asynchronous replicas are deferred (Right-sizing).

### 3 · Living inside the memory ceiling → FR-2, FR-3, NFR-1

Exact LRU makes every read a write to one shared list: a lock on the hot path.

Each entry holds a `last_read` stamp, and a read changes only its own entry. Valkey's `allkeys-lru` does this. When a set pushes memory over the ceiling, the node samples 5 random entries and evicts the oldest, until memory is under.

- **Expiry.** A read drops a dead entry; an unread one waits. Every 100&nbsp;ms the node [sweeps](../patterns/distributed/coordination/sweeper.md): it samples 20 keys with a TTL, deletes the expired, and repeats while over a quarter were expired (assumed).

### 4 · The key everybody wants → NFR-7

Copy the [hot key](../hazards/hot-key.md) to three nodes, and let one caller refill it.

1. **Detect.** Each client keeps a [count-min sketch](../patterns/distributed/coordination/count-min-sketch.md) of its calls per 10&nbsp;s: a small table of estimated counts. A key above 10% of that client's calls is hot. If the key also passes 50 calls in the window, the client writes a hot item. Its 5-minute lease is renewed while hot. An average client makes 100k ÷ 2,000 × 10&nbsp;s = 500 calls at peak, so 50 is 10%. If every client sees the same mix, 10% is 10k requests/s fleet-wide.
2. **Copy.** Clients poll the hot list with the ring. The copies are named `~1~key`, `~2~key` and `~3~key`; the library renames a copy until the three owners differ. A read of a listed key picks one at random. A set or delete goes to the original and all three copies. The original thus stays current when the lease lapses. A copy's TTL is capped at 60&nbsp;s.
3. **Lag.** Up to 15&nbsp;s pass before copies exist. One key alone benchmarks at 180k requests/s, but latency climbs past the 72k comfort line. At 82k some calls exceed the 8&nbsp;ms timeout. On a timeout, a client whose own sketch marks the key hot returns a plain miss to the application. It does not retry or read the database, so it adds no origin load.

A hot key's expiry sends every reader to the database (a [stampede](../hazards/cache-stampede.md)). Three rules:

1. Shorten every TTL by a random 0 to 10%, so keys set together expire apart.
2. On a miss, the caller sets `~lock~key` if absent, TTL 5&nbsp;s, on the key's ring owner. The TTL exceeds the slowest refill (assumed 2&nbsp;s). The winner reads the database, sets the value and deletes the lock.
3. A loser retries the get every 50&nbsp;ms for up to 2&nbsp;s, then reads the database. Waiting callers on one client host share one retry.

### 5 · Making a delete stick → NFR-5

Delete on write, and cap every TTL at 7 days.

- **Explicit delete.** The database's writer calls the library's delete, which retries 3 times and also deletes a listed key's hot copies. A delete can miss in four cases, and the old value then lasts until its TTL. Every try times out, or the owner changed (dive 2). The writer's hot list, up to 5&nbsp;s stale, does not yet name a hot copy (dive 4). Or a slow reader sets the old value, read before the write, after the delete.
- **Versioned keys**, such as `user:42:v7`. Use them only where the key already carries a version: readers must learn each new name and the old key lingers.

### 6 · Where the milliseconds go → NFR-2

Count round trips: one in a datacentre (about 0.5&nbsp;ms, assumed) dwarfs a memory lookup.

- **No handshake.** An [object pool](../patterns/gof/extra/object-pool.md) keeps connections per node.
- **Fewer calls.** A multi-key read is one parallel call per owner, up to 49; the timeout caps the slowest.
- **Timeout 8&nbsp;ms, and a timeout is a miss.** The caller reads the database, except for a key its own sketch marks hot (dive 4).

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Client library** — your own, over a Valkey client (AWS has no managed router); or a ketama-style memcached client.
- **Cache node** — ElastiCache for Valkey, 60 × cache.r7g.xlarge, cluster mode off, `allkeys-lru`. Infrastructure code makes each one as a one-node replication group with its own endpoint. Or memcached on EC2, with its 1&nbsp;MB item limit raised (`-I`).
- **Membership store** — DynamoDB on-demand. One table, key `pk` = "ring", sort key `sk` = "m#node id" or "h#key"; clients poll with one query on `pk`. Infrastructure code writes each endpoint as a member item.
- **Prober** — a small loop on two hosts, writing member state.
- **Source of truth** — given: your database.

### Cost
<!--meta polarity=cost-->

- **About $15,000 a month** — at 100k requests/s; AWS list prices as of 2026-11, illustrative; no cross-zone transfer.
- **Nodes, $15,000** — 60 × $0.3496 × 730&nbsp;h (ec-r7g-xlarge) = $15,312.
- **Membership, $131** — 400 reads/s × 2.63M s × 1 unit = 1.05B units (ddb-rru); the prober's two small hosts are not priced.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — two engineers, six weeks to step 1, two more for the rest.
- **Run** — one engineer, on-call shared by six.
- **Watch** — hit ratio under 94%; database reads above 7k/s; evictions per node; client p99 over 8&nbsp;ms; a node over 36k requests/s.
- **Pages someone** — database reads above 7k/s (check per-node hit ratio); two nodes dead at once (add replicas). One key over 36k requests/s (confirm it is on the hot list). A prober missing from CloudWatch `procstat`, missing data set to breaching (restart it).

## How it grows
<!--meta block=growth-->

- **Step 1 · Static ring** — 60 nodes listed in config, the client library, sampled LRU, TTL, set-if-absent, multi-key read, 8&nbsp;ms timeout. Meets FR-1 to FR-5.
- **Step 2 · Membership** — A dead node times out 1.7k requests/s until someone edits the config. Add the membership store, the prober and polling.
- **Step 3 · Hot-key copies and refill lock** — A key at 80k requests/s puts 82k on one node, past 72k. Add the sketch, hot list, copies and lock: no new servers.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The biggest flaw: the design is uniform and traffic is not, so one hot key hits one node until copies exist.**

### What it buys
<!--meta polarity=pro-->

- **Resizing moves one node's share** of the keys (dive 1).
- **No lock on reads** (dive 3).
- **Half the node bill.** No replicas (Build it).

### What it gives up
<!--meta polarity=con-->

- **A lost node sends a burst of misses to the database**; two at once may pass its spare. With a prober host down, they last longer (dive 2).
- **A new hot key is slow for the detection lag** (dive 4).
- **Database load tracks the miss share**: a drop from 95% to 90% doubles misses (Right-sizing).
- **Stale values live up to the TTL cap** (dive 5).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Size the fleet by memory** — Request rate would allow far fewer nodes (Right-sizing).
- **Spread one viral key** — Copy it to three nodes and let one caller refill it (dive 4).

### Bad
<!--meta polarity=bad-->

- **Treating the cache as the place the data lives** — A lost node empties its keys.
- **Replicating every node by reflex** — It doubles the node bill.

## Use cases
<!--meta block=usecases-->

- **A read-heavy service in front of a database** — It takes the repeat reads off the database.
- **A working set larger than one machine** — Each node holds a slice.
- **Values the source of truth can rebuild** — Losing one costs a refill, not data.

## What's expected at each level
<!--meta block=levels-->

### Mid-level {#levels-h3-1}

- Keeps get, set, delete and eviction cheap on one node, with the expiry stored.

### Senior {#levels-h3-2}

- Runs both capacity estimates and states which one binds.
- Rejects modulus placement.
- Raises hot keys unprompted and fixes the read side with copies.

### Staff+ {#levels-h3-3}

- Prices the hit ratio against database load and says what a drop does to the origin.
- Defers replicas, and names the trigger.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Hot Key](../hazards/hot-key.md) — One viral key's traffic lands on the single node that owns it; a client-side count-min sketch finds it and three renamed copies spread it.
- [Cache Stampede](../hazards/cache-stampede.md) — A hot key's expiry sends every reader to the origin at once; jittered TTLs and a set-if-absent refill lock turn it into one query.

**Demonstrates**

- [Distributed Cache](../patterns/caching/distributed-cache.md) — the whole system is an in-memory key-value store spread across a 60-node fleet
- [Sharding](../patterns/distributed/routing/sharding.md) — 1TB and 100k req/s exceed one node, so the keyspace is partitioned across the fleet
- [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) — keys sit on a hash ring so adding or removing a node remaps one node's share, not every key
- [Batching](../patterns/concurrency/batching.md) — clients coalesce a read of up to 100 keys into one network call per owner
- [Object Pool](../patterns/gof/extra/object-pool.md) — long-lived Transmission Control Protocol (TCP) connections are pooled so no request pays a fresh handshake
- [Keep It Simple (KISS)](../principles/kiss.md) — a static ring of 60 nodes listed in config comes first, before membership and hot-key copies are layered on
- [Sweeper](../patterns/distributed/coordination/sweeper.md) — a background janitor samples keys carrying time to lives (TTLs) and reclaims expired ones, since lazy expiry never touches an unread key
- [Count-Min Sketch](../patterns/distributed/coordination/count-min-sketch.md) — hot keys are found by an approximate frequency structure on the client: a fixed-size table that estimates each key's call count

<!-- relationships:end -->
