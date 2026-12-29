---
title: Facebook Post Search
description: "Search trillions of posts by keyword, recent ones in a 500 ms median from in-memory inverted indexes, while absorbing a write-heavy firehose of posts and likes"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [partitioning, read-optimization, batching]
status: stable
aliases: [post search, keyword search]
solves: [searching billions of rows with LIKE %keyword% scans the whole table and takes seconds, the same popular searches run over and over and I keep recomputing identical results, I need results sorted by both recency and popularity but re-sorting millions of matches per query is too slow, a viral post takes thousands of like-writes a second and they all hit the same counter, my index has grown to petabytes but almost nobody ever searches most of the terms in it]
asks: [How do I let people look up status updates by word without using Elasticsearch or any ready-made search engine?, "Design a feature where members type a word and find matching updates by others, sorted by newest or most liked.", How would I build a box that finds everything people wrote on a social site about one word?, "How should I keep posting lists in RAM per term, ordered by like count, without rewriting them on every like?"]
---

# Facebook Post Search

A user types one word and gets matching posts, usually in under half a second, newest or most-liked first. The real problem is keeping an in-memory inverted index fresh and affordable.

## Understanding the problem
<!--meta block=description-->

A search box over short posts, built with no search engine or full-text index. Writes far outnumber searches, so most of the work sits on ingestion.

## Explained
<!--meta block=explain-->

Post search keeps a dictionary from each word to the ids of the posts that contain it ([inverted index](../patterns/distributed/coordination/inverted-index.md)). It is held in memory, so a search is one lookup, not a scan. Each word keeps two sorted copies, one by time and one by like count. Old ids move to object storage by the hour, so memory stays small.

**Example.** A post with 1,000 likes writes its score 10 times, at powers of two up to 512. A likes search reads the top 40 by stored score, fetches exact counts, re-sorts, and returns 20.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A user searches one word and gets up to 20 matching post ids and a cursor for the next page.
2. Sorted by recency, the cursor walks every matching post of the last ten years, newest first, each once.
3. Sorted by likes, the cursor walks up to 500 matching posts in 25 pages, each ordered by current like count. Posts can move between pages as counts change. A post is left out only with under twice the 500th result's likes.

Out of scope: creating posts and likes, edits, deletes, unlikes, multi-word queries, fuzzy matching, personalization, privacy filtering and the 100 most common words (stop words). So results are cacheable.

### Non-functional
<!--meta requirement=nfr-->

- **Latency** — a recency page reaching posts over an hour old: p99 under 2&nbsp;s. Every other search: p50 under 500&nbsp;ms, p99 under 1&nbsp;s.
- **Freshness** — a new post appears in recency results within 1&nbsp;minute of creation, at p99.
- **Completeness** — every post of the last ten years is reachable by recency for each of its words.
- **Availability** — 99.9% of searches succeed each month. A failure can delay indexing but loses no post in the log.
- **Scale** — 1B users. Per day, 1B posts, 10B likes and 1B searches. Searches burst to 10× during breaking news, mostly on a few words.

## Right-sizing
<!--meta block=sizing-->

Posts and likes peak at 1.7 × average (conv-peak-global). Searches burst to 10× (conv-peak-event).

- **Posts** — 1B ÷ 86,400 = 11,600/s; **19,700/s** at peak.
- **Likes** — 10B ÷ 86,400 = 115,700/s; **197,000/s** at peak.
- **Searches** — **116,000/s** in a burst; 95% hit the edge (assumed), 5,800/s at origin. Daily peak, half hit (assumed): 11,600 × 1.7 × 0.5 = **9,900/s**.
- **Postings** — 30 indexed words a post (assumed): 347,000 adds/s, **590,000/s** at peak.
- **Score writes** — one per word per like: 197,000 × 30 = **5.9M/s**. At powers of two, a post with c likes writes at most log2(c) + 1 times. At 10 likes a post, that averages at most 4.3. Peak: 19,700 posts/s × 4.3 = 85,000 milestones/s, × 30 words = **2.55M/s**.
- **Full index** — 1B × 365 × 10 = 3.65T posts × 30 × 8&nbsp;B = **876 terabytes (TB)** per sort order.
- **Memory** — a sorted-set entry takes 80&nbsp;B (assumed). Recency sets hold 2.2&nbsp;h: an hour filling, 10 minutes for late posts, an hour at most to flush (assumed). So 2.2 × 3,600 × 590,000 × 80&nbsp;B = 374 gigabytes (GB). Each word keeps its newest 100 ids: 10M words (assumed) × 100 × 80&nbsp;B = 80&nbsp;GB. Likes sets take 10M × 1,000 × 80&nbsp;B = 800&nbsp;GB. Total **1.25&nbsp;TB**.
- **Shards** — a 28.3&nbsp;GB node reserves 25% by default, leaving 21.2&nbsp;GB. Filled to 74%, that is **80 shards** plus replicas. One add in ten trims, and each command in a script counts. The load is 1.1 × (2.55M + 2 × 590,000) + 9,900 reads = 4.11M ops/s ÷ 80 = 51,400/s, under 72,000 (cache-node-ops, comfort line).
- **Hot word** — the commonest indexed word is in 5% of posts (assumed). It gets 5% × 1.1 × (2 × 19,700 + 85,000) = **6,800/s**.
- **Flush stall** — memory grows 590,000 × 3,600 × 80&nbsp;B = 170&nbsp;GB an hour. The headroom, 80 × 21.2&nbsp;GB − 1,254&nbsp;GB = 442&nbsp;GB, lasts **2.6&nbsp;h**.
- **Cold writes** — one object per word-hour, 2M words an hour (assumed): **48M a day**.
- **Count store** — at most one write per like, plus one per milestone: 197,000 + 85,000 = **282,000 writes/s**. A likes page reads 40 counts: 9,900 × half by likes (assumed) × 40 = 198,000 items/s, 99,000 read units. Both pass the default 40,000 (ddb-ondemand-table). Storage at most 3.65T × 160&nbsp;B = **584&nbsp;TB**.
- **Log** — 19,700 × 1&nbsp;KB + 197,000 × 100&nbsp;B = **39 megabytes (MB) a second** at peak. At 15.6&nbsp;MB/s a broker (msk-broker-tput, comfort line) 3 suffice; run 6.
- **Workers** — an instance carries 2,000 searches/s or 100,000 store calls/s, a script being one (assumed). Search and Indexer run 9 each in three zones. With one lost, 6 carry 12,000 searches/s or 600,000 scripts/s, over both peaks. Like counter 30 (2.55M adds + 282,000 count writes); a lost one only delays likes. Segment writer 2.

## Core entities
<!--meta block=entities-->

A `postId` is 64 bits: 41 bits of milliseconds since 2020-01-01, then 23 bits of shard and sequence.

### Index store — in memory, sharded by word

- **Recency set** — `r:{word}`, `postId`s scored by creation time.
- **Likes set** — `l:{word}`, `postId`s scored by last milestone count (0 before the first), about 1,000 at most.
- **Watermark** — `wm` per shard, the last hour in cold.
- **Indexed position** — hash `pos`: per log partition, the latest creation time indexed, written each second.

### Cold segments — object storage, written whole

- **Hour segment** — key `{word}/{inverted hour}`, so listing is newest first: that hour's `postId`s, newest first, 8&nbsp;B each.

### Count store — partitioned key-value

- **Post count** — key `postId`: `likes`, exact; `upto`, the offset of the last like counted; `ms`, the last milestone added to likes sets.

## The interface
<!--meta block=interface-->

```http summary="HTTP — search, topics, post read"
GET /search?word=taylor&sort=recency|likes&cursor=<opaque>
→ 200 { "postIds": ["7301…", …], "cursor": "<opaque>" | null }
  Cache-Control: public, max-age=30
→ 400 no word, two words or a stop word | 429 rate limit
→ 503 shard failing over (likes, or a recent cursor): retry

topic posts  key postId  { "postId", "createdAt", "text" }
topic likes  key postId  { "postId", "userId", "likedAt" }

GET /posts/{postId}   # Post service: client, Like counter → 200 { "text" }
```

A recency cursor is the last `postId` returned; a likes cursor is the page, 0 to 24. Clients get posts from the Post service, which drops deleted ones.

## How the system is built
<!--meta block=architecture-->

```mermaid caption="Searches pass the edge. The log feeds memory and the counts; memory feeds cold segments."
flowchart TB
    Client["Client"] -->|"GET /search"| CDN["CDN · 30 s"]
    Client -->|"GET /posts/{postId}"| Sources
    CDN -->|"miss"| GW["API gateway"]
    GW -->|"allowed searches"| Search["Search service"]
    Search -->|"top slice"| Index[("Index store · recency and likes sets")]
    Search -->|"older pages"| Cold[("Cold segments")]
    Search -->|"exact counts"| Counts[("Count store")]
    Sources["Post and Like services"] -->|"posts, likes"| Log[["Log"]]
    Log -->|"posts"| Indexer["Indexer"]
    Indexer -->|"add to recency and likes sets"| Index
    Log -->|"likes"| Counter["Like counter"]
    Counter -->|"add likes"| Counts
    Counter -->|"milestone scores"| Index
    Counter -->|"post text"| Sources
    Segw["Segment writer"] -->|"read finished hour, set watermark"| Index
    Segw -->|"hour segments"| Cold
```

### Components & communication

- **Client** and **Post and Like services** — given.
- **CDN** — edge cache. Forced by the burst figure.
- **[API gateway](../patterns/distributed/routing/api-gateway.md)** — auth, per-client [rate limit](../patterns/distributed/resilience/rate-limiter.md). Forced by availability: one caller can exhaust Search. An edge hit skips auth: results are the same for all, so the key omits the token. Rejected: limits in Search, as each instance counts only its own.
- **Search service** — [stateless](../patterns/distributed/routing/stateless-service.md) reader. Forced by FR-1 to FR-3. Rejected: clients that read stores and hold shard maps.
- **Log** — topics keyed by `postId`, 120 partitions, fixed so a post's likes stay on one. Forced by availability. Rejected: direct calls, which lose posts when a worker is down.
- **Indexer** — fills recency sets and starts likes sets at 0. Forced by FR-2, FR-3 and freshness. Rejected: indexing in the Post service, tying posts to shards.
- **Like counter** — counts and milestone scores. Forced by FR-3 and the score-writes figure.
- **Segment writer** and **Cold segments** — forced by completeness and the full-index figure.
- **Index store** — forced by latency and the memory figure.
- **Count store** — forced by FR-3: exact counts for the re-rank, no double count on replay. Rejected: counts in memory.

### Where each requirement lands

- FR-1 — Search service → Index store (dive 1).
- FR-2 — recency sets, then cold segments (dives 1, 3).
- FR-3 — likes sets, re-ranked on the Count store (dive 2). Not met if a shard loses both copies (dive 5).
- Latency — one range read, then counts or cold (dives 1 to 3).
- Freshness — Indexer lag plus edge lifetime (dive 4).
- Completeness — flush before trim. Not met, nor is FR-2, for some late posts (dive 3).
- Availability — replicas, cold fallback, replay (dive 5).
- Scale — log, milestones, shards, edge (dives 2, 4, 5).

## Deep dives
<!--meta block=deepdives-->

### 1 · One range read instead of a scan → NFR: latency

Keep two sorted sets per word in memory. `LIKE '%taylor%'` reads every row, and query-time sorting fetches millions of keys.

The [Indexer](../patterns/distributed/coordination/materialized-view.md) tokenizes each post: lowercase, split on non-letters, drop stop words, dedupe. Per word, one script adds the `postId` to the recency set and, if absent, to the likes set at score 0, for unliked posts. [Sharding](../patterns/distributed/routing/sharding.md) by word keeps both sets together. Rejected: a list, which keeps arrival order, so no trim by time.

### 2 · Absorbing the like stream → NFR: scale

Count every like exactly, but write likes scores only at milestones, the powers of two.

- **Batch.** One counter owns each partition and [batches](../patterns/concurrency/batching.md) each post's likes for 10&nbsp;s.
- **Count once.** One conditional write adds the batch and sets `upto` to its last offset, only if `upto` is below the batch's first offset. After a crash the log replays. On a failed condition the counter reads `upto`, drops events up to it, and retries.
- **Milestone.** The write returns the new count. If it crossed a milestone, the counter fetches the post text, tokenizes it, and adds the post to each word's likes set. Then it sets `ms`. If a replay reads `likes` past a higher power than `ms`, the counter repeats the adds. Scores only rise.
- **Cap.** One add in ten, at random, trims the set to 1,000, twice FR-3's 500. A trimmed post returns when a milestone lifts it past the lowest.
- **Re-rank.** Two pages share a block of 40 stored ranks. Search batch-reads the block's exact counts (missing means 0) and sorts it. The even page gets the first 20, the odd the rest.

A stored score can be just over half the true count, which FR-3 tolerates. Blocks keep stored order, so that factor holds between pages. Rejected: batching alone, useless at one like a minute; storing each post's words, as large as the full index.

### 3 · Posts reachable for ten years → NFR: completeness

Move each finished hour to object storage. A cap alone loses common words' old posts.

- **Flush.** Hourly, the Segment writer scans each shard. For each word with posts in hour H, it writes one [object](../patterns/distributed/routing/object-storage.md), then sets the watermark to H.
- **Late posts.** It flushes H only after every partition's indexed position passes H + 10&nbsp;minutes. Past that point, a partition's Indexer keeps posts of H out of recency sets, where they make pages skip trimmed ids. These posts fail completeness and FR-2.
- **Trim.** One Indexer add in ten drops entries older than the watermark, keeping the newest 100.
- **Read.** A page reads the hot set below the cursor. If that is short, it lists `{word}/` from the hour in its last id (or the cursor). It reads the first 160&nbsp;B of each older hour, up to 20 in parallel.
- **Large hour.** The cursor's hour can be 28&nbsp;MB (hot word at peak). Over 1&nbsp;MB, 20 parallel range reads of one id find the 1.4&nbsp;MB part that holds the cursor. The page reads it and 160&nbsp;B more.
- **Time.** Each round (list, find, read) is assumed under 300&nbsp;ms at p99. An id cursor repeats nothing; a late post above it needs a new search.

Rejected: a writer per log partition (many objects per word-hour); a key-value cold store (12 times the price per gigabyte).

### 4 · Searchable within a minute → NFR: freshness

Cache only at the [edge](../patterns/distributed/routing/cdn.md) for 30&nbsp;s, and keep Indexer lag under 30&nbsp;s: posts wait at most 60&nbsp;s.

### 5 · Staying up → NFR: availability

Each index shard has a replica in another zone, with automatic failover. The log keeps seven days, enough for a weekend stall.

- **Failover.** Replication is asynchronous, so a promoted replica can lack adds. The Indexer moves `pos`, and the Like counter sets `ms`, only after replicas confirm the adds (`WAIT`). Both then commit their log offset, where a failover replays from. Repeats change nothing. Meanwhile, likes answers 503 and a first recency page comes from cold, up to 2.2&nbsp;h old. A cursor newer than the word's newest cold hour gets 503, as cold lacks the posts between. With no replica, adds go on but `pos`, both offsets and all flushes wait. The replica must return within 2.6&nbsp;h.
- **Both copies lost.** Set `pos` back 3&nbsp;hours, or more if flushes lag, so no flush runs early. Set `wm` to that hour, already in cold. Replay from there for the lost words. Later hours replay whole, so a second flush writes the same objects. Until replay ends, these words answer as in a failover. Older posts re-enter likes sets only at a later milestone, if any.
- **Indexer behind.** Freshness slips; add consumers.
- **Hot word.** On a shard's ops alarm, raise the node quota and add shards, so each holds fewer slots. ElastiCache cannot place a chosen slot online.

Rejected: a second region, twice the index bill; zone replicas meet the 99.9%.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **CDN** — Amazon CloudFront, or Varnish.
- **API gateway** — Application Load Balancer with AWS WAF rate rules, or Envoy.
- **Search service, Indexer, Like counter, Segment writer** — Amazon Elastic Container Service, 9, 9, 30 and 2 c8g.xlarge; or Kubernetes.
- **Log** — Amazon MSK Express, 6 brokers; or Apache Kafka.
- **Index store** — ElastiCache for Valkey, 80 shards of cache.r7g.xlarge plus replicas, node quota raised from 90 to 160; or Valkey.
- **Cold segments** — Amazon S3 Standard, or Ceph Object Gateway.
- **Count store** — DynamoDB on-demand, quotas 300,000; or Apache Cassandra, whose conditional writes (Paxos) cost more; a load test sizes it.

### Cost
<!--meta polarity=cost-->

- **About $565,000 a month** — at the stated load, storage at year ten; AWS list prices as of 2026-11, illustrative.
- **Count store, $437,000** — 304B like and 131B milestone writes (ddb-wru), 152B reads (ddb-rru), 584&nbsp;TB (ddb-gb).
- **CDN and index store, $73,700** — 30.4B requests and 30&nbsp;TB out (`cf-https`, `cf-out-us`); 160 × $0.3496 × 730&nbsp;h (ec-r7g-xlarge).
- **Cold segments, $36,000** — 876&nbsp;TB tiered (s3-std-gb); 1.46B writes (s3-put). Reads, $9,900: 5% of origin searches (assumed), each a list (s3-put) and 20 range reads (s3-get).
- **Gateway, log and workers, $18,500** — 15.2B requests (waf-request); 6 brokers (msk-express-large); 50 instances (ec2-c8g-xlarge).

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — four engineers, ten weeks to step 1, eight more to step 4.
- **Run** — two engineers; on-call rotation of six.
- **Watch** — Indexer lag over 30&nbsp;s; a shard over 72,000 ops/s or 80% of usable memory; count-store throttling; flush 2&nbsp;h behind; posts over 10&nbsp;minutes late.
- **Pages someone** — Shard loss: confirm failover, else replay. Flush stalled: find the stuck partition or lost replica.

## How it grows
<!--meta block=growth-->

- **Step 1 · Everything in memory** — the board without CDN, Segment writer or cold segments. Every like rewrites its scores. It carries 1% of load (assumed), 10M posts a day, on all 80 shards. Beside 800&nbsp;GB of likes sets, 896&nbsp;GB holds 373M posts at 2.4&nbsp;KB: 37 days, short of FR-2.
- **Step 2 · Cold segments** — at full load, posts take 2.4&nbsp;TB of memory a day. Add the Segment writer, object storage and trimming.
- **Step 3 · Milestone scores** — score writes reach 5.9M/s, over the 5.76M that 80 shards carry at 72,000. Add milestones and the re-rank: 2.55M/s, for $120,000 a month.
- **Step 4 · Edge cache** — with no edge, the daily peak of 19,700 searches/s needs 15 Search instances, and a burst sends 116,000. Add the CDN, about $33,000 a month. It saves $19,000 of count reads and 6 instances.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **One range read starts a page** — no scan, at most 40 posts to sort.
- **Score writes grow with the log of likes** — not per like.

### What it gives up
<!--meta polarity=con-->

- **Exact counts dominate the bill** — almost four fifths.
- **Likes order is approximate** — within a factor of two (dive 2).
- **Old pages are slower** — up to three storage rounds.
- **Some late posts are lost** — they miss the flush (dive 3).
- **A lost shard pair breaks FR-3 for its words** — for good for some posts.
- **The Post service carries load** — a text fetch per milestone, up to 20 post reads a search.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Two sorted sets per word** — A page starts with one range read, for 800 GB of likes sets.
- **Flush, then trim** — Memory drops only hours that [object storage](../patterns/distributed/routing/object-storage.md) holds.

### Bad
<!--meta polarity=bad-->

- **A score write per like** — Writes become the bottleneck; [batch](../patterns/concurrency/batching.md) and write at milestones.
- **A distributed cache beside Search** — [Cache](../patterns/caching/distributed-cache.md) lifetime adds to the edge's.

## Use cases
<!--meta block=usecases-->

- **Your writes outnumber your searches** — A [message queue](../patterns/messaging/message-queue.md) absorbs [bursts](../patterns/distributed/resilience/load-leveling.md).
- **You rank by a count that keeps changing** — Store milestone scores; re-rank on exact counts.
- **Your history outgrows memory** — Flush finished hours to object storage.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — builds the API, data model and an inverted index.
- **Senior** — lands two sorted sets, milestone scores and an edge cache.
- **Staff+** — states the milestone bound, exactly-once counting, flush-before-trim and the staleness sum.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — the inverted index is a precomputed keyword-to-post-ID view the ingestion tokenizer maintains on every write, so a query is a lookup not a scan
- [CDN](../patterns/distributed/routing/cdn.md) — hot /search responses are cached at the edge for 30 s via cache-control headers, so a burst stays off Search
- [Sharding](../patterns/distributed/routing/sharding.md) — the inverted indexes are partitioned by keyword so appends spread across 80 shards instead of hot-spotting one
- [Batching](../patterns/concurrency/batching.md) — like events are aggregated over a short window so hundreds of likes collapse into a single increment
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — a Kafka log buffers write bursts so parallel ingestion workers drain them without dropping posts
- [Object Storage](../patterns/distributed/routing/object-storage.md) — each finished hour of keyword entries moves from memory into object storage and is read back for older pages
- [Message Queue](../patterns/messaging/message-queue.md) — posts and likes are published to a Kafka log the ingestion service consumes, so tokenizing and the two index appends never sit on the write request
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — The read path enters through a gateway that handles auth and rate limiting before the Search service
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — Search requests are rate limited at the gateway so one caller cannot exhaust the query path
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — The Search service holds no state, so instances scale horizontally behind the gateway and read the shared indexes
- [Inverted Index](../patterns/distributed/coordination/inverted-index.md) — Keeps keyword-to-post lists in memory so a keyword query reads only its lists, not all posts

<!-- relationships:end -->
