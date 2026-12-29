---
title: Online Auction
description: "Hold one true highest bid under a storm of concurrent bids, lose none, and broadcast each new high in real time"
area: designs-advanced
owner: Oleksandr Derechei
tags: [concurrency, durability, latency]
status: stable
aliases: [bidding system, auction house]
solves: [two bidders submit at the same instant and both are told they are winning from a stale current value, under a last-minute bidding spike my service drops writes or falls over and I cannot lose one, my clients poll every few seconds for the latest number and still act on stale data while hammering the database, a bidder on server A and another on server B watch one item but updates on A never reach B, I overwrite the current maximum on every update and now I have no history left to settle a dispute]
asks: [How do I process competing offers on one item in order so that only the top offer stands?, "Design a site where sellers list items, buyers keep raising their offers, and the top offer at closing time wins.", How would I build a website where people try to outbid each other before the time runs out?, Would a log partitioned by listing with a single consumer beat row locks for ordering offers on a hot lot?]
---

# Online Auction

Sellers list an item with a starting price and an end time; bidders try to beat the current high. The highest bid at the end wins.

## Understanding the problem
<!--meta block=description-->

The hard part is the bid: one number per auction that many bidders try to beat in the same second. Everyone must see the same high, live; no acknowledged bid may vanish; if it arrived before the end, it must count.

## Explained
<!--meta block=explain-->

An online auction keeps one true highest bid per auction while many bidders race to beat it. Each bid is stamped with its arrival time, appended to a durable log keyed by auction, and acknowledged. One judge per auction reads its bids in log order. Choose this over a row lock per request, where bidders queue on a busy auction.

**Example.** A high is $50. A $60 bid and then a $55 bid enter the log in the same millisecond. The judge accepts $60, then rejects $55. Without one judge, both could read $50 and leave the high at $55.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A seller lists an item, or relists an unsold one. The listing has a starting price and an end time 1 hour to 14 days ahead.
2. A bid in whole cents is accepted only if the auction is open. The bid must also be at least the starting price and beat the high. An equal bid loses to the one recorded first.
3. The bidder learns whether their bid was accepted or rejected, and why.
4. Anyone views an auction's item, current high and end time, updated live while open.
5. An auction ends at its end time or one hour after its last accepted bid, whichever is later. A bid received at or after the end is rejected as late. The highest bidder wins at their bid.

Out of scope: search, accounts and sign-in, proxy bidding, reserve prices, payment, image hosting, and other users' bid history.

### Non-functional
<!--meta requirement=nfr-->

- **Consistency** — all users see one sequence of highs; no two bidders are told they lead at once.
- **Durability** — an acknowledged bid survives the loss of one server or one zone.
- **Latency** — acknowledgement p99 ≤ 200&nbsp;ms; result p99 ≤ 1&nbsp;s after it. Both hold at 2,000 bids a second on one auction for its final minute. Views and listings p99 ≤ 300&nbsp;ms.
- **Live view** — a new high reaches every watcher p99 ≤ 1&nbsp;s after acceptance. This holds with up to 10M watchers connected, 1M of them on one auction.
- **Scale** — 10M auctions live at once, about 100 bids each over a one-week life; 100M users; 500M auction views a day.
- **Availability** — 99.9% of bid and view requests succeed each month.
- **Retention** — every bid is kept one year after its auction ends.

## Right-sizing
<!--meta block=sizing-->

- **Bids** — 10M auctions × 100 bids a week = 1B ÷ 604,800&nbsp;s = **1,653/s**. Evenings and final minutes make the peak × 10 (conv-peak-event): **16,500/s**.
- **Hot row** — one transaction per bid holds the row lock through a commit that waits for the other zone, assumed 2&nbsp;ms. One auction then takes **about 500 bids/s**, a quarter of the 2,000/s in NFR-3.
- **Row writes** — one bid insert plus at most one auction update per bid: **≤ 33,000/s** at peak. Shards: 33,000 ÷ 6,000 row writes/s per 16-vCPU primary (pg-write-rows, comfort line: a planned load under the limit) = 5.5, so **8 shards**.
- **Views** — 500M ÷ 86,400&nbsp;s = 5,800/s. The evening is × 3 (conv-peak-daily), and a view reads two keys, auction and item: **34,800 reads/s**. A lost zone adds three loads, and each re-read takes two keys. First, its 3.3M watchers reconnect over 5 minutes (dive 4), 11,000/s: 22,000 reads/s. Second, a third of the pub/sub shards lose their primary, so stream hosts re-read the auctions on them. Of at most 10M watched auctions, the hosts left serve two thirds, and a third of those are on lost shards: 2.2M. Over 5 minutes that is 14,800 reads/s. Third, bidders fetch the 5,500 results/s that those shards did not push: 11,000 reads/s. In all, 82,600 ÷ 8 = 10,300/s a shard. The first second brings more (dive 4): load-test at 13,000/s.
- **Log** — 16,500 × 300&nbsp;B = **5 megabytes (MB) a second**. A broker takes 15.6&nbsp;MB/s (msk-broker-tput, comfort line): three brokers, one per zone. **64 partitions**; a hot auction's 0.6&nbsp;MB/s fits one (kafka-partition-tput).
- **Storage** — 520M auctions a year × (1&nbsp;KB + 100 × 500&nbsp;B) = 26.5 terabytes (TB) a year. Dive 6 holds up to 14 months: **31&nbsp;TB**, 3.9&nbsp;TB per shard. Each disk has 5&nbsp;TB, so a fifth is free for logs and dead rows.
- **Watchers** — a host holds 50,000, under the 65,535 file-descriptor bound (conn-ws-host, comfort line). With a zone lost, 10M ÷ 50,000 = 200 hosts must remain, so **300 stream hosts**.
- **API and judge hosts** — a lost zone adds calls for 11,000 reconnects, 7,400 auction re-reads and 5,500 results: 24,000/s. With 17,400 views and 16,500 bids, that is 57,900/s. At 5,000 a host (assumed), 12 must remain: **18 API hosts**. At 4,000 bids/s a judge (assumed), 5 must remain: **8 judge hosts**.
- **Pub/sub** — a publish is one operation plus one per subscribed host. Results: 16,500 × 2 = 33,000/s. Highs, with 5 hosts watching each auction that gets a bid (assumed): 16,500 × 6 = 99,000/s. Each view opens and closes two subscriptions: 17,400 × 4 = 69,600/s. The total, 201,600/s, puts 33,600 on each of **6 shards**, two per zone. With sharded publish, a hot auction loads one shard: 20 highs/s (one per 50&nbsp;ms batch) × all 300 hosts = 6,000/s. A replacement node renews a sixth of 20M subscriptions (an auction and a bidder channel per watcher) over 300&nbsp;s: 11,100/s. At worst a node takes 33,600 + 6,000 + 11,100 = 50,700/s, under 72,000 (cache-node-ops, comfort line).
- **Sends** — a hot auction's 1M watchers × 4 highs/s (dive 4) ÷ 200 hosts = **20,000/s a host** with a zone lost. Load-test it.

## Core entities
<!--meta block=entities-->

Only the judge writes Bid and Auction's bid fields; the API writes Item and creates Auction. Only the item's `seller_id` can relist, once the auction in `last_auction_id` closed unsold. Unless another relist came first, the API writes a new auction id into that field and then creates the auction. The relist that loses this race gets 409, or the open auction's id if price and end match. The client picks a new item's `itemId`. A retry, of a relist too, returns the item's auction, or creates it if a crash left it missing.

```sql summary="SQL — item; auction and its bids on one shard"
CREATE TABLE item ( -- partition: hash(item_id) mod 64
  item_id uuid PRIMARY KEY, seller_id uuid NOT NULL, last_auction_id uuid NOT NULL,
  name text, description text, image_url text);
CREATE TABLE auction (
  auction_id uuid PRIMARY KEY, item_id uuid NOT NULL,
  starting_price bigint NOT NULL, end_at timestamptz NOT NULL,
  status text NOT NULL, -- open | closed
  max_bid bigint, leader_bid_id uuid, version bigint NOT NULL,
  listed_month date NOT NULL);
CREATE INDEX open_by_end ON auction (end_at) WHERE status = 'open';
CREATE TABLE bid (
  bid_id uuid, listed_month date, -- the auction's
  auction_id uuid NOT NULL, bidder_id uuid NOT NULL, amount bigint NOT NULL,
  received_at timestamptz NOT NULL, status text NOT NULL, -- accepted | rejected
  reason text, -- low | late
  PRIMARY KEY (bid_id, listed_month)
) PARTITION BY RANGE (listed_month);
```

## The interface
<!--meta block=interface-->

The user id comes from the sign-in token. A client drops events older than its `version`. After a sale, the auction view adds `winnerId`, the leading bid's bidder.

```http summary="HTTP — list, bid, result, view, stream"
POST /auctions
{"itemId":"…",
  "item":{"name":"…","description":"…","imageUrl":"…"}, // not in a relist
  "startingPrice":1000,"endAt":"…"}
→ 201 {"auctionId":"…"}
→ 400 endAt outside 1 hour to 14 days
→ 409 itemId not yours; on a relist: sold, or listed on other terms

POST /auctions/{auctionId}/bids
{"bidId":"…","amount":6000}
→ 202 {"status":"pending"}
→ 503 append unconfirmed; retry with same bidId

GET /auctions/{auctionId}/bids/{bidId} // caller's own bid
→ 200 {"status":"pending|accepted|rejected","reason":"low|late|unknown"}

GET /auctions/{auctionId}
→ 200 {"item":{…},"startingPrice":1000,"maxBid":6000,"endAt":"…","status":"open","version":42}

GET /auctions/{auctionId}/stream
event: high {"maxBid":6000,"endAt":"…","version":42}
event: result {"bidId":"…","status":"rejected","reason":"low"}
event: closed {"winnerId":"…","price":6000,"version":43} // winnerId, price: null if unsold
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="Bids go in through the log; highs and results out through pub/sub."
flowchart TB
    Client["Client"]
    Client -->|"POST, GET, stream"| LB["Load balancer"]
    LB -->|"calls"| API["API service · stateless-service"]
    LB -->|"streams"| Stream["Stream servers · fan-out"]
    API -->|"1 · stamp, append bid, then 202"| Log[("Bid log · keyed by auction")]
    API -->|"create; read standby"| Store[("Auction store · sharded, standby each")]
    Log -->|"2 · in order, one judge per partition"| Judge["Bid judge · producer-consumer"]
    Judge -->|"3 · one guarded write per batch"| Store
    Judge -->|"4 · publish highs and results"| PS[("Pub/sub · channel per auction, per bidder")]
    PS -->|"5 · subscribed channels"| Stream
    Stream -.->|"6 · high, result, closed"| Client
    Stream -->|"re-read after a break"| API
    Closer["Closer · scheduling"] -->|"poll end_at"| Store
    Closer -->|"close marker"| Log
```

### Components & communication {#architecture-h3-1}

- **Load balancer, API service** — the balancer spreads calls and streams over three zones; the API stamps bids.
- **Bid log** — partitioned by auction, three zones.
- **Bid judge, Closer** — one judge per partition; the Closer appends markers.
- **Auction store** — relational shards, each with a readable synchronous standby.
- **Pub/sub, Stream servers** — a channel per auction and per bidder; watcher connections.

### Where each requirement lands {#architecture-h3-2}

- FR-1, FR-4 — API → Auction store; Stream servers push each high.
- FR-2, FR-3, FR-5 — API → Bid log → Bid judge; Closer → close marker → Bid judge.
- Consistency, durability — one judge per partition, version guard; replicated append before 202 (dives 1, 2). Latency, live view — batched judging; Pub/sub, Stream servers (dives 3, 4). These two miss their targets after a lost judge, store primary, zone or pub/sub node.
- Scale, retention, availability — shards, monthly bid partitions; three zones, standby failover (dives 6, 7).

## Deep dives
<!--meta block=deepdives-->

### 1 · One true high → NFR: consistency

**Give each auction one judge.** A log partition has one consumer at a time, so log order decides ties. Otherwise two bidders can both be told they lead: a [race condition](../hazards/race-condition.md).

Per batch, the judge reads the row and stored bids. A bid already stored, or a second copy in the batch, keeps its first result. The judge publishes that again with the current high or close. It judges the other bids in memory, inserts them and updates the auction row once. A bid on a missing auction gets no row: the judge publishes it as rejected, reason `unknown`. A `GET` on that bid returns the same answer. If the auction exists and the bid has no row yet, it answers `pending`. A stale judge can hold a partition during a rebalance, so the update is an [optimistic](../patterns/distributed/coordination/optimistic-concurrency-control.md) [conditional write](../patterns/distributed/coordination/conditional-write.md) on `version`. Rejected: a [pessimistic lock](../patterns/distributed/coordination/pessimistic-locking.md) per request (dive 3); a cache, which can disagree with the store.

```sql summary="SQL — one auction's batch"
SELECT starting_price, max_bid, leader_bid_id, end_at, status, version,
       listed_month
  FROM auction WHERE auction_id = :a;
SELECT bid_id, bidder_id, status, reason FROM bid -- :ids: batch and leader
 WHERE listed_month = :m AND bid_id IN (:ids);
INSERT INTO bid VALUES (…), (…) ON CONFLICT DO NOTHING;
-- with no new high, :max and :leader are the values just read
UPDATE auction SET max_bid = :max, leader_bid_id = :leader, end_at = :end,
  status = :status, version = version + 1
 WHERE auction_id = :a AND version = :seen; -- 0 rows: roll back, re-read
-- after the last auction of this shard: COMMIT, publish, commit the offsets
```

### 2 · No lost bid → NFR: durability

**Answer 202 only after the log holds the bid in two of three zones.** An append waits for every copy in step with the leader, and needs at least two. So bids are still acknowledged with a zone lost.

After an API crash, the client retries the same `bidId`; the judge finds the row. If a judge is silent for 10&nbsp;s, another judge takes over its partitions; their results wait until then. The new judge replays from the last committed offset, judges only new bids and republishes the rest, closes included. Each store commit waits for the synchronous standby to apply it (`remote_apply`), so standby reads see it. Rejected: answering after the store commit, which makes each request wait for the hot row.

### 3 · Results within a second → NFR: latency

**Judge bids in batches, and commit once per batch.** One transaction per bid stops at about 500 bids/s (sizing). A judge polls the log for up to 500 bids or 50&nbsp;ms. A poll can hold bids of several shards. Each shard gets one transaction, with the SQL of dive 1 for each auction, and all run at the same time. If a shard is down, the judge pauses only that shard's partitions. Rejected: minutes of backlog in the log ([load leveling](../patterns/distributed/resilience/load-leveling.md)), which misses the 1&nbsp;s result target.

### 4 · Every watcher sees the high → NFR: live view

**Publish each batch's new high to the auction's [pub/sub](../patterns/messaging/pubsub.md) channel, and each result to the bidder's.** A stream server subscribes for its watchers and bidders. It [fans](../patterns/messaging/fan-out.md) events out over Server-Sent Events (SSE), one-way over HTTP. Each watcher gets only the newest high, at most every 250&nbsp;ms. A comment line every 30&nbsp;s keeps a quiet stream inside the balancer's 60&nbsp;s idle timeout. Raise the Region quota for reserved balancer units, 0 by default, and reserve 3,334 before launch.

A stream answers once its server has subscribed. The client then reads the auction, so no high falls between. Pub/sub delivers at most once, so a client fetches its bid after 2&nbsp;s without a result, then every 30&nbsp;s while it is pending. A cut-off client reconnects at once, and re-reads the auction when its stream opens. A stream host opens at most 170 new streams a second and refuses the rest. If one host is lost, the others take its 33,300 watchers at once.

A lost zone cuts off 3.3M clients, and most first tries are refused. A client that is refused, or gets no answer, tries again after a random wait of up to 5 minutes. The retries then come at 11,000/s. With 17,400 new views that is 28,400/s, and the 200 hosts left can open 34,000/s. A refused new viewer still reads the auction, without live updates until the retry.

A stream server whose pub/sub connection breaks spends 5 minutes to resubscribe, re-read its auctions through the API and push their state. It repeats this until the shard is back. Rejected: polling; results on the auction's channel, as each host gets them all; a log topic per auction, as 10M topics pass any partition limit.

### 5 · Ending on time → FR 5

**Judge lateness by the API service's stamp, and close with a marker in the auction's partition.**

The API sets `received_at` and answers 503 unless the log confirms the append within 2&nbsp;s of that stamp. An unconfirmed copy can still land: the judge takes it by its stamp, or rejects it as late after the close. An accepted bid moves `end_at` to `received_at` plus one hour, if that is later.

Each second, the Closer looks for open auctions whose `end_at` passed at least 3&nbsp;s ago. For each, it appends a marker with that `end_at`. The 3&nbsp;s cover the 2&nbsp;s limit and 1&nbsp;s of assumed clock skew, so each acknowledged on-time bid is in the log before the marker. The judge closes only if `end_at` still equals the marker's. Two bids stamped within 2&nbsp;s can enter the log in reverse order. FR-2's "first" and FR-5's end then follow the log, not the stamps. Rejected: a timer per auction, because one scan of the `end_at` index finds the peak of 165 closes/s (10M a week × 10).

### 6 · Writes past one store → NFR: scale; retention

**Shard by auction through the log partition.** An auction's partition is `hash(auction_id) mod 64`, and a map gives each partition its shard: `partition mod 8` at first. No transaction crosses [shards](../patterns/distributed/routing/sharding.md). To grow, move whole partitions to new shards, up to 64, and change the map. Bids are partitioned by listing month. Delete a month 13 months after it ends: first its auctions, with items that have no later one, then its bids. Rejected: sharding by bidder or time, as one auction's batch touches every shard.

### 7 · Staying up → NFR: availability

**Let every tier survive a lost zone.** Services are [stateless](../patterns/distributed/routing/stateless-service.md) and each shard fails over to its standby through Patroni. A lost Closer restarts on a judge host; closes then run late. A primary that loses its standby pauses commits for up to about 30&nbsp;s, Patroni's default `ttl`, and then serves alone. The API reads only from a standby that Patroni's `/read-only-sync` check reports as in step, and otherwise from the primary. So load-test a primary with its writes and 13,000 reads/s.

Patroni copies a new standby from the primary. At the disk's base rate, 125&nbsp;MB/s, 3.9&nbsp;TB take about 9 hours. If the primary is lost too in that time, so are the shard's bids. NFR-2 covers one loss, so the design has no backup. Rejected: an asynchronous standby, which loses judged bids.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Load balancer** — Application Load Balancer, 3,334 units reserved; or HAProxy.
- **API service, Bid judge, Closer** — own code on Amazon Elastic Container Service (ECS), or Kubernetes; c8g.large: 18 API, 8 judge, one Closer.
- **Bid log** — Amazon MSK Express, three express.m7g.large, judges at `session.timeout.ms=10000`; or Apache Kafka.
- **Auction store** — PostgreSQL on 16 EC2 m8g.4xlarge, two per shard; or Citus. Patroni runs failover, with etcd on 3 m8g.large.
- **Pub/sub** — ElastiCache for Valkey, six cache.m7g.large shards, each with a replica in another zone, `SPUBLISH`; or Valkey.
- **Stream servers** — own code on Amazon EC2, 300 m8g.large; or Kubernetes.

### Cost
<!--meta polarity=cost-->

- **About $58,600 a month** — at peak all month, 14 months of bids; AWS prices as of 2026-11. Data transfer extra.
- **Connections, $39,100** — 10M streams ÷ 3,000 per load balancer unit = 3,334 units × $0.008 × 730&nbsp;h (alb-lcu) = $19,500. Hosts: 300 × $0.08976 × 730&nbsp;h (ec2-m8g-large) = $19,700.
- **Store, $15,700** — 16 × $0.71808 × 730&nbsp;h (ec2-m8g-4xlarge) = $8,390. Disks: 16 × 5&nbsp;TB gp3 (ebs-gp3-gb) = $6,400. Operations: 9,000/s a disk above the free 3,000 (ebs-gp3-iops) = $720. etcd: 3 × $0.08976 × 730&nbsp;h = $197.
- **Log, services, pub/sub, $3,700** — 3 × $0.408 × 730&nbsp;h (msk-express-large) = $894. Data in: $130; one day kept: $43. Services: 27 × $0.07976 × 730&nbsp;h (ec2-c8g-large) = $1,572. Pub/sub: 12 × $0.1264 × 730&nbsp;h (ec-m7g-large) = $1,107.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — three engineers: six weeks to step 1, twelve more to step 4. Two run it; six share on-call.
- **Watch** — judge lag or result p99 over 1&nbsp;s; shard row writes over 4,800/s; store disk over 85%. Stream host over 35,000 connections; open auction 10&nbsp;s past `end_at`.
- **Pages someone** — Partition lag rising: check its shard, restart its judge. Failover past 2 minutes: promote by hand. Pub/sub shard and replica lost: replace it.

## How it grows
<!--meta block=growth-->

- **Step 1 · One store, judged in the request** — Three API hosts, one primary with a readable standby and etcd, and a Closer that closes rows directly. The API judges each bid with the guarded update; pages poll. About $1,500 a month plus storage.
- **Step 2 · Live streams** — Polling cannot meet the 1&nbsp;s push target without 10M reads/s. Add pub/sub and the stream servers: $40,200 a month more.
- **Step 3 · The bid log and judges** — One auction passes 500 bids/s, and its row lock pushes acknowledgement p99 past 200&nbsp;ms. Add the log, judges and close markers: $1,500 a month more.
- **Step 4 · Eight shards** — Peak row writes pass 6,000/s. Split the store by partition and run 18 API hosts: $8,200 a month more, plus storage.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The bidder waits for the result.** A 202 says the bid is safe, not leading.

### What it buys
<!--meta polarity=pro-->

- **No lock waits.** A busy auction costs one commit per batch.
- **Fair closes.** Judge lag makes no bid late.

### What it gives up
<!--meta polarity=con-->

- **A failing shard delays its results,** not its acknowledgements.
- **Pushes can be late.** A lost zone or pub/sub shard delays them by up to 5 minutes.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A client-chosen bid id** — A retry finds the first bid.
- **A close marker in the auction's partition** — Acknowledged on-time bids are judged first.

### Bad
<!--meta polarity=bad-->

- **Judging lateness by the judge's clock** — Lag makes on-time bids late.
- **One transaction per bid** — A busy auction queues on one row lock.

## Use cases
<!--meta block=usecases-->

- **Many writers race to change one value per key** — A flash sale takes 2,000 orders a second for one product's stock. Route each product's orders to one writer through a keyed log.
- **An acknowledgement you can never take back** — A tax office confirms each return at once and checks it days later. Store it before you answer.
- **A deadline judged by arrival time** — An exam site gets 10,000 papers in its last minute. Stamp each on arrival, so a slow queue makes none late.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — builds list, bid and view, keeping every bid as a row.
- **Senior** — closes the race with one judge per auction and a guarded update.
- **Staff+** — sizes the store from row writes, judges lateness by arrival, and closes with a marker in the log.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — the judge commits only if the row's version is unchanged
- [Conditional Write](../patterns/distributed/coordination/conditional-write.md) — the update lands only if version still matches
- [Message Queue](../patterns/messaging/message-queue.md) — every bid is in a partitioned log before the 202
- [Publish-Subscribe](../patterns/messaging/pubsub.md) — each new high goes to the auction's channel
- [Fan-Out](../patterns/messaging/fan-out.md) — a stream server sends the newest high to its watchers
- [Sharding](../patterns/distributed/routing/sharding.md) — 8 shards by auction carry 33,000 row writes/s
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — any API host can take any call
- [Producer-Consumer](../patterns/concurrency/producer-consumer.md) — one judge per partition consumes the bids
- [Scheduling](../patterns/concurrency/scheduling.md) — a Closer scans an index on end_at each second

<!-- relationships:end -->
