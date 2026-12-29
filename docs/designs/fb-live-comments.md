---
title: Facebook Live Comments
description: "Broadcast thousands of comments a second to millions of live viewers in under 200 ms, favouring availability over consistency"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [event-driven, latency, availability]
status: stable
aliases: [live comments]
solves: [thousands watch one live stream and every new comment must reach all of them within a fraction of a second, my clients poll for updates every few seconds and hammer the database with requests that almost always come back empty, a viewer who joins late scrolls back through older comments but pages shift as new ones keep arriving, one viral broadcast has hundreds of millions of watchers and an open connection for each melts my servers, a phone loses wifi for ten seconds and the user returns to a gap in the comments they cannot recover]
asks: ["How do I show what people type under a live video to everyone else watching, almost instantly?", Design a system where people watching a broadcast post short messages that pop up on every other viewer's screen., How do messages next to a live video show up for everyone at the same time?, "How do I fan out livestream chat over server-sent events, colocating viewers per video and replaying after a reconnect?"]
---

# Facebook Live Comments

Live Comments shows a running feed of viewer comments beneath a live video. Everyone watching sees each new comment within a fraction of a second, and late joiners can scroll back through what they missed. One comment goes to every viewer of its video, so the hard part is delivery, not storage.

## Understanding the problem
<!--meta block=description-->

Viewers of a live video post short comments that appear on every other viewer's screen at once. You design delivery that feels live, survives dropped connections, and holds one huge video without slowing the rest. Authorization and moderation are out of scope.

## Explained
<!--meta block=explain-->

A live-comments system saves each comment once, then pushes it down a connection that each viewer holds open. It uses [server-sent events](../patterns/messaging/server-sent-events.md) (SSE), a one-way stream over plain HTTP. The cost is [fan-out](../patterns/messaging/fan-out.md), one comment times its audience. Choose push, as live-speed polling turns every viewer into a stream of reads. Place the viewers of one video on as few servers as possible, so each server hears only the videos it serves.

**Example.** A viewer's train enters a tunnel for 5 s. On reconnect the browser sends the last comment id it showed, and the server replays the newer ones from memory.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A signed-in viewer posts a comment of 1 to 500 characters on a live video. It is stored, and the viewer gets back its id.
2. A watching viewer sees each new comment without refreshing while the video gets at most 20 a second. Above that, 20 a second are shown and the rest kept in history only.
3. A late joiner sees the newest 50 comments at once. The viewer pages back through all older ones, 20 at a time. New arrivals cause no repeats or gaps.
4. After a dropped connection, a viewer sees each comment shown during the gap once, up to the newest 200 kept. A longer gap is marked and readable through history.

Out of scope: replies, reactions, editing and deleting.

### Non-functional
<!--meta requirement=nfr-->

- **Latency** — a comment reaches each viewer's device within 200&nbsp;ms of being accepted, at p99, for viewers within 50&nbsp;ms one way of the region. The 201, a history page and the first 50 return within 500&nbsp;ms at p99.
- **Scale** — at peak, 1M live videos, 50M concurrent viewers and 30,000 comments a second in total. The hottest video has 10M viewers and 3,000 comments a second.
- **Availability** — 99.9% of posts succeed over a month. When a messaging server is lost, its viewers' feeds resume within 30&nbsp;s. A live comment missed in any failure stays in history.
- **Durability** — every acknowledged comment is readable in history for at least 30 days, then deleted.

## Right-sizing
<!--meta block=sizing-->

Peak is 1.7 × average, as viewers span time zones (conv-peak-global); the peak sizes the system, the average prices it. Ids in brackets name limits: stay under a comfort line; a ceiling is the hard cap. A month is 30.4 × 86,400 = 2,626,560&nbsp;s.

- **Writes** — **30,000/s** at peak, 17,600/s average, **46B a month**. Each takes one write unit at the average 300&nbsp;B; 500 four-byte characters take 3. Peak needs 5 relational primaries at ~6,000 row writes/s (pg-write-rows, comfort line), so use a partitioned key-value store.
- **Hot key** — the hottest video writes 3,000/s, 3 × the 1,000 writes/s one partition takes (ddb-partition-write, ceiling). Four buckets for the 2,980/s past the cap give **745/s each**.
- **Storage** — 46B × 300&nbsp;B = **14 terabytes (TB) a month**, kept 30 days.
- **Polling instead** — a poll every 200&nbsp;ms is 50M × 5 = **250M reads/s**.
- **Joins** — 50M ÷ 1,200&nbsp;s (a 20-minute watch, assumed) = **41,700/s**.
- **One server** — at most **50,000 connections**, under the 65,535 file-descriptor bound (conn-ws-host, comfort line). Capped at 20/s: 50,000 × 20 = **1M stream writes/s, 300 megabytes (MB)/s**. Assume 16 vCPUs do 1.5M/s, leaving a third for pings, seeds and accepts. Load-test it; lower the connection cap if it fails. One pass over 50,000 streams then takes 33&nbsp;ms. Uncapped at 3,000/s: **45 gigabytes (GB)/s**.
- **Fleet** — 40,000 connections a server on average. Bounded load (dive 2) stops at 1.25 × that, 50,000: **1,250 servers** at peak, 735 on average. Raise the EC2 quota above 1,250 × 16 = 20,000 vCPUs, to leave room for more. A surge past the spare 10,000 a server gets 503s until new ones start: add them before a big event.
- **Hottest video** — other viewers average 40M ÷ 1,250 = 32,000 of a server's 50,000. The video needs 10M ÷ 18,000 = **556 servers**. One bus shard sends 556 × 20 = **11,100 deliveries/s**, against 1.7M/s uncapped.
- **Bus** — at most ~60,000 counter calls (dive 3), 30,000 publishes, 420 registry calls and 8,300 subscribes and unsubscribes (2 a seed). Deliveries add ~38,000: 27,000 to ~1 server each, the hottest video's 11,100. Total: **~137,000 ops/s**, ÷ 72,000 a node (cache-node-ops, comfort low end) = 1.9. The hottest video's shard of 2 would take 74,000, so **3 shards** plus replicas.
- **Channels** — 1M, one a video; a partitioned log holds 200,000 partitions a cluster (kafka-partitions-cluster-zk, ceiling), so 5 clusters with no headroom. Shared partitions carry other videos' comments.
- **Store reads** — history pages, 10% of joins (assumed), eventual: 4,170 × 5 queries × 1 unit = 20,900/s. Seeds (dive 2) are also 10%, as most joins reach a server already holding the video. They read strongly: 4,170 × 15 units (60&nbsp;KB) = 62,600/s. The total, **83,500/s**, passes the 40,000 default (ddb-ondemand-table): raise it to 100,000.
- **Reconnect** — 50,000 viewers retrying over 1–10&nbsp;s: **~5,600/s**, seeding at most the lost server's ~800 videos (1M ÷ 1,250). A resume takes 10&nbsp;s without a ping + ≤ 10&nbsp;s wait + ~1&nbsp;s connecting = **21&nbsp;s**.
- **API** — 30,000 posts + 41,700 routes + 4,200 pages = 76,000/s ÷ 5,000 per 4 vCPUs (assumed) = **16** at peak, 9 average.
- **Latency** — count and write 20&nbsp;ms + publish 10 + server 66 + network 50 = **146&nbsp;ms**. On a server, a comment waits up to 33&nbsp;ms for the running pass; the next, 33&nbsp;ms more, sends it.
- **Egress** — 29.4M average viewers × 2 comments/s (assumed) × 300&nbsp;B = 17.6&nbsp;GB/s, plus 15&nbsp;KB first pages: **47M&nbsp;GB a month**.
- **Edge snapshot instead** — 10M edge polls a second: 10M ÷ 10,000 × $0.01 (`cf-https`) = **$36,000 an hour**; 556 servers cost $355.

## Core entities
<!--meta block=entities-->

### Comment store — partitioned key-value, 30-day expiry

- **Comment** — partition key `videoId#k`: `k` is `s` for a shown comment, else hash(`commentId`) mod 4; sort key `commentId`. Fields `userId`, `name`, `message`, `expiresAt`. A `commentId` sorts by time: the writing instance's millisecond clock, then 80 random bits.
- **Live Video and User** — other teams' services. The API reads `userId` and `name` from User's signed token, checked by public key. It asks Live Video if a video is live, and caches that for 5&nbsp;s.

### Bus — in memory, expiring

- **Channel** — `comments:{videoId}`.
- **Display counter** — `shown:{videoId}:{second}`, one increment a comment. A paced video (dive 3) also counts in `shown:{videoId}:{slot}`, one slot per 50&nbsp;ms. Both expire after 5&nbsp;s.
- **Server registry** — hash `rt:servers`, a field per server: URL, connection count, refresh time, rewritten every 3&nbsp;s; the router deletes fields over 10&nbsp;s old.

### Messaging server — process memory

- **Ring buffer** — per held video, the newest 200 pushed comments, in arrival order.

## The interface
<!--meta block=interface-->

EventSource, the browser's SSE client, can only send a `GET` and sets no headers, so the public stream takes no token.

```http summary="HTTP — post, history, route, stream"
POST /videos/{videoId}/comments  Authorization: Bearer <token>
{ "message": "Goal!" }
→ 201 { "commentId": "01JDQ…", "createdAt": "…" }
→ 400 empty or over 500 characters | 401 bad token | 404 video not live
→ 503 store unavailable, or no answer: may be stored; the author decides on a resend

GET /videos/{videoId}/comments?before={commentId}&limit=20  # first call: no before
→ 200 { "comments": [ newest first ], "next": "<commentId>" | null }

GET /videos/{videoId}/stream-server?failed={serverId}
→ 200 { "url": "https://rt-0417.example.net/videos/{videoId}/stream" }

GET {url}?lastId={commentId}  # Last-Event-ID header wins
→ 200 text/event-stream
    retry: 4730  # random, 1,000 to 10,000 ms
    id: 01JDQ…
    data: { "commentId": "01JDQ…", "name": "Ana", "message": "Goal!" }
    event: gap
    data: {}  # lastId older than the buffer
    event: ping
    data: {}  # every 5 s
→ 503 server full
```

A stream opened without `lastId` starts with the newest 50 shown. Scrolling back swaps the feed for a list of all comments, shown or not. It starts 2&nbsp;s back, assumed to cover late writes and lagging replicas. The client keeps newer pushed comments above it. The cursor stops new comments shifting a page.

## How the system is built
<!--meta block=architecture-->

```mermaid caption="Posts go through the API to the store and bus; streams go straight to a messaging server."
flowchart TB
    Viewer["Viewer client"]
    Viewer -->|"POST comment, GET history, GET stream-server"| LB["Load balancer"]
    LB -->|"all API calls"| API["Comment API · router"]
    API -->|"is the video live?"| Live["Live Video service · another team's"]
    API -->|"2 · write; read history"| Store[("Comment store · buckets per video")]
    API -->|"1 · count; 3 · publish; read registry"| Bus["Bus · a channel per video, server registry"]
    Bus -->|"4 · comments of held videos"| RT["Messaging servers · ring buffers"]
    RT -->|"seed on subscribe"| Store
    RT -->|"connection counts"| Bus
    Viewer -->|"5 · SSE stream, direct"| RT
```

### Components & communication {#architecture-h3-1}

- **Viewer client** — `lastId` and dedupe (dive 4). Forced by FR-4.
- **Load balancer** — spreads API calls over zones, for availability.
- **Comment API** — stateless; posts, history and routing (dive 2). Forced by FR-1 and FR-3.
- **Comment store** — forced by FR-1, FR-3, durability and writes.
- **Bus** — publish-subscribe, counters and registry. Forced by FR-2.
- **Messaging servers** — SSE streams and ring buffers. Forced by FR-2, FR-4 and latency.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — Comment API → Comment store; 201 after the write (dive 1).
- FR-2 — Bus → Messaging servers, capped and paced by the display counter (dives 1 and 3), except in a sudden fall.
- FR-3 — newest 50 from the ring buffer (dive 2); history list from the store by cursor (dive 3).
- FR-4 — replay from the ring buffer, `gap` event (dive 4).
- Latency — the push path (dive 1).
- Scale — the router and channels (dive 2); the cap and buckets (dive 3).
- Availability — posts without the bus, random retry, re-routing (dive 4).
- Durability — write before publish, 30-day expiry (dive 4).

## Deep dives
<!--meta block=deepdives-->

### 1 · Pushing each comment within 200 ms → NFR: latency

Hold one SSE stream per viewer. Polling every 200&nbsp;ms floods the store (Right-sizing); slower misses the target.

The Comment API increments the display counter, which decides if the comment is shown and picks its key. It writes the comment, then publishes a shown one. Each subscribed server sends it to that video's streams, all waiting comments in one write.

Serve streams over HTTP/2: browsers cap HTTP/1.1 connections per origin (conn-sse-browser). Rejected: WebSocket, with an unused upstream and no `Last-Event-ID` reconnect; long polling, a request a comment.

### 2 · Routing a video's viewers to few servers → NFR: scale

Route each video by [consistent hashing](../patterns/distributed/routing/consistent-hashing.md) with bounded load.

- **Ring.** Rebuilt every 3&nbsp;s from the registry, 100 points per server. A video walks clockwise from hash(`videoId`) to the first server below 1.25 × the average connection count. The registry lags a surge by up to 6&nbsp;s. So each API instance adds to a server's count the viewers it sent there in that time, × 16, the instances at peak.
- **Hard cap.** A server at its connection cap answers 503 and the client asks the router again.
- **Channels.** A server joins a video's channel at its first viewer and leaves, dropping the buffer, after its last.
- **Seed.** It subscribes, then strongly reads the newest 200 from the `s` key and merges by id, so nothing falls between.

Rejected: a hashing proxy, a second fleet carrying every byte; one channel, read by every server; a partitioned log (Right-sizing).

### 3 · The hottest video → NFR: scale

- **Display cap.** The first 20 comments counted in a second are shown. The rest are stored, not published: no one reads faster. The author's client shows its own comment from the 201.
- **Pacing.** At 3,000/s those 20 arrive within 7&nbsp;ms. For a full server that is 300&nbsp;MB: 160&nbsp;ms at its 15 gigabits a second burst, and the budget leaves 120&nbsp;ms. So after a second with 100 comments or more, the API shows the first of each 50&nbsp;ms slot. Below 100/s, the 20 arrive over some 200&nbsp;ms, which the burst carries. Each instance reads the previous second's total once. The first second of a jump is unpaced, so comments can arrive late. A sudden fall from 100 to under 20 can hide a few for one second, a miss of FR-2.
- **Buckets.** Comments past the cap spread over 4 keys, so a history page runs 5 eventual queries and merges them.

Rejected: an edge snapshot, far dearer than servers (Right-sizing); choosing comments per viewer, which makes every stream different.

### 4 · Surviving drops and failures → NFR: availability, durability

- **Resume.** The browser sends `Last-Event-ID` on its own reconnects; a client-opened stream passes `?lastId=`. The server sends each buffered comment whose id time is later than `lastId`'s time minus 2&nbsp;s. The margin covers differing clocks and out-of-order writes.
- **Repeats and gaps.** The client keeps the newest 500 ids and drops repeats. If `lastId` is older than the buffer, the server sends `gap` and the client offers history.
- **Server loss.** A client that gets a 503 or a second error, or no `ping` for 10&nbsp;s, closes the stream. It waits a random 1–10&nbsp;s to spread the burst, then asks the router again, with `failed=` to skip that server. The dead server's ring points hand its videos to many servers.
- **Bus failover.** If a counter call fails or takes over 100&nbsp;ms, the API stores the comment under a bucket key, unpublished, and returns 201. A failed publish also returns 201. Servers resubscribe; comments posted meanwhile are only in history.
- **Store failure.** A post gets 503 and is not published. A timed-out write is sometimes stored, so only the author resends, and that can leave two copies. Expiry lags `expiresAt` by up to days, so history queries filter on it.

Rejected: a shared recent-comments cache, as the store carries the seeds; a heartbeat with the latest id, which misses a comment lost mid-stream.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Load balancer** — Application Load Balancer, or HAProxy.
- **Comment API** — Amazon Elastic Container Service on c8g.xlarge, 16 at peak, or Kubernetes.
- **Comment store** — DynamoDB on-demand with time to live, read quota 100,000/s; or Apache Cassandra.
- **Bus** — ElastiCache for Valkey, 3 shards of cache.r7g.large plus replicas, sharded pub/sub; or Valkey.
- **Messaging servers** — EC2 c8g.4xlarge in an Auto Scaling group that tracks 40,000 connections a server; or Kubernetes. A Go HTTP/2 server with a public IPv4. At boot it adds its Route 53 name, loads a wildcard certificate (AWS Certificate Manager, exported and reloaded at each renewal) and joins the registry.

### Cost
<!--meta polarity=cost-->

- **About $2.8M a month** — AWS list prices as of 2026-11, illustrative.
- **Egress, $2.37M** — 47M&nbsp;GB × $0.05 (dto-internet, lowest tier).
- **Messaging servers, $345,000** — 735 × $0.63808 × 730&nbsp;h (ec2-c8g-4xlarge), plus IPv4 (ec2-ipv4).
- **Comment store, $48,000** — 46B writes × $0.625/M (ddb-wru), 129B reads × $0.125/M (ddb-rru), 14&nbsp;TB × $0.25 (ddb-gb).
- **API, balancer and bus, $7,500** — 9 × $0.15952 × 730&nbsp;h (ec2-c8g-xlarge); 980 LCU (alb-lcu); 6 × $0.1752 × 730&nbsp;h (ec-r7g-large).

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — four engineers, ten weeks to step 1, four more for steps 2 to 4.
- **Run** — two engineers; six on call.
- **Watch** — p99 above 200&nbsp;ms; a server above 45,000 connections; store throttling; a bus shard above 72,000 ops/s; reconnects above 5,600/s.
- **Pages someone** — Server loss: check 503s, add servers. Throttling: find the hot key. Bus failover: confirm that servers resubscribed.

## How it grows
<!--meta block=growth-->

- **Step 1 · One server per video** — The board with one store key per video, no display counter and a plain hash ring. Meets FR-1 to FR-4 while each video stays under 20 comments a second and each server's videos under 50,000 viewers together.
- **Step 2 · Spread viewers over servers** — one server's videos pass 50,000 viewers together. Add bounded load to the router, at no cost.
- **Step 3 · Cap what is pushed** — a video passes 20 comments a second. Add the paced display counter and a second key past the cap.
- **Step 4 · Bucket the write key** — a video passes 1,000 writes a second and that second key throttles. Split it into 4 buckets; history pages go from 2 queries to 5, about $2,400 a month. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **A video's viewers share few servers** — deliveries grow with servers per video, not fleet size.
- **One delivery path for every video** — the hottest video needs no second system.
- **Any server can resume any viewer** — buffers seed from the store, and ids order the replay.

### What it gives up
<!--meta polarity=con-->

- **Busy videos show a sample** — above 20 comments a second, the rest reach history only.
- **Some live comments are lost or late** — after a rate jump or fall (dive 3) or a bus failover (dive 4).
- **Every history page reads five keys** — only hot videos need the buckets.
- **The client carries logic** — dedupe, `lastId`, re-routing.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Size the delivery tier, not the database** — Spend on [fan-out](../patterns/messaging/fan-out.md): servers and bytes.
- **Resume from the last id** — Drop repeats by id ([idempotency](../patterns/messaging/idempotency.md)).

### Bad
<!--meta polarity=bad-->

- **Treat the bus as the record** — Pub/sub forgets a message nobody received. Write first, publish second.
- **Spread connections round-robin** — Every server hears every busy video. Route by video id.

## Use cases
<!--meta block=usecases-->

- **One short write read by a live audience** — Size by audience times message rate.
- **Viewers that only receive** — A one-way SSE stream fits, and resumes by id.
- **One event far larger than the rest** — Cap what each viewer receives; spread the audience.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — builds post, store and push, and sees why polling fails.
- **Senior** — routes viewers by video, argues SSE over WebSocket, and resumes a dropped viewer by id.
- **Staff+** — sizes bytes and messages per server, caps the hottest video, and prices the edge option.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Hot Partition](../hazards/hot-partition.md) — one mega-stream's 3,000 comments a second overload one store partition, so its write key splits into 4 buckets

**Demonstrates**

- [Publish-Subscribe](../patterns/messaging/pubsub.md) — the Comment API publishes each shown comment onto a sharded bus that messaging servers subscribe to per video
- [Fan-Out](../patterns/messaging/fan-out.md) — a single shown comment must be delivered to every viewer of that video, from a handful to 10M
- [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) — the Comment API's router hashes each video id with bounded load so same-video viewers converge on few messaging servers
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — the Comment API routes each stream by video id rather than round-robining connections, while a load balancer spreads API calls over zones
- [Idempotency](../patterns/messaging/idempotency.md) — on reconnect the same comment can arrive via both server-sent events (SSE) replay and the live stream, so the client dedupes by comment id
- [Server-Sent Events](../patterns/messaging/server-sent-events.md) — one-way comment stream over plain HTTP with Last-Event-ID reconnect, chosen over WebSocket for a read-heavy, write-light viewer

<!-- relationships:end -->
