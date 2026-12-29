---
title: Ticketmaster
description: "Hold a seat while a fan checks out, never sell it twice, and keep the event page fast when ten million refresh at once"
area: designs-advanced
owner: Oleksandr Derechei
tags: [concurrency, availability, backpressure, read-optimization]
status: stable
aliases: [event ticketing system, ticket booking platform]
solves: [two customers both paid for the same seat because each checkout thought it was free, a fan fills out a five-minute payment form only to find the seat is already gone, my event page melts the instant tickets go on sale and millions hit refresh at once, how do I let someone hold an item during checkout and automatically release it if they walk away, keyword search does a full table scan with LIKE and blows straight past my latency budget]
asks: [How do I build a concert sales site that reserves chosen places for ten minutes while the buyer pays?, "Design a system where fans browse shows, pick places on a venue map, pay and receive a confirmed booking.", How would I make a website that sells concert places without giving the same chair to two people?, "How do we prevent double booking with expiring reservations on seat rows, given payment webhooks and a massive on-sale spike?"]
---

# Ticketmaster

An event-ticketing platform lets fans browse events, search them and buy seats. Two needs pull apart: browsing must stay up when millions arrive in one minute, and buying must never sell a seat twice.

## Understanding the problem
<!--meta block=description-->

A fan opens an event, sees which seats are free, holds some, pays and gets a confirmed booking. Browsing is heavy and must stay up during a big on-sale. Booking is light, but exactly one buyer must win each seat.

## Explained
<!--meta block=explain-->

A fan who picks seats gets a 10-minute hold, written into the seat rows only if each seat is free or its hold has ended. Reserve, pay and the payment webhook check that end time, so no sweeper has to run on time. Choose this hold over a lock held through checkout, which ties up a database connection for minutes.

**Example.** Two fans pick seat A1 at once. One reserve holds it; the other skips the locked row and gets a 409.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. View an event: performer, venue, date, and a seat map showing each seat free or taken.
2. Search upcoming events by any mix of keyword, performer, city or distance from a point, and dates, in pages.
3. Reserve 1 to 8 seats of one event: all are held for the buyer for 10 minutes, or none are.
4. Pay for a reservation and end confirmed, expired or refunded, charged at most once.

Out of scope: past-booking lists, event creation, dynamic pricing, resale, ticket delivery, bot detection, sign-in (an identity provider's token carries the user id).

### Non-functional
<!--meta requirement=nfr-->

- **Consistency** — zero double sales.
- **Freshness** — a seat state on screen is at most 20&nbsp;s older than the hold or sale that changed it.
- **Latency** — p99: event view 300&nbsp;ms, search 500&nbsp;ms, reserve 500&nbsp;ms.
- **Availability** — 99.9% of views and searches succeed each month, also while booking is down; booking stops at most 2 minutes at a time.
- **Scale** — 50,000 upcoming events, 2,000 seats on average and up to 80,000; 50M views, 10M searches and 300,000 orders a day.
- **On-sale** — 10M fans join one sale in its first 10 minutes and are let in in arrival order. A 60,000-seat event can sell out in 10 minutes. Four such sales a month.
- **Retention** — bookings and tickets are kept 2 years after the event.

## Right-sizing
<!--meta block=sizing-->

- **Views** — 50M ÷ 86,400&nbsp;s × 3 for the evening peak (conv-peak-daily) = **1,740/s**.
- **Availability reads** — a view loads the map and polls every 15&nbsp;s for an assumed minute: 5 reads, **8,700/s**. Spread over many events, nearly all miss the 1&nbsp;s edge cache.
- **Searches** — 10M ÷ 86,400&nbsp;s × 3 = **350/s**. **Orders** — 300,000 ÷ 86,400&nbsp;s × 3 = **10/s**.
- **Row writes per order** — reserve, pay and webhook each write the booking and its seats. At an assumed 2.5 seats: 3 × 3.5 = **11**. Normal peak: 10 × 11 = **110/s**.
- **Joins** — fans wait for the start, so assume half of 10M join in the first minute: **83,000/s** on one counter. That is 46% of one node's single-key comfort line of 180,000/s (cache-node-ops).
- **Place polls** — each waiting fan asks every 15&nbsp;s which numbers are let in (dive 4): 10M ÷ 15&nbsp;s = **667,000/s**, all at the edge.
- **Admit rate** — 60,000 seats ÷ 2.5 = 24,000 orders in 600&nbsp;s needs 40/s. Admit double, **80 fans/s**, as some leave without buying.
- **Sale row writes** — 80 × (11 + 2 failed reserves) = **1,040/s**, charging leavers a full order. The comfort line, 6,000/s on 16 vCPU (pg-write-rows), scales to 1,500/s on 4 vCPU. With the normal 110/s, one 4-vCPU writer runs at **77%**.
- **Snapshot rebuilds** — at most 30/s (3 commits an order) × 2,000 rows normally, 1/s × 60,000 rows in a sale.
- **Storage** — events are on sale about 3 months, so rows live 2.25 years. Tickets: 200,000 events a year × 2,000 seats × 2.25 = 900M of 100&nbsp;B. Add 250M bookings of 200&nbsp;B and double for indexes: **280&nbsp;gigabytes (GB)**.
- **Edge a month** — views 1.5B + availability 7.5B + search 0.3B + place polls 1.6B = **10.9B requests**. Place polls are 10M × an assumed 600&nbsp;s ÷ 15&nbsp;s × 4 sales.
- **Page size** — a seat takes 10&nbsp;B compressed (assumed): 20&nbsp;KB on average, 600&nbsp;KB for 60,000 seats. The large page takes 100&nbsp;ms of the 300&nbsp;ms view target at an assumed 50&nbsp;Mbit/s; under 16&nbsp;Mbit/s it misses. **Edge bytes a month** — 1.5B views × 20&nbsp;KB = 30&nbsp;terabytes (TB). Four sales × 10M fans × 600&nbsp;KB = 24&nbsp;TB, and the rest 5&nbsp;TB: **59&nbsp;TB**.

## Core entities
<!--meta block=entities-->

`expired` is not stored: a read reports it for a held or paying booking past `hold_until`. A monthly job deletes rows 2 years after the event.

```sql summary="SQL — the seat row decides a sale"
-- venue (city, lat, lon, seat_map jsonb: seat label → x, y) and performer (name)
CREATE TABLE event (event_id uuid PRIMARY KEY,
  performer_id uuid, venue_id uuid, starts_at timestamptz, name text,
  queued boolean,  -- uses the waiting line
  on_sale_at timestamptz,
  search tsvector);  -- event, performer and venue names
CREATE TABLE ticket (
  ticket_id bigint PRIMARY KEY, event_id uuid, seat text, price bigint,
  status text,  -- free | held | sold
  booking_id uuid, hold_until timestamptz);
CREATE INDEX ON ticket (event_id, ticket_id) INCLUDE (status, hold_until);
CREATE TABLE booking (
  booking_id uuid PRIMARY KEY,  -- chosen by the client; queued event: hash of the token
  user_id uuid, event_id uuid, ticket_ids bigint[], total bigint,
  status text,  -- held | paying | confirmed | refunded
  hold_until timestamptz, intent_id text);
```

## The interface
<!--meta block=interface-->

`tickets` lists each seat's id, label and price in id order; `seatMap` places each label.

```http summary="HTTP — browse, line, reserve, pay"
GET /events/{eventId}  # edge: 5 min
→ 200 { event, performer, venue, seatMap, tickets }
GET /events/{eventId}/availability  # edge: 1 s
→ 200 { builtAt, taken }  # bit n: tickets[n]
GET /events/search?q=&performerId=&city=&lat=&lon=&radiusKm=&from=&to=&cursor=
→ 200 { events, nextCursor }  # edge: 60 s, signed out

POST /events/{eventId}/line  → 201 { token, number }  → 403 before on_sale_at
GET /events/{eventId}/line  # edge: 1 s
→ 200 { nowServing, soldOut }

POST /bookings  { bookingId, eventId, ticketIds, token? }
→ 201 { holdUntil }
→ 409 { taken }  # empty: id already used (dive 1)
→ 403 before on_sale_at, or not let in yet
POST /bookings/{bookingId}/pay
→ 200 { clientSecret, holdUntil }
→ 409 the hold has ended
GET /bookings/{bookingId}
→ 200 { status }
POST /payments/webhook  # provider-signed
→ 200
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The board: the edge carries browsing and the line; one writer decides every hold and sale."
flowchart TB
    Client["Client"]
    Client -->|"views, search, place polls"| CDN["CDN · edge cache"]
    CDN -->|"misses"| GW["Gateway · load balancer"]
    Client -->|"join, reserve, pay"| GW
    GW -->|"view, search"| Event["Event service · view, search"]
    GW -->|"join, now-serving misses"| Line["Waiting room · join, admit"]
    GW -->|"reserve, pay, webhook"| Booking["Booking service · reserve, pay, webhook"]
    Event -->|"details, snapshots"| Cache[("Cache")]
    Event -->|"search, detail misses"| Reader[("Database reader")]
    Event -->|"snapshot rebuild"| DB[("Database · writer")]
    Line -->|"counter, now-serving, lease"| LineStore[("Waiting-room store")]
    Line -->|"sale time, availability"| Event
    Booking -->|"read now-serving"| LineStore
    Booking -->|"holds, bookings, sales"| DB
    Booking -->|"raise change number"| Cache
    Booking -->|"intent, refund"| Pay["Payment provider"]:::ext
    Pay -->|"webhook"| GW
    Client -.->|"confirm card"| Pay
    DB -.->|"replication"| Reader
    classDef ext stroke-dasharray:4 4;
```

What forces these six parts:

- **Client** — FR-1 to FR-4.
- **CDN** — the place-poll figure; without it they hit the Waiting room.
- **Gateway** — routes each path to its fleet; without it clients track every instance.
- **Payment provider** — FR-4; without it you store cards and run 3-D Secure, the card issuer's check of the buyer.
- **Waiting-room store** — the join figure. Sharing the Cache lets one failure stop map and line.
- **Database reader** — the availability target. It serves searches and details the Cache lacks, and replaces a failed writer.

### Where each requirement lands

- The CDN, Event service and Cache snapshot serve FR-1 and freshness (dive 3, with one miss). The Database reader serves FR-2 (dive 6). The Booking service's conditional reserve meets FR-3 and consistency (dive 1). With the Payment provider, it serves FR-4 (dive 2).
- For latency, the edge and Cache serve views, the reader searches, and the line protects reserve. Slow links exceed the view target (sizing). Dive 5 covers availability.
- The Waiting room, its store and the CDN run the on-sale (dive 4, with two misses). One writer and reader carry the scale (sizing); the delete job covers retention (entities).

## Deep dives
<!--meta block=deepdives-->

### 1 · Holding a seat without a lock → NFR: consistency

**Hold the seat in its own row, with an end time that every write checks.** Reserve is one transaction:

1. Before the event's `on_sale_at`, return 403. Then insert the booking as `held`, ending in 10 minutes. If this fan's booking has that id already, stop. Return it if the seats match and `hold_until` has not passed; otherwise answer 409.
2. Lock the event's rows with these ticket ids, in id order, with `FOR UPDATE SKIP LOCKED`.
3. Check that every requested seat came back, `free` or `held` past `hold_until`. If not, roll back and return 409.
4. Set them `held` with this booking and end time, and commit.

- **Rejected: a status cleared by a sweeper.** It strands seats when late.
- **Rejected: a hold in a separate in-memory store.** Every map read must merge it, and the writer figure shows no need.

### 2 · Charging once and selling once → NFR: consistency

**Key the payment by the booking id, and sell only while the hold lasts.**

- **Lock.** Pay and webhook lock the booking row, then its ticket rows in id order, waiting for each. The hold lasts only if every ticket row still carries this booking and its end has not passed.
- **Pay.** The first call checks that the hold lasts, extends it 10 minutes and sets `paying`. It creates the payment intent with that key. Stripe allows 25 creations/s by default; request the admit rate 6 weeks before a sale.
- **Card.** The client confirms it with the provider's library, which runs 3-D Secure. After a decline the fan may retry until the hold ends.
- **Webhook.** Only a payment-succeeded event counts, at Stripe `payment_intent.succeeded`. If the hold lasts, set the seats `sold` and the booking `confirmed`. Otherwise set `refunded` and refund with the key `refund-<bookingId>`. Answer 200 last, so a crash brings a retry.
- **Repeats.** A repeat skips a confirmed booking and resends a refunded one's refund. An already-refunded error counts as success.
- **Missed webhook.** Stripe retries for 3 days; then an engineer does. Until then a charged fan reads `expired`, unrefunded.
- **Rejected: charging the card in the pay call.** 3-D Secure needs the fan, and its result comes by webhook.

### 3 · Keeping the seat map fresh → NFR: freshness, latency

**Keep one availability snapshot per event in the Cache, rebuilt at most once a second.** Scanning seats per view puts the availability-read figure on the Database.

- The snapshot is a bitmap of taken seats with its earliest hold end and change number.
- Each reserve, pay and webhook, a retry too, raises the event's change number in the Cache after its commit, before it answers.
- A read rebuilds a snapshot at least 1&nbsp;s old when the change number differs or the earliest hold end has passed.
- A set-if-absent key that expires after 1&nbsp;s lets one request rebuild. It reads the change number, then the writer, since the Database reader can lag. It stores both.
- Worst case: edge 1&nbsp;s + snapshot 1&nbsp;s + poll 15&nbsp;s = 17&nbsp;s, or 18&nbsp;s if a rebuilder dies.
- **The miss.** Freshness breaks if the Cache loses a raise, or a reserve dies before it and is not retried. The seat shows free until the event's next raise or the hold's end, at most 10 minutes.
- **Rejected: merging live holds into each read.** Each view reads every held seat.

### 4 · Letting the crowd in at the rate booking takes → NFR: on-sale

**Give each fan a number, and raise one public now-serving number at the admit rate.**

- **Join.** From `on_sale_at`, cached per task from the Event service, the Waiting room increments the event's counter and returns a token signing user, event and number. If that answer is lost, the fan rejoins later in line, which breaks arrival order. One second can cost 83,000 places, 17 minutes.
- **Admit.** Each Waiting room task runs the admitter; only the holder of a 5&nbsp;s lease key in the store writes. From `on_sale_at` it adds the admit rate to now-serving each second, never passing the last number issued. A store failover loses a second of admission. It also reissues unreplicated joins' numbers to later fans, which breaks arrival order.
- **Sold out.** The admitter reads availability each second. With no seat free, it sets `soldOut` and stops until holds lapse.
- **Gate.** On a queued event, reserve needs the event's token, numbered at most now-serving. The booking id must be the token's hash, so one token makes one booking. If seats were taken, the token still works; after a booking, the fan rejoins.
- **Rejected: pushing places over 10M open connections.** They need a fleet.

### 5 · Keeping browse up when booking fails → NFR: availability

**Run separate fleets, and fix what browse shows when each store fails.** Booking's pool is capped at 20 connections a task (assumed), leaving writer connections for rebuilds.

- **Cache down.** Details come from the reader or stale edge copies; the map shows no seat states. Reserve and pay answer without the raise; the webhook sends no 200 and is retried.
- **Writer down.** The reader is promoted in under 2 minutes (assumed) while booking returns 503. Browse runs from the edge; then misses use the new writer.
- **Reader down.** Search and detail misses use the writer. In a sale, lower the admit rate; the sale takes longer.
- **Waiting-room store down.** Joins fail and admission stops. Booking keeps the last now-serving it read, so admitted fans go on.

### 6 · Search in the database → NFR: latency, scale

**Use the database's full-text index on the reader.** `LIKE '%taylor%'` scans every row and misses the search target.

- It covers `event.search`; B-tree indexes cover `performer_id`, `starts_at` and venue city. Distance: an indexed latitude–longitude box, then exact distance.
- **Rejected: a search engine fed by [change data capture](../patterns/distributed/coordination/change-data-capture.md).** The load needs no second store. Add one when search keeps the reader above 60% CPU, or typos must match.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **CDN** — Amazon CloudFront, its request and data-rate quotas raised for place polls and the large page before the first sale; or Varnish.
- **Gateway** — Application Load Balancer, capacity reserved for each sale's join figure; or Envoy.
- **Event service, Booking service, Waiting room** — Amazon Elastic Container Service on c8g.large, at an assumed 2,000 requests/s each. In order, they run 6, 3 and 3 tasks; the Waiting room runs 42 in a sale hour. Or Kubernetes.
- **Cache, Waiting-room store** — two ElastiCache for Valkey clusters, cache.m7g.large plus a replica; or Valkey.
- **Database, Database reader** — Aurora PostgreSQL, two r8g.xlarge, I/O-Optimized; or PostgreSQL with Patroni, `synchronous_mode` on, since a default failover can lose sales.
- **Payment provider** — Stripe, its rate limit raised (dive 2), or Adyen.

### Cost
<!--meta polarity=cost-->

- **About $18,000 a month** — AWS list prices as of 2026-11, illustrative; card fees excluded.
- **Edge, $15,900** — 10.9B × $0.01 per 10,000 (`cf-https`) = $10,900, availability polls $7,500 of it; 59&nbsp;TB × $0.085 (`cf-out-us`) = $5,000.
- **Database, $1,100** — 2 × $0.718 × 730&nbsp;h (aurora-r8g-xlarge) = $1,050; 280&nbsp;GB × $0.225 = $63.
- **The rest, $1,260** — 12 × $0.07976 × 730&nbsp;h (ec2-c8g-large) = $699, plus $12 of sale hours. Caches: 4 × $0.1264 × 730&nbsp;h (ec-m7g-large) = $369. ALB: $74, plus 3,320 reserved units × 4 sale hours × $0.008 = $106.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — four engineers: 8 weeks to step 1, 6 more to the board (assumed).
- **Run** — 2 engineers on a rotation of 6, one watching each sale.
- **Watch** — writer row writes over 1,500/s; reserve p99 over 500&nbsp;ms; a stale snapshot over 2&nbsp;s old; undelivered webhooks; late-payment refunds.
- **Pages someone** — Writer near its limit: lower the admit rate. Waiting-room store lost: fail over to its replica. Webhooks failing: fix the handler first, since late retries become refunds. Then resend missed events, at Stripe within 30 days.

## How it grows
<!--meta block=growth-->

- **Step 1 · One app, one database** — One stateless app behind the Gateway, with a writer, reader, CDN and Cache. Meets FR-1 to FR-4 at the normal peak. About $13,900 a month.
- **Step 2 · The waiting line** — A big sale pushes the writer far past 1,500 row writes/s. Add the Waiting room and its store. Adds about $4,000.
- **Step 3 · Separate fleets** — Joins and booking bursts share browse's instances, risking its 99.9%. Split them into the board's three services, each scaled and capped alone. Adds about $300.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

Freshness costs most: polling the seat map is about 40% of the bill.

### What it buys
<!--meta polarity=pro-->

- **No double sale, with no lock store.**
- **Browse survives booking failures.**

### What it gives up
<!--meta polarity=con-->

- **A payment after the hold ends** is refunded.
- **A lost raise leaves a stale map** (dive 3), and a lost join answer or store failover breaks arrival order (dive 4).
- **Most fans wait to hear "sold out".**
- **One writer.** A failover pauses booking.
- **Search misses misspelt names.**

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Reserve that skips locked rows and checks the end time** — It takes a seat whose hold ended unpaid.
- **Key the payment by the booking id** — A retried pay call gets the same intent.

### Bad
<!--meta polarity=bad-->

- **Hold a database lock through checkout** — A sale drains the connection pool.
- **Sell on the webhook without checking the hold** — A seat retaken after the hold ended sells twice.

## Use cases
<!--meta block=usecases-->

- **Numbered stock that sells in a rush** — For train seats, hold each in its row with an end time.
- **A crowd far larger than the stock** — For a shoe release, number arrivals and admit them at your writer's rate.
- **A payment that completes later** — For a bank transfer, key the charge by your order id; a repeat does nothing.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — designs the entities and booking API; holds seats with a status and end time.
- **Senior** — writes the conditional reserve and webhook; explains late-payment refunds; keeps search in the database.
- **Staff+** — sizes the waiting line from the writer; states what browse shows when each store fails; prices freshness.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) — a hold in the ticket row with a 10-minute end time holds a seat during checkout and self-releases if abandoned
- [Idempotency](../patterns/messaging/idempotency.md) — the Stripe webhook handler dedupes on booking ID because Stripe retries deliveries
- [Read-Through](../patterns/caching/read-through.md) — event, performer, and static venue data are served from a read-through cache so the read burst rarely reaches Postgres
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — a virtual waiting queue admits fans in controlled batches, smoothing the on-sale spike before it reaches booking
- [CDN](../patterns/distributed/routing/cdn.md) — signed-out search results are cached at the edge for 60 s, so most repeats skip the origin
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — one gateway routes each path to its fleet: the Event service, the Booking service and the Waiting room
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — the Event Service holds no per-request state, so it scales horizontally behind a load balancer during the stampede
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — The stateless Event Service scales out behind a load balancer using round-robin or least connections

<!-- relationships:end -->
