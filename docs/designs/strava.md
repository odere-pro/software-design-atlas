---
title: Strava
description: "Record a run entirely on the phone, offline, then sync it in one batched upload — the client absorbs the write load so the backend barely sees it"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [scalability, availability, asynchrony, batching]
status: stable
aliases: [fitness tracker, activity tracker, run tracking app]
solves: [my app has to keep tracking a workout even when the phone has no signal for miles, I ping the server with a GPS point every few seconds and it is melting my backend and the battery, my elapsed-time counter keeps running through pauses so the total time comes out wrong, a year of GPS traces is hundreds of terabytes and one database cannot hold it hot, friends want to watch a workout live but standing up a websocket push tier feels like overkill]
asks: [How would I build an app where cyclists and joggers log their routes and friends see them in a feed?, "Design a system where users capture outdoor exercise with GPS, view distance and pace, and share it with friends.", How do I make a phone app that maps where I went jogging and shows it to my friends?, How should a mobile client buffer location samples locally and submit the finished activity idempotently after reconnecting?]
---

# Strava

A fitness tracker records a run or a ride, shows the route, distance and time while you move, and shares the saved activity with friends.

## Understanding the problem
<!--meta block=description-->

You design a running and cycling app. Tracking must survive dead zones and dead batteries, so the phone records the whole activity and the backend accepts one finished upload. The hard parts are an upload that is safe to repeat, a route archive that never stops growing, and a friends' feed that spans shards.

## Explained
<!--meta block=explain-->

An offline-first tracker makes the phone the system of record while the activity runs. The phone computes distance and active time from its own Global Positioning System (GPS) points. On save, it sends the whole activity once, keyed by an id it made, and repeats until acknowledged. This is [write-behind](../patterns/caching/write-behind.md) on the client: save locally, send later. Choose it when the producer of the data is its main reader while it is made; stream per point only when others watch live.

**Example.** At minute 20 of a 30-minute run the battery dies. After charging, the app reloads all but the last few seconds. At home the reply is lost and the phone sends again; the server holds that id, so the run counts once.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Start, pause, resume and stop a run or a ride, then save it or discard it.
2. During the activity, see the route, the distance and the active time (time not paused).
3. List your own saved activities and your friends', newest first, 20 to a page. Open one to see its route on a map.

Out of scope: managing friends, authentication, likes and comments, watching an activity live, and leaderboards.

### Non-functional
<!--meta requirement=nfr-->

- **Offline** — FR-1 and FR-2 work for the whole activity with no network, saving included.
- **Live stats** — active time updates every second; distance and route on every GPS sample, every 2&nbsp;s riding and 5&nbsp;s running. The distance shown at stop equals the one saved.
- **Crash loss** — a crash or a dead battery loses at most the last 10 seconds of points.
- **Durability** — an acknowledged activity is never lost, and is kept for the life of the account.
- **Visibility** — a saved activity shows in friends' feeds within 10 seconds of acknowledgement.
- **Availability** — 99.9% of uploads and feed reads succeed each month.
- **Latency** — p99 under 500&nbsp;ms for a feed page and an activity open.
- **Scale** — 100M activities a day, 30 minutes each on average, with 10M in progress at the peak. Reads are 50M feed pages and 100M activity opens a day. An athlete has 30 friends.

## Right-sizing
<!--meta block=sizing-->

The shape is an offline client, one upload, then request-and-response reads. Plan load up to the comfort line; the watch line, half of it, alerts. A name in brackets keys a sourced figure.

- **Peak factor** — 100M × 1,800&nbsp;s ÷ 86,400&nbsp;s = **2.08M** in progress on average; the stated 10M peak makes the factor **4.8**.
- **Uploads** — 100M ÷ 86,400 = **1,160/s** mean; 10M ÷ 1,800&nbsp;s = **5,560/s** at peak. A point every 3&nbsp;s would be 10M ÷ 3 = **3.3M requests/s**.
- **Upload size** — 30 minutes at a 3&nbsp;s blend of rides and runs is 600 points × 24&nbsp;B = **15&nbsp;KB**. A 24-hour ride at 2&nbsp;s, the longest (assumed), is 43,200 points = **1.04 megabytes (MB)**. As JSON it is 2.3&nbsp;MB, under 1&nbsp;MB after gzip (assumed). It fits one request; chunks are rejected.
- **Storage** — routes 100M × 15&nbsp;KB = 1.5 terabytes (TB) a day, **550&nbsp;TB a year**. Metadata 100M × 200&nbsp;B with indexes (assumed) = **7.3&nbsp;TB a year**.
- **Shards** — 5,560 row writes/s is 93% of one primary's 6,000/s comfort line (pg-write-rows). Two sit at 2,780/s, near the 3,000/s watch line; three do not divide 64 logical shards (dive 4). **Four shards** take 1,390/s each, room to double, and grow 1.8&nbsp;TB a year, under a 64&nbsp;TiB ceiling (pg-size-rds).
- **Reads** — feed pages are 50M ÷ 86,400 × 4.8 = **2,780/s** at peak. Each needs a friend-list read plus 30 index probes (dive 5), one a friend: 86,000/s. Opens 5,560/s, two row reads each: 11,100/s. Together **24,000/s per shard**, under the 350,000/s ceiling (pg-read-select); no comfort line is sourced, so load-test it.
- **Disk** — at worst, a shard at peak has only the upper index levels in memory. Its 20,850 probes read 1.2 index pages each (dive 5): 25,000/s. Its 2,085 list reads and opens take three reads each (assumed): 6,300/s. Its 1,390 inserts take six operations each, write-back and log flush included (assumed): 8,300/s. Together **39,600/s**, under 40,000 input/output operations a second (IOPS) (ebs-r8g-8xlarge). With half of the 31,300 reads from memory (assumed), expect **24,000/s**. The 16,000/s left also carries the daily autovacuum, slowed by its cost limit. Past the 36,000/s alert, add databases (dive 4).
- **Object keys** — 256 hash prefixes carry 5,560 ÷ 256 = **22 writes/s and 22 reads/s** each, against 3,500 and 5,500 (s3-prefix-rate, comfort line).
- **Map tiles** — an open fetches four, and a recording uses cached ones (assumed). Peak is 5,560 × 4 = **22,200/s**; a month is 100M × 4 × 30.4 = **12.2B**.
- **Service** — 5,560 + 2,780 + 5,560 = **13,900 requests/s** peak; at 500 per vCPU (assumed), 7 instances of 4 vCPU. Run **16, eight a zone**; one zone serves 16,000/s.

## Core entities
<!--meta block=entities-->

- **User** — the athlete: `id`, name, settings.
- **Friend** — `(user_id, friend_id)`, stored once per direction on the shard of `user_id`, so your friend list is one read.
- **Activity** — key `(user_id, id)`, `id` a UUID the phone makes; `type` (`RUN` or `RIDE`), `started_at`, `ended_at` (phone clock). It also holds `distance_m` as sent, `active_s` (from the log), `status_log` (events with times) and `received_at`. Index `(user_id, ended_at desc, id desc)`, with `type`, `distance_m` and `active_s` included.
- **Route** — one object, key `routes/<2 hex chars of hash(user_id, id)>/<user_id>/<id>`, written only if absent. Each point is 24&nbsp;B: latitude and longitude as float64, then Unix seconds as int64, little-endian, in upload order, no header.
- **Recording** (phone only) — id, status log and points in an on-device database.

## The interface
<!--meta block=interface-->

The caller's user id comes from the session.

```http summary="HTTP — upload once, then read"
PUT /activities/{id}
Content-Encoding: gzip
{ "type": "RUN",
  "statusLog": [["STARTED", "2026-11-16T07:00:00Z"], ["PAUSED", "…"],
                ["RESUMED", "…"], ["COMPLETE", "2026-11-16T07:31:10Z"]],
  "distanceM": 5012,
  "points": [[40.7128, -74.0060, 1794812400], …] }
→ 201 Activity   # first time
→ 200 Activity   # id held: stored copy
→ 400 | 413      # bad status log | body over 2 MB after gzip

GET /activities?mode=USER|FRIENDS&before=<cursor>&limit=20
→ 200 { "items": [{ "userId", "id", "type", "endedAt", "distanceM", "activeS" }],
        "next": "<endedAt,id of the last item>" }

GET /athletes/{userId}/activities/{id}
→ 200 Activity with "points"  # owner or friend
→ 403 | 404
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The board: the phone uploads once; the service writes the route object, then the row."
flowchart TB
    Phone["Athlete's phone · records offline, on-device database"]
    Maps["Map tiles API"]:::ext
    LB["Load balancer"]
    Svc["Activity Service · stateless"]
    DB[("Activity store · 4 shards by user, each with a synchronous standby")]
    Obj[("Route store · one object per activity")]
    Phone -->|"PUT /activities/{id} once, after stop"| LB
    Phone -->|"GET lists and one activity"| LB
    Phone -->|"base map under the route"| Maps
    LB -->|"requests, over two zones"| Svc
    Svc -->|"1 · write route object; read on open"| Obj
    Svc -->|"2 · insert row; list queries"| DB
    classDef ext stroke-dasharray:4 4;
```

### Components & communication

- **Athlete's phone** — records, saves, retries the upload. Forced by FR-1, FR-2, offline and crash loss.
- **Load balancer** — spreads requests over two zones. Forced by availability: one zone may fail.
- **Activity Service** — takes uploads, serves reads, maps 64 logical shards to 4 databases. Forced by FR-1 (save), FR-3 and the service figure. Without it phones would hold database credentials.
- **Activity store** — four user-hash shards, each with a synchronous standby in a second zone. Forced by FR-3, durability and the shards figure.
- **Route store** — one object per activity. Forced by the storage figure.
- **Map tiles API** — the base map under the route. Forced by FR-2 and FR-3. Rejected: own tile servers, a second product.

### Where each requirement lands

- FR-1 — the phone's status log; save is the upload (dives 1, 3).
- FR-2 — the phone's own points over cached base-map tiles (dive 1).
- FR-3 — one query per shard; Route store on open (dive 5).
- Offline, live stats — the phone (dive 1).
- Crash loss — the 10-second on-device save (dive 2).
- Durability — acknowledge after both writes (dive 3).
- Availability — load balancer, standby failover, phone retries (dive 6).
- Visibility, latency — indexed reads on the primary, no cache (dive 5).
- Scale — user shards, routes as objects (dive 4).

## Deep dives
<!--meta block=deepdives-->

### 1 · Recording with no signal → NFR: offline; live stats

**Record the whole activity on the phone, and compute every live number from local state.** Per-point uploads fail in a tunnel and load the server (Right-sizing).

- **Distance.** Each GPS sample adds the Haversine (great-circle) distance from the previous point. The server stores the phone's sum, so the saved distance equals the screen.
- **Active time.** Now minus start counts through a pause. So the phone logs `STARTED`, `PAUSED`, `RESUMED` and `COMPLETE` with times, and sums the running spans each second. No distance is added across a pause.
- **Map offline.** The route draws over cached tiles or a blank background.
- **Rejected: a running counter.** It drifts after a crash; the log replays, which is [event sourcing](../patterns/architecture/event-sourcing.md).

### 2 · A dead battery mid-run → NFR: crash loss

**Every 10 seconds, append the new points and events to an on-device database in one transaction.** On reopen, the app reloads the recording under the same id. If the log was running, it adds `PAUSED` at the last saved time; the athlete then taps resume or stop.

- **Rejected: save every point.** It costs more battery to save seconds.

### 3 · One upload, safe to repeat → NFR: durability

**Send the whole activity once with `PUT /activities/{id}`, using the phone's id, and repeat until a 2xx.**

- **Order.** Read the row first: if held, reply 200 with the stored copy and write nothing, whatever the body. Otherwise write the route object if absent, then insert the row with `ON CONFLICT DO NOTHING`. After a crash between them, the retry finishes both. The row first could show an activity with no route.
- **Acknowledge late.** Reply only after the row commit reaches the synchronous standby and the object store confirms.
- **Retries.** The phone retries network errors, 429 and 5xx with growing delays. On a 400 or 413 it stops, keeps the copy and shows the error.

```mermaid caption="How does one recording survive a dead battery, a lost reply and a retry?"
sequenceDiagram
    autonumber
    participant P as Phone
    participant D as On-device database
    participant S as Activity Service
    participant O as Route store
    participant DB as Activity store
    loop every 10 s while recording
        P->>D: append new points and events
    end
    opt battery died while the log was running
        P->>D: on reopen, reload the recording
        D-->>P: all but the last 10 s at most
        P->>D: append PAUSED at the last saved time
        Note over P: athlete taps resume or stop
    end
    P->>S: PUT /activities/{id} after stop
    S->>DB: read the row for this id
    alt row already held
        S-->>P: 200 with the stored copy
    else no row yet
        S->>O: write route object if absent
        O-->>S: stored, or already there
        S->>DB: insert row, ON CONFLICT DO NOTHING
        DB-->>S: committed on primary and standby
        S-->>P: 201, or 200 if another try inserted first
    end
    alt 200 or 201 arrives
        P->>D: delete the local copy
    else no reply, 429 or 5xx
        Note over P,S: keep the copy and send the same PUT later
    else 400 or 413
        Note over P,S: keep the copy, stop and show the error
    end
```

### 4 · Routes apart from metadata → NFR: scale

**Store each route as one object, and keep metadata in a relational store [sharded](../patterns/distributed/routing/sharding.md) by user.** As rows, each point adds a header and an index entry, on storage at ten times the price per GB (Build it).

- **Shard map.** A hash of the user id picks one of 64 logical shards, each a schema. The service maps them to four databases in config, so growth moves whole schemas, up to 64 databases. To move one off-peak, copy it by PostgreSQL logical replication while uploads go on. Then revoke writes on the old database, let the copy catch up, revoke reads and switch the map. An instance with the old map gets errors; phones retry, and no upload is lost.
- **Rejected: shard by completion date.** Every upload and most feed reads hit today's shard.
- **Rejected: a colder class for old routes.** S3 Glacier Instant Retrieval bills a 15&nbsp;KB route as 128&nbsp;KB and costs more.

### 5 · Friends' feed across shards → NFR: visibility; latency; scale

**Build the feed at read time: read your friend list, query each shard holding friends once, merge the newest 20.** Each shard runs one probe of the Activity index per friend it holds (a `LATERAL` subquery). A probe reads the friend's 20 newest activities before the cursor, by `ended_at`, then `id`.

- **Index only.** The index carries every list field, so a probe skips the 20 scattered rows. The upper index levels, about 1% of the pages, stay in memory: at most 18&nbsp;GB more a year. A leaf page holds about 100 entries (assumed). So a probe reads one leaf page from disk, and one probe in five needs two. PostgreSQL skips a table page only once vacuum has marked its rows visible to all, so set autovacuum to run after a day's inserts. Newer rows are in memory.
- **Visibility.** Reads go to the primary, so no standby lag hides an activity.
- **Latency.** Shards run in parallel, about 8 probes each. At two pages each and 1&nbsp;ms a read (assumed), they take 16&nbsp;ms.
- **Rejected: fan-out on write.** One upload becomes a write per friend.
- **Rejected: a cache.** Each upload must refresh it, and the disks carry the uncached reads (Right-sizing).

### 6 · Losing a database → NFR: availability

**Fail each shard over automatically to its synchronous standby; phones retry, so a failover delays uploads and loses none.** A failover usually takes one to two minutes. Nearly every feed page needs the lost shard, so feeds fail meanwhile and phones ask again. The budget, 0.1% of 43,800 minutes = **43.8 minutes a month**, covers 21 such failovers.

- **Rejected: an asynchronous replica.** A failover would lose activities the phones have deleted.
- **Rejected: a feed page without the lost shard.** The cursor would move past its activities for good.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Athlete's phone** — Swift with Core Location, SwiftData, BGTaskScheduler; Kotlin with fused location, Room, WorkManager. Both record with the screen off: iOS in location background mode, Android by foreground service.
- **Load balancer** — Application Load Balancer, or HAProxy.
- **Activity Service** — Amazon Elastic Container Service (ECS) on 16 c8g.xlarge, or Kubernetes.
- **Activity store** — RDS for PostgreSQL with a second-zone standby, 4 × db.r8g.8xlarge, each with 2,000 gigabytes (GB) of gp3 at 40,000 IOPS. Or PostgreSQL with Patroni in `synchronous_mode_strict`, which stops writes without a standby.
- **Route store** — Amazon S3 Standard, or Ceph Object Gateway.
- **Map tiles API** — Amazon Location Service, its default 5,000 tiles/s quota raised to 22,200; or OpenFreeMap, with no uptime guarantee.

### Cost
<!--meta polarity=cost-->

- **About $64,000 a month** — in month 12, map tiles excluded; AWS list prices as of 2026-11. Tiles add 12.2B × $0.04/1,000 = $488,000, before discounts.
- **Route store, $28,000** — 3.04B PUTs (s3-put) $15,200; 550&nbsp;TB at $0.023–0.021 (s3-std-gb) $12,000; 3.04B GETs (s3-get) $1,200.
- **Egress, $4,700** — 46&nbsp;TB of routes and 6&nbsp;TB of list pages × $0.09 (dto-internet).
- **Activity store, $28,700** — 4 × $7.648 × 730&nbsp;h (rds-pg-r8g-8xlarge) $22,330; 8,000&nbsp;GB × $0.23 (rds-gp3-gb) $1,840. IOPS above the included 12,000: 4 × 28,000 × $0.04 (rds-gp3-iops) $4,480.
- **Service and load balancer, $2,700** — 16 × $0.15952 × 730&nbsp;h (ec2-c8g-xlarge) $1,860; 133 load balancer capacity units (LCU) by bytes (alb-lcu) plus alb-hour $790.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — one iOS, one Android and two backend engineers; ten weeks to step 1.
- **Run** — one backend engineer part-time; staged app releases; shared on-call of four.
- **Watch** — upload errors above 0.1%; object-store throttling; crashes per release. Per shard: writes above 3,000/s; disk operations above 36,000/s; free storage below 20%.
- **Pages someone** — Failover past 5 minutes: force it. Upload errors above 1% for 5 minutes: check object-store throttling, then shard writes. Crashes up after a release: halt the rollout.

## How it grows
<!--meta block=growth-->

- **Step 1 · Record on the phone, four shards with standbys** — The whole board runs, but the Activity index has no list fields yet. Meets FR-1 to FR-3 and durability at the stated peak. Costs the Build it bill.
- **Step 2 · Feed reads from the index alone** — At 5&nbsp;GB of rows a day, a shard outgrows its 256&nbsp;GiB of memory in about 50 days. A feed probe then reads up to 22 disk pages. Add the list fields to the index and set autovacuum (dive 5). No added cost.
- **Step 3 · Grow the volumes** — At 1.8&nbsp;TB a year, a 2,000&nbsp;GB volume fills in 13 months. When free storage falls below 20%, enlarge it online. Each further year adds $12,000 a month for routes and $1,700 for rows. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The biggest flaw: hard bugs move onto phones you cannot inspect.**

### What it buys
<!--meta polarity=pro-->

- **One request per activity.** The per-point rate never reaches the server.
- **No hot shard.** Uploads and reads spread by user.

### What it gives up
<!--meta polarity=con-->

- **No live spectating or leaderboard.** The first needs a point upload every few seconds and a position store; the second, a scheduled [materialized view](../patterns/distributed/coordination/materialized-view.md).
- **A price per object and tile.** Route writes cost $15,200 a month, against $12,000 a month to keep a year's routes. Packed routes would need a byte-range index. Tiles are 88% of the bill (Build it).
- **Feeds cost one probe per friend.** Phone clocks set the order, so an upload days late meets visibility but sorts below newer activities.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Record on the phone, upload once** — Stats keep updating through a tunnel.
- **Key the upload on an id the phone made** — After a lost reply, a resend gets the stored copy.

### Bad
<!--meta polarity=bad-->

- **Streaming every point** — Stats freeze when the signal drops.
- **Acknowledging before the standby has the row** — A failover loses activities.

## Use cases
<!--meta block=usecases-->

- **Apps used where coverage drops** — A field survey: the phone holds the only copy until the server confirms.
- **Durations that must survive pauses** — A work timer: log the events and sum the active spans.
- **Large blobs with small, queried metadata** — Voice notes: one object each, queried fields in a database.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — builds start-to-save and both lists; records on the phone; uses a status log.
- **Senior** — works out the peak from the concurrency figure; makes the upload safe to repeat; splits routes from metadata.
- **Staff+** — shards by user, not date; orders the object and row writes; acknowledges after the standby commit.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Write-Behind](../patterns/caching/write-behind.md) — the phone accepts each Global Positioning System (GPS) write locally and flushes to the system of record only when the activity ends
- [Batching](../patterns/concurrency/batching.md) — a whole activity's ~600-point trace uploads in one request on completion instead of a point every few seconds
- [Client-Side Cache](../patterns/caching/client-side-cache.md) — the activity lives in an on-device buffer persisted to local storage, so tracking and live stats never need the network
- [Event Sourcing](../patterns/architecture/event-sourcing.md) — active time is computed by summing a STARTED/PAUSED/RESUMED status log rather than mutating an elapsed counter
- [Sharding](../patterns/distributed/routing/sharding.md) — the activity store is partitioned by a hash of the user id, 64 logical shards on four databases
- [Object Storage](../patterns/distributed/routing/object-storage.md) — every trace is one object in object storage, apart from the metadata rows
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — the single Activity Service holds no per-request state and scales horizontally under load
- [Idempotency](../patterns/messaging/idempotency.md) — a retried upload can deliver the same activity twice, so the server keys it on the id the phone made and a re-send never double-counts the route

<!-- relationships:end -->
