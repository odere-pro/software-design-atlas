---
title: Instagram
description: Serve a 500M-user chronological feed in under 500 ms by precomputing feeds on write and pushing media to the edge
area: designs-intermediate
owner: Oleksandr Derechei
tags: [scalability, read-optimization, latency]
status: stable
aliases: [IG]
solves: [my feed takes seconds to load because I recompute it from every account a user follows on each request, one popular account posts and it triggers millions of feed writes that grind my system to a halt, users far from my storage region wait several seconds for photos and videos to appear, uploading a multi-gigabyte video in a single request fails and hammers my application servers, every popular post gets re-queried independently by millions of separate feed requests]
asks: [How do I build a photo sharing app where people follow accounts and scroll through their newest posts?, "Design a social network where users post pictures and videos, follow others and see a home timeline by time.", How would I make an app where friends share pictures and see each other's latest ones?, How do I mix fan-out-on-write for ordinary accounts with read-time merging for celebrities in a media timeline with CDN delivery?]
---

# Instagram

A photo and video sharing platform where people post media, follow each other, and scroll a chronological feed.

## Understanding the problem
<!--meta block=description-->

You build three calls: post a photo or video, follow an account, and read a feed of followed accounts' posts. The hard parts: a feed page in milliseconds, and a post that reaches millions of followers within minutes. Media must also load fast everywhere and never be lost.

## Explained
<!--meta block=explain-->

Instagram builds each feed when someone posts, not when a follower reads. A worker adds the post's id to each follower's stored, time-ordered list; a read takes one slice. Huge accounts' posts merge in at read time. Build on write when reads far outnumber posts. Media skips your app servers: it goes to object storage and comes from edge caches.

**Example.** A friend with 300 followers posts: the id enters 300 lists, yours included. A star with 200 million followers posts: it enters one, the star's own. Your refresh merges both by time.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Create a post: one photo or video of at most 4 gigabytes (GB). Its caption has at most 2,200 characters.
2. Follow and unfollow a user, one-directionally. Within 2 minutes the account's newest 20 posts enter your feed, or its posts leave it.
3. Read a feed of the newest 200 posts from the accounts you follow, newest first, paged by cursor. No post repeats or is skipped while new posts arrive. A rebuilt feed is thinner (dive 4).

Out of scope: likes, comments, search, stories, live video, private accounts, editing or deleting a post, and a bound on media processing time.

### Non-functional
<!--meta requirement=nfr-->

- **Freshness** — a post reaches 99% of followers' feeds within 2 minutes once its media is processed.
- **Feed latency** — a feed page in under 500&nbsp;ms at p99, at the server.
- **Media latency** — first byte of any post's media under 200&nbsp;ms at p95, on every continent.
- **Availability** — 99.95% of feed reads and media requests succeed each month; 99.9% of posts.
- **Durability** — a completed post and its media are never lost while the account exists.
- **Scale** — 500M daily users read the feed 5 times a day. They make 100M posts a day at 2 megabytes (MB) of media on average, and 50M follows and unfollows a day.

## Right-sizing
<!--meta block=sizing-->

- **Calls** — Reads: 500M × 5 ÷ 86,400&nbsp;s = **29,000 reads/s**; × 1.7 at peak (conv-peak-global): **49,000/s**. Posts: 100M ÷ 86,400 = **1,200/s**, **2,000/s** peak. Follows: 50M ÷ 86,400 = **580/s**; a star gaining 1M an hour (assumed) writes 280/s to its `follower_count`, under an item's 1,000 (ddb-partition-write).
- **Read-time assembly** — 200 followees (assumed) × 49,000 = **9.8M queries/s**, 245 × a table's default 40,000 reads/s (ddb-ondemand-table).
- **Fan-out** — 200 followers per fanned-out post (assumed): **390,000 entries/s** at peak, each an add, a trim and a wait (dive 4). At 10,000/s per vCPU (assumed): 39, plus 20% headroom = **48 vCPUs**, **480,000/s**; 18 four-vCPU workers hold it with a zone lost. Follow jobs run twice: 980/s at peak × 20 posts × 2 = 39,000 more. An unfollow removes its ids in one command.
- **Celebrity post** — 200M followers ÷ 480,000/s = **7 minutes**, past the 2-minute bound. Peak fan-out and follow jobs leave 51,000/s: 6.1M in 120&nbsp;s, about 60 posts at once from accounts of **100,000 followers**, the celebrity threshold.
- **Feed memory** — 7-day actives are 1.4 × daily (assumed): 700M feeds × 200 entries × 80&nbsp;B (assumed) = 11.2 terabytes (TB). The `celebs` sets add 0.35&nbsp;TB: **11.55&nbsp;TB**. At 19&nbsp;GB per 26&nbsp;GiB node: **608 shards**. At most 700M × 10 followed (assumed) ÷ 100,000 = 70,000 celebrity lists: 1.1&nbsp;GB.
- **Feed-cache load** — 390,000 × 3 = 1.17M fan-out commands/s. Plus 49,000 feed reads and 490,000 celebrity-list reads (10 per feed): 1.71M ÷ 608 = **2,800/s per node**, under our target of 72,000 (cache-node-ops).
- **Hot post** — 40% of daily users follow the top account (assumed). Its newest post gets **19,600 reads/s**: 9,800 read units, over a partition's 3,000 (ddb-partition-read). The cache holds 48 hours: 200M × 1&nbsp;KB = **200&nbsp;GB**, 12 shards. Pages default to 20: 49,000 × 20 = **980,000 lookups/s** over 24 nodes: 40,800/s each, under 72,000. At a 90% hit ratio (assumed), 98,000 misses × half a read unit = **49,000 read units/s**.
- **Rebuilds** — 5% of daily users back after a week (assumed) = 290/s, × 1.7 = **490/s** at peak. A lost shard adds 49,000 ÷ 608 = **81/s**. A rebuild is a follow-list query, then a post-index query and a flag read per followee, half a unit each: about 200 units. A cap of 36/s an API instance, **900/s**, or 576/s with a zone lost, costs 180,000 units/s; with cache misses **230,000**. The list, then 400 reads, 100 at a time, take 5 × 50&nbsp;ms, the rest 30&nbsp;ms (assumed): **280&nbsp;ms**.
- **Media** — 100M × 2&nbsp;MB = 200&nbsp;TB a day, plus half for variants (assumed): **300&nbsp;TB a day**, **110 petabytes (PB) a year**. Viewing: 500M × 100 views (assumed) × 500&nbsp;KB = **25&nbsp;PB a day**; 2&nbsp;MB originals make it **100&nbsp;PB**. Processing: 1,200/s × 3.3 vCPU-seconds (assumed) ÷ 16 vCPUs = **250 machines**, 410 at peak.
- **Distance** — 16,000&nbsp;km is a **160&nbsp;ms** round trip, so the edge must answer 95% of media requests. A photo in 3 widths with 200 viewers behind 2 regional caches (assumed) misses 6 times: **97%** hits. Posts under 120 viewers miss the bound; busier ones keep the total above 95%.

## Core entities
<!--meta block=entities-->

A `post_id` is a time-ordered 64-bit id in 19 fixed-width digits. Braces in a key pick its cache slot, so a user's keys share one.

- **User** — `user_id`, username, `follower_count`, a `celebrity` flag.
- **Post** — keyed by `post_id`: `author_id`, caption, `created_at`, `completed_at`, `status` (`pending` or `complete`), `upload_id`, media keys. Indexed by (`author_id`, `post_id`).
- **Follow** — keyed by (`follower_id`, `followee_id`); indexed by (`followee_id`, `follower_id`).
- **Media** — `{hash}/{post_id}/{variant}` in the object store, never changed. One hex digit, hashed from the id, spreads 8,000 peak writes/s: S3 promises 3,500/s a key range.
- **Feed** — `feed:{user_id}`, a sorted set of at most 200: member `post_id`, score `completed_at` in ms. It expires after 7 days unread. Trims and pages skip its marker entry: `building` while the set fills, then `ready`.
- **Celebrity list** — `recent:{author_id}`, the same shape without expiry, an account's newest 200.
- **Celebrities followed** — `celebs:{user_id}`, followed celebrities, expiring with the feed.
- **Cached post** — `post:{post_id}`, metadata expiring after 48 hours.

## The interface
<!--meta block=interface-->

`user_id` comes from the session token ([least privilege](../patterns/security/least-privilege.md)). Clients take the smallest photo width covering the screen.

```http summary="HTTP calls"
POST /posts { "media_type", "media_size", "caption" }
→ 201 { "post_id", "part_size": 16777216, "part_urls" }
→ 400 over an FR-1 limit

POST /posts/{post_id}/complete { "parts": [{ "n", "etag" }] }
→ 202 closed, on a repeat too; post pending until processed
→ 409 a part is missing; upload it again, or a new post after a day

POST /follows { "followee_id" } → 201, or 200 if already following
DELETE /follows/{followee_id} → 204

GET /feed?cursor={score}:{post_id}&limit=20 (limit ≤ 50)
→ 200 { "posts": [{ "post_id", "author_id", "caption", "completed_at",
  "media": { "320": url, "640": url, "1080": url } or { "playlist": url } }],
  "next_cursor": "{score}:{post_id}", "refreshing": false }
→ 503 Retry-After: 1, a feed shard is failing over
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The board: uploads bypass the API; processing and fan-out run off the request."
flowchart TB
    Client["Client"]
    Edge["Edge · cdn"]:::ext
    GW["Gateway · api-gateway"]
    API["API service"]
    Obj[("Object store")]
    Proc["Media processor"]
    JQ[["Job queues · message-queue"]]
    W["Fan-out workers · competing-consumers"]
    DB[("Posts DB")]
    FC[("Feed cache · materialized-view")]
    PC[("Post cache · cache-aside")]
    Client -->|"API calls"| GW
    GW -->|"balanced calls"| API
    Client -->|"1 · upload parts"| Obj
    Client -->|"media GET"| Edge
    Edge -->|"miss"| Obj
    API -->|"sign parts; 2 · close upload"| Obj
    Obj -->|"3 · original created"| JQ
    JQ -->|"4 · media event"| Proc
    Obj -->|"original"| Proc
    Proc -->|"5 · variants"| Obj
    Proc -->|"6 · mark complete"| DB
    Proc -->|"7 · fan-out job"| JQ
    API -->|"follow, unfollow, switch, list-fill jobs"| JQ
    JQ -->|"8 · job"| W
    W -->|"split, repeat, list-fill jobs"| JQ
    W -->|"9 · followers, flag; for other jobs, follow edge and newest posts"| DB
    W -->|"10 · add id to feeds"| FC
    API -->|"posts, follows, count, misses"| DB
    API -->|"feed, celebrity lists"| FC
    API -->|"post metadata"| PC
    classDef ext stroke-dasharray:4 4;
```

### Components & communication {#architecture-h3-1}

- **Client** — the user's device: FR-1 to FR-3.
- **Edge** — a [CDN](../patterns/distributed/routing/cdn.md). Forced by media latency.
- **Gateway** — a [load balancer](../patterns/distributed/routing/load-balancer.md) in the [API gateway](../patterns/distributed/routing/api-gateway.md) role. Forced by availability.
- **API service** — one stateless service; writes are few. Forced by FR-1 to FR-3.
- **Object store** — [object storage](../patterns/distributed/routing/object-storage.md) for media. Forced by media and durability. Rejected: media in the Posts DB, too large.
- **Media processor** — makes variants, then completes the post. Forced by FR-1.
- **Job queues** — at-least-once [message queues](../patterns/messaging/message-queue.md). Forced by freshness. Rejected: jobs in the API, which die with it.
- **Fan-out workers** — [competing consumers](../patterns/messaging/competing-consumers.md) that write feeds. Forced by fan-out.
- **Posts DB** — key-value store with indexes. Forced by durability. Rejected: a relational database; all access is by key.
- **Feed cache** — in-memory, replicated. Forced by feed latency.
- **Post cache** — in-memory, least-recently-used eviction. Forced by the hot post.

## Deep dives
<!--meta block=deepdives-->

### 1 · Every feed within 2 minutes → NFR: freshness

**[Fan out](../patterns/messaging/fan-out.md) each post to feeds on write.**

1. A worker reads the author's `celebrity` flag. If set, it adds the id to `recent:{author_id}`, trims that to 200, and stops.
2. Otherwise it pages the follower index, one job per 10,000 followers. Every run reads them again.
3. For each follower it adds the id scored by `completed_at` and trims the feed, pipelined. A retry changes nothing.

- **Follow and unfollow.** The API enqueues a job, then writes or deletes the follow edge, so a crash leaves no edge without a job. If the edge changed, it moves `follower_count` by 1. A crash can lose that; the count only sets the flag. The job reads the edge, so a late one applies the current state. With an edge, it adds the account's newest 20 complete posts, or a celebrity to `celebs`. With none, it removes the newest 200 posts and the `celebs` entry. It can precede the edge write, or a running fan-out can add a post back, so it repeats a minute later. A worker stalled longer leaves a post until trimmed.
- **Threshold.** The flag sets at the Right-sizing threshold and clears 10% below, against flapping. Each switch runs a job. Up: set the flag, fill `recent:{author_id}`, add the account to followers' `celebs`. With the flag first, a follow or rebuild meanwhile sees it. Down: clear the flag, add the ids in `recent:` to followers' feeds, remove it from `celebs`, delete the list. Lower it if fan-out nears the bound; raise it if merges slow.

### 2 · A feed page under 500&nbsp;ms → NFR: feed latency

**Serve a page in four round trips of a few&nbsp;ms: feed range, celebrity lists, cached metadata, Posts DB for misses.** Rebuilds, 1% of reads, take 280&nbsp;ms.

- **Keyset cursor.** Range down from just past the cursor's (score, post id). A rank offset repeats items as new posts land. One gap in FR-3: a post fanned out late, above the cursor, shows only on refresh.
- **Celebrity merge.** Pipeline the feed range and `celebs`, then up to a page of each named `recent:` list, per shard. Merge by (score, post id), dropping duplicates. Lists are cached; the top one exceeds a partition's ceiling.
- **Hydration.** Pipeline up to 50 single-key reads from primaries and replicas, as each post has its own slot. Batch-get misses and write them back ([cache-aside](../patterns/caching/cache-aside.md)). Rejected: one metadata hash, on one slot.

### 3 · Media near the viewer → NFR: media latency

**Serve media from edge caches, which keep it a year.** A miss goes to a regional cache, whose hits count as edge hits. Under 95% hits, drop a photo width. The bound holds over all media requests, not each post's (Right-sizing). Rejected: a bucket per continent; S3's first byte alone takes 100–200&nbsp;ms.

### 4 · Staying up → NFR: availability

**Spread every tier over three zones; degrade a lost feed.** Rejected: a second region, doubling feed memory. A store outage fails posts with 503. A backlog delays feeds.

- **A failover replica per shard in another zone; no eviction.** Copying lags, so a worker deletes a job once `WAIT` shows its writes on replicas, skipping shards with none in sync. A full shard refuses writes and alarms.
- **Workers never create a feed.** Their scripts skip a user with no feed, as do a rebuild's once it has set the marker. A read or fan-out job that misses a `recent:` list creates it with a `building` marker, expiring in a minute in case the fill crashes. A queued job adds the newest 200 complete posts, sets `ready` and removes the expiry.
- **Lost or expired feed.** A read creates the feed with the same marker and expiry, and workers add posts completed meanwhile. The read adds each followee's newest 3 complete posts and fills `celebs` from the follow list and flags. Last, it turns a `building` marker to `ready` and sets the 7-day expiry. An empty feed keeps its marker. Over the Right-sizing cap, the page is empty; while `building`, it holds only posts of celebrities in `celebs`. Both set `refreshing: true`.

### 5 · No upload lost → NFR: durability

**Upload straight to object storage; the server decides when a post is complete.** Rejected: the client, which cannot prove it.

1. `POST /posts` writes the post `pending` and returns pre-signed part URLs, each a timed [valet key](../patterns/distributed/routing/valet-key.md).
2. `POST /posts/{post_id}/complete` closes the upload; the store emits an event for originals only. On a repeat, the API answers 202 if the original exists. The processor writes variants, sets `complete` conditionally, enqueues fan-out, then deletes the event.

- **Failures.** For a complete post's repeated event, the processor only enqueues fan-out. After five failed decodes, it drops the event and alarms; the post stays `pending`. A lifecycle rule aborts day-old uploads; a daily job deletes `pending` posts over three days old with no original.

### 6 · What sets the size → NFR: scale

**[Shard](../patterns/distributed/routing/sharding.md) the feed cache by key, sized by memory.**

A raised quota allows 500 nodes an ElastiCache cluster, replicas included. We need 1,216, so hash(braced id) mod 3 picks one of three clusters. Before adding shards, shorten the 7-day window.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Edge** — CloudFront with regional caches, quotas raised to 4&nbsp;Tbps and 1M requests/s; or own Varnish servers on every continent.
- **Gateway** — Application Load Balancer, or Envoy.
- **API service** — Elastic Container Service (ECS) on 25 c8g.xlarge, or Kubernetes; with a zone lost, 770 pages/s per vCPU at peak (assumed).
- **Object store** — S3, aging after 90 days to Glacier Instant Retrieval, read in milliseconds; or Ceph.
- **Media processor** — libvips and FFmpeg on ECS, 250 c8g.4xlarge, 410 at peak; or Kubernetes.
- **Job queues** — SQS, or RabbitMQ.
- **Fan-out workers** — ECS on 18 c8g.xlarge, or Kubernetes.
- **Posts DB** — DynamoDB on-demand, reads raised to 230,000/s, point-in-time recovery; or Cassandra.
- **Feed cache** — ElastiCache for Valkey, 608 cache.r7g.xlarge primaries and 608 replicas; or Valkey.
- **Post cache** — the same, 12 primaries and 12 replicas.

### Cost
<!--meta polarity=cost-->

- **About $18.5M a month** — in month 12; AWS list prices as of 2026-11.
- **Edge, $16.7M** — 760&nbsp;PB a month × $0.020 top tier (`cf-out-us`) = $15.2M, plus 1.52T requests (`cf-https`) = $1.5M. All at the United States price; India's $0.072 raises it.
- **Object store, $1.3M** — the newest 27&nbsp;PB × $0.021 (s3-std-gb) = $570k, and 83&nbsp;PB aged × $0.004 = $330k. Requests add $140k; aging 12B files a month (four a post, assumed), $240k. Aged reads, $0.03 a GB, are extra.
- **Caches, $320k** — 1,240 nodes × $0.3496 × 730&nbsp;h (ec-r7g-xlarge).
- **Everything else, $181k** — media processor $116k (ec2-c8g-4xlarge), Posts DB $46k, queues, load balancer and compute $19k.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — eight engineers, 12 weeks to step 1.
- **Run** — three engineers; six on call.
- **Watch** — oldest fan-out job over 60&nbsp;s; feed p99 over 400&nbsp;ms; rebuilds at the cap; failed decodes. Edge hits under 95%; shard memory over 80%; store throttling.

## How it grows
<!--meta block=growth-->

- **Step 1 · Stored feeds, one service** — The board minus the post cache; a job completes posts, the edge serves originals. Holds while the top post is under 3,000 read units/s.
- **Step 2 · A post cache** — At that ceiling, add it: about $6k a month.
- **Step 3 · Media variants** — Originals cost about $61M a month at the edge. Variants cut egress to a quarter, for about $600k a month in month 12 with storage.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**Biggest flaw: feeds live in memory, so users wait as a lost shard is rebuilt.**

### What it buys
<!--meta polarity=pro-->

- **One range per read.** No query per followee.

### What it gives up
<!--meta polarity=con-->

- **Thin rebuilt feeds.** A rebuild keeps 3 posts per ordinary followee.
- **Two feed paths.** Each followed celebrity adds a read per page.
- **Slow media on small posts.** Posts under 120 viewers miss the bound.
- **One region.** A region outage stops posting and feeds.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Fan out an ordinary author** — One range per read.
- **Upload in parts** — A drop costs one part.

### Bad
<!--meta polarity=bad-->

- **Fan out a celebrity** — Millions of writes delay queued posts.
- **Archive to slow storage** — Old posts load in minutes.

## Use cases
<!--meta block=usecases-->

- **Reads far outnumber posts** — Users refresh often and accept delay.
- **A few giant accounts** — Up to 200M followers make each a [hot key](../hazards/hot-key.md).
- **Large uploads from phones** — Gigabytes over weak links.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — builds the calls; fans out on write; uses an edge.
- **Senior** — sizes fan-out; argues the threshold; designs keyset paging.
- **Staff+** — shows memory sets the shard count; walks a lost shard.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Hot Key](../hazards/hot-key.md) — A top account's newest post is read 19,600 times a second, over one partition's ceiling, so it lives in the post cache.
- [Thundering Herd](../hazards/thundering-herd.md) — One celebrity post triggers 200M feed writes at once and stalls the queue; the follower threshold is the mitigation.

**Demonstrates**

- [Fan-Out](../patterns/messaging/fan-out.md) — a new non-celebrity post is fanned out on write, adding its id to each follower's precomputed feed
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — each user's Valkey sorted-set feed is an incrementally maintained projection, ready to slice in one call
- [Message Queue](../patterns/messaging/message-queue.md) — fan-out runs as jobs on a queue, one per 10,000 followers, so follower writes stay off the post's critical path
- [Cache-Aside](../patterns/caching/cache-aside.md) — post metadata is served from per-post Valkey keys kept 48 hours; only misses are batch-fetched from DynamoDB and backfilled
- [Valet Key](../patterns/distributed/routing/valet-key.md) — POST /posts returns scoped, time-boxed pre-signed part URLs so the client uploads media straight to S3
- [Object Storage](../patterns/distributed/routing/object-storage.md) — media bytes live in S3 rather than the database, referenced from post metadata by object key
- [CDN](../patterns/distributed/routing/cdn.md) — media is fronted by edge caches so photos and videos are served from a location near each viewer
- [Sharding](../patterns/distributed/routing/sharding.md) — the feed cache is partitioned by user id across 608 shards, a count set by memory rather than load
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — a fleet of fan-out workers drains the job queue in parallel, each job adding the new post id to up to 10,000 followers' feeds
- [Least Privilege](../patterns/security/least-privilege.md) — The follower id comes from the session token, never the request body, so a caller cannot write follow edges for someone else
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — Clients hit a gateway that routes to one stateless API service, which checks sessions and signs uploads
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — The stateless API service scales by instance count behind a load balancer, so no client depends on one instance

<!-- relationships:end -->
