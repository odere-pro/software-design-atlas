---
title: Facebook News Feed
description: Assemble each user's reverse-chronological feed at two-billion-user scale by mixing fan-out-on-write with fan-out-on-read
area: designs-intermediate
owner: Oleksandr Derechei
tags: [scalability, read-optimization, asynchrony]
status: stable
aliases: [news feed, social feed, timeline]
solves: [my feed takes seconds to load because I recompute it from scratch on every request, assembling one feed means querying the hundreds of people someone follows and merge-sorting all their posts, "when a user with millions of followers posts, I would have to write to millions of feeds at once", a single viral post gets hammered so hard that one database shard falls over while the rest sit idle, build a home feed that shows each user the latest posts from every person they follow]
asks: [How do I build a home page listing friends' newest updates without collecting them all at page load?, "Design a social network where people post updates, follow others and scroll through what their friends shared recently", How does a social app show me what my friends just posted so fast?, Should we precompute home pages on write for ordinary authors and merge celebrity posts at read time from a cache?]
---

# Facebook News Feed

A social news feed shows a user the recent posts of everyone they follow, newest first, with infinite scroll. At two billion users the whole design turns on one word — fan-out. Do you assemble each feed when a post is written, when it is read, or in a blend of the two?

## Understanding the problem
<!--meta block=description-->

A news feed shows each user the recent posts of the accounts they follow, newest first. Get the followed accounts, get their posts, sort by time: simple until one reader follows thousands of accounts or one author has millions of followers. Either extreme turns one request into thousands of operations, called fan-out.

## Explained
<!--meta block=explain-->

A news feed builds each reader's list ahead of time. On each post, workers write an entry per follower ([fan-out on write](../patterns/messaging/fan-out.md)). A read is then one query, however many accounts the reader follows. Read-time assembly sends one query per account a page, so choose this once readers follow hundreds. Skip accounts with too many followers, and merge their posts at read time.

- **Write amplification.** One post is one write per follower: the largest cost after data transfer.
- **Celebrity merge.** Skipped accounts add cache reads to each page.
- **Delay.** A post reaches followers within a minute.

**Example.** You follow 2,000 accounts, one with 90 million followers. A friend with 300 followers posts: workers write 300 entries. The big account posts: workers write none, and your page merges its cached posts.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Create a post. The call returns the post id.
2. Follow another user. Following the same user twice leaves one follow.
3. View a feed of posts by followed accounts, newest first, 20 a page. After you follow an account, its 10 newest posts join your feed. Accounts above the follower cutoff show their 50 newest posts, at most 100 such accounts a reader.
4. Page back with a cursor through the 200 newest posts of the last 7 days. No post is shown twice or skipped within those caps.

Out of scope: unfollow, edit and delete, likes, comments, private posts, ranking, ads. Users arrive authenticated, and signup elsewhere creates each Account row.

### Non-functional
<!--meta requirement=nfr-->

- **Availability** — 99.9% of feed reads and 99.9% of post calls succeed each month. A stale or partial feed counts as success.
- **Freshness** — a post reaches every follower's feed within 60 seconds, for 99% of posts.
- **Latency** — p99 under 500 ms for a feed page and for a post call.
- **Scale** — 2B users, 1B active a day. Each active user opens the feed 5 times and loads 2 pages an open. 100M posts and 50M follows a day. A user follows 100 accounts on average and at most 5,000. An account has up to 100M followers.
- **Retention** — posts are kept for ever.

## Right-sizing
<!--meta block=sizing-->

**Assumed, to load-test.** Sizes: follower item 100 B, feed entry 150 B with store overhead, post body 1 KB. Rates a second: 5,000 feed writes a worker; 1,000 pages or write calls a service machine. Load: a 95% cache hit rate; 100,000 accounts above the cutoff, 200,000 followers each on average. That is 20B follows / 2B users = 10 celebrities a reader. A key in brackets names a sourced figure.

**Rates.** 1B × 5 × 2 = 10B pages a day, 115,741 a second. Peak is 1.7 times that, as time zones spread users (conv-peak-global): 197,000. Posts peak at 1,968 a second, follows at 984.

**Fan-out writes.** 100M posts × 100 followers = 10B entries a day, if all accounts post equally often (assumed), ignoring the cutoff. Backfill adds 50M × 10 = 0.5B. That is 10.5B a day, 207,000 a second at peak. Workers: 207,000 / 5,000 = 42; 63 cover a lost zone of 3. Jobs: 100M post, 50M backfill and at most 1M continuations, one per 10,000 of the 10B entries. That is 151M a day, 13.6B queue requests a month at 3 each.

**Cutoff.** A follower page of 1 megabyte (MB) holds 10,000 items and takes 2 s to write. 100,000 followers need 10 pages, 20 s. The other 40 s allow 10 queue waits of 4 s, one a page.

**Feed store.** 10.5B entries a day for 7 days = 73.5B × 150 B = 11 terabytes (TB). A page is 20 entries, 3 KB. DynamoDB bills a stale-tolerant read of up to 4 KB as 0.5 unit.

**Cache.** A page reads 20 bodies, 10 recent lists and 1 celebs list: 31 operations. 197,000 × 31 = 6.11M a second. A node does 72,000 or more (cache-node-ops). The hottest post adds 16,700 to each shard with one of its 4 copies (dive 4), 22,200 with one down. Keep a shard under 49,800: 6.11M / 49,800 = 123 shards at 49,700. A day of bodies is 100 gigabytes (GB), against 1,599 GB of memory. 5% of bodies miss: one post-store read a page. Each open refills the celebs list once (assumed): 98,400 reads a second, 49,200 units.

**Hot post.** 100M followers, 20% opening in 5 minutes: 20M / 300 s = 66,667 reads a second on one key.

**Machines and graph.** Feed Service 197,000 / 1,000 = 200; 300 cover a lost zone. Write Service 2,952 / 1,000 = 3, doubled for 3 zones. Follows: 2B × 100 = 200B edges × 100 B = 20 TB, 40 TB with the followed-index.

## Core entities
<!--meta block=entities-->

- **Post** (post store, key `postId`, a random, time-ordered id) — `{creatorId, createdAt, content}`. Index `creator-index` on `(creatorId, createdAt)`.
- **Account** (follow store, key `userId`) — `{followerCount, celebrity, crossing}`. `crossing` is set at the follower cutoff, `celebrity` once the edges are marked (dive 2). While `crossing` is false, one transaction creates the edge and raises `followerCount`. It fails if the edge exists, so a repeat counts nothing. It also fails if `crossing` changed since the read or another follow of the account is running. The service rereads and retries for up to 500 ms, then returns 503. At 20 ms each (assumed), that starts above 50 follows a second of one account, outside NFR-1. `crossing` is never unset. A follow that reads it as set writes only the edge, if absent, without this limit.
- **Follow** (follow store, key `(followerId, followedId)`) — `{createdAt, celeb}`. `celeb`, empty until the account has `crossing`, is `{createdAt}#follow` or `{createdAt}#job`, by its setter (dive 2). Index `followed-index` on `(followedId, followerId)`, with both fields. Index `celeb-index` on `(followerId, celeb)` holds only edges with `celeb`.
- **FeedEntry** (feed store, rebuildable, key `(userId, createdAt#postId)`) — `{expiresAt = createdAt + 7 days}`.
- **Cache keys** — `post:<postId>`, or `post:<postId>#n` for a celebrity post's 4 copies. An account's 50 newest `(postId, createdAt)` are `recent:<creatorId>#n`, in 8 copies. A reader's celebrity ids are `celebs:<userId>`.

## The interface
<!--meta block=interface-->

```http summary="HTTP — post, follow, read"
PUT /posts/{postId}
{ "content": "..." }
→ 201 { "postId": "...", "createdAt": "..." }  // 200 on a repeat, which queues the job again
→ 503  // not stored or job not queued: repeat

PUT /users/{userId}/follow
→ 204  // a repeat adds no edge, queues the job again; 404 unknown user
→ 503  // as for a post

GET /feed?pageSize=20&cursor={entryPos}_{celebPos}_{served}
→ 200 { "items": [ { postId, creatorId, createdAt, content } ], "nextCursor": "..." | null }
→ 400  // pageSize over 20 or a bad cursor
→ 503  // a store read failed: repeat
```

The client chooses `postId`, and the store writes a post only if that id is absent. A repeat keeps the stored post. The job and cache copies use its fields, not the request's. The cursor holds `served`, the count sent so far, and two `(createdAt, postId)` positions: for stored entries and for celebrity posts. The next page takes strictly older items from each. A merged page, whose celebrity merge met its deadline (dive 1), moves both positions down to its oldest item, never up. A null `nextCursor` follows 200 items or a merged page under 20.

## How the system is built
<!--meta block=architecture-->

- **Client** — calls through a load balancer.
- **Write Service** — stateless; stores posts and follows, queues jobs, copies celebrity bodies. Joined with reads, a page surge slows posts past 500 ms (NFR-3) and a read deploy drops writes.
- **Feed Service** — stateless; builds a page. FR-3; without it clients merge the stores.
- **Post store** — posts and the `creator-index`. FR-1, FR-3. A cache loses posts on a restart.
- **Follow store** — accounts and follows. FR-2; gives workers followers, and readers celebrities. Rejected: edges in the Post store, keyed for posts.
- **Fan-out queue** — holds jobs. NFR-1, NFR-2. Rejected: fan-out inside the post call, which a crash loses.
- **Fan-out workers** — 63 write entries. Without them feeds stay empty.
- **Feed store** — entries per user, one query a page. NFR-3.
- **Post cache** — bodies and lists, on 123 shards.

```mermaid caption="Workers write feed entries from queued posts; a page joins one store query with cache reads."
flowchart TB
    Client["Client"]
    WS["Write Service"]
    FS["Feed Service"]
    PostDB[("Post store")]
    FollowDB[("Follow store")]
    Queue[["Fan-out queue"]]
    Workers["Fan-out workers"]
    FeedDB[("Feed store")]
    Cache[("Post cache")]
    Client -->|"PUT /posts, PUT follow, by load balancer"| WS
    Client -->|"GET /feed, by load balancer"| FS
    WS -->|"store post"| PostDB
    WS -->|"store follow, count"| FollowDB
    WS -->|"fan-out, backfill, flag jobs"| Queue
    WS -->|"celebrity body copies"| Cache
    Queue -->|"deliver job"| Workers
    Workers -->|"read followers, set flags"| FollowDB
    Workers -->|"queue next page"| Queue
    Workers -->|"read newest posts"| PostDB
    Workers -->|"write entries"| FeedDB
    FS -->|"read entries"| FeedDB
    FS -->|"bodies, recent lists, celebs"| Cache
    FS -->|"on a miss"| PostDB
    FS -->|"celebs on a miss"| FollowDB
```

**Where each requirement lands.**

- **FR-1** — Write Service, Post store. **FR-2** — Write Service, Follow store. **FR-3** — Feed Service, Feed store, backfill (dive 2). **FR-4** — entry key and cursor, except late posts (dive 3).
- **NFR-1** — fallbacks and repeatable writes (dive 1). **NFR-2** — queue, workers and the cutoff (dive 2). **NFR-3** — one query plus parallel cache reads (dive 3). **NFR-4** — shards, quotas and hot copies (dive 4).

## Deep dives
<!--meta block=deepdives-->

### 1 · Staying available → NFR: availability

**Decision:** a page does without celebrity posts or a cache shard. Every write is safe to repeat.

- **Reads.** The celebrity merge has a 150 ms deadline. Past it, the page holds only stored entries and moves only `entryPos`. `celebPos` stays, or is the call's time on a first page. The next page merges from there: missed posts come late. A celebrity post made before its author's crossing ended (dive 2) also has an entry. The next page queries the feed store between the two positions and drops those posts, already shown. If the feed-store query or a post-store body read fails, the call returns 503. DynamoDB commits to 99.99% a month, above NFR-1. If a cache primary is down, its replica in another zone is read (Lettuce client setting `UPSTREAM_PREFERRED`). A lost zone moves 41 shards to replicas, at 49,700 reads each. If both are down, the post store serves bodies: 1/123 of 3.94M reads a second is 32,000, or 16,000 units. For a celebrity object the reader picks another copy, as one hot item can pass a partition's 3,000 units.
- **Writes.** A call stores its item, then queues the job. If a client gives up after a 503, the post, or the follow's 10 posts, misses feeds; accepted. A crashed worker's job returns on a timeout and repeats its page.
- **Rejected:** strongly consistent reads: twice the units, not needed for NFR-2.

### 2 · Reaching followers within a minute → NFR: freshness

**Decision:** workers write each post into followers' feeds, for accounts under 100,000 followers. A post's pages run in turn, so 100M followers take 10,000 × 2 s: over 5 hours.

- **Job.** A worker drops the job `{postId, creatorId, createdAt}` if the Account has `celebrity` set. Otherwise it reads a page of the `followed-index`, writes one entry a follower, queues a continuation with the page's last key and deletes its message.
- **Order and repeats.** By its key, a repeated entry replaces itself and a late one lands in time order.
- **Backfill.** Following a non-celebrity queues a job that copies that account's 10 newest posts into the feed.
- **Crossing the cutoff.** A follow that reads 100,000 followers or more with `crossing` unset queues a flag job. If it is lost, the next follow requeues it. The job sets `crossing`. From then on a new follow sets its own `celeb`. The job pages through the `followed-index`, sets `celeb` on unmarked edges, and counts edges without `#follow`. The index lags the table, so a count under `followerCount` starts another pass. A full count sets `celebrity`, which alone stops fan-out. A post made in between is in feeds and merged live; the merge drops the repeat.
- **Rejected:** a per-user list with prepend, which keeps arrival order and lets a trim drop newer posts.

### 3 · Answering a page in 500 ms → NFR: latency

**Decision:** a page is one feed-store query, three rounds of cache reads and one merge.

- **Entries.** Query the reader's 20 newest entries older than `entryPos`, under 7 days old.
- **Celebrities.** In parallel, read `celebs:<userId>`, the 100 newest follows in the `celeb-index`. Then read `recent:<creatorId>#n` for each, keeping posts under 7 days and older than `celebPos`. One reader at a time refills a missed `recent` key from the `creator-index`. A miss on either list fills it for 30 s ± 10 s, so a new follow or post shows within 40 s.
- **Merge.** Sort entries and posts by `(createdAt, postId)`, drop repeats, keep 20. Read bodies in one multi-get, and misses from the post store. The p99 budget is 150 ms for the first reads, 20 ms for the merge and 100 ms a body read: 370 ms.
- **Late posts.** A post can land up to 60 s late (NFR-2). Above a reader's cursor, it is skipped until the next open, against FR-4. Rejected: hiding posts under 60 s old; it delays every post.
- **Rejected:** a query per followed account, 100 on average (19.7M a second); a cached page per reader, which every new post invalidates.

### 4 · Serving 2 billion users → NFR: scale

**Decision:** keep 4 copies of each celebrity post body and 8 of each `recent` list; readers pick one at random.

- **Copies.** The suffix `n` counts from 0 and skips a number whose key falls on a shard with a copy. A body copy also skips its author's `recent` shards, so 12 copies sit on 12 shards. All compute `n` from the slot map, which gives a key's shard. An open reads a body once and a list twice, so a copy adds 16,700. Its shard takes 66,300 reads a second, 71,900 with one body copy down. A celebrity post call writes 4 body copies before it returns.
- **Quotas.** Feed writes need 207,000 a second, 315,000 with 63 workers busy. Reads need 98,500 units on the feed store, 114,500 on the post store with a shard down, 49,200 on the `celeb-index`. All pass the 40,000 default for a table or index (ddb-ondemand-table). Before launch, raise them, and cache nodes to 246 (default 90) and EC2 vCPUs to 5,076 (default 5). Keyed by user, a feed partition takes far under 1,000 writes a second (ddb-partition-write).
- **Rejected:** replicating the whole cache, which multiplies memory for 100,000 accounts' objects; sharding alone, as the hottest shard passes 72,000.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Write and Feed Service** — 6 EC2 c8g.xlarge and 300 c8g.4xlarge in 3 zones behind an ALB, or Kubernetes pods.
- **Post store** — DynamoDB on demand, or Cassandra.
- **Follow store** — DynamoDB, or YugabyteDB, which has transactions across keys. 40 TB.
- **Fan-out queue** — SQS, or RabbitMQ.
- **Fan-out workers** — 63 EC2 c8g.xlarge in 3 zones, or Kubernetes jobs.
- **Feed store** — DynamoDB with expiry on `expiresAt`, or Cassandra. 11 TB.
- **Post cache** — ElastiCache for Valkey, 123 shards of cache.r7g.large with a replica in another zone, or Redis.

### Cost
<!--meta polarity=cost-->

- **About $568,000 a month** — AWS list prices as of 2026-11. Data transfer out is extra: 10B pages × 20 KB × 30 = 6,000 TB, about $304,000.
- **Feed writes, 35%** — 315B writes at $0.625 a million: $196,900.
- **Compute and cache** — Feed Service $139,800; workers $7,300; Write $700; 246 cache nodes $31,600.
- **Network** — load balancer, 6M GB at $0.008: $48,000. A page reads 32 KB of cache, at 1.2 KB a `recent` list (assumed). Two thirds cross zones: 6.4M GB at $0.01, $64,000.
- **Rest** — feed reads $19,000; post-store misses $19,000; `recent` refills $4,300; `celebs` refills $9,400. Storage $14,000, growing $750 a month; queue $5,400; post and follow writes $8,400.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — 4 engineers for 8 weeks, then 4 on call.
- **Watch** — queue age over 3 s; feed p99 over 400 ms; a shard over 72,000 operations a second; errors over 0.1%.
- **Pages someone** — queue age over 4 s: add workers. Shard lost: check post-store read quota.

## How it grows
<!--meta block=growth-->

- **Step 1 · Write-time fan-out for everyone** — one service, stores, queue, workers, no cache. It meets FR-1 to FR-4, except late posts.
- **Step 2 · A cache and a service split** — at the mean, 2.3M post-store body reads a second cost $375,000 a month. Add the cache; split reads from writes.
- **Step 3 · Skip large accounts** — a 100M-follower post takes over 5 hours. Add the cutoff, flag, `celeb-index` and live merge.
- **Step 4 · Copies of hot objects** — a viral post overloads one shard. Add copies (dive 4).

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **A page costs one query and parallel cache reads** — p99 stays under 500 ms at any follow count.
- **An ordinary post call does two writes** — store and queue.
- **A celebrity post costs 6 writes, not 100M** — 4 are cache copies.

### What it gives up
<!--meta polarity=con-->

- **Feeds hold 200 posts of 7 days** — deeper pages need read-time assembly.
- **Feed writes are 35% of the bill** — some for readers who never return.
- **Only the 100 newest celebrity follows show, 50 posts each** — the feed omits the rest (FR-3).
- **Delay** — up to 60 s; a scroll can skip a late post (FR-4).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Entries for ordinary authors** — A post to 300 followers is 300 entries.
- **Skip the 90-million-follower account** — Its post costs 0 entries.

### Bad
<!--meta polarity=bad-->

- **Fanning out every account** — A 100M-follower post takes over 5 hours, not 60 s.
- **Assembling at read time** — A reader of 2,000 accounts needs 2,000 queries a page; 500 ms fails.

## Use cases
<!--meta block=usecases-->

- **A photo app whose users follow hundreds** — A page is one query.
- **A sports app with a few huge clubs** — Merge them at read time.
- **A team feed that can lag a minute** — Workers fan out later.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — defines endpoints and data, and covers FR-1 to FR-4 with write-time fan-out.
- **Senior** — raises celebrities and hot keys unprompted, with cutoff and failure behaviour.
- **Staff+** — sets the cutoff from the worker write rate, orders the crossing to lose no post, and prices the design.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Hot Key](../hazards/hot-key.md) — A viral post's reads land on one postID; 4 copies on different shards spread them, and a reader picks one at random.

**Demonstrates**

- [Fan-Out](../patterns/messaging/fan-out.md) — precomputes each follower's feed at post time, the core write-time strategy of the design
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — the feed store's FeedEntry items are a maintained, reverse-chronological view of each user's feed keyed by userId
- [Message Queue](../patterns/messaging/message-queue.md) — post creation enqueues {postId, creatorId, createdAt}, so fan-out leaves the critical path and the write returns in milliseconds
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — a fleet of fan-out workers drains the queue in parallel, each writing a post into its followers' feeds
- [Idempotency](../patterns/messaging/idempotency.md) — at-least-once delivery plus the idempotent PUT /follow mean redelivered fan-out writes must be safe no-ops
- [Cache-Aside](../patterns/caching/cache-aside.md) — a post cache keyed by postId fronts the post store; posts are never edited, so its bodies need no invalidation
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — the Write and Feed services hold no per-request state, so each scales horizontally on its own
- [Replication](../patterns/distributed/coordination/replication.md) — the post cache keeps 4 copies of each celebrity post body on different shards, spreading a viral post's reads

<!-- relationships:end -->
