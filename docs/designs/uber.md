---
title: Uber
description: "Match a rider to the nearest free driver within a minute — at millions of location pings a second, and never double-booking a driver"
area: designs-advanced
owner: Oleksandr Derechei
tags: [coordination, latency, throughput]
status: stable
aliases: [ride-sharing, ride-hailing, Lyft]
solves: [millions of devices report their location every few seconds and writing every ping straight to the database is melting it, I need the nearest available options to a point but scanning a latitude/longitude table is far too slow, the same worker keeps getting handed two jobs at once because my instances do not coordinate their locks, riders want to see where the nearby cars are on a map and watch them move in real time, a sudden surge of requests overwhelms my matching service and some silently get dropped]
asks: [How do I build an app where passengers request a trip and a close-by car is sent to them?, "Design a taxi booking service where people order a trip, see the fare and get assigned a cab", How does a taxi app pick which car comes to get me when I ask for a trip?, How do I combine a geospatial index with an expiring lock so dispatch offers each cab one trip?]
---

# Uber

A ride-sharing platform quotes a fare, offers the ride to a nearby free driver, and tells the rider the outcome.

## Understanding the problem
<!--meta block=description-->

A rider asks for a ride; within a minute the system books a nearby free driver or says none was found. You solve three problems: storing millions of positions cheaply, searching them by distance, and never booking one driver twice.

## Explained
<!--meta block=explain-->

Keep only each driver's latest position in an in-memory store: each ping overwrites one entry, and one query returns the nearest drivers. Offer the ride to one driver at a time, held by a [lock](../patterns/distributed/coordination/distributed-lock.md) that expires soon after the offer window. The accept is the final guard: one transaction books the driver only if its row still says available.

**Example.** Matcher A locks driver D1 and offers ride R1. A failover drops the lock; matcher B offers R2 to D1. D1 accepts R1, so the accept of R2 returns 409.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A rider sends a pickup and destination and gets, within 1&nbsp;s, a fare and trip duration valid for 5 minutes.
2. A rider requests a ride with that fare. The rider reads its state: requested, accepted with the driver, no driver, or completed. A retry returns the same ride.
3. Matching offers the ride to available drivers within 5&nbsp;km, nearest first, one at a time, each offer open 10&nbsp;s.
4. The driver accepts and gets pickup and destination, or declines and the next driver is offered. A late accept is refused.
5. A driver goes online or offline, reports position every 5&nbsp;s while online, and completes a trip to become available.

Out of scope: ratings, scheduled rides, ride categories, payment, cancellation, trip tracking, data retention, availability targets, compliance and observability.

### Non-functional
<!--meta requirement=nfr-->

- **Match deadline** — a request ends accepted or with no driver within 60&nbsp;s; the rider sees it within 5&nbsp;s.
- **One ride per driver** — 0 drivers hold two accepted rides, even after any lock or cache loses data; otherwise, one open offer per driver.
- **Fresh positions** — matching ignores positions older than 15&nbsp;s.
- **Surge** — 100k requests from one venue within 10 minutes, above the daily peak, are all admitted and each meets the match deadline.
- **Crash tolerance** — a matcher crash loses no request and never offers one ride to two drivers at once.
- **Scale** — 10M drivers online at peak; 20M ride requests a day.

## Right-sizing
<!--meta block=sizing-->

Peak factor 3, the top of a region's daily 2–3; the surge adds on top. Size hosts for the peak and price usage at the average, 10M ÷ 3 = **3.3M drivers online**.

- **Pings** — 10M ÷ 5&nbsp;s = **2M/s**, 2 writes each: **4M ops/s**. Rejected: a database. A 16-vCPU PostgreSQL primary's comfort line (the load to plan for) is ~6,000 writes/s. DynamoDB on demand, on average: 3.3M ÷ 5&nbsp;s × 86,400&nbsp;s × $0.625 per million = **$36k a day**.
- **Position store** — 4M ÷ **80 shards** = 50k ops/s a shard on average, plus replicas. A node's comfort line, 72k, is 44% above that, for busy cells. Memory: 10M × 2 × ~100&nbsp;B (assumed) = 2 gigabytes. A cell (dive 1) sits on one shard: at most 72k ÷ 2 × 5&nbsp;s = 180k drivers, above any city (assumed).
- **Requests** — 20M ÷ 86,400&nbsp;s = 231/s; × 3 = **700/s**. Busiest of four regions, 40%, the others 20% each (assumed): 280/s; the surge, 100k ÷ 600&nbsp;s = 167/s, makes **447/s**. Position shards split alike: 32, 16, 16, 16.
- **Searches** — ≤11 a request, one per 5&nbsp;s for 55&nbsp;s. Each is ≤2 passes × 4 cells: 447 × 88 ≈ 39k ops/s, 2.5% of the busiest region's pings.
- **Polls** — the busiest region has 447 × 20&nbsp;s (two offers, assumed) ≈ 9,000 open requests, read every 5&nbsp;s: 1,800/s. Short of drivers, 447 × 55 ÷ 5 = **4,900/s**, with few offers written. A read costs a quarter of a write (assumed), so the ride store stays under 6,000. With 3 other calls a request, the Ride Service takes ~6,300/s: 3.1 of its 6 vCPU (2,000 each, assumed).
- **Venue surge** — one cell, one shard. 167/s × 2 offers = 334 searches/s, ≤668 passes. A locked driver looks free until the phone reports, ~1&nbsp;s (assumed), or for 15&nbsp;s if the push is lost (5%, assumed). That averages 0.95 × 1 + 0.05 × 15 = 1.7&nbsp;s, so 334 × 1.7 ≈ 570 look free. At worst each search tries them all: 334 × 570 ≈ 190k locks/s. Over at least 16 shards, by driver id, that is **12k each**. An average shard can spare 72k − 50k = 22k, but one with a city's busiest cell less. Short of drivers, searches reach 167 × 11 = 1,837/s, with fewer locks. Each pass sorts all free drivers in reach: load-test that shard, locks included.
- **Ride-store writes** — 10 a request: 2 fares, 1 ride, 2 offers, 2 at accept, 2 at completion, 1 status change (counts assumed). All regions: (700 + 167) × 10 = **8,670/s**, past the comfort line. Busiest region: **4,470/s**, under it. A surge elsewhere: (140 + 167) × 10 = 3,070/s, past 8 vCPU (~3,000), so each region gets 16.
- **Workflow writes** — ~10 a match (assumed): 4,470/s. A venue short of drivers, at ~3 writes a search (assumed): 1,837 × 3 + 280 × 10 = **8,300/s**. So each region's workflow store gets 32 vCPU (~12,000). Managed, 10 transitions a match × 20M × 30.4 days × $25 per million = **$152k a month**, so self-run.
- **Routes** — 2 quotes × 20M = 40M a day. Busiest region: 447 × 2 ÷ 30 a vCPU (assumed) = 30 vCPU, 8 hosts of 4. A surge elsewhere: (140 + 167) × 2 ÷ 30 = 20.5, 6 hosts. Half more covers a lost zone: **12 hosts**, and **9** elsewhere. Managed routing at $0.50 per 1,000 costs **$608k a month**, so self-run.
- **Location Service** — 10M connections ÷ 100k a host, ~20&nbsp;KB each (assumed) = **100 hosts**. With a zone lost, 67 hosts hold 150k each: 3 of 8 gigabytes. Each needs 2M pings ÷ 67 ÷ 10k a vCPU = 3 of 4 vCPU.

## Core entities
<!--meta block=entities-->

Every ride or driver update is conditional on its status.

- **Driver** — id, name, vehicle, `status` (`offline`, `available`, `on_trip`), `ride_id`. Only the accept sets `on_trip` and only completion ends it.
- **Fare** — `fare_id`, rider, pickup, destination, amount, duration, `expires_at`. Amount = city base fare + per-km and per-minute rates; no surge.
- **Ride** — `ride_id`, rider, `fare_id` (unique), `status` (`requested`, `accepted`, `no_driver`, `completed`), `driver_id`, `offered_driver_id`, `offer_expires_at`, `created_at`. The match workflow writes offers; it or the sweep writes `no_driver`; the Ride Service the rest.
- **Rider** — id, contact.
- **Position** (in memory) — `geo:{cell}`, free drivers only, and `seen:{cell}`: position and last ping time. Location Service only.
- **Offer lock** (in memory) — `lock:driver:{id}`: a matcher token for 15&nbsp;s. Match workflow only.

## The interface
<!--meta block=interface-->

The driver id comes from the token; the server stamps times and reads the stored fare.

```http summary="The calls"
POST /fares  { "pickup": {lat, long}, "destination": {lat, long} }
→ 201 { "fareId", "amount", "durationSeconds", "expiresAt" }

POST /rides  { "fareId" }
→ 201 { "rideId", "status": "requested" }
→ 200 the same ride, on a retry
→ 409 fare expired

GET /rides/{rideId}
→ 200 { "rideId", "status", "driver"?: { "driverId", "name", "vehicle" } }

PATCH /rides/{rideId} { "action": "accept" | "decline" | "complete" }
→ 200 accept: { "rideId", "status": "accepted", "pickup", "destination" }, also on a retry
→ 200 decline: { "rideId", "declined": true }
→ 200 complete: { "rideId", "status": "completed" }, also on a retry
→ 409 offer closed, not this driver's, or driver not available

PUT /drivers/me/status { "status": "available" | "offline" }
→ 200 { "status" }, on_trip during a trip

WS /drivers/location
   message every 5 s and when free changes: { "lat", "long", "free" }, no reply
   free=false on a trip, and from an offer until declined or 5 s past expiresAt

push offer → driver  { "rideId", "pickup", "amount", "expiresAt" }
push outcome → rider { "rideId", "status" }
```

## How the system is built
<!--meta block=architecture-->

The **API Gateway** gives apps one address and holds driver connections.

The **Ride Service** owns the accept, so only one service changes a driver's status. Without the **Routing engine** a fare is a guess; without the **Location Service** pings hit the Ride Service.

The **Matching Service** consumes the log; its workers run each match. Without it, requests wait. Matching in the Ride Service ties up intake. Without the **Notification Service** drivers must poll for offers (rejected).

```mermaid caption="Requests via the log, pings to memory."
flowchart TB
    Rider["Rider app"]
    Driver["Driver app"]
    GW["API Gateway"]
    Ride["Ride Service"]
    Route["Routing engine"]
    RDB[("Ride store")]
    Log[["Request log"]]
    Match["Matching Service"]
    WF["Workflow engine"]
    WDB[("Workflow store")]
    Loc["Location Service"]
    Mem[("In-memory store · positions + offer locks")]
    Notif["Notification Service"]

    Rider -->|"fares, rides, poll"| GW
    Driver -->|"accept, decline, status, location"| GW
    GW -->|"API calls"| Ride
    GW -->|"location stream"| Loc
    Loc -->|"position + last seen"| Mem
    Ride -->|"route for fare"| Route
    Ride -->|"rows, accept, sweep"| RDB
    Ride -->|"append request"| Log
    Log -->|"consume"| Match
    Match <-->|"start by ride id, run steps"| WF
    WF -->|"steps, timers"| WDB
    Ride -->|"accept / decline signal"| WF
    Match -->|"search, lock"| Mem
    Match -->|"offer, no_driver"| RDB
    Match -->|"offer, outcome"| Notif
    Ride -->|"outcome"| Notif
    Notif -->|"push"| Driver
    Notif -->|"push"| Rider
```

**Where each requirement lands.**

- **FR-1** — Ride Service, Routing engine.
- **FR-2** — Ride Service, Ride store, Request log.
- **FR-3** — Matching Service, Workflow engine, In-memory store.
- **Match deadline** — deadline, offer cap and sweep, except in a ride-store failover.
- **FR-4, One ride per driver** — offer lock, Ride Service accept transaction.
- **FR-5, Fresh positions** — Ride Service, Location Service, In-memory store, last-seen filter.
- **Surge** — Request log, In-memory store.
- **Crash tolerance** — Workflow engine and its store.
- **Scale** — shards and regions.

## Deep dives
<!--meta block=deepdives-->

### 1 · Holding live positions in memory → NFR: fresh positions

Use an in-memory store with geo commands, sharded by cell; a latitude/longitude B-tree scans for distance.

- **Write** — the cell is a 4-character [geohash](../patterns/distributed/routing/geohash.md), the name of a ~39 × 20&nbsp;km map square. Each ping sends `GEOADD geo:{cell}` and `ZADD seen:{cell}` in one round trip; `{cell}` keeps both on one shard. On a cell change, the connection's host sends `ZREM` to the old shard. A `free: false` ping removes the driver from `geo:{cell}` instead.
- **Search** — `GEOSEARCH … BYRADIUS 5 km ASC COUNT 20` on each cell in reach, merged. If all are stale, locked or already offered this ride, repeat with `COUNT 1000`, above a venue's ~570 locked.
- **Stale filter** — drop candidates whose `seen` score is over 15&nbsp;s old. Set members cannot expire, so a sweep every 60&nbsp;s removes silent drivers.

A lost shard refills within one ping.

### 2 · Never booking one driver twice → NFR: one ride per driver

A [distributed lock](../patterns/distributed/coordination/distributed-lock.md) keeps a driver to one open offer. The accept stops a second booking after a lost lock.

- **Lock** — `SET lock:driver:{id} <token> NX PX 15000` before an offer; on failure, skip the driver. That is 3&nbsp;s to write the offer, its 10&nbsp;s window and 2&nbsp;s for an accept in flight.
- **Offer** — if the driver row says `available`, write `offered_driver_id` and `offer_expires_at` to the ride, then push; a lost push lapses. The write carries the matcher's time just before the `SET`. Time sync keeps it within milliseconds of the store's clock (assumed). The store applies the write only to a `requested` ride, within 3&nbsp;s of that time. The row's `offered_driver_id` must be the match's last recorded offer, so a stalled worker overwrites no newer offer.
- **Failed write** — the workflow reads the ride. An unrecorded offer there is its own, written before a crash: it records, pushes and awaits it. If the ride ended, it stops; else it searches again.
- **Release** — after a committed accept or a decline, delete the lock if it holds your token. The app closes a declined offer, so no accept follows.

Rejected: a matcher timer to free the driver, which dies with the matcher; an `offered` driver status, a primary write per lock attempt.

```sql summary="Accept — both rows change, or neither"
BEGIN;
UPDATE rides SET status='accepted', driver_id=:d WHERE ride_id=:r
  AND status='requested' AND offered_driver_id=:d AND offer_expires_at>now();
UPDATE drivers SET status='on_trip', ride_id=:r
  WHERE driver_id=:d AND status='available';
COMMIT;  -- 0 rows in either: ROLLBACK; 200 if :d already holds this ride, else 409
```

```mermaid caption="How do lock and accept stop a double booking?"
sequenceDiagram
    autonumber
    participant A as Match workflow A
    participant B as Match workflow B
    participant M as In-memory store
    participant S as Ride Service + store
    participant D as Driver
    A->>M: SET lock:driver NX PX 15000
    M-->>A: won
    B->>M: SET lock:driver NX
    M--xB: held, skip this driver
    A->>S: driver available? write offer, if lock under 3 s old and no newer offer
    A->>D: push offer
    alt driver accepts within 10 s
        D->>S: PATCH accept
        S->>S: transaction: ride accepted, driver on_trip
        S-->>A: accept signal
        A->>M: delete lock if token matches
        opt a failover lost the lock, so B offered its ride too
            D->>S: PATCH accept ride B
            S-->>D: 409, driver row says on_trip
        end
    else driver declines
        D->>S: PATCH decline
        S-->>A: decline signal
        A->>M: delete lock if token matches
    else driver stays silent
        A->>A: offer lapses after 10 s
        M->>M: lock expires after 15 s
    end
    opt no accept, and time for another offer
        A->>M: SET lock for the next driver
        A->>S: driver available? write next offer, only while requested
    end
```

### 3 · Ending every request within a minute → NFR: match deadline

Give each match a 55&nbsp;s deadline and at most five offers: 5 × 10&nbsp;s = 50&nbsp;s, plus searches.

- **Loop** — the workflow's state lists drivers already offered. An offer starts only if it ends before the deadline.
- **Deadline** — it counts from `created_at`, not the workflow's start (rejected), so a log backlog cannot overrun it. At 55&nbsp;s the workflow writes `no_driver` if the ride is still `requested`. Accept and offer check the same row, so one applies.
- **Sweep** — every 5&nbsp;s the Ride Service ends rides `requested` past 55&nbsp;s, by 60&nbsp;s, covering a dead workflow or lost append.
- **Rider** — a push can be lost, so the app also polls an open request every 5&nbsp;s.

```mermaid caption="How does a match end on time?"
stateDiagram-v2
    [*] --> Searching: workflow starts, id = rideId
    Searching --> Searching: no candidate, retry in 5 s
    Searching --> Offering: driver not yet offered, locked, available
    Offering --> Searching: declined or 10 s passed
    Offering --> Accepted: accept transaction commits
    Searching --> NoDriver: 55 s deadline or 5 offers made
    Accepted --> [*]
    NoDriver --> [*]
```

### 4 · Surviving a matcher crash → NFR: crash tolerance

Run each match as a durable [workflow](../patterns/distributed/coordination/workflow-orchestration.md) whose id is the ride id. The engine stores steps and timers, so another worker resumes after a crash. Set it to reject a repeated id for a day after the match ends, as long as the log keeps requests. Rejected: delayed messages per offer, which scatter one match's state.

### 5 · Taking a venue surge → NFR: surge

Admit a request with a row insert and append to a [message queue](../patterns/messaging/message-queue.md), a log partitioned by ride id. This [load leveling](../patterns/distributed/resilience/load-leveling.md) keeps riders' calls off the workflow engine. Rejected: a region key (a surge on one consumer). A consumer starts the workflow, then commits its log offset. The rider's reply follows the append. A retry of a `requested` ride appends again; dive 4 drops repeats.

### 6 · Splitting by region → NFR: scale

Run the architecture figure in four regions, so each ride store stays under its comfort line: the Americas (two), Europe with Africa, and Asia-Pacific. No city straddles them (both assumed). Each ride and workflow store has a same-size failover replica in a second zone. A ride-store failover stops calls and the sweep for up to a minute, so requests can end late.

A driver's token names their city's region, where the app connects and the driver row lives; elsewhere they are not matched. The Ride Service forwards a fare request to its pickup city's region. Fare and ride ids name the region for later calls.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **API Gateway** — Application Load Balancer, or Envoy.
- **Location Service** — Elastic Container Service (ECS), 100 c8g.xlarge, or Kubernetes. First raise the default EC2 quota, 5 vCPU a region.
- **In-memory store** — ElastiCache for Valkey, 80 m7g.large shards plus replicas, or Redis.
- **Ride Service, Matching Service** — ECS, 3 c8g.large a region each, or Kubernetes.
- **Routing engine** — EC2, 39 c8g.xlarge with Valhalla, or Open Source Routing Machine on 128-gigabyte hosts, as its map stays in memory.
- **Ride store** — Aurora PostgreSQL r8g.4xlarge, I/O-Optimized, 2 a region, or PostgreSQL.
- **Request log** — Kinesis Data Streams on-demand, or Kafka.
- **Workflow engine** — Temporal on EKS, 3 m8g.xlarge (assumed) and 2 Aurora r8g.8xlarge a region, or Cadence. Reuse policy Reject Duplicate, 1-day retention. A load test at 8,300 writes/s sets the hosts and the history shards (fixed at setup).
- **Notification Service** — ECS, 2 c8g.large a region, with APNs and Firebase Cloud Messaging, or Gorush.

### Cost
<!--meta polarity=cost-->

- **About $92,000 a month** — AWS list prices as of 2026-11.
- **Ping path, $18,000** — load balancer $6,500 (3.3M connections ÷ 3,000 a capacity unit); Location Service $11,600.
- **In-memory store, $14,800** — 160 nodes at $0.1264 an hour.
- **The rest, $59,500** — stores $50,700, workflow engine $1,900 with cluster fees, routing $4,500, services $1,900, log and egress $470.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — six engineers, twelve weeks to step 1 (assumed); then eight on one rotation.
- **Watch** — shard ops over 65k/s; ride-store writes over 6,000/s, workflow-store 12,000/s; log lag over 10&nbsp;s; workflow task wait over 2&nbsp;s; `no_driver` share doubling.
- **Pages someone** — Shard or database failover: check the replica took over. Hot shard: move a hash slot. Lag past 30&nbsp;s: add consumers. `no_driver` spike with free drivers: check the engine.

## How it grows
<!--meta block=growth-->

- **Step 1 · Positions in memory, matching in process** — Each region runs the architecture figure without the log, Matching Service, workflow engine and its store. The Ride Service runs matchers. Meets FR-1 to FR-5.
- **Step 2 · Durable matching** — One of the busiest region's three matchers crashes. A third of ~9,000 open matches end `no_driver` while drivers are free. Add the Matching Service, the engine and its store, about $36,300 a month.
- **Step 3 · A request log** — A 167/s venue surge arrives while the engine restarts, and requests fail. Add the log, about $130 a month, which completes the figure.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

The biggest flaw: over a third of the bill (ping path and its store) keeps positions that live five seconds.

### What it buys
<!--meta polarity=pro-->

- **A lost lock costs one offer, not a second ride.**
- **Every request ends, and none is lost.**

### What it gives up
<!--meta polarity=con-->

- **A shard failover pauses matching in its cells.** A ride-store failover can end rides past 60&nbsp;s.
- **Four more parts to run**, added in steps 2 and 3.
- **Nearest by straight line, not by road.** Drive time needs a route per candidate.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Overwrite each ping in memory** — 10M entries at any ping rate.
- **Key the request log by ride id** — A surge spreads over every partition.

### Bad
<!--meta polarity=bad-->

- **Write every ping to a database** — DynamoDB costs $36k a day.
- **Trust an expiring key to remove a driver** — The geo entry outlives the key, so a dead phone still wins searches.

## Use cases
<!--meta block=usecases-->

- **Many moving suppliers, one nearest pick** — Find the closest of millions of couriers.
- **Only the latest position counts** — A bus map shows where each bus is now.
- **A worker who takes one job at a time** — A technician cannot take two visits at once.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — gives a clear API, data model and flow; stops double booking with a conditional update.
- **Senior** — goes deep on two of position store, offer lock and surge path, with figures.
- **Staff+** — explains why pings live in memory and the lock needs the row check; raises failover and cost unprompted.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Geohash](../patterns/distributed/routing/geohash.md) — each position becomes a geohash score in Redis, so a radius search finds the nearest free drivers
- [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) — a Redis key per driver id with a 15-second expiry holds a driver to one open offer; the accept transaction is the final guard
- [Workflow Orchestration](../patterns/distributed/coordination/workflow-orchestration.md) — each match is a durable Temporal workflow whose stored state and timers survive a crash
- [Message Queue](../patterns/messaging/message-queue.md) — a log takes ride requests; its offset is committed after the workflow starts, so redelivery starts no second match
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — the request log absorbs a venue surge while matching drains it
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — one front door routes every rider and driver call; services check tokens
- [Sharding](../patterns/distributed/routing/sharding.md) — services, queues and stores split by region near the riders; a search reads at most four position shards
- [Scatter-Gather](../patterns/messaging/scatter-gather.md) — a search near a cell edge queries up to four cells, each on its shard, and merges
- [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) — hash slots spread cells and locks over the shards; a new shard takes one slot at a time
- [Batching](../patterns/concurrency/batching.md) — rejected: batching pings saves writes but makes positions stale

<!-- relationships:end -->
