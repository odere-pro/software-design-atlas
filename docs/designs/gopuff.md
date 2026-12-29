---
title: Gopuff
description: "Aggregate deliverable inventory across hundreds of micro-warehouses — reads under 100 ms, orders serialized so no physical unit is sold twice"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [transactions, latency, read-optimization]
status: stable
aliases: [local delivery service, rapid delivery, q-commerce]
solves: [I must show which products reach a customer within the hour but my stock sits in hundreds of tiny warehouses, two customers keep buying the same last physical unit and one of the orders can never be fulfilled, my availability page must answer in under 100 ms even though every request fans out to dozens of warehouses, a warehouse that looks close on a map is unreachable in an hour because of a river or rush-hour traffic, people browsing generate far more traffic than people buying and my inventory database cannot keep up]
asks: [How do I check nearby stock for a shopper and reserve the items at checkout without overselling?, Design an app where people order snacks and groceries from small local depots and get them within an hour., How would you build an app that brings milk and chips to your door very fast?, How do I serve nearby item availability from replicas and cache but place orders in serializable transactions on one primary?]
favourite: true
---

# Gopuff

A rapid local-delivery service stocks convenience goods in hundreds of small distribution centers placed close to customers. The interesting engineering is not the catalog. It is answering "what can reach me within the hour?" by uniting inventory across every nearby warehouse, fast. The same physical unit is never promised to two buyers.

## Understanding the problem
<!--meta block=description-->

Stock sits in hundreds of small distribution centers near customers. A customer can buy from every distribution center (DC) that reaches them within the hour. The hard part is selling each unit once while heavy browsing stays fast and never slows an order.

## Explained
<!--meta block=explain-->

You serve browsing from copies and take orders on the region's one writable database. A page reads a short-lived cache, or a replica on a miss. An order claims its units in one strict transaction; when two orders want one unit, the database picks the winner. Reach comes from drive-time areas built ahead. Choose this when browsing far outnumbers buying.

**Example.** Two customers buy the last carton of milk. One order goes through; the other is retried, finds none and is told it is out of stock.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. List items with available units for a lat/long, keyword and page. Units are summed over every DC within 45 minutes' drive at current traffic (the hour less 15 to pick).
2. Place one order of several items from those DCs, or refuse it whole, naming the missing item.
3. A retry with the same idempotency key never places a second order. It returns the first, or retries a refused one.
4. Read an order's status: confirmed, picking, dispatched or expired.

Out of scope: payments, delivery, catalog search beyond a name match, cancellations, regional disaster recovery, security.

### Non-functional
<!--meta requirement=nfr-->

- **Fast reads** — stock lookup p99 under 100&nbsp;ms at the server.
- **Freshness** — a shown count is at most 60&nbsp;s old, end to end.
- **No double sale** — 0 units claimed by two live orders.
- **No stranded units** — an order not picked in 30 minutes expires; its units sell again 5 minutes later.
- **Ordering under load** — order p99 under 500&nbsp;ms at the evening peak (3× mean); a 2× local surge sheds browsing (429 or 503), never ordering.
- **Availability** — ordering 99.9% a month per region, browsing 99.5%, sheds excepted; a database failure stops ordering for at most 60&nbsp;s.
- **Order history** — an order's status is readable 90 days.
- **Scale** — 10k DCs, 100k items (~3k stocked per DC), 10M orders a day.

## Right-sizing
<!--meta block=sizing-->

- **Orders** — 10M ÷ 86,400&nbsp;s ≈ 116/s; × 3 at dinner ≈ **350/s**.
- **Writes** — 5 lines, 6 units (assumed). Placing writes 14 rows: key, order, 6 claims, 6 order_items. Fulfilment writes 14: 2 statuses, 6 picks, 6 deletes. 28 × 350 ≈ **9.8k row-writes/s**, past a leader's ~6,000/s safe load. Restock, receipt keys and key cleanup (~8 rows) run overnight (assumed). Busiest of 4 regions, 35% (assumed): 3.4k/s.
- **Storage** — 10k DCs × 3k lines × 20 units (assumed) × ~100&nbsp;B = 60 gigabytes (GB). Orders ~1&nbsp;KB (assumed): 10&nbsp;GB a day, 900&nbsp;GB for 90 days; **960&nbsp;GB** in all.
- **Reads** — 10 views a session ÷ 5% conversion = 200 an order; 116 × 200 ≈ **23k/s**, **70k/s** at peak.
- **Cache** — 20k active map cells (geohashes, dive 2; assumed) × 30 (keyword, page) shapes = 600k keys × 4&nbsp;KB raw = 2.4&nbsp;GB. Two shards at 35k/s each keep a 2× surge under a node's ~72,000/s safe load.
- **Misses** — one fill per key per time to live (TTL): 600k ÷ 40&nbsp;s = **15k/s at any read rate**; 5.3k/s in the busiest region.
- **Replicas** — 45 minutes at 20&nbsp;km/h in a straight line (assumed) reach 15&nbsp;km, or 700&nbsp;km². 10k DCs over ~200,000&nbsp;km² (assumed) give a cell **35 DCs**. A miss counts 30 items × 35 DCs × 20 units = 21,000 index entries. At ~1M entries/s a vCPU (assumed, heap visits included), a 16-vCPU replica is full at ~760 misses/s. Plan ~440: 12 in the busiest region, 8 in each other, **36**. A promotion leaves 11, at ~63%. Measure speed and scan rate first. Past ~50 DCs a cell, 15 replicas need a larger instance.
- **Freshness** — device 5&nbsp;s + cache 45&nbsp;s + lag cut-off 5&nbsp;s = 55&nbsp;s. The rest covers the fill and lag-check gap.
- **Drive time** — 10k DCs × 48 rebuilds a day = **14.6M areas a month**. Cell map: 200,000&nbsp;km² ÷ 0.7&nbsp;km² × 35 DCs × 10&nbsp;B ≈ 100 megabytes (MB). Rejected: routing each active cell to its 35 DCs every 5 minutes. That is 20k ÷ 300&nbsp;s × 35 = 2,300 routes/s, **$3.1M a month** at $0.50 per 1,000.
- **Contention** — 10 claims/s on a promoted item, ~10&nbsp;ms each (assumed). A claim collides with any starting within ±10&nbsp;ms: 10/s × 0.02&nbsp;s ≈ **20%** abort; 0.2³ ≈ 0.8% abort three times.
- **Connections** — 3 Orders instances × 10 = 30 per leader; default limit 5,000.

## Core entities
<!--meta block=entities-->

- **Item** — `id`, `name`.
- **DistributionCenter** — `id`, lat/long, `region`.
- **Inventory** — a row per unit, made at receipt: `id`, `item_id`, `dc_id`, `state` (`available`, `reserved`, `picked`, `missing`), `order_id`. Indexed on (`item_id`, `dc_id`) over available rows; deleted at hand-over.
- **Order** — `id` (names its region and day), `location`, `status`, `expires_at`. Partitioned by day.
- **OrderKey** — `idempotency_key` (primary key), `order_id`; unpartitioned, so a key is unique across days; kept 90 days.
- **ReceiptKey** — `idempotency_key` (primary key), `unit_ids`; inserted with the units; kept a day.
- **OrderItem** — `order_id`, `unit_id`, `item_id`, `dc_id`; outlives the unit row.
- **Adjustment** — `unit_id`, `dc_id`, `reason` (names any replacement), who, when.
- **Reach file** — cell → region and DC ids.

## The interface
<!--meta block=interface-->

```http summary="HTTP — the calls"
GET /availability?lat=40.68&long=-73.97&keyword=chips&page=0
→ 200 { "items": [ { "itemId": "chips", "quantity": 42 }, … ], "nextPage": 1 }
  Cache-Control: private, max-age=5
→ 429 | 503 Retry-After: 5

POST /orders   Idempotency-Key: 8f2c-…
{ "location": { "lat": 40.68, "long": -73.97 }, "items": [ { "itemId": "cola", "qty": 2 } ] }
→ 201 { "orderId": "o_2-261113-9f2", "status": "confirmed" }
→ 409 { "error": "out_of_stock", "itemId": "cola" }
→ 422 { "error": "out_of_reach" }
→ 503 Retry-After: 5  // busy or failing over

GET /orders/{id}  → 200 { "status": "expired" }

POST /dc/receipts  Idempotency-Key  { "dcId", "itemId", "qty" } → 201 { "unitIds": […] }
POST /dc/orders/{id}/start|dispatch, /dc/units/{id}/picked → 200 | 409
POST /dc/units/{id}/missing → 200 { "replacementId": "u_7" | null } | 409
```

A used [idempotency](../patterns/messaging/idempotency.md) key returns the first 201 body. A repeated start or dispatch gets 200. A repeated `missing` gets its first reply. After a repeated pick's 409, the app reads the order's status.

## How the system is built
<!--meta block=architecture-->

```mermaid caption="Which path does each call take?"
flowchart TB
    Client["Customer app"] -->|"browse, order, status"| LB["Load balancer"]
    DCApp["DC app"] -->|"receipts, picks, hand-over"| LB
    LB -->|"GET /availability"| Avail["Availability Service · limit and cap"]
    LB -->|"/orders, /dc"| Orders["Orders Service"]
    Avail -->|"cell to DC ids, in process"| Nearby["Nearby module"]
    Orders -->|"cell to DC ids, in process"| Nearby
    Avail -->|"cell, keyword, page"| Cache[("Availability cache")]
    Avail -->|"miss: count units"| Replica[("Read replicas")]
    Orders -->|"SERIALIZABLE claim and order"| Leader[("Regional leader")]
    Leader -->|"replicated changes"| Replica
    Jobs["Scheduled jobs · sweeper, reach builder, archiver"] -->|"expire holds, drop old partitions"| Leader
    Jobs -->|"reach area per DC"| Travel["Drive-time service"]:::ext
    Jobs -->|"reach file, archived orders"| Obj[("Object store")]
    Obj -->|"reach file"| Nearby
    classDef ext stroke-dasharray:4 4;
```

### Components & communication {#architecture-h3-1}

- **Customer app** — FR-1 to FR-4.
- **DC app** — receipts, picks, hand-overs (FR-4); without it no unit exists.
- **Load balancer** — three zones.
- **Availability Service** — [stateless](../patterns/distributed/routing/stateless-service.md) reads.
- **Orders Service** — the claim transaction and the DC calls.
- **Nearby module** — the reach file, in both services.
- **Scheduled jobs** — sweeper, reach builder, archiver.
- **Drive-time service** — rented; a DC's 45-minute area.
- **Availability cache** — caps replica load at the miss bound.
- **Regional leader** — the region's one writable store.
- **Read replicas** — serve misses, which would slow orders on the leader; failover.
- **Object store** — reach file, so one build serves every instance; orders past 90 days.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — Availability, Nearby, cache, replicas, reach builder, drive time (dive 2).
- FR-2 to FR-4, no double sale — Orders, DC app, leader (dive 1).
- Fast reads, freshness — cache, TTL (dive 3). No stranded units — sweeper, except unreturned bags (dive 4).
- Ordering under load — Orders apart, browsing shed (dive 5).
- Availability, history, scale — load balancer, replicas, regions, archiver, object store (dive 6).

## Deep dives
<!--meta block=deepdives-->

### 1 · Selling the last unit once → NFR: no double sale

**Claim the units and write the order in one `SERIALIZABLE` transaction.**

- **Check-then-write, or a [distributed lock](../patterns/distributed/coordination/distributed-lock.md) over two stores — rejected.** The first is a [race](../hazards/race-condition.md); in the second a crash or expired lease sells stock twice.
- **One transaction — chosen.** Insert the key row first: a duplicate fails at once; a retry in flight waits for the first. Then claim each line; the rows claimed are the stock check. Of two orders claiming one item at shared DCs, the engine aborts one, [optimistic concurrency control](../patterns/distributed/coordination/optimistic-concurrency-control.md).

Orders tries up to three times, with [jittered backoff](../patterns/distributed/resilience/retry-backoff.md). An abort is a serialization failure (`40001`) or a deadlock (`40P01`), rare as lines are claimed in item order. Too few units is a 409; three aborts a 503, as stock may remain. Past a 20% abort rate on one item, an operator switches the region's claims to row locks at `READ COMMITTED` (`FOR UPDATE SKIP LOCKED`). Claimants lock different units, so none aborts or sells twice. But a claim skips units of an order that may roll back, so a 409 can be false.

```sql summary="SQL — one order"
BEGIN ISOLATION LEVEL SERIALIZABLE;
INSERT INTO order_keys VALUES ($key, $order);
INSERT INTO orders VALUES ($order, $loc, 'confirmed', now() + interval '30 minutes');
WITH c AS (
  UPDATE inventory SET state = 'reserved', order_id = $order
   WHERE id IN (SELECT id FROM inventory WHERE item_id = $item
    AND dc_id = ANY($dcs) AND state = 'available' LIMIT $qty)
  RETURNING id, item_id, dc_id)
INSERT INTO order_items SELECT $order, id, item_id, dc_id FROM c;
COMMIT;
```

```mermaid caption="Two orders, one carton: how is exactly one rejected?"
sequenceDiagram
    autonumber
    participant A as Order A
    participant B as Order B
    participant O as Orders Service
    participant DB as Regional leader
    A->>O: POST /orders (last carton)
    B->>O: POST /orders (last carton)
    O->>DB: A: claim the carton
    O->>DB: B: claim the carton, waits on A's row
    DB-->>O: A: COMMIT ok
    O-->>A: 201 confirmed
    DB--xO: B: SQLSTATE 40001
    O->>DB: B: replay after a random delay
    DB-->>O: B: 0 rows claimed, ROLLBACK
    O-->>B: 409 out_of_stock
```

### 2 · Drive time, not distance → FR: availability by location

**Build each DC's drive-time area ahead, and answer reach from memory.**

- **Rejected.** A straight-line radius ignores rivers; per-request drive time is billed per pair; a spatial database is a second store for 10k rows.
- **Chosen.** Every 30 minutes the reach builder fetches each DC's area at coming traffic and marks the [geohash](../patterns/distributed/routing/geohash.md) cells centred inside. Nearby loads each new file, an [in-process cache](../patterns/caching/in-process-cache.md); a failed build keeps the last ([Proximity Search](../themes/proximity-search.md)).

### 3 · Reads at browsing scale → NFR: fast reads; freshness

**Serve reads from a [cache](../patterns/caching/cache-aside.md) keyed by (cell, keyword, page).**

- **Expiry.** TTL 40–45&nbsp;s, jittered. The first miss on a key takes a 2-second fill lock; others wait and reread, so no [cache stampede](../hazards/cache-stampede.md).
- **Miss query.** On a [replica](../patterns/distributed/coordination/replication.md) lagging under 5&nbsp;s, one query counts the page's available units at the cell's DCs, a [scatter-gather](../patterns/messaging/scatter-gather.md).
- **Invalidate on sale — rejected.** One sale clears hundreds of keys, and a refill can read a replica that missed it.

### 4 · Holds nobody collects → NFR: no stranded units

**Put the hold on the order; one sweeper expires it and frees its units in one transaction.**

- **Reserve at add-to-cart — rejected.** Browsers would hold the last units.
- **Hold on the order — chosen.** Each region's [sweeper](../patterns/distributed/coordination/sweeper.md), the only releaser, each minute expires `confirmed` and `picking` orders past `expires_at`.

Start takes a `confirmed` or `picking` order, so each DC picks its own units. When every unit in `order_items` is picked, the order becomes `dispatched`: its bags are ready. Only then does dispatch work. Each call locks the order row, which settles a race with the sweeper; a pick also checks `state` and `order_id`.

The sweeper frees reserved units and marks picked ones `missing`, with an adjustment row. The next call gets 409, and the picker reshelves the bag as a new receipt. A bag nobody reshelves never sells.

In one transaction, `missing` adds an adjustment row, claims a same-DC replacement and swaps it into `order_items`. Without one, it sets `expires_at` to now, and the whole order expires. After an expiry it still marks the unit, and a new order that holds it gets the replacement.

```mermaid caption="What can happen to one unit?"
stateDiagram-v2
    [*] --> Available: received at the DC
    Available --> Reserved: order commits, or missing claims a replacement
    Reserved --> Available: order expired by the sweeper
    Picked --> Missing: order expired, unit in a bag
    Available --> Missing: missing call after an expiry
    Reserved --> Picked: picker scans it
    Reserved --> Missing: picker cannot find it
    Picked --> [*]: handed to the rider, row deleted
    Missing --> [*]: adjustment row written
```

### 5 · The evening surge → NFR: ordering under load

**Shed browsing, never ordering.**

- **Limits.** Each Availability instance keeps a per-client token bucket at the fleet limit ÷ instances, a [rate limiter](../patterns/distributed/resilience/rate-limiter.md) (429). It caps itself at 40 replica queries (503).
- **Separate order path.** Orders runs apart on 30 connections, so a browse surge cannot slow it. An alarm guards [pool exhaustion](../hazards/connection-pool-exhaustion.md).

Queueing orders is rejected: it makes a fast "no" a slow "unknown" ([Spike Handling](../themes/spike-handling.md)).

### 6 · Regions and failover → NFR: scale; availability

**Four regions, one leader each.**

- **Region rule.** A region is a group of three-digit zip areas (zip3) and their DCs, the [sharding](../patterns/distributed/routing/sharding.md) key. Operators assign each zip3; the reach builder gives each cell its centre's region. A cell uses only its region's DCs, so no transaction spans two leaders.
- **Layout.** Four database clusters in one cloud region share the services, cache and load balancer.
- **Failover.** A replica is promoted automatically. Patroni needs synchronous mode, or a promotion can lose confirmed orders.
- **History.** The archiver moves partitions past 90 days to the object store, as leader storage costs ten times more per GB.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Load balancer** — Application Load Balancer, or HAProxy.
- **Availability Service** — Elastic Container Service (ECS) on c8g.large, or Kubernetes; [autoscaled](../patterns/distributed/routing/autoscaling.md) 10–28 instances at 2,500 requests/s (assumed).
- **Orders Service** — ECS on c8g.large, or Kubernetes; three instances.
- **Nearby module** — a geohash library.
- **Scheduled jobs** — ECS scheduled tasks on Fargate, or Kubernetes CronJobs.
- **Drive-time service** — Amazon Location Service isolines, or Valhalla plus the live speed feed FR-1 needs.
- **Availability cache** — ElastiCache for Valkey, 2 r7g.large shards plus replicas, or Valkey.
- **Regional leader** — Aurora PostgreSQL r8g.4xlarge, I/O-Optimized, or PostgreSQL with Patroni in synchronous mode.
- **Read replicas** — Aurora replicas, 12 + 8 + 8 + 8 (15 a cluster at most), or PostgreSQL streaming replicas.
- **Object store** — S3, or Ceph.

### Cost
<!--meta polarity=cost-->

- **About $113,000 a month** — AWS list prices as of 2026-11.
- **Drive time, $22,000** — 14.6M areas at $1.50 per 1,000.
- **Database, $84,100** — 40 instances at $2,097, plus 960&nbsp;GB at $0.225.
- **Data transfer, $5,600** — 61 terabytes (TB) of ~1&nbsp;KB compressed responses ($5,070), load balancer ($540).
- **Compute and cache, $1,600** — Availability $870, Orders $175, cache $510, jobs $37.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — four engineers, ten weeks to step 1 (assumed); then six on one rotation.
- **Watch** — alert on read p99 > 100&nbsp;ms, order p99 > 500&nbsp;ms, item abort rate > 20%. Alert on replica lag > 5&nbsp;s and a reach file > 60 min old. Alert 5 min past due on a confirmed or picking order, or a picked unit not handed over.
- **Pages someone** — Failover past 60&nbsp;s: fail over by hand. Sweeper stalled: restart it. Reach builds failing: check quota.

## How it grows
<!--meta block=growth-->

- **Step 1 · One leader** — A leader and replica, the services, jobs, drive time and object store. Meets FR-1 to FR-4 while reads stay under 440/s. It costs $33,000 a month of the full bill, $22,000 for drive time.
- **Step 2 · Cache and replicas** — Reads pass 440/s; the 70k/s peak needs 160 replicas. The cache caps misses at 15k/s; one leader takes 15 replicas, 6,600 misses/s. $29,900 a month more.
- **Step 3 · Four regions** — Writes pass 6,000/s or misses 6,600/s. 36 replicas. $50,300 a month more. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The biggest flaw: each region's buying runs through one writable database.**

### What it buys
<!--meta polarity=pro-->

- **A unit sells once.**
- **Browsing never slows buying.**
- **The drive-time bill ignores request volume.**

### What it gives up
<!--meta polarity=con-->

- **Failover stops a region's orders.**
- **A listing is not a promise.** Checkout may answer 409.
- **Reach is up to 30 minutes old.** Boundary addresses lose DCs across a region line.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Browsing on copies** — Serve pages from a [cache](../patterns/caching/cache-aside.md) and [replicas](../patterns/distributed/coordination/replication.md).
- **Reach built ahead** — Keep drive-time areas [in process](../patterns/caching/in-process-cache.md).

### Bad
<!--meta polarity=bad-->

- **Freeing a unit without its order** — It sells again while its order is live.
- **Unlimited instant retries** — Hot claims collide again: a [retry storm](../hazards/retry-storm.md).

## Use cases
<!--meta block=usecases-->

- **Limited stock, many buyers** — A promotion draws crowds to few units.
- **Reads far above writes** — Views dwarf orders, say 200 to 1.
- **Delivery within a time window** — Travel time decides who can buy.

## What's expected at each level
<!--meta block=levels-->

### Mid-level {#levels-h3-1}

- Separates a product type from a physical unit.

### Senior {#levels-h3-2}

- Takes drive-time calls off the request path, priced.

### Staff+ {#levels-h3-3}

- Separates contention from load; names the row-lock trigger.
- Expires a hold with its order, via one writer and a guarded pick.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Cache Stampede](../hazards/cache-stampede.md) — Entries could expire together and send every miss to the replicas; a jittered 40–45 s TTL and a fill lock prevent it.
- [Connection-Pool Exhaustion](../hazards/connection-pool-exhaustion.md) — Orders instances open their own pools against one writable leader, 30 connections against a 5,000 limit, with an alarm.
- [Stale Cache](../hazards/stale-cache.md) — Cached, replica-served counts run up to a minute behind, so checkout is the authority and answers 409.

**Demonstrates**

- [Scatter-Gather](../patterns/messaging/scatter-gather.md) — an availability read fans a location out to every in-range distribution centre (DC) and unions their inventory into one list
- [Cache-Aside](../patterns/caching/cache-aside.md) — a cache with a 40–45 s time to live (TTL) absorbs the 70k/s peak of availability reads, misses falling through to read replicas, with no invalidation on sale
- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — ordering runs as one SERIALIZABLE Postgres transaction so a concurrent double-order hits a serialization failure and is aborted, then replayed
- [Replication](../patterns/distributed/coordination/replication.md) — availability reads are served from Postgres read replicas while orders write to the leader for strong consistency
- [Sharding](../patterns/distributed/routing/sharding.md) — inventory is partitioned by region (groups of three-digit zip areas) so a location query or order touches only one leader
- [In-Process Cache](../patterns/caching/in-process-cache.md) — the Nearby module holds the reach file in memory and loads each new build every 30 minutes, so no request waits on a drive-time call
- [Idempotency](../patterns/messaging/idempotency.md) — POST /orders carries an idempotency key so a client that times out mid-commit replays into the same order instead of a second set of reservations
- [Sweeper](../patterns/distributed/coordination/sweeper.md) — a scheduled job is the only actor allowed to expire an order past expires_at and free its units, so nothing races to free the same unit
- [Geohash](../patterns/distributed/routing/geohash.md) — the in-memory reach file is keyed by geohash cell, so a lat/long becomes a cell lookup instead of a scan over 10k DCs
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — Availability and Orders hold no per-request state, so browsing capacity is added by adding instances
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — an aborted order is tried up to three times with jittered backoff, then answered 503
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — per-client limits in each Availability instance shed browsing during a surge so the order path never queues

<!-- relationships:end -->
