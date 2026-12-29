---
title: Bitly
description: Generate short codes from a counter and serve every redirect from memory and the edge
area: designs-foundational
owner: Oleksandr Derechei
tags: [caching, read-optimization, latency]
status: stable
aliases: [URL shortener, TinyURL, short links]
solves: [I need to turn long web links into short ones that are easy to share and redirect in milliseconds, my reads outnumber writes a thousand to one and one database cannot keep up, how do I generate short unique ids without two requests colliding on the same code, predictable sequential ids let anyone enumerate every record in my system, one viral link is hammering a single hot key and melting the database under it]
asks: [How do I build a service that swaps a lengthy web address for a tiny code and forwards every click?, "Design a site where people paste a long address, get a tiny one, and anyone clicking it reaches the original.", "How do those tiny web addresses work, and how could I make my own site that creates them?", "Should we allocate counter blocks per instance and scramble them into base62 codes, or hash the destination address?"]
favourite: true
---

# Bitly

A URL shortener maps a long link to a short code and redirects everyone who follows it. A link is written once and read for years.

## Understanding the problem
<!--meta block=description-->

You build two calls: one turns a long link into a short code, the other redirects every click on it. Links are created rarely, followed constantly, and any one can go viral. The hard parts: codes that never collide, redirects near the reader, codes nobody can guess, links that survive a failure, and one link everyone clicks.

## Explained
<!--meta block=explain-->

A link shortener turns a counter value into a short code and stores it with its long link once. It answers each click from a cache near the reader. Spend your effort on the read path, because reads outnumber writes about 1,000 to 1. Keep one store behind a cache: the read rate forces the cache, and the size forces no second store.

**Example.** A service instance takes id 5,001 from its block. A keyed scramble turns it into a 7-character code, say k3Xq9Za, and the store keeps the code with its long link. The store answers the first click, and the cache and the edge each keep a copy.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Submit an `http` or `https` URL of at most 2,048 characters and receive a short URL with a 7-character code.
2. Optionally supply a custom alias of 4 to 30 letters, digits or hyphens; a taken alias is refused, never overwritten. Repeating the same alias, URL and expiry returns the existing link.
3. Optionally set an expiry time; after it, the short URL answers "gone".
4. Visit a short URL and be redirected to the URL it was created with; an unknown code answers "not found".

Out of scope: accounts, click analytics, editing or deleting a link.

### Non-functional
<!--meta requirement=nfr-->

- **Scale** — links are kept forever, so size for 1B stored links. Each day, 500,000 links are created and 100M users each follow about 5.
- **Latency** — redirect p99 at most 100&nbsp;ms for a link clicked nearby in the last 5 minutes. For any other click it is at most 300&nbsp;ms. Create p99 is at most 500&nbsp;ms.
- **Hot link** — one link draws 600,000 redirects a second for 10 minutes, with no errors and no slowdown for other links.
- **Availability** — 99.99% of redirects and 99.9% of creates succeed over a year.
- **Durability** — no acknowledged link is ever lost or pointed at another URL.
- **Uniqueness** — one code maps to one long URL for the life of the link.
- **Unguessability** — one code tells you nothing about another. At 1B links a random guess hits at most 1 time in 3,000. One source finds at most about 1 live link an hour.

## Right-sizing
<!--meta block=sizing-->

The shape is synchronous request and response.

- **Redirects** — 100M users × 5 = 500M a day ÷ 86,400&nbsp;s = **5,800/s** mean. Peak is × 1.7 for users across time zones (conv-peak-global): **9,800/s**. Size the origin as if the edge held nothing.
- **Creates** — 500,000 ÷ 86,400 = **5.8/s**, **10/s** at peak, 50/s in a bulk load without aliases (assumed). Both rates sit under 1% of a safe 6,000 row writes/s (pg-write-rows).
- **Storage** — 1B rows × 500&nbsp;B = 500 gigabytes (GB), plus a 40&nbsp;GB key index: **540&nbsp;GB**.
- **Hot set** — assume the top 1% of codes, 10M, carry 80% of origin reads. As cache entries: 10M × 250&nbsp;B = **2.5&nbsp;GB**. In the store, random codes put nearly every hot row on its own 8&nbsp;KB page. Those pages plus the index need **about 120&nbsp;GB** of memory; the store's instance has 32&nbsp;GB.
- **Store reads** — with no cache, 9,800/s × up to 2 random disk reads = **19,600 input/output operations a second (IOPS)**. The store's baseline is 6,000 IOPS (assumed), half the 12,000 of its 600&nbsp;GB volume (ebs-gp3). It carries 6,000 ÷ 2 = **3,000 uncached reads/s**. With a cache taking 80%: 1,960/s × 2 = **3,900 IOPS**.
- **Cache load** — 9,800 lookups/s against 72,000/s per node (cache-node-ops): **one node**, plus a replica.
- **Link service** — 9,800/s ÷ 2 instances, one zone lost = **4,900/s each**. At 0.2&nbsp;ms of processor time a request (assumed; load-test it), that is 1 of 2 cores.
- **Code space** — 62⁷ = 3.52×10¹²; 1B live codes fill 0.028%, so **1 guess in 3,520** hits. Six characters (62⁶ = 5.7×10¹⁰) give 1 in 57.
- **Scan rate** — a limit of 60 guesses a minute per source is 3,600 an hour. At 1 in 3,520, that is **about 1 find an hour**.
- **Distance** — Sydney to a New York origin is 16,000&nbsp;km; at 200,000&nbsp;km/s in fibre, **160&nbsp;ms round trip**.

## Core entities
<!--meta block=entities-->

The Link service is the only writer. An expired row stays, so its code is never reused.

- **ShortLink** — one row per link, keyed by its code. Each block-sequence value starts a block of 1,000 ids one instance owns.
- **Cache entry** — `short_code` → `long_url` and `expires_at`, with a time to live (TTL) of the link's remaining life, or none.

```sql summary="SQL — the table and the block sequence"
CREATE TABLE short_link (
  short_code varchar(30) PRIMARY KEY,
  long_url text NOT NULL,
  is_alias boolean NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz -- null: never expires
);
CREATE SEQUENCE code_block_seq INCREMENT BY 1000;
```

## The interface
<!--meta block=interface-->

The edge obeys the Link service's `Cache-Control` header.

```http summary="HTTP — create a link, follow a link"
POST /urls
{ "long_url": "https://example.com/a/path",
  "custom_alias": "spring-sale",
  "expires_at": "2027-01-31T00:00:00Z" }
→ 201 Created  { "short_url": "https://short.example/k3Xq9Za", "expires_at": "…" }
→ 200 OK  201's body; the alias already maps to this long_url and expires_at
→ 409 Conflict the alias maps to another long_url or expires_at
→ 400 Bad Request  a field breaks a rule in FR 1 to 3
→ 429 Too Many Requests  as for GET
→ 503 Service Unavailable  the store is failing over; retry with backoff
  (with no alias, a retry can make a second link)

GET /{short_code}
→ 302 Found
  Location: https://example.com/a/path
  Cache-Control: public, max-age=300, stale-while-revalidate=300, stale-if-error=3600
  (max-age ≤ seconds to expires_at; each stale directive ≤ seconds left
   after max-age, sent even at 0, or CloudFront serves an
   expired link on an origin error)
→ 404 Not Found  "gone"  Cache-Control: public, max-age=86400
→ 404 Not Found  "not found"  Cache-Control: no-store
→ 429 Too Many Requests  Retry-After: 600
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The board: edge, then cache, then store; the standby takes no reads."
flowchart TB
    Client["Client"]
    Client -->|"GET /{code}, POST /urls"| Edge["Edge · cdn"]:::ext
    Edge -->|"edge miss, every POST"| LB["Load balancer"]
    LB -->|"to a live instance"| Svc["Link service ×3 · stateless-service"]
    Svc -->|"GET 1 · lookup code"| Cache[("Cache · cache-aside")]:::focus
    Svc -->|"GET 2 · on miss: SELECT"| DB[("URL store · conditional-write")]
    Svc -->|"POST: INSERT; claim block when none is left"| DB
    DB -->|"synchronous replication"| Standby[("Standby · replication")]
    classDef ext stroke-dasharray:4 4;
```

### Components & communication {#architecture-h3-1}

- **Client** — a browser or app that follows the 302. Forced by functional requirement (FR) 4.
- **Edge** — a content delivery network (CDN) caching 302s near the reader. Forced by distance and the hot link. Rejected: an origin per continent, each needing a store copy.
- **Load balancer** — spreads edge misses and creates over three zones. Forced by availability: else one lost instance or zone stops requests. Rejected: DNS round-robin, which keeps sending to a dead instance.
- **Link service** — stateless; assigns codes and checks expiry. Forced by FR 1 to 4.
- **Cache** — shared key-value cache, filled on a miss. Forced by store reads.
- **URL store** — relational; holds ShortLink and the block sequence. Forced by uniqueness (dive 1).
- **Standby** — synchronous copy in a second zone. Forced by durability.

### Where each requirement lands {#architecture-h3-2}

- FR 1 and FR 2 — Link service → URL store (dive 1).
- FR 3 and FR 4 — Edge → Link service → Cache → URL store (dive 2).
- Scale — stateless instances, one store (dive 6).
- Latency and hot link — Edge, then Cache (dive 2); `stale-while-revalidate` and miss collapsing (dive 3).
- Availability and durability — synchronous Standby, backups, `stale-if-error` (dive 5).
- Uniqueness and unguessability — block sequence and `UNIQUE` constraint (dive 1); keyed permutation and guess limit (dive 4).

## Deep dives
<!--meta block=deepdives-->

### 1 · Codes that never collide → NFR: uniqueness

**Take each code from a counter, so no two writers get one number.** An instance claims a block from the sequence and hands out its ids from memory. It scrambles each id (dive 4) and encodes it in base62 (a–z, A–Z, 0–9) as 7 characters. It returns the short URL only after the insert commits.

- **Aliases.** A custom alias is the same insert with the creator's code, so the `UNIQUE` constraint refuses a taken one. An allocated code that lands on an alias fails its insert, and the instance retries with its next id.
- **Failover.** An instance drops its unused block when its store connection breaks. A claim in flight may not have reached the standby, and a new primary then reissues it. Lost ids are harmless.
- **Rejected: a hash of the URL.** Two creators of one URL would share a code and an expiry; a truncated hash collides.
- **Rejected: a separate counter service.** It needs its own failover, and a recovered counter can restart below stored ids and reissue them.

### 2 · Redirects within the latency budget → NFR: latency

**Answer from an edge cache near the reader.** A copy answers for 5 minutes, then 5 more while it refreshes, so it outlasts the nearby-click window. An edge miss over an open origin connection pays the round trip once. Opening one adds at least two more, 480&nbsp;ms in all, so the any-click target holds only if under 1% of those clicks open one. The edge keeps an idle connection for 5 minutes, so a busy location rarely opens one. The 1% is assumed; the watch on misses tests it. Use a 302: a browser keeps a 301 forever, so an expired link would keep redirecting.

The Link service reads the cache, then the store ([cache-aside](../patterns/caching/cache-aside.md)). A mapping never changes ([immutability](../patterns/functional/immutability.md)), so entries need no invalidation.

```mermaid caption="Which tiers does one redirect touch?"
sequenceDiagram
    autonumber
    participant C as Client
    participant E as Edge · cdn
    participant S as Link service
    participant K as Cache · cache-aside
    participant D as URL store
    C->>E: GET /{short_code}
    alt held at the edge
        E-->>C: 302, or 404 gone
    else edge miss
        E->>S: forward, with client address
        S->>K: lookup code
        alt cache hit
            K-->>S: long URL, expires_at
        else cache miss
            S->>D: SELECT by short_code
            D-->>S: row, or none
            S->>K: only for a live row: fill, TTL = remaining life or none
        end
        S-->>E: 302, or 404 gone or not found
        E-->>C: response
    end
```

### 3 · One link everybody clicks → NFR: hot link

**Let the edge carry a viral link, and keep its refreshes from piling up.** Otherwise all edge copies of a [hot key](../hazards/hot-key.md) expire and miss together, a [cache stampede](../hazards/cache-stampede.md).

- **Serve stale while refreshing.** `stale-while-revalidate` lets an edge location answer from its expired copy while one request refreshes it.
- **Collapse misses.** Each instance keeps one in-flight lookup per code; others wait, so the store sees one read per code per instance.
- **Expiry in a spike.** The edge caches "gone" for a day, so it absorbs these clicks. The status is 404, as CloudFront caches no 410.
- **Rejected:** refresh-ahead, as popularity moves faster than a hot list; copying the key across cache nodes, as the edge stops the traffic.

### 4 · Codes nobody can guess → NFR: unguessability

**Scramble each id with a keyed permutation, use 7 characters, and limit guesses per source.**

- **Permutation.** A Feistel network (a keyed, reversible scramble) over 42-bit ids in two 21-bit halves. It runs 10 rounds, as the FF1 standard does. Each round is AES-128 of the round number and one half, cut to 21 bits. Re-apply it until the output is below 62⁷. It maps ids one-to-one onto every 7-character code.
- **Key.** A random AES-128 key, secret and fixed for the life of the data, because a new key maps new ids onto issued codes.
- **Guess limit.** The Link service counts unknown codes and alias creates per source; a 409 reveals a live code. A source is an IPv4 address or an IPv6 /64, which one host can hold. Past the limit (Right-sizing), it gets 429 for every request, because a 302 confirms a guess. This also blocks a bulk load of aliases, and other people behind the address, except for links the edge holds. Each instance allows the limit ÷ the live instances, as the load balancer spreads a source evenly.
- **Gap.** A holder of many /64s counts as many sources. A botnet of 10,000 sources at the limit sends the store 10,000 reads/s, past its IOPS baseline at one disk read each. Redirects that need the store then miss the availability target.
- **Rejected:** exclusive-or with a secret, which leaves low bits sequential; caching "not found", which hides a new alias.

### 5 · Failover without losing a link → NFR: availability; durability

**Keep one primary and a synchronous standby in a second zone, with automatic failover.** An asynchronous one loses the newest links and reissues their codes.

- **Why the sequence is safe.** Each commit waits for the standby, and a block claim commits before its inserts, so the standby holds every block a returned code came from.
- **During failover.** `stale-if-error` keeps the edge serving its copies, and the Link service answers from the cache. Only codes neither holds fail.
- **Losing the cache** sends every edge miss to the store, past its IOPS baseline at peak. Those redirects miss the latency target until the replica takes over.
- **Backups** with 7 days of point-in-time recovery cover a bad write or corruption, which the standby copies at once. A restore misses the durability requirement: it loses later links and frees their aliases. It also rewinds the sequence, and the cache and the edge keep wrong or lost mappings. Before creates resume, empty the cache, then the edge. Then advance the sequence by 10⁸ ids, above the 30M of 7 days of bulk load, or lost codes get new URLs.
- **Rejected:** a multi-region store; a create across an ocean still meets its target.

### 6 · What grows and what stays single → NFR: scale

**Add [stateless](../patterns/distributed/routing/stateless-service.md) instances and cache memory; keep one store.** If the cache takes under 80% of origin reads, grow the cache node, then split it by code. Split the store by a hash of the code only if its IOPS stay near the baseline after that.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Edge** — CloudFront: raise its 250,000 requests/s quota past 600,000, and origin keep-alive to 300&nbsp;s. Or nginx with `proxy_cache_background_update` and `proxy_cache_lock` on, upstream `keepalive` on for 300&nbsp;s, in each reader region; load-test 600,000 new connections/s.
- **Load balancer** — Application Load Balancer, or HAProxy; idle timeout 360&nbsp;s, above the edge's, below the Link service's.
- **Link service** — Elastic Container Service (ECS) on three c8g.large, or Kubernetes. Secrets Manager holds the Feistel key.
- **Cache** — ElastiCache for Valkey, cache.r7g.large plus replica, or Valkey. Set `maxmemory-policy` to `allkeys-lru`; the default never evicts entries without TTL.
- **URL store** — RDS for PostgreSQL, db.r8g.xlarge, 600&nbsp;GB autoscaling gp3, or PostgreSQL.
- **Standby** — RDS in two Availability Zones (AZ), synchronous, 60–120&nbsp;s failover, or synchronous PostgreSQL with Patroni.

### Cost
<!--meta polarity=cost-->

- **About $17,000 a month** — AWS United States list prices as of 2026-11.
- **Edge, $15,800** — 15.2B HTTPS requests × $0.01 per 10,000 (`cf-https`) = $15,200, plus 7,600&nbsp;GB of 500-byte responses × $0.085 (`cf-out-us`) = $650. Elsewhere 10,000 requests cost up to $0.022.
- **Store and standby, $840** — Multi-AZ $0.956 × 730&nbsp;h (rds-pg-r8g-xlarge) = $700, plus 600&nbsp;GB × $0.23 (rds-gp3-gb) = $140.
- **Cache, $260** — 2 × $0.1752 × 730&nbsp;h (ec-r7g-large).
- **Service and load balancer, $310** — 3 × $0.07976 × 730&nbsp;h (ec2-c8g-large) = $175. Balancer: $16 (alb-hour) + 21&nbsp;GB/hour (5,800/s × 1&nbsp;KB, assumed) × $0.008 × 730&nbsp;h (alb-lcu) = $123.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — two engineers, four weeks to step 1, two more to step 3.
- **Run** — one engineer part-time, on call.
- **Watch** — edge p99 above 100&nbsp;ms on hits, 300&nbsp;ms on misses; origin 5xx above 0.01%. Store IOPS above 5,000, free space below 10%; cache hit ratio below 80%.
- **Pages someone** — Failover past 5 minutes: force one. Two allocated codes collide: advance the sequence by 10⁸, restart instances. Edge 5xx: check the cache replica, then store IOPS.

## How it grows
<!--meta block=growth-->

- **Step 1 · One service, one store** — Edge, load balancer, three Link service instances, a single-zone store. Meets FR 1 to 4 while peak origin reads stay under 3,000/s, but not durability. About $16,600 a month.
- **Step 2 · A synchronous standby** — At any load, a store failure loses links and stops everything until a restore. Add the standby in a second zone, before the cache. About $420 a month more.
- **Step 3 · A shared cache** — Peak origin reads pass 3,000/s. Add a cache node and a replica, about $260 a month more: the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The biggest flaw: one primary store means one write path.** Creates stop during failover; most redirects continue.

### What it buys
<!--meta polarity=pro-->

- **No link lost in a failover.** The synchronous standby holds every acknowledged create.

### What it gives up
<!--meta polarity=con-->

- **The stale cover stops at expiry.** A link that expires in an origin failure answers an error, not "gone".
- **One region.** An hour's outage passes the 52.6 minutes a year that 99.99% allows.
- **The guess limit stops one source, not a botnet.** A botnet can overload the store; only the code space slows its finds (dive 4).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Claim blocks from the store's own sequence** — The claim fails over with its rows ([unique id generation](../patterns/distributed/coordination/unique-id-generation.md)).
- **Serve stale at the edge for a viral link** — Its refreshes do not pile up (dive 3).

### Bad
<!--meta polarity=bad-->

- **Encoding the raw counter** — A scanner reads every link in order (dive 4).
- **An asynchronous standby** — Lost codes get reissued (dive 5, [replication](../patterns/distributed/coordination/replication.md)).

## Use cases
<!--meta block=usecases-->

- **Written once, read for years** — Reads far outnumber writes.
- **Public ids that must resist scanning** — A guess exposes content.
- **Reads must outlive a write failure** — A pause in creates is fine, not in reads.

## What's expected at each level
<!--meta block=levels-->

### Mid-level {#levels-h3-1}

- Builds both flows and defends one uniqueness scheme.

### Senior {#levels-h3-2}

- Sizes the store before reaching for shards.

### Staff+ {#levels-h3-3}

- Shows why a lagging standby re-issues lost codes.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Cache Stampede](../hazards/cache-stampede.md) — Every edge holds a hot code under the same TTL, so expiries line up and each miss reads the same row.
- [Hot Key](../hazards/hot-key.md) — Can fall into hot key when one viral code puts hundreds of thousands of reads a second on a single row

**Demonstrates**

- [Cache-Aside](../patterns/caching/cache-aside.md) — A Valkey cache in front of the store serves the hot working set; misses fall through to the store
- [CDN](../patterns/distributed/routing/cdn.md) — The edge caches popular codes' 302 redirects near the reader, so repeat clicks never reach the origin
- [Replication](../patterns/distributed/coordination/replication.md) — A synchronous standby gives the single URL store failover without sharding
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — The Link service scales horizontally because its instances hold no per-request state
- [Conditional Write](../patterns/distributed/coordination/conditional-write.md) — A UNIQUE constraint on short_code is the final backstop against a duplicate code
- [Batching](../patterns/concurrency/batching.md) — Link service instances claim counter values in blocks of 1000, cutting store round-trips 1000×
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — A per-source limit on unknown codes and alias creates holds one scanner to about 1 find an hour
- [Distributed Cache](../patterns/caching/distributed-cache.md) — Hot mappings live in a shared cache tier, so every Link service instance sees the same entries and one fill serves all
- [Immutability](../patterns/functional/immutability.md) — A short code never changes its long URL, so cached copies need only a time to live (TTL) and no invalidation protocol
- [Unique ID Generation](../patterns/distributed/coordination/unique-id-generation.md) — Claimed counter blocks, a keyed permutation and base62 give codes that collide only with an alias, which the UNIQUE constraint catches.

<!-- relationships:end -->
