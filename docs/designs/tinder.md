---
title: Tinder
description: "Surface nearby profiles in under 300 ms and fire a match the moment two people both swipe right, across billions of swipes a day"
area: designs-advanced
owner: Oleksandr Derechei
tags: [consistency, latency, read-optimization]
status: stable
aliases: [dating app, swipe matching]
solves: [two users act on each other at almost the same moment and my check misses that they mutually matched, loading a stack of nearby candidates takes seconds because I scan and filter the whole users table on every request, people keep getting shown profiles they already dismissed and it looks like their actions were lost, I am writing billions of tiny records a day and a single database cannot absorb the volume, one person history of things they have already seen has grown so large that checking against it is slow]
asks: [How do I tell two people instantly that they both liked each other's profile?, "Design an app where singles browse photos of people close by, like or pass, and chat after mutual interest.", How would you build a phone app that helps people find a date near them?, "Should both likes between a pair land on one row with a sorted composite key, so conditional writes detect reciprocity?"]
---

# Tinder

A swipe-and-match feed shows one nearby person at a time; swipe right to like, left to pass. When two people like each other the app announces a match. Two demands pull against each other. The candidate stack must appear almost instantly, and the mutual match behind it must be detected exactly once, immediately, at enormous write volume.

## Understanding the problem
<!--meta block=description-->

A swipe-based matching app shows a stack of nearby profiles and notifies two people when both swipe right. Two requirements pull apart. The stack must load in under 300 ms from millions of profiles filtered by preference and distance. A match must be found every time across billions of swipes a day. The page walks through the swipe, then the stack.

## Explained
<!--meta block=explain-->

Store each pair of users as one item, keyed by the two user ids sorted and joined. A swipe from A to B and one from B to A then write to the same item. Each swipe is one atomic update that sets your decision and returns the item. If the other side is already yes, you have a match. Two simultaneous swipes run one after the other on that item, so the later one always sees the earlier one. The same item answers "has this user swiped this profile?", so the stack filter needs no history table.

- **One write per swipe.** At 2 billion swipes a day the store is the biggest cost after sign-in.
- **Retention.** Pair items expire after 12 months, so a yes after that finds no match.
- **Lag.** The stack filter reads slightly stale data; the client covers the swipes of its own session.

**Example.** Ana and Bo swipe right on each other within one millisecond. Both updates target the item `ana#bo`. The store applies Ana's first and returns `ana: yes`. Bo's update returns both yes, so his response says match. A background step then pushes to both.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Save a profile with an age range, interests, a maximum distance and the genders of interest.
2. Open a stack of up to 50 profiles inside those preferences and that distance from the user's position.
3. Swipe yes or no on one profile; the same decision sent twice counts once.
4. When a yes completes a mutual yes, tell the second swiper in the swipe response. Push the match to both users.

Out of scope: photos, chat, boosts, ranking, fake-profile detection, and monitoring.

### Non-functional
<!--meta requirement=nfr-->

- **Match** — 100% of mutual yes swipes are found, once both writes are acknowledged; the push reaches both within 5 s at p99.
- **Latency** — stack load p99 under 300&nbsp;ms; swipe response p99 under 200&nbsp;ms.
- **No repeats** — 0 profiles reshown within 12 months of the swipe.
- **Scale** — 20M daily users at 100 swipes each: 2B swipes a day, peak 3 times the average.
- **Availability** — 99.9% of swipe and stack requests succeed in a month.

## Right-sizing
<!--meta block=sizing-->

Peak factor 3, the evening rush (assumed). Size capacity at peak and charges at the average.

- **Swipes** — 20M × 100 = 2B a day ÷ 86,400 = 23k/s; peak **69k writes/s**, one write per swipe (dive 1). At 100&nbsp;B each (assumed) that is 200 gigabytes (GB) a day. Kept 12 months, that is at most **73 terabytes (TB)**, since one pair item holds two swipes.
- **Store limits** — one partition takes 1,000 writes/s, so 69k/s needs at least 70 partitions; pair keys spread evenly (dive 4). A table's default is 40,000 on-demand units/s, below these writes and the reads below. Before launch, raise the quota and warm the table to peak, because a new on-demand table scales only by doubling its peak.
- **Stack loads** — 50 cards a stack (assumed): 2B ÷ 50 = 40M a day = 463/s; peak **1,400/s**.
- **Seen checks** — 60 candidates a round, sized at the cap of 3 rounds a stack (dive 2). One round gives 50 cards only while under 17% of the pool is seen. At 100 swipes a day, a pool of 20,000 (assumed) passes that in 33 days. From step 3, a user's two daily loads, assumed within 30 minutes, recheck 50 cached cards. They build three stacks, two in the background. That is 3 × 180 + 50 = 590 items, 295 a load, without gap filling. At peak, 1,400 × 295 = 413k items/s; at half a read unit per eventually consistent read (dive 3), **207k units/s**.
- **Geo index** — 100M profiles × 1&nbsp;KB (assumed) = 100&nbsp;GB ÷ 20&nbsp;GB a shard = 5 shards, doubled for a replica. The peak is 1,400 loads × 1.5 builds × 3 rounds = **6,300 queries/s**. A load test at that rate sets the node count.
- **Traffic** — 1&nbsp;KB in and 0.5&nbsp;KB out a swipe, 5&nbsp;KB out a stack (assumed). Daily: 2,000&nbsp;GB in, 1,200&nbsp;GB out; 133&nbsp;GB an hour.
- **Locations saved** — 10% of loads (assumed): **140/s**.
- **Matches** — 0.5% of swipes (assumed): 10M a day, peak 350/s, 2 writes each: 700/s.
- **Stack cache** — 1,400 loads/s × 1,800&nbsp;s = 2.5M live stacks; × 50 cards × 100&nbsp;B (assumed) = **13&nbsp;GB**. At 2,800 ops/s it is far under a node's 72,000.

## Core entities
<!--meta block=entities-->

- **User** (profile store) — `user_id`, name, age, gender, `interests`, `age_min`, `age_max`, `distance_km`, `interested_in`, `lat`, `long`, `push_token`.
- **Pair swipe** (swipe store) — key `pair` = `smaller_id#larger_id`, sort key `kind` = `SWIPE`; `lo_decision`, `hi_decision`, times, `expires_at`. Every update sets `expires_at` to its own time plus 12 months.
- **Match** (swipe store) — key `pair`, sort key `kind` = `MATCH`, no expiry; `matched_at`; `pending`, set until both users count as pushed (dive 1). Step 1: the Swipe Service writes it; from step 2, Notifier. A sparse index covers only `pending` items.
- **Stack** (cache) — key `user_id`: 50 cards (id, name, age, distance), the position and preferences used, built time; expires in 30 minutes (assumed).
- **Geo document** (index) — id = user id; name, age, gender, interests, `interested_in`, `age_min`, `age_max`, position as a geo point.

## The interface
<!--meta block=interface-->

A managed sign-in service creates users and issues the JSON Web Token (JWT). The Gateway checks the token, and `user_id` is its subject claim, so the first `POST /profile` creates the User.

```http summary="HTTP — profile, feed, swipe"
POST /profile  Authorization: Bearer <jwt>
{ "name", "age", "gender", "interests": [..], "age_min", "age_max",
  "distance_km", "interested_in": "female" | "male" | "both", "push_token" }
→ 200

GET /feed?lat={}&long={}  Authorization: Bearer <jwt>
→ 200 { "cards": [ { "userId", "name", "age", "distanceKm" }, ... ] }  // up to 50

POST /swipe/{targetUserId}  Authorization: Bearer <jwt>
{ "decision": "yes" | "no" }
→ 200 { "match": false }
→ 200 { "match": true, "matchId": "ana#bo" }
→ 409 already swiped with the other decision

push → both users  { "matchId", "otherUserId" }
```

When the stack runs low the client calls `/feed` again.

## How the system is built
<!--meta block=architecture-->

One **API Gateway** routes three request types. **Profile Service** writes preferences to the profile store. **Feed Service** answers a stack from the geo index, drops profiles already swiped, and saves the user's position (dive 2). **Swipe Service** does one atomic update per swipe.

**Notifier** reads the swipe store's change stream and pushes each match to both users. Notifier and the **Stack cache** arrive in steps 2 and 3.

**Why each part.**

- **Client app** — the screen for FR-2 and FR-3.
- **API Gateway** — one address and one token check; rejected: a copy of the check in each service.
- **Profile Service** — FR-1; rejected: Feed Service writing preferences, which ties reads to profile writes.
- **Feed Service** — FR-2; without it there are no candidates.
- **Profile store** — holds profiles and feeds the indexer; rejected: a relational store, which needs a replication feed set up first.
- **APNs / Firebase Cloud Messaging (FCM)** — the only way to reach a closed iOS or Android app. Without them no first swiper is told.

```mermaid caption="Where do the three request types diverge, and which store does each write?"
flowchart TB
    App["Client app"] -->|"HTTPS with JWT"| GW["API Gateway"]
    GW -->|"POST /profile"| Prof["Profile Service"]
    GW -->|"GET /feed"| Feed["Feed Service"]
    GW -->|"POST /swipe"| Swipe["Swipe Service"]
    Prof -->|"preferences"| PS[("Profile store")]
    PS -->|"change stream"| Idx["Indexer"]
    Idx -->|"geo documents"| Geo[("Geo index")]
    Feed -->|"candidates"| Geo
    Feed -->|"stack"| Cache[("Stack cache")]
    Feed -->|"seen check"| SS[("Swipe store")]
    Feed -->|"read preferences, save position on move"| PS
    Swipe -->|"atomic update"| SS
    SS -->|"change stream, both yes"| Not["Notifier"]
    Not -->|"write Match item, sweep pending"| SS
    Not -->|"push token"| PS
    Not -->|"push both users"| Push["APNs / FCM"]
```

**Where each requirement lands.**

- **FR-1** — Profile Service, Profile store.
- **FR-2** — Feed Service, Geo index.
- **FR-3** — Swipe Service, Swipe store (dive 1).
- **FR-4** — Swipe response, Match item, Notifier; dive 1 names a miss.
- **Match** — one atomic update per pair finds it; Notifier pushes it and re-sends it while `pending`. Dive 1 names the misses and splits the 5 s.
- **Latency** — stack: enough index nodes. Swipe: one update, the push off the request path (dive 1).
- **No repeats** — seen check on pair items, session list on the client; dive 3 names one miss.
- **Scale** — pair keys across partitions, higher quota.
- **Availability** — three zones, managed stores, Stack cache (dive 4).

## Deep dives
<!--meta block=deepdives-->

### 1 · Finding every mutual match → NFR: match, latency

Two simultaneous right swipes are a [race condition](../hazards/race-condition.md). If each swipe reads the other's and then writes its own, both can find nothing. Make write and read one step.

- **Key** — the pair id is `smaller_id#larger_id`, so A to B and B to A reach one item. This is [sharding](../patterns/distributed/routing/sharding.md) for atomicity.
- **Swipe** — one update sets your side, allowed only if the side is unset or already holds the same decision, and returns the whole item. A retry changes no decision and returns the current item, so it can report a later match. A different decision gets 409.
- **Match** — both sides yes in the returned item. The swipe response waits only for this update. A yes over 12 months after the other finds no match, which misses the 100%.
- **Push** — the swipe store streams each change. A filter passes records whose new item has both sides yes and whose old item did not. Notifier puts a `pending` Match item unless one exists, pushes to both users, then clears `pending`. The stream redelivers for 24 hours, so a crash loses no match. A Notifier fault that lasts longer loses pushes. The client drops a repeated `matchId`. Every minute Notifier re-sends `pending` matches. A user with no token, or one the provider reports as invalid or unregistered, counts as pushed. No call lists matches, and a swiped profile leaves the stack. So a first swiper whose push does not arrive is never told. That misses FR-4.
- **Push time** — the 5&nbsp;s at p99 allows stream and trigger 1&nbsp;s, and queue and worker 1&nbsp;s. The provider has 3&nbsp;s to reach an online phone. A load test checks these. A re-sent push is later.

Rejected: a check in a cache-tier script; a lost node can miss a match. Rejected: a store transaction; each round trip adds latency. Rejected: a scheduled batch; it answers hours later.

```mermaid caption="How do two simultaneous swipes still produce one match?"
sequenceDiagram
    autonumber
    participant A as Swiper A
    participant S as Swipe Service
    participant D as Swipe store
    participant N as Notifier
    participant B as Swiper B
    A->>S: swipe yes on B
    B->>S: swipe yes on A
    S->>D: A's update of pair a#b, set A side
    S->>D: B's update of pair a#b, set B side
    Note over D: one item, so the updates run one after the other
    D-->>S: A's update returns A yes, B unset
    D-->>S: B's update returns both yes
    S-->>A: match false
    S-->>B: match true
    D-)N: change stream, both yes
    N->>D: put Match a#b, pending
    N-)A: push match
    N-)B: push match
    N->>D: clear pending
```

### 2 · Loading the stack in under 300&nbsp;ms → NFR: latency

A filtered table scan misses 300&nbsp;ms. Keep the candidates in a search index with a [geospatial index](../patterns/distributed/routing/geohash.md), so "within N&nbsp;km" is a bounded lookup.

A first load has no cached stack and can need 3 rounds. The p99 targets are 20&nbsp;ms for cache and preferences, 80&nbsp;ms a round (index 60, seen check 20) and 30&nbsp;ms for the rest: 290&nbsp;ms. A load test checks them.

- **Index** — the profile store's [change stream](../patterns/distributed/coordination/change-data-capture.md) feeds an indexer, so no code dual-writes.
- **Position** — the index needs each candidate's position, so Feed Service saves the caller's position when it moved over 1&nbsp;km since the last save.
- **Query** — Feed Service reads the caller's preferences on each load. A candidate's gender, age and distance pass the caller's preferences, and the caller's gender and age pass the candidate's. Interests do not filter; they serve ranking, out of scope. Order is random with a new seed each round. Ask for 60, drop the caller, the seen (dive 3) and duplicates, and stop at 50 cards or 3 rounds. A stack can be short; the next load draws again.
- **Cache** — step 3 adds a [stack cache](../patterns/distributed/coordination/materialized-view.md). A load takes a cached stack built for the same preferences within 1&nbsp;km. Feed Service drops ids swiped since (dive 3) and fills gaps from the index in at most 2 rounds: 230&nbsp;ms with the recheck. It then builds the next stack in the background without the served ids. Any other stack is ignored, so a [stale stack](../hazards/stale-cache.md) is at most 30 minutes old. A card can lie 1&nbsp;km outside the distance.

Rejected: precomputing for every user, because most stacks expire unopened.

### 3 · Never reshowing a swiped profile → NFR: no repeats

The pair item already holds your decision, so the filter is a batch read of 60 pair keys. It drops candidates whose item has your side set.

Reads are eventually consistent, so the last seconds can be missing. The client keeps this session's swiped ids and drops them from any stack ([client-side cache](../patterns/caching/client-side-cache.md)). A restarted app or a second device has no such list, so it can reshow a profile in those seconds. That misses the 0; strongly consistent reads close the gap at double the read cost.

Rejected: a history table keyed by swiper, which doubles the writes. Rejected: a [Bloom filter](../patterns/distributed/coordination/bloom-filter.md) per user. A false positive hides a fresh profile, and a lost filter needs a rebuild.

### 4 · Taking 2B swipes a day and staying up → NFR: scale, availability

One popular user's incoming swipes land on millions of pair keys, not one. Keying by target puts a celebrity on one partition and breaks the atomic step.

Run every service, all stateless, in three zones; the managed stores are multi-zone. If the geo index is down, stack loads fail before step 3 and from step 3 serve one cached stack. Users with no load in the last 30 minutes get 503, against the 99.9%. If the swipe store is down, swipes return 503 and the stack is not served, since the seen check needs it.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **API Gateway** — Application Load Balancer verifying Cognito JWTs, or Envoy with Keycloak. A per-request gateway costs $55,000 a month.
- **Profile Service** — Fargate, 2 vCPU, or Kubernetes.
- **Feed Service** — Fargate, 16 vCPU to start, or Kubernetes.
- **Swipe Service** — Fargate, 108 vCPU at 1,000 requests/s each (assumed), or Kubernetes. With one zone lost, 72 vCPU carry the peak.
- **Notifier** — a Lambda stream trigger with an event filter, SQS and a Fargate worker, 2 vCPU, calling APNs and FCM. On Kubernetes: the DynamoDB Streams Kinesis adapter, RabbitMQ and the same worker.
- **Profile store** — DynamoDB on-demand with a stream, or PostgreSQL if you run it, with logical replication to the indexer.
- **Geo index** — OpenSearch, 3 r7g.xlarge to start, 5 shards, a Lambda indexer, or Elasticsearch.
- **Stack cache** — ElastiCache for Valkey, 2 r7g.xlarge, or Redis.
- **Swipe store** — DynamoDB on-demand with a stream, 12-month time to live. Or sharded MongoDB with change-stream pre- and post-images and `oplogMinRetentionHours` at 24.

### Cost
<!--meta polarity=cost-->

- **About $389,000 a month** — at 2B swipes a day; AWS list prices as of 2026-11.
- **Sign-in, $300,000** — at least 20M monthly users × $0.015, Cognito Essentials. Keycloak needs hosts instead.
- **Swipe store, $78,200** — writes $37,500, storage at month 12 $18,250, reads $22,100, matches $375.
- **Traffic, $3,900** — internet egress $3,100, load balancer $800.
- **The rest, $6,700** — compute $4,600, search $800 at three nodes, cache $510, queue $360, other $460 with stream trigger and preference reads.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — five engineers, ten weeks to step 1 (assumed); then six on one rotation.
- **Watch** — swipe p99 over 200&nbsp;ms; stack p99 over 300&nbsp;ms; store units over 80% of quota. Also `pending` matches over 60&nbsp;s; stream lag (`IteratorAge`) or swipe-to-provider p99 over 2&nbsp;s.
- **Pages someone** — Store throttling: raise the quota. Index red: serve cached stacks, restart the indexer. Pending or lag growing: check trigger, queue and push providers.

## How it grows
<!--meta block=growth-->

- **Step 1 · Live feed, atomic swipe** — Gateway, three services, both stores, the geo index and indexer. The Swipe Service writes the Match item and pushes inline. Meets FR-1 to FR-4 at 69k swipes/s, except a missed push (dive 1).
- **Step 2 · Notifier** — Provider slowness breaks the 200&nbsp;ms swipe p99 at 350 matches/s, and a crash after the update loses the push. Add stream trigger, queue, worker and sweep, about $480 a month.
- **Step 3 · Stack cache** — An index outage fails all stack loads. The cache gives users with a recent load one stack. It costs $510 a month and adds $8,600 of reads.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

The biggest flaw: every swipe is one priced write. Without sign-in, the swipe store is about 88% of the bill.

### What it buys
<!--meta polarity=pro-->

- **No simultaneous match is missed.** One atomic update per pair finds both swipes.
- **No history table.** The pair item answers the seen check.

### What it gives up
<!--meta polarity=con-->

- **Swipes stop when the store is down.** There is no fallback.
- **Old profiles return.** After 12 months a swiped profile can reappear, and an unanswered yes is forgotten.
- **A missed push stays missed.** The first swiper is never told.
- **No undo.** A different decision on a pair is refused.
- **Stacks lag a little.** The index lags seconds, and a cached stack up to 30 minutes. After an app restart, a just-swiped profile can return.
- **A dense area runs out.** A user who has seen everyone nearby gets fewer cards.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Key each swipe by the sorted pair** — A to B and B to A write one item.
- **Read the seen check from the same item** — This saves a second write.
- **Add the cache after measuring** — Add it if index outages fail too many loads.

### Bad
<!--meta polarity=bad-->

- **Key each direction separately** — Two simultaneous swipes both miss the match.
- **Make a cache the only copy of recent swipes** — A lost node drops a swipe and can miss a match.

## Use cases
<!--meta block=usecases-->

- **A mutual action that fires when the second side agrees** — Key both sides to one item.
- **A nearby feed under a tight latency budget** — Filter flats for rent by price and distance.
- **A seen list that must never repeat** — Read it from the record you already write.
- **Billions of small writes a day** — Spread unique keys and raise the quota early.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — gives profile, feed and swipe services with stores, a clear API and a geo filter; avoids reshowing swiped profiles.
- **Senior** — spends time on the match race and the stack budget; sizes writes at peak and names the stale-stack risk.
- **Staff+** — explains the pair item, the push crash path and the cost of one write per swipe.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Geohash](../patterns/distributed/routing/geohash.md) — the candidate stack is a geospatial index query — profiles within N km of the user's current location
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — the next stack is built in the background after a load and served from cache on a later load
- [Change Data Capture](../patterns/distributed/coordination/change-data-capture.md) — profile edits stream into the search index instead of dual-writing, keeping the geo index in sync
- [Sharding](../patterns/distributed/routing/sharding.md) — the swipe partition key is the sorted user pair, so both directions share a partition for atomic checks
- [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) — the sorted pair key hashes to one DynamoDB partition: pairs stay together, unique pairs spread; a cache-tier script was rejected
- [Bloom Filter](../patterns/distributed/coordination/bloom-filter.md) — rejected for the already-seen check: a false positive hides a fresh profile and a lost filter needs a rebuild
- [Client-Side Cache](../patterns/caching/client-side-cache.md) — this session's swiped ids stay on the device and are dropped from any stack, covering the read lag
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — Profile writes, feed reads and swipes share one gateway and then diverge to services shaped for each

<!-- relationships:end -->
