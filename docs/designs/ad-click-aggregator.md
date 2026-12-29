---
title: Ad Click Aggregator
description: "Absorb 10k ad clicks a second without losing one, and answer advertiser queries per-minute in sub-second time"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [event-driven, throughput, durability, read-optimization]
status: stable
aliases: [ad analytics pipeline, click aggregation]
solves: [my database falls over when I try to count millions of events a second in real time, advertisers want up-to-the-minute click totals but my aggregation queries take seconds to return, a viral item floods one partition and that shard spikes while the rest sit idle, the same click gets counted twice when a user double-taps or a request retries, a processing crash loses events and I have no way to recover the exact counts]
asks: [How would I build a service that logs visitors tapping adverts and reports totals to the companies paying?, Design a system that redirects users to a sponsor's site and charges the sponsor for each tap., How do websites count how many times people press an advert so they can send the bill?, How do we reconcile streaming per-minute campaign rollups with a nightly batch recount before invoicing for impressions clicked?]
---

# Ad Click Aggregator

An ad click aggregator turns raw clicks into per-minute counts that advertisers query minutes later. The load is on the write path. Record each click first, count as clicks flow, and bill from a nightly recount of a raw copy.

## Understanding the problem
<!--meta block=description-->

An ad click aggregator records each click on an ad, redirects the user to the advertiser's page, and counts clicks per ad per minute. Clicks arrive thousands of times a second, in spikes, and one ad can draw a large share. Advertisers are billed on the counts, so a lost or doubled click is a billing error.

## Explained
<!--meta block=explain-->

Your Click service appends each click to a durable stream, then redirects. A stream job drops repeat clicks on one impression and folds the rest into one row per ad per minute. A nightly recount rebuilds each day from a raw copy, and invoices use its totals. Choose this over one table counted on read when peak writes pass one database server, or a busy ad's year must read in a second.

**Example.** A user double-taps an ad, and both requests redirect. The stream job drops the second click on that impression id, so the dashboard shows one.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A user clicks an ad link and is redirected to the ad's landing page. The click is recorded before the redirect.
2. An advertiser reads clicks and unique devices for one of their own ads. Buckets of 1 minute cover up to 7 days. Buckets of 1 hour or 1 day cover up to one year. Another advertiser's ad returns no data.

Out of scope: ad serving and issuing the impression token, accounts and login, cross-device tracking, fraud detection and conversion tracking.

### Non-functional
<!--meta requirement=nfr-->

- **Scale** — 10M active ads; 100M clicks a day; peak 10,000 clicks a second. In the busiest hour about 10,000 dashboards are open, each refreshing once a minute.
- **Hot ad** — one ad draws 4,000 clicks a second, with no click lost; other ads still meet freshness and redirect latency.
- **Redirect latency** — p99 under 300 ms from click to redirect.
- **Query latency** — p99 under 1 second for any range up to one year.
- **Unique devices** — an estimate within 2% standard error; never billed.
- **Freshness** — a click appears in query results within 2 minutes, p99.
- **No loss** — every recorded click is counted in the bill.
- **Exactly once** — an impression counts at most once; a click over 24 hours after its impression is redirected, not counted. A day's bill is final by 02:00 UTC the next day.
- **Availability** — 99.99% of clicks redirected and 99.9% of queries answered, over a year.
- **Retention** — clicks and minute counts kept one year.

## Right-sizing
<!--meta block=sizing-->

The shape is ingest-heavy: many small writes, few small reads.

- **Clicks** — 100M ÷ 86,400 s = **1,160/s** mean. The task's 10,000/s peak is 8.6× that, near the usual 10× event spike (conv-peak-event).
- **Volume** — 200 B a click (assumed) × 100M = **20 gigabytes (GB) a day**, **7.3 terabytes (TB) a year**. The peak is **2 megabytes (MB) a second**.
- **Stream shards** — a shard takes 1,000 records/s (kinesis-shard-write, ceiling): 10 minimum; **16** carry 625/s each at peak. Keyed by ad, the hot ad's shard takes 4,000 + 6,000 ÷ 16 = **4,375/s**, 4.4× the cap.
- **Click service** — 6 instances in 3 zones: 1,670/s each, **2,500/s** after a zone loss (assumed within 2 vCPUs).
- **Dedup state** — ≤100M ids in 24 hours × 100 B with overhead (assumed) = **10 GB**.
- **Store writes** — one row per ad-minute with a click: **≤100M rows a day**, again from the recount.
- **Store size** — ≤36.5B minute rows a year × 32 B (keys, clicks, version) = 1.2 TB. Sketches at three grains: ≤36.5B × 3 × 29 B (25 B of keys, 4 B for one device) = 3.2 TB. The total is **4.4 TB** before compression: a **5 TB** volume.
- **Year query** — 525,600 minute rows × 32 B = 17 MB. Then 8,760 hour sketches × 3 KB (4,096 registers × 6 bits) = 26 MB. Together **43 MB** ÷ 500 MiB/s (provisioned) = **0.08 s** alone. About 12 such reads a second fill the disk, and writes take a share. Beyond that, uncached year reads miss 1 s. The task gives no range mix for the 170 queries/s. Minute sketches alone: 1.6 GB, 3 s.
- **Row store** — ordered by the key, about 100 minute rows of 80 B (assumed) fit an 8 KB page. A year is 5,300 pages, plus 3,300 of hour sketches: 8,600 reads ÷ 12,000 IOPS (RDS gp3 baseline, ≥400 GiB) = **0.72 s**. All minute rows take 36.5B × 80 B = **2.9 TB**.
- **One raw table** — 10,000 inserts/s at peak against **~6,000 row writes/s** for one relational primary (pg-write-rows, comfort line).
- **Reads** — 10,000 dashboards ÷ 60 s = **170 queries/s**.
- **Freshness path** — 60 s window + 10 s watermark + 5 s write batch = **75 s**.
- **Recount** — reads 2 days, **40 GB**, ≤200M ids: 80 s at 500 MB/s (assumed). Writes ≤100M × (32 + 3 × 29) B = 11.9 GB: 23 s at 500 MiB/s. A one-hour stream outage adds 1,160/s × 3,600 s = 4.2M one-click spill objects. A load test sets their extra time.
- **Store rebuild** — 7.3 TB of lake at 500 MB/s = **4.1 h**. The 4.4 TB write, 2.3 h at 500 MiB/s, overlaps it.
- **Spill** — 100 ms of append tries + an object put of 100–200 ms (typical) = **200–300 ms**. The network is extra. ≤2,500 objects/s an instance, against 3,500 a partitioned prefix (s3-prefix-rate). S3 scales idle prefixes gradually, so a spill at peak can get 503s.
- **Downtime budget** — 0.01% of 525,600 min = **53 min a year** for clicks; 0.1% = **8.8 h** for queries.

## Core entities
<!--meta block=entities-->

The stream job writes live minute rows; the recount rewrites them.

- **Impression token** — from the ad server: `impression_id` (128-bit random), `ad_id`, `advertiser_id`, `device_id` (the ad server's browser cookie), `issued_at`, `landing_url`, `key_id`.
- **Click** — the token's fields plus `received_at`, the event time the Click service stamps. Lake files are columnar, by hour of `received_at`.
- **Dedup entry** — an `impression_id` in the stream job's keyed state, expiring 24 hours after its first click.
- **Minute row** — one per advertiser, ad and minute with a click: the clicks and a version.
- **Devices sketch** — one per ad per minute, hour and day; device hashes merge into it.

```sql summary="SQL — minute rows and sketches"
CREATE TABLE ad_metric ( -- columnar, sorted by the key
  advertiser_id bigint, ad_id bigint, minute timestamp,
  clicks int, version int, -- 1 live, 2 recount
  PRIMARY KEY (advertiser_id, ad_id, minute));
CREATE TABLE ad_devices (
  advertiser_id bigint, ad_id bigint, grain char(1), start timestamp,
  devices varbinary,
  PRIMARY KEY (advertiser_id, ad_id, grain, start));
```

## The interface
<!--meta block=interface-->

A click is a plain browser `GET`. A client-side redirect lets an extension skip the count.

```http summary="HTTP — track a click, read the counts"
GET /click?t=<token>&sig=<hmac>
→ 302 Location: <landing_url from the token>
→ 400 the signature does not match
→ 503 stream and lake both refuse

GET /v1/ads/{ad_id}/metrics?from=2026-11-01T00:00Z&to=2026-11-02T00:00Z&bucket=1h
Authorization: Bearer <advertiser token>
→ 200 { "ad_id": "123", "bucket": "1h",
  "buckets": [ { "start": "2026-11-01T00:00Z",
    "clicks": 6000, "unique_devices": 4400 } ] }
→ 400 range over 366 days, or more than 10,080 buckets
→ 401 no valid advertiser token
```

`t` is the token's fields as base64url JSON; `sig` is the base64url `HMAC-SHA256` keyed hash of `t` as sent, under the secret that `key_id` names. The advertiser token is an RS256 JSON Web Token, checked against the login service's keys. The Query service takes `advertiser_id` from it, never from the request.

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The board: two paths write the metrics store; the Query service reads it."
flowchart LR
    AdSrv["Ad server"]:::ext
    Browser["Browser"]:::ext
    Adv["Advertiser dashboard"]:::ext
    LB["Load balancer"]
    Click["Click service ×6"]
    Stream[("Click stream · 16 shards")]
    Job["Stream job: dedup, 1-minute windows"]
    LW["Lake writer"]
    Lake[("Raw-click lake")]
    Store[("Metrics store")]
    Query["Query service ×2"]
    AdSrv -.->|"signed token in the ad link"| Browser
    Browser -->|"GET /click"| LB
    Adv -->|"GET /v1/ads/{id}/metrics"| LB
    LB --> Click
    LB --> Query
    Click -->|"append, key impression_id, then 302"| Stream
    Click -.->|"spill when the stream refuses"| Lake
    Lake -.->|"read back own spills, re-append"| Click
    Stream --> Job
    Stream --> LW
    LW -->|"files, each minute"| Lake
    Job -->|"minute rows, device hashes"| Store
    Lake -->|"nightly recount, version 2"| Store
    Query -->|"range read"| Store
    classDef ext stroke-dasharray:4 4;
```

### Components & communication {#architecture-h3-1}

- **Load balancer** — spreads clicks and queries over three zones. Forced by availability.
- **Click service** — stateless; verifies, appends, redirects. Forced by FR-1.
- **Click stream** — replayable log, 24 hours. Forced by no loss.
- **Stream job** — dedup and one-minute windows. Forced by freshness and exactly once.
- **Lake writer** — copies every click to files. Forced by no loss. Rejected: the stream job writing files, so one bug hits both counts.
- **Raw-click lake** — object storage, also for spills. Forced by retention and the recount. Rejected: a year of retention in the stream, because the recount reads files.
- **Metrics store** — forced by query latency; columnar for size (dive 5). It runs the recount as SQL; a batch cluster brings a second sketch format.
- **Query service ×2** — checks the caller, asks the store for buckets. Forced by FR-2. Two survive one loss.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — Click service → Click stream, before the 302 (dive 3).
- FR-2, unique devices — Query service → Metrics store (dive 5).
- Scale, hot ad — stream keyed by impression id (dive 2).
- Query latency, retention — key-ordered rows and coarse sketches that expire (dive 5).
- Freshness — event-time windows (dive 1).
- No loss, redirect latency, click availability — append first, spill to the lake, checkpoints (dive 3).
- Query availability — one store node, rebuilt from the lake (Right-sizing).
- Exactly once — dedup state and the versioned recount (dive 4).

## Deep dives
<!--meta block=deepdives-->

### 1 · Count ahead, in one-minute windows → NFR: freshness

**Fold each click into one row per ad per minute, and serve reads from those rows.** With one relational table of raw clicks, peak inserts pass one primary's comfort line, and a busy ad's year reads every raw click. A 5-minute batch job misses the 2-minute target.

The stream job windows each ad's minute on event time, `received_at`. A watermark 10 s behind the newest click closes each window; a later click is left to the recount. Rejected: the browser's clock, which you cannot trust.

### 2 · Ten thousand clicks a second, one hot ad → NFR: scale; hot ad

**Key the click stream by impression id, not by ad id.** Keyed by ad, the hot ad's shard passes its cap, and the stream throttles. Keyed by impression id, shards share evenly; the stream job re-keys by ad id. One worker then takes the hot ad's 4,000 clicks/s; a load test checks that it keeps up. Rejected: salting hot ads, because detection comes after a spike's first seconds.

### 3 · Never losing a click → NFR: no loss; availability

**Append the click to the stream before the redirect, and make every later step replayable.** Redirect first, and a failed append loses the click. The Click service retries an append for up to 100 ms. Then it writes the click as one object under its spill prefix in the lake, and redirects. Once appends succeed, the service re-appends its spills. A spill past the watermark, or never replayed, reaches counts through the recount. If the lake also refuses, the service answers 503 and records nothing. At peak this can happen until S3 scales the spill prefixes.

The stream job checkpoints shard positions, open windows and dedup state every 60 s. Store writes replace rows by key, so a replay rewrites the same totals. The stream job and the lake writer share one coordinator, with no standby.

While the coordinator or the store is down, the stream holds the clicks for 24 hours. Freshness misses its 2 minutes. The recount waits, so the bill can pass 02:00.

### 4 · Counting each impression once → NFR: exactly once

**Dedupe on a signed impression id inside the stream job, and let the nightly recount settle the bill.** Every render gets a fresh impression id in a signed token. A user id cannot be the key: most users are not logged in, and one user can click two impressions of an ad.

The stream job drops a second click on a held impression id, or any click 24 hours past `issued_at`.

The lake writer adds a marker object to each hour's files once its watermark closes that hour. From 01:00 UTC a timer on the store node starts the recount once the day's last marker exists. Spills land before their redirect, so the day is complete. The store reads the day's lake files and spills plus the 24 hours before, and applies the same two rules. It writes the day's rows as version 2. A live row whose minute has no counted click gets a version 2 row with 0 clicks.

A read keeps the highest version, so the recount wins over live rows and their replays. A live row that first lands after the recount shows on the dashboard only: the bill sums version 2 rows. A failed run retries every 10 minutes; one unfinished by 01:30 pages. After a long stream outage, the spill objects can push the recount past 02:00. Rejected: a dedup set at the Click service, an extra wait on each redirect.

### 5 · A year in one query → NFR: query latency; retention

**Keep minute rows in a columnar store sorted by advertiser, ad and minute, with no click rollups.** A year of one ad is one contiguous read, so rollups only add copies to keep in step. Rejected: a row store. It also reads that year under 1 s, but its minute rows take 2.9 TB, against 1.2 TB.

Distinct counts do not add, so the store keeps HyperLogLog sketches. Each is a mergeable estimate, 1.6% standard error at 4,096 registers. The stream job and the recount send the same 64-bit hash of `device_id`, xxHash64, and only the store builds sketches. A merge is idempotent, so sketches need no versions. Rows and lake files expire after one year.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Load balancer** — Application Load Balancer, or HAProxy.
- **Click service** — Elastic Container Service (ECS) on six c8g.large, secret in Secrets Manager; or Kubernetes.
- **Click stream** — Kinesis Data Streams, 16 shards, 24-hour retention; or Kafka.
- **Stream job** — Apache Flink on ECS: one m8g.large coordinator, three m8g.xlarge with 50&nbsp;GB gp3; or on Kubernetes.
- **Lake writer** — a second Flink job on that cluster, or on Kubernetes.
- **Raw-click lake** — S3, Parquet files, retained checkpoints; or Ceph Object Gateway.
- **Metrics store** — ClickHouse on EC2 m8g.4xlarge, 5&nbsp;TB gp3 at 500&nbsp;MiB/s: ReplacingMergeTree rows, AggregatingMergeTree `uniqCombined64(12)` sketches, recount by cron; or on Kubernetes.
- **Query service** — ECS on two c8g.large, or Kubernetes.

### Cost
<!--meta polarity=cost-->

- **About $2,540 a month** — at 100M clicks a day; AWS list prices as of 2026-11.
- **Click path, $850** — 6 × $0.07976 × 730&nbsp;h (ec2-c8g-large) = $349. Balancer: $16 (alb-hour) + 46 capacity units × $0.008 × 730&nbsp;h (alb-lcu) = $285. Stream: 16 × $0.015 × 730&nbsp;h (kds-shard-hour) = $175; 3.0B × $0.014/M (kds-put-unit) = $43.
- **Metrics store, $940** — $524 (ec2-m8g-4xlarge) + 5,000&nbsp;GB × $0.08 (ebs-gp3-gb) = $400 + 375 extra MiB/s × $0.04 = $15.
- **Stream job, $470** — $66 (ec2-m8g-large) + 3 × $131 (ec2-m8g-xlarge) + $12 gp3.
- **Query service and lake, $280** — 2 × $58 (ec2-c8g-large); 7.3&nbsp;TB × $0.023 (s3-std-gb) = $168 after a year.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — three engineers, eight weeks to step 1, three more to the board.
- **Run** — one engineer half-time; on-call of four.
- **Watch** — stream job lag over 60 s or restarting; any spill. Click 5xx over 0.01%; query p99 over 1 s; recount corrections over 0.1%.
- **Pages someone** — Job coordinator down: restart both jobs. Lake writer lag over 1 hour: restart it. Store node down: move its volume, or rebuild. Recount unfinished at 01:30: find the cause. Late or off live by 1%: hold invoices.

## How it grows
<!--meta block=growth-->

- **Step 1 · One pipeline** — Run the board without the lake writer and the recount, with two task managers and a spill bucket. This meets FR-1 and FR-2 at the stated load. About $2,240 a month.
- **Step 2 · The lake and the recount** — Without them, a stream-job bug or a late click changes the bill unchecked. Add the lake writer, the lake and the recount: about $170 a month after a year.
- **Step 3 · A spare task manager** — Losing one of two stalls the job about 5 minutes (assumed), past freshness. With a third, about $130 a month, the restart waits for no new machine. Counts can still pass 2 minutes: only 45 s is free to restart and catch up. A load test sets the stall. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **Clicks never wait on counting.** A failed stream job delays numbers, not redirects.
- **The bill has an independent check.** The recount rebuilds each day from the lake.

### What it gives up
<!--meta polarity=con-->

- **Two code paths compute one number.** Corrections are the alarm.
- **Unique devices are browsers.** Not people.
- **Live numbers can trail the bill.** A click past the watermark waits for the recount.
- **One store node.** A lost volume means a 4-hour rebuild, half the yearly query budget.
- **No standby coordinator.** Someone must restart both jobs from checkpoints.
- **A click needs the stream or the lake.** With only the lake, a redirect can pass 300 ms. With neither, it gets a 503.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Append, then redirect.** — The stream, or the lake after a spill, holds the click before the user leaves.
- **Make the recount the authority.** — Rebuild each day from the lake under a higher version.

### Bad
<!--meta polarity=bad-->

- **Keying the stream by ad.** — A viral ad overloads one shard, and users wait.
- **Adding up distinct counts.** — A device seen in two minutes counts twice.

## Use cases
<!--meta block=usecases-->

- **You bill customers on counted events.** — A recount from a raw log settles a dropped or doubled event.
- **Traffic spikes must not slow the user.** — A durable stream takes the spike.
- **Clients retry and users double-tap.** — A signed id per impression makes a repeated click count once.

## What's expected at each level
<!--meta block=levels-->

### Mid-level {#levels-h3-1}

- Records the click before the redirect.
- Counts per ad per minute ahead of time.

### Senior {#levels-h3-2}

- Sizes the stream from the peak; keys it to avoid a hot shard.
- Dedupes on a signed impression id; replays overwrite.

### Staff+ {#levels-h3-3}

- Keeps a raw log and a billing recount, with a drift alarm.
- Rejects rollups with a scan-cost figure.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Hot Partition](../hazards/hot-partition.md) — Falls into it when one ad_id takes most clicks; keying by impression id spreads it.
- [Hot Key](../hazards/hot-key.md) — A viral ad floods one ad_id partition; mitigated by keying the stream by impression id instead.

**Demonstrates**

- [CQRS](../patterns/architecture/cqrs.md) — the write path ingests and aggregates clicks while a separate online analytical processing (OLAP) model answers advertiser queries
- [Idempotency](../patterns/messaging/idempotency.md) — a signed impression id checked against the stream job's keyed state counts each click once despite retries
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — advertisers read pre-aggregated (ad_id, minute) rows instead of scanning raw events on demand
- [Sharding](../patterns/distributed/routing/sharding.md) — the click stream is partitioned by impression id so shards share evenly, and the stream job re-keys by ad id
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — the Kafka/Kinesis stream buffers 10k/sec spikes so a slow aggregator never stalls a click
- [Event Sourcing](../patterns/architecture/event-sourcing.md) — the append-only S3 click log is the authoritative record the fast path is measured and corrected against
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — Click service instances sit behind a load balancer that spreads click traffic before verification

<!-- relationships:end -->
