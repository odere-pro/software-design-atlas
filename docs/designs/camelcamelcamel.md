---
title: CamelCamelCamel
description: "Track prices on 500M no-API products by crowdsourcing a browser extension, validating the reports, and alerting on drops within the hour"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [event-driven, read-optimization, availability, validation]
status: stable
aliases: [price tracker, price history tracker]
solves: [I need to watch prices on a site that has no API and blocks scrapers, my notification cron scans the whole table every couple of hours and still misses the alerts people care about, rendering a price chart means aggregating thousands of raw points on every request and blows my latency budget, I have to track hundreds of millions of items but I can only poll a few per second per IP, some of my crowdsourced data is wrong or malicious and it fires false alerts that erode trust]
asks: [How do I build a service that graphs an Amazon item's cost and emails shoppers when it gets cheaper?, Design a site where shoppers follow Amazon items and get told when one falls below the amount they chose., How would I make a website that tells people when something they want in an online shop gets cheaper?, How do I collect retail prices from users' browsers and verify suspicious submissions with a small crawler?]
---

# CamelCamelCamel

CamelCamelCamel charts Amazon prices over time and emails a subscriber when a price falls below their threshold. A million-user browser extension collects the prices, and a small crawler checks them and fills gaps.

## Understanding the problem
<!--meta block=description-->

Amazon has no open price feed: its product API serves affiliates and starts at one request a second. Yet 500 million products need fresh prices, each with a price history chart and a drop alert.

## Explained
<!--meta block=explain-->

A price tracker for a site with no price feed uses people already on the pages: a browser extension reports each price it sees. A small crawler checks suspicious reports and reads watched products nobody viewed. Choose this over crawling when you have many users: even a weekly crawl needs a large address fleet. Store a row only when a price changes, and let each change trigger the alert lookup.

**Example.** A report says a phone costs 1 cent. The alert goes out and a check starts. It finds 999 dollars, so you send a correction and that reporter loses trust.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. From the website or the extension, get a product's daily low, high and close over a date range. Also get the time of its newest reading. A product never read answers "not found".
2. As a signed-in user, set or remove a price threshold on a product, one per product, from either surface.
3. Get one email when the price falls to or below your threshold. Get no second one until it rises above and falls again. If that price proves false, get a correction.

Out of scope: sign-in, search, other retailers, reviews.

### Non-functional
<!--meta requirement=nfr-->

- **Scale** — 500M products; 1M extension users, each viewing about 10 product pages a day (assumed). There are 10M thresholds on 5M products and 5M chart views a day; history is kept at least 5 years.
- **Latency** — chart p99 under 500&nbsp;ms for a 2-year range, and for threshold calls.
- **Alert freshness** — the email goes out within 1&nbsp;hour of the crossing price being stored.
- **Coverage** — every product with a threshold has a reading at least once every 24&nbsp;hours.
- **Trust** — a suspicious reading is checked against the site within 5&nbsp;minutes; a wrong one leaves the charts and its emails get a correction.
- **Politeness** — at most 1 request a second per IP address to the site.
- **Availability** — 99.9% of chart reads and threshold calls succeed over a year; a stored change still reaches its emails after an outage.

## Right-sizing
<!--meta block=sizing-->

- **Crawl alone** — 500M products at 1 request a second is 500M&nbsp;s, about **16 years** on one address; 1,000 addresses need **5.8 days** a pass.
- **Reports** — 1M users × 10 = 10M a day ÷ 86,400&nbsp;s = **116/s**. Peak is × 3 (conv-peak-daily): **350/s**. A sale day is × 10 (conv-peak-event): **1,160/s**. A key in brackets names a sourced figure.
- **Changes** — assume 5% of readings show a new or first price: 500,000 a day from reports plus 250,000 from 5M crawler reads. That is 750,000 a day, **26/s** at peak; a sale day's reports give 1,160 × 5% = **58/s**.
- **Row writes** — a report takes 1.15: a product update, plus a price row, a notice and its delete per change. That is 400/s at peak, 1,330 on a sale day. A crawler read takes 2. A check takes 7: task 3, notice 2, product, trust. An alert takes 4: row, disarm, sent, re-arm. A launch sale day needs 1,330 + 32 × 2 + 32 × 7 + 39 × 4 = **1,800/s**. The safe limit, 6,000/s (pg-write-rows), is for 16 vCPU. Scaled, 4 carry **1,500/s** and 8 carry 3,000, so sale days need 8.
- **Verifications** — new reporters sit below the trust bar (dive 2), so at launch all 500,000 report changes a day are checked: **17.4/s** at peak. At 0.5 changes a reporter a day, 6 confirmations take 12 days; then assume 10%: **1.7/s**.
- **Backstop** — worst case, nobody views the 5M watched products: 5M ÷ 86,400 = **58 reads/s**. With steady verification, 60: use **64 addresses**. At launch, checks average 5.8, so a normal day just fits. On a sale day they take 32. The other 32 read 2.8M, and the last 2.2M at 58/s end after **35 hours**.
- **Chart reads** — 5M ÷ 86,400 = 58/s; **174/s** at peak. Uncompressed, they send at most 5M × 30 × 730 days × 57 bytes = **6,200 gigabytes (GB)** a month.
- **Chart rows** — the busiest product changes 20 times a day (assumed). 2 years = **14,600 index entries** of 44 bytes, 79 pages of 8&nbsp;KB. A usual one changes once a day (assumed): 4 pages. With a tenth of views on the busiest (assumed), a cold cache needs 17.4 × 79 + 157 × 4 = **2,000 index reads/s**. Table reads add up to 500/s (dive 4). The store's instance sustains 6,000, under its volume's 12,000 (ebs-gp3).
- **Alerts** — assume each threshold fires once a month: 10M ÷ 30 = 333,000 emails a day, **12/s** at peak, 39/s on a sale day. One product has at most 100,000 thresholds (assumed): at **50/s**, 33 minutes.
- **Storage** — products 500M × 200&nbsp;B plus index = 115 GB. Price rows: 750,000 a day × 160&nbsp;B with two indexes = 44&nbsp;GB a year. At 5 years, with thresholds and 90 days of alerts: **about 340&nbsp;GB**.
- **Downtime budget** — 0.1% of 525,600 minutes = **8.8 hours a year**.

## Core entities
<!--meta block=entities-->

One relational store holds everything.

```sql summary="SQL — the tables, trimmed (users: id and email)"
CREATE TABLE product (product_id text PRIMARY KEY,
  title text, current_cents int, last_seen_at timestamptz,
  last_tried_at timestamptz);
CREATE TABLE price (price_id bigserial PRIMARY KEY,
  product_id text, observed_at timestamptz, cents int,
  source text, reporter_id bigint, disproven bool DEFAULT false);
CREATE INDEX ON price (product_id, observed_at) INCLUDE (cents, disproven);
CREATE INDEX ON price (price_id) WHERE disproven;
CREATE TABLE subscription (subscription_id bigserial PRIMARY KEY,
  user_id bigint, product_id text, threshold_cents int, armed bool,
  UNIQUE (user_id, product_id));
CREATE INDEX ON subscription (product_id, threshold_cents);
CREATE TABLE alert (subscription_id bigint, price_id bigint, sent_at timestamptz,
  correction_sent_at timestamptz, PRIMARY KEY (subscription_id, price_id));
CREATE INDEX ON alert (price_id);
CREATE INDEX ON alert (price_id) WHERE sent_at IS NULL;
CREATE TABLE reporter (reporter_id bigserial PRIMARY KEY,
  token_hash bytea UNIQUE, trust real DEFAULT 0.2);
CREATE TABLE change_notice (price_id bigint PRIMARY KEY);
CREATE TABLE verify_task (price_id bigint PRIMARY KEY, product_id text,
  claimed_until timestamptz, tries int DEFAULT 0);
```

## The interface
<!--meta block=interface-->

Anyone can report, so reports carry a token.

```http summary="HTTP — the calls"
POST /reporters  # at install
→ 201 { "reporter_id": 4812, "token": "…" }
→ 429 over 20 an hour per IP address

POST /prices  # Authorization: Bearer <reporter token>
{ "product_id": "B0ABC123", "title": "…", "price_cents": 1249 }
→ 202 stored; observed_at is the server's receive time
→ 401 unknown token
→ 429 over 60 reports a minute, or check limit reached
→ 503 store failing over; the extension drops the reading

GET /products/{product_id}/prices?from=2024-11-01&to=2026-11-01
→ 200 { "last_seen_at": "…", "opening_cents": 1299,
        "days": [ { "day": "2026-07-01", "low": 1249, "high": 1299, "close": 1249 } ] }
  (opening_cents: last price before from, or null;
   low and high include the price carried in;
   a day with no change is absent: carry the last close)
→ 404 no reading yet

POST /subscriptions  # signed-in user
{ "product_id": "B0ABC123", "threshold_cents": 999 }
→ 201 { "armed": true } (false: already at or below)
→ 409 one exists already

DELETE /subscriptions/{product_id}   → 204
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The board: one store; two workers read it."
flowchart LR
    Client["Extension + website"]:::ext
    Client -->|"report, chart, threshold"| LB["Load balancer"]
    LB -->|"each call"| API["API service ×2"]
    API -->|"one transaction per reading"| DB[("Store · relational")]
    DB -->|"synchronous copy"| Standby[("Standby")]
    Notifier["Notifier ×1"] -->|"claim notices, write alerts"| DB
    Notifier -->|"alert, correction"| Mail["Email provider"]:::ext
    Crawler["Crawler · 64 addresses"] -->|"take tasks, write readings"| DB
    Crawler -->|"1 request/s per address"| Site["Amazon"]:::ext
    Client -->|"read pages"| Site
    classDef ext stroke-dasharray:4 4;
```

### Components & communication {#architecture-h3-1}

- **Load balancer** — spans two zones.
- **API service** — stateless, two instances. One instance fails availability; split services gain nothing.
- **Store** — relational, every entity.
- **Standby** — synchronous copy, second zone.
- **Notifier** — one process (dive 3).
- **Crawler** — 64 addresses.
- **Email provider** — own mail servers rejected: new ones land in spam.
- **Amazon** — the price source.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — chart index (dive 4). FR-2 — subscription table. FR-3 — `armed` flag, alert rows, email provider (dive 3); corrections after a check (dive 2).
- Scale — extension readings, change-only rows (dive 1). Latency — covering index (dive 4).
- Alert freshness — change notices (dive 3).
- Coverage and politeness — backstop list and per-address rate (dive 1).
- Trust — verify tasks, reporter trust (dive 2). Availability — load balancer, Standby, two API instances (dive 5).

## Deep dives
<!--meta block=deepdives-->

### 1 · Collecting 500M prices under a rate limit → NFR: scale; coverage; politeness

**Let the extension collect; crawl for checks and gaps.** A new product's first view creates its row.

- **Parsing.** Extension and crawler share one parser of page selectors. A failed parse sends nothing.
- **Backstop.** Setting a threshold on a product never read creates its row. Each hour the crawler lists watched products never read or last seen over 20 hours ago, oldest attempt first. A host reads only if it can first set `last_tried_at`, which must be null or over an hour old. Each address keeps to 1 request a second, checks included.
- **Rejected: prioritised crawling.** A new product has no interest signal while its price moves most.

### 2 · Trusting strangers' reports → NFR: trust

**Accept each report and alert at once, then check suspicious ones within 5 minutes.** The API service flags a change on any of three signs. The price is 30% or more below the current one, the reporter's trust is below 0.5, or the product has 100 or more thresholds.

A flagged change inserts a verify task in the ingest transaction. A crawler host claims the oldest free task with `SKIP LOCKED` and a 30-second lease. If the crawl fails, another address tries when the lease ends. After four failures the crawler deletes the task, writes a notice for the product's current price row and logs the reading as unchecked. A false one then gets no correction.

One reading settles every older task of its product. It goes through normal ingest without the flag check, so the true price becomes current. The same transaction deletes those tasks and:

- adds 0.05 to the reporter's trust, up to 1, for each row that matches;
- marks each row that differs disproven, and halves its reporter's trust;
- writes a change notice for each disproven row and for the current price row.

Each notice is an upsert. If the notifier holds it, the upsert waits for that commit, then inserts anew.

- **Floods.** Checks use at most 32 addresses at launch, so a sale day misses coverage. Once most reporters are trusted, sale-day checks need 58 changes/s × 10% = 6 addresses and leave the backstop its 58 addresses. A reporter below the trust bar can have one check waiting, and ingest refuses its further changes. It refuses all such reporters' changes when waiting tasks exceed 2 minutes of crawling. On a launch sale day 58 changes/s meet 32 checks/s, so up to 26/s are refused. A refused drop is neither stored nor emailed unless a later view reports it. Each API instance enforces half of each rate limit.
- **Cost.** If the price really moved before the crawl, the true row is marked disproven and its emails get a wrong correction. A rise that short re-arms nothing.
- **Rejected: consensus.** Waiting for matching reports delays alerts on thinly watched products.

### 3 · One email per crossing, within the hour → NFR: alert freshness

**Write a change notice in the price's transaction, and let one notifier act on it.**

Ingest locks the product row and compares prices. Unchanged, it updates `last_seen_at` only. Changed, it inserts a price row, updates the product and inserts a notice. The lock orders each product's changes. Setting a threshold takes it too, so `armed` starts from the current price. An older drop's waiting notice can still email it once.

Every 10&nbsp;s the notifier locks up to 500 notices in `price_id` order with `FOR UPDATE`; a full batch polls again at once. In one transaction it deletes each notice and:

- for a disproven row, only re-arms each threshold whose newest alert is on that row;
- for any other row, disarms thresholds where `armed` and `threshold_cents ≥ cents`, inserting an alert row each;
- re-arms thresholds where not `armed` and `threshold_cents < cents`, unless the row still has a verify task.

A crash before commit leaves the notices for the next poll. After commit it emails each alert without `sent_at` on a row not disproven, then sets it. It sends 50 a second in parallel, so a burst over 180,000 misses the hour. Corrections for a disproven row's sent alerts use `correction_sent_at` the same way. If the user removes the threshold before the check ends, no correction goes out. Two notifiers can reorder changes, so one runs, restarted on failure. Set releases to stop the old copy first, which is not the default. A stray copy waits for the locks but can repeat emails.

- **Rejected: reading the write-ahead log.** 26 changes/s need no log reader.
- **Rejected: a separate message write.** A crash between store and message loses or repeats the change.

### 4 · Charts under 500&nbsp;ms → NFR: latency

**Read change rows through a covering index and bucket by day per request.** An index-only scan reads one product's entries, skipping disproven rows. It avoids the table only on pages that a vacuum has marked all-visible. Set the price table's autovacuum insert scale factor to 0 and its insert threshold to 750,000 rows, one day. The busiest chart then adds about 20 table reads to its 79 index pages, a usual one 1.

- **Rejected: a time-series extension.** Bucketing on request still reads every raw point.
- **Rejected: a nightly rollup.** Charts go 24 hours stale.

### 5 · Staying up → NFR: availability

**Keep a synchronous standby in a second zone, and two API instances.** A failover takes 1 to 2 minutes. Meanwhile every call fails (503). Notices persist, so the notifier catches up.

- **Rejected: an asynchronous replica.** It can lose the newest changes and their alerts.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Load balancer** — Application Load Balancer, or HAProxy.
- **API service** — Amazon Elastic Container Service (ECS) on two c8g.large, or Kubernetes.
- **Store** — RDS for PostgreSQL, db.r8g.xlarge, 500&nbsp;GB gp3; or PostgreSQL. Sale days need db.r8g.2xlarge; each resize has downtime.
- **Standby** — RDS in two Availability Zones (AZ), or synchronous Patroni.
- **Notifier** — one ECS task on c8g.large, or a one-replica Kubernetes Deployment.
- **Crawler** — four EC2 c8g.large, 16 Elastic IP addresses each; or Scrapy. Request 64: default 5 a region.
- **Email provider** — Amazon Simple Email Service, or Postfix through another provider. Request production access, 4M a day and 50 a second: new accounts get 200 and 1.

### Cost
<!--meta polarity=cost-->

- **About $3,100 a month** — at 10M reports a day, without sale-day store; AWS prices as of 2026-11, email and transfer 2026-12.
- **Store and standby, $810** — Multi-AZ $0.956 × 730&nbsp;h (rds-pg-r8g-xlarge) = $698, plus 500&nbsp;GB × $0.23 (rds-gp3-gb) = $115.
- **Crawler, $470** — 4 × $0.07976 × 730&nbsp;h (ec2-c8g-large) = $233, plus 64 addresses × $0.005 × 730&nbsp;h (ec2-ipv4) = $234.
- **API, notifier, load balancer and transfer, $800** — 3 × $0.07976 × 730&nbsp;h = $175. The balancer is $16 (alb-hour) plus 8 capacity units × $0.008 × 730&nbsp;h (alb-lcu) = $47. Transfer is 6,200 GB × $0.09 = $560.
- **Email, $1,000** — 10M a month × $0.10 per 1,000, à la carte. New accounts pay $0.16: switch plan.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — two engineers, 8 weeks; then one part-time, on call.
- **Watch** — a notice, or an unsent alert on a row not disproven, over 40 minutes old. A verify task over 5 minutes; rising unchecked readings; backstop backlog over 24 hours. Row writes over 1,400/s on 4 vCPU; parse failures over 5%; chart p99 over 500&nbsp;ms.
- **Pages someone** — Notifier stalled: restart it. Site blocks crawler: pause backstop, keep checks. Failover past 5 minutes: force it.

## How it grows
<!--meta block=growth-->

- **Step 1 · One service, one store** — Load balancer, two API instances, the notifier and a single-zone store. Meets FR-1, FR-2 and FR-3's alerts, not corrections, at a peak of 400 + 12 × 4 = 450 row writes/s. About $2,200 a month.
- **Step 2 · Verification** — False drops go uncorrected. At 17.4 checks/s at launch peak, add reporter trust, verify tasks and two crawler hosts with 32 addresses. About $230 a month more.
- **Step 3 · Backstop crawl** — Up to 5M watched products can go unviewed, 58 reads/s. Add two crawler hosts and 32 addresses. About $230 a month more.
- **Step 4 · A synchronous standby** — A zone loss or restore outlasts the 8.8-hour budget. Add Multi-AZ. About $410 a month more. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The biggest flaw: a wrong drop emails users before anyone checks it.**

### What it buys
<!--meta polarity=pro-->

- **No stored change is lost.** A price commits with its notice.
- **One email per crossing.** A fired threshold stays quiet until it re-arms.

### What it gives up
<!--meta polarity=con-->

- **Uneven freshness.** Unwatched products wait for a view. A launch sale day can stretch the daily pass over watched products to 35 hours and refuse up to 26 changes/s.
- **Rare second emails.** A notifier crash or a stray copy repeats emails in flight.
- **One notifier.** It sends 180,000 emails an hour; more are late.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Let the extension collect.** — Readings follow page views.
- **Disarm a threshold when it fires.** — One email per crossing.

### Bad
<!--meta polarity=bad-->

- **Crawl every product.** — 1,000 addresses need days.
- **Scan current prices on a timer.** — A fall that recovers between runs sends no alert.
- **Trust every report.** — A fake drop alerts everyone, uncorrected.

## Use cases
<!--meta block=usecases-->

- **The site has no price feed and throttles you.** — Crawling 500M products takes one address years.
- **Your users already visit the pages you track.** — An extension can report each price.
- **Strangers supply your data.** — Alert first, then check.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — designs the chart and threshold paths and a scraper. Needs a nudge to see the rate limit.
- **Senior** — names collection as the core problem and proposes the extension. Alerts per change, without repeats.
- **Staff+** — ties checks to reporter trust and plans for layout changes.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — the crawler sends Amazon at most one request a second per Internet Protocol (IP) address, and each reporter and each registering address has its own limit
- [Event-Driven Architecture](../patterns/architecture/eda.md) — each price change commits a change notice that drives the alerts, instead of a timed scan of every price
- [Separation of Concerns](../principles/separation-of-concerns.md) — the API service, the crawler and the notifier run as separate processes over one store, each sized on its own
- [Outbox](../patterns/distributed/coordination/outbox.md) — each price change inserts a change notice in the same transaction, and one notifier claims and deletes the notices, so no change is lost

<!-- relationships:end -->
