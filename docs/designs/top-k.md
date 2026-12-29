---
title: Top-K
description: "Rank the exact top K most-viewed items over clock-aligned windows, from a stream of billions of events, in tens of milliseconds"
area: designs-foundational
owner: Oleksandr Derechei
tags: [partitioning, batching, read-optimization]
status: stable
aliases: [top K, leaderboard, most-viewed ranking, heavy hitters]
solves: [my most-viewed ranking query scans billions of rows and takes minutes to return, "recomputing the top items for the last hour, day and month on every request is far too slow", a firehose of events is overwhelming my single database with writes, I need exact counts across billions of distinct keys and a plain hash table will not fit in memory, thousands of identical ranking requests hit my database at once and blow the latency budget]
asks: ["How do I build a service that shows the most-watched videos for this hour, today, this month and all time?", Design a trending chart for a video site where visitors see which clips got the most plays in each period., How does a video site know which videos were watched the most today?, "How do I shard view counters by video, keep a heap per shard and merge them into one exact ranking?"]
---

# Top-K

A top-K service tells you which videos are most watched now. Views arrive faster than any database takes writes, yet reads must take milliseconds. So you count and rank inside the stream.

## Understanding the problem
<!--meta block=description-->

You build the service that returns the K most-viewed videos for the current and previous hour, day and month, and for all time. Answers must be exact, at most a minute old, and returned in tens of milliseconds.

## Explained
<!--meta block=explain-->

Keep one running count per video for each clock bucket: this hour, day, month and all time. Split videos into shards, keep an exact top 1,000 in each, and every few seconds merge these lists into one published list. A query reads a finished list from memory. Choose clock-aligned buckets over sliding windows, which must also subtract views as they leave.

- **Staleness.** Every answer lags the stream, inside the freshness target, so each response says how old.
- **No ad-hoc periods.** Queries get only buckets chosen ahead.

**Example.** Two shards keep their top 2. Shard A holds a at 90 views and b at 70; shard B, c at 80 and d at 20. The merged top 2, a and c, is exact: a video missing from its shard's list ranks below that list's lowest entry.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Return the top K videos by views over all time, for any K from 1 to 1,000.
2. Return the top K for the current or the previous clock hour, day and month, in UTC. Just after a boundary, the current bucket starts empty; the previous bucket no longer changes.
3. Each answer names the bucket it covers and the time before which every recorded view is counted.

Out of scope: arbitrary periods, K above 1,000 (a bulk export is another system), sliding windows, and removing duplicate views upstream.

### Non-functional
<!--meta requirement=nfr-->

- **Exactness** — every recorded view counts once in each bucket it falls in. The answer is the true top K of the counted views, ties broken by video id.
- **Freshness** — a view counts in the current bucket's answer within 60 s, while every part runs.
- **Latency** — p99 under 50 ms at the service.
- **Scale** — 70 billion views a day across 3.6 billion distinct videos; 10,000 queries a second at peak.
- **Availability** — 99.9% of queries answered each month, including while counting is stopped.

## Right-sizing
<!--meta block=sizing-->

- **Views** — 70B ÷ 86,400 s = **810,000/s** mean. Peak is 1.7× (conv-peak-global): viewers span every time zone, so the daily curve stays flat. **1.4M/s** at peak.
- **One database** — 1.4M/s against about 6,000 indexed row writes/s for one relational primary (pg-write-rows): **230×** over. The 6,000 is a comfort line: a safe level, not a limit.
- **Log** — 100 B a view (assumed) × 1.4M = **140 megabytes (MB)/s** at peak, 81 MB/s mean. At 15.6 MB/s a broker (msk-broker-tput, comfort line), the peak needs **9 brokers**. The log keeps 24 hours: 70B × 100 B = **7 terabytes (TB)**.
- **Partitions** — 72, eight a broker, so **1.9 MB/s** each at peak. One partition takes 15 MB/s (kafka-partition-tput, managed cap): one video can reach **150,000 views/s** before its partition saturates.
- **Videos** — one hour of video uploaded each second ÷ 6 minutes a video = 10/s, about 1M a day; × 3,650 days = **3.6B**.
- **Count state** — 3.6B videos × 48 B (id, four counts, bucket ids) = **170 gigabytes (GB)**, on local disk.
- **Stream job** — 1.4M events/s ÷ 50,000 a unit (assumed; load-test it) = 28 units. A unit is fixed CPU and memory. **32** leave room to catch up. Log readers first add up each video's views for 5 s, the pre-sum (dive 2). At worst, no video repeats. Then 1.4M updates/s over 32 rank shards (slices by video hash) = 44,000/s each.
- **Seed job** — 70B views ÷ 50,000 a unit = **390 unit-hours** per day of raw view history. That is 21 units for 19 hours (dive 3), or $43 at $0.11. A year needs about 7,500 units and $15,600: a long raw history misses the 19 hours.
- **Lists** — 1,000 rows × 40 B of JSON = **40 KB**; seven lists (three windows × two buckets, plus all time) = 280 KB.
- **Freshness budget** — a view takes 1 s into the log and up to 5 s in the pre-sum. Publishing adds 10 s and polling 5 s: **21 s** of the 60 s.
- **Reads** — 10,000/s peak, 5,900/s mean. At K = 100, **4 KB** a response: 62 TB a month. Reading the cache per request at K = 1,000 moves 10,000 × 40 KB = **400 MB/s**. Over 3× a small cache node's steady 0.9 Gb/s (assumed).
- **Service** — 10,000 ÷ 2,500 queries/s a vCPU (assumed) = 4 vCPU: **3 instances of 2 vCPU**, one a zone; any two carry the peak.
- **Rejected shapes** — a month as hourly rows: 24 × 30 = **720 rows** summed per video per query. A month sliding by the minute: 60 × 24 × 30 = **43,200×** the state. A trailing reader that subtracts expiring views keeps 810,000 × 3,600 = 2.9B events for an hour, **2.1 trillion** for a month.
- **Downtime budget** — 0.1% of 43,800 minutes = **44 minutes a month**.

## Core entities
<!--meta block=entities-->

The player service writes view events; the stream job alone writes the rest.

- **View event** — `video_id` and the time the log appended it, which picks the bucket, also on a replay (late stamps: dive 3). Keyed by `video_id`; a binary record under a registered schema.
- **Video counts** — stream-job state keyed by `video_id`: the hour, day and month bucket ids with a count each, and the all-time count. A count resets when a view for a newer bucket arrives.
- **Shard list** — stream-job state keyed by rank shard (`hash(video_id) mod 32`). For each window and bucket id it holds up to 1,000 `(video_id, views)` entries and the lowest entry, the floor. A new bucket id starts an empty list, so a video with no new views is absent from it. A list is dropped once the bucket after it closes.
- **Published list** — one cache key per window and bucket, written whole:

```json summary="JSON — key top-k:day:current"
{ "window": "day", "bucket": "current",
  "start": "2026-11-16T00:00:00Z", "end": "2026-11-17T00:00:00Z",
  "asOf": "2026-11-16T14:03:20Z",
  "items": [ { "videoId": "abc123", "views": 918273 } ] }
```

`asOf` is the stream job's watermark: every view appended before it is counted.

## The interface
<!--meta block=interface-->

One read endpoint. The player service appends views to the log directly, with an idempotent producer that waits for every replica, so a retry adds no duplicate.

```http summary="HTTP — query a window"
GET /views/top-k?window=day&bucket=current&k=100
    window ∈ { hour, day, month, all-time }   bucket ∈ { current, previous }, default current
→ 200 OK                   the bucket's list (Core entities, dive 5), first k items
→ 400 Bad Request          k outside 1–1000, unknown window, or bucket=previous with all-time
→ 503 Service Unavailable  no list loaded since the instance started
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The stream job counts, ranks and publishes; reads touch no counts."
flowchart LR
    Up["Player service (upstream)"]:::ext
    Log[("View log · keyed by video")]
    Job["Stream job: pre-sum, count, rank, merge"]
    Cache[("Ranking cache · 7 lists")]
    TopK["Top-K service ×3"]
    LB["Load balancer"]
    Client["Client"]:::ext
    Seed["Seed batch job · at launch"]
    Save[("Savepoints · last 3")]
    Up -->|"view history"| Seed
    Seed -->|"sums before the cut time"| Job
    Job <-->|"save every 6 h, restore if the checkpoint is lost"| Save
    Up -->|"append view"| Log
    Log -->|"read, offsets in checkpoints"| Job
    Job -->|"whole lists every 10 s, only if newer"| Cache
    TopK -->|"poll every 5 s"| Cache
    Client -->|"GET /views/top-k"| LB
    LB -->|"spread queries"| TopK
    classDef ext stroke-dasharray:4 4;
```

### Components & communication {#architecture-h3-1}

- **View log** — a replayable append-only log, keyed by video, kept 24 hours. Forced by exactness: without replay, a crash loses views. Rejected: a delete-on-read queue.
- **Stream job** — four stages: pre-sum per reader and tick, count by video, rank per shard, merge and publish. A one-off seed job fills its counts; savepoints back them up (dive 3). Forced by scale and freshness: no database takes the write rate.
- **Ranking cache** — a small key-value store of the seven lists. Forced by availability: lists outlive a stopped job.
- **Top-K service ×3** — answers from a copy of the lists in memory. Forced by latency and FR-1 to FR-3.
- **Load balancer** — spreads queries over three zones. Forced by availability and the read rate; no alternative: the clients are not ours.
- **Player service, Client** — outside the design.

### Where each requirement lands {#architecture-h3-2}

- FR-1, FR-2 — rank and merge stages → Ranking cache → Top-K service (dives 1, 3, 5).
- FR-3 — `asOf` and bucket bounds in every published list (Core entities).
- Exactness — checkpointed counts and exact shard lists, except for views near the launch cut time (dive 3).
- Freshness — the 21 s budget (Right-sizing) and its alarm (dive 4).
- Latency — answers from memory (dive 1).
- Scale — pre-sum per tick and running counts per bucket (dive 2); in-memory reads on three instances (Right-sizing).
- Availability — last known list, three zones, cache replica (dive 5).

## Deep dives
<!--meta block=deepdives-->

### 1 · Ranking before anyone asks → NFR: latency

**Rank inside the stream job and publish finished lists; the service only reads them.** Ranking billions of counts per query misses the latency target. A cache filled on a miss fails when an entry expires: every request for it recomputes at once, a [cache stampede](../hazards/cache-stampede.md). Publishing ahead is [refresh-ahead](../patterns/caching/refresh-ahead.md).

Rejected: reading the cache per request, too much data at K = 1,000 (Right-sizing). Rejected: per-window database tables, indexed on views and ranked on a schedule. That is a write per changed video per window, up to 1.4M × 4 = 5.6M/s.

### 2 · Taking the view stream → NFR: scale

**Pre-sum views per video in each log reader for 5 s, then count by video in the stream job's state.** A viral video is a [hot key](../hazards/hot-key.md): sent view by view, it swamps the task that owns its count. With the pre-sum, a reader sends one sum per video and bucket per tick. This [batching](../patterns/concurrency/batching.md) gains more with skew, but the job is sized for no gain.

The count stage is [sharded](../patterns/distributed/routing/sharding.md) by video, like the log. Rejected for their cost (Right-sizing): summing hourly rows for a month, sliding windows and trailing readers.

### 3 · Exact answers without ranking billions → NFR: exactness

**Keep an exact top 1,000 per rank shard, and merge the shard lists.** Inside a bucket a count only rises, and every rise reaches the rank stage. That stage admits a video once it outranks the floor, ties broken by video id. So every video outside a list ranks below its floor, and a [scatter-gather](../patterns/messaging/scatter-gather.md) merge of the lists is exact. Rejected: a [count-min sketch](../patterns/distributed/coordination/count-min-sketch.md) with a sorted set of candidates: its counts are estimates.

**Checkpoint log offsets and all state together every 30 s, and publish whole lists, never increments.** After a crash the job restores the last checkpoint and replays from there, so each view counts once. A leader failover can step the append clock back. A view stamped behind the watermark counts in the watermark's bucket, since it arrived later. A replay can pick another bucket for it, but it still counts once. Once the watermark passes a bucket's end, the merge publishes its final list as `previous`. The cache write is a compare-and-set script that keeps the list with the newer `asOf`, so a replay never moves the answer back. Rejected: increments to a store, which a replay adds twice.

**Seed every count at launch, and take a savepoint every 6 hours, keeping the last three.** A one-off batch job sums the player service's view history before a cut time, per video: all time and the current and previous buckets. The stream job takes these sums through the count and rank stages, older buckets first, then the log from the cut time. The history and the log use different clocks, so a view near the cut can count twice or never. Each second between the clocks is about 810,000 views.

The job must reach the log within 24 hours of the cut time. Loading at most 7 sums a video takes 3.6B × 7 ÷ 1.6M/s (32 units × 50,000) = 4.4 hours. That leaves the batch job about 19 hours, too few for a long raw history (Right-sizing); test it on one day. Views arrive at 0.81M/s, leaving 0.79M/s spare, so catch-up takes about as long as the seed. Then queries open.

A savepoint is a full copy of the state, apart from the checkpoints. When the checkpoint is lost, the job restores the newest savepoint and replays from its offsets, still in the log. From 6 hours back, 17.5B views take about **6 hours** to catch up at the mean rate. Lists stand still for the first 3 hours, until the replay passes the cached `asOf`. Queries succeed, also across a boundary (dive 5), but miss the 60 s until catch-up ends.

### 4 · Fresh within a minute → NFR: freshness

**Publish every 10 s, poll every 5 s, and alarm on the age of `asOf`.** Publishing waits for no checkpoint. The merge republishes all seven lists, closed buckets too, with the current watermark. Each instance reports its oldest list's age (alarm: Build it), as queries succeed while freshness is broken. Rejected: hourly bulk writes, up to an hour late, and expiring entries, which turn a stall into failed queries.

### 5 · Answering while counting is down → NFR: availability

**Serve the last list you hold; never fall through to the counts.** An instance takes only a list with a newer `asOf`. It loads from the cache at start, so a restart in a job outage still serves. It picks a list by `start` and `end` against its own clock, not by key. After a boundary, the held `current` list answers `previous`, final once `asOf` reaches its `end`. A bucket with no list is answered empty, with the last `asOf`. A stall gives old counts, never the wrong period. The cache has a replica in a second zone. Rejected: answering a miss from the counts, the stampede of dive 1.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **View log** — Amazon MSK Express, 9 brokers, 72 partitions, append-time stamps; or Apache Kafka.
- **Stream job** — Amazon Managed Service for Apache Flink, 32 units, disk-backed state. Checkpoints use running storage, savepoints durable backups. Or Apache Flink on Kubernetes with an object store. Runs the seed too, in batch mode.
- **Ranking cache** — Amazon ElastiCache for Valkey, one primary and one replica; or Valkey.
- **Top-K service** — AWS Fargate, three 2-vCPU tasks; or Kubernetes.
- **Load balancer** — Application Load Balancer, or HAProxy.

### Cost
<!--meta polarity=cost-->

- **About $9,200 a month, plus $5,200 for transfer out** — at 70B views a day and 10,000 peak queries/s. AWS list prices as of 2026-11, illustrative. Transfer: 62 TB at $0.09 to $0.07/GB.
- **View log, $5,500** — 9 brokers × $0.408 × 730 h (msk-express-large) = $2,681. Writes: 213 TB × $0.01/GB = $2,129. Storage: 7 TB × $0.10/GB = $700.
- **Stream job, $2,800** — 33 units (one orchestrates) × $0.11 × 730 h = $2,650 (Flink pricing). Disk: 1,600 GB × $0.10 = $160. Savepoints: 3 × 170 GB × $0.023 = $12. Seed, once, extra: $43 per day of history.
- **Load balancer, $510** — $16 (alb-hour) + 85 capacity units × $0.008 × 730 h (alb-lcu) = $512.
- **Service and cache, $360** — service: 3 × (2 × $0.03238 + 4 × $0.00356) × 730 h (fargate-arm) = $173. Cache: 2 × $0.1264 × 730 h (ec-m7g-large) = $185.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — two engineers: six weeks to step 1, then two more.
- **Run** — one part-time engineer; shared on-call.
- **Watch** — list age over 45 s, job lag over 10 s, and checkpoint failures. Also p99 over 50 ms, 5xx over 0.1%, and the hottest partition over 10 MB/s.
- **Pages someone** — List age over 60 s: restart the job from its checkpoint. Job lag rising: add units before the log drops views. 5xx: check instances' lists, then the cache.

## How it grows
<!--meta block=growth-->

- **Step 1 · Count, rank, publish** — The view log, the seeded stream job with savepoints, and the ranking cache. One Top-K service instance reads the cache on each request. Meets FR-1 to FR-3 at 70B views a day. About $8,500 a month before transfer out.
- **Step 2 · Serve from memory** — At 10,000 queries/s, one instance carries half the load, and at K = 1,000 the cache node is outrun (Right-sizing). Copy the lists into memory, polled every 5 s. Add the load balancer and a second instance: about $570 a month.
- **Step 3 · Three zones** — One instance down at peak overloads the other and burns the monthly downtime budget (Right-sizing). With the one cache node down, lists age and a new instance has none. Add a third instance and a cache replica: about $150 a month. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

The biggest flaw: the counts live only in the stream job and its backups. A lost checkpoint makes answers late for about 6 hours. Losing the savepoints too means a new seed. Every seed misses exactness for views near its cut (dive 3).

### What it buys
<!--meta polarity=pro-->

- **Reads never touch the counts.** A query slices a list in memory.
- **Queries outlive counting.** A stopped job ages the answer, never fails it.

### What it gives up
<!--meta polarity=con-->

- **Only the chosen buckets.** No sliding windows or custom periods.
- **One partition caps one video.** Past the Right-sizing ceiling, it saturates.
- **Duplicates upstream count twice.** The design counts what the log holds.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Pre-sum before you group by video** — A viral video costs about one update per 5 s tick, not one per view.

- **Merge each shard's own top list** — The merge takes the best K.

  ```typescript
  type Entry = { videoId: string; views: number };

  function globalTopK(shardLists: Entry[][], k: number): Entry[] {
    return shardLists
      .flat()
      .sort((a, b) => b.views - a.views || (a.videoId < b.videoId ? -1 : 1))
      .slice(0, k);
  }
  ```

### Bad
<!--meta polarity=bad-->

- **A sliding window for every range** — Subtracting a month's views as they leave keeps them all in state.
- **A frequency sketch as the whole answer** — It holds no video ids, and its counts are estimates.

## Use cases
<!--meta block=usecases-->

- **A most-viewed list over a high-rate event stream** — Your trending page ranks billions of rows a visit: rank in the stream.
- **Leaderboards over calendar periods** — Rankings reset each day or month; each clock bucket keeps one running count.
- **Ranked suggestions for a prefix search** — Rank per prefix, not in one global list. Feed each prefix's top K into its [trie](../patterns/distributed/coordination/trie.md) node.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — counts views per window ahead of time and serves a cached list, which the freshness budget allows.
- **Senior** — sizes the write rate against one node, pre-sums to absorb hot videos, and argues why the shard-list merge is exact.
- **Staff+** — keeps ranking out of the request path, makes replay safe with checkpoints and newer-only writes, and prices sliding windows in state.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Trie](../patterns/distributed/coordination/trie.md) — The top-K most frequent items can feed the ranked suggestion lists of a prefix tree

**Exposed to**

- [Cache Stampede](../hazards/cache-stampede.md) — A cache filled on a miss would send every request for a window to recompute at once; lists published ahead and never expiring avoid it.
- [Hot Key](../hazards/hot-key.md) — A few viral videos take most views, so the writer that owns their counters cannot keep up; batching in the stream job absorbs them.

**Demonstrates**

- [Refresh-Ahead](../patterns/caching/refresh-ahead.md) — the stream job republishes each window's list every 10 s, so no entry ever expires cold and the Top-K service only reads lists
- [Batching](../patterns/concurrency/batching.md) — each log reader pre-sums views per video over a 5 s tick and sends one partial sum instead of thousands of per-event increments
- [Sharding](../patterns/distributed/routing/sharding.md) — ingest consumers and the count state are partitioned by video ID, like the log, and ranking splits into 32 rank shards
- [Scatter-Gather](../patterns/messaging/scatter-gather.md) — the stream job keeps an exact top 1,000 per rank shard, and the global top-K is rebuilt by merging the partials
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — a running count per clock bucket feeds published lists, so every windowed query slices a finished list rather than an on-demand scan
- [Sliding Window](../patterns/distributed/coordination/sliding-window.md) — the ranking uses clock buckets, not sliding windows, which would hold 43,200× the state for a month

<!-- relationships:end -->
