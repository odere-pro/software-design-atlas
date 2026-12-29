---
title: Yelp
description: "Search ten million local businesses by name, geography, and category under 500 ms on a read-dominated workload"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [scalability, read-optimization, latency]
status: stable
aliases: [local business search, business review app]
solves: [recomputing an average rating with a JOIN on every search result is melting my database, "find good places to eat near me, ranked by the ratings and reviews others left", the same person can spam one business with a dozen reviews and my app-level guard keeps losing the race, my search crawls the moment I filter by a location box and a name keyword at the same time, I want to search pizza in the Mission but a radius from a point cannot describe a lopsided neighborhood]
asks: ["How do I combine a map area, a misspelled shop name and a type of place in one fast lookup?", "How would you design an app where people look up nearby restaurants, read opinions and leave star scores?", How do I make a site where people find a cafe close by and say if it was good?, "Can one relational store with spatial and trigram indexes serve venue lookup, with average stars denormalised under optimistic locking?"]
---

# Yelp

A local-business platform lets people search for restaurants and services near them and read the reviews that decide where they go. Almost every request is a read. The design turns on a search that filters on place, name and category at once, and a stored rating that never loses a review.

## Understanding the problem
<!--meta block=description-->

A local-business search lets users find places by name, location and category, read the reviews, and leave one. The query shape is the hard part: one search filters on a map area, a misspelt name and a category at once. Every result also shows a rating that must count each review exactly once.

## Explained
<!--meta block=explain-->

Store each business's average rating and review count, updated in the review's own transaction. Answer a search from one relational store with one index per filter. Use a spatial index for the area, an [inverted](../patterns/distributed/coordination/inverted-index.md) index of three-letter name fragments (trigrams) for a fuzzy name, and a plain one for category. One primary takes the rare writes; asynchronous copies (read replicas) take the reads. Choose this over a separate search engine until search CPU or relevance is the limit.

**Example.** A café has 100 reviews averaging 4.0. A 5 and a 1 arrive together; both read a count of 100. The first writes (400 + 5) / 101 = 4.0099 and 101. The second's update holds only while the count is 100, so it re-reads 101 and writes 3.98. Without that condition, it would erase the 5.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Search with a query text, a category, or both. The area is a point and radius (default 5&nbsp;km, at most 25&nbsp;km), or a named city or neighbourhood. The text matches words of business names. It allows a one-letter slip in a word of four or more letters: "piza" finds "Tony's Pizza". Results come highest average rating first, then most reviews, 20 a page.
2. Look up a city or neighbourhood by the start of its name, in any case. Each match gives its place id; at most 10 matches.
3. View a business with its average rating and review count, and its reviews newest first, 10 a page.
4. Signed in, leave a review: a rating from 1 to 5 and optional text of at most 5,000 characters. A second review by the same user on the same business is refused.

Out of scope: accounts, catalogue edits, editing or deleting a review, maps, photos and moderation. Existing systems issue the sign-in token and own the catalogue.

### Non-functional
<!--meta requirement=nfr-->

- **Latency** — search and views p99 within 500&nbsp;ms at peak; a review post within 1&nbsp;s.
- **Scale** — 100M daily users, each making about 2 searches and 2 business views a day. There are 10M businesses and 1B reviews at launch. Users add 100,000 reviews a day. All reviews are kept.
- **Freshness** — an accepted review shows in its business's rating, count and list for every reader within 10&nbsp;s while 8 replicas keep up.
- **Availability** — 99.95% of searches and views and 99.9% of review posts succeed over a year.
- **Integrity** — one review per user per business on every write path; the stored average and count equal those of the accepted reviews.

## Right-sizing
<!--meta block=sizing-->

The shape is synchronous request and response.

- **Peak factor** — × 2, the low end of the usual 2 to 3 for one region's daily cycle.
- **Searches** — 100M × 2 = 200M a day ÷ 86,400&nbsp;s = 2,315/s, **4,600/s** at peak.
- **View calls** — 2 per view, the business and its first review page: 4,630/s, **9,300/s** at peak.
- **Writes** — 100,000 ÷ 86,400 = 1.2 reviews/s, 2.3/s at peak. At 2 row writes each, that is **4.6 row writes/s**, under 0.1% of the 6,000/s assumed for one node.
- **Database work** — on average a search costs 5&nbsp;ms of one vCPU and a view call 0.5&nbsp;ms (assumed). At peak, 4,630 × 5&nbsp;ms + 9,260 × 0.5&nbsp;ms = **27.8 vCPU**. Place lookups, one per ten searches (assumed), add 0.2 vCPU.
- **Broadest search** — one category within 25&nbsp;km in a large city. It fetches, tests and sorts 100,000 rows at 3&nbsp;µs each (both assumed): **300&nbsp;ms**.
- **Read replicas** — disk sets the count (Review-page reads): 97,000 ÷ 12,000 = 8.1 nodes. The managed store's default quota is **15 replicas**. A lost zone leaves 10: **1.2× headroom**. CPU needs only 28 ÷ 4.8 = 5.8 nodes, at 60% of 8 vCPU each.
- **Storage** — 10M × 1&nbsp;KB = 10 gigabytes (GB) of businesses, plus 10&nbsp;GB of search indexes (assumed). These **20&nbsp;GB** fit in a node's 64&nbsp;GiB memory. 1B × 1&nbsp;KB = 1 terabyte (TB) of reviews, plus 80&nbsp;GB of indexes: **1.1&nbsp;TB** per copy. Growth: 100,000 × 1&nbsp;KB × 365 = **36.5&nbsp;GB a year**, so 1,200&nbsp;GB lasts 2.7 years.
- **Review-page reads** — 4,630 peak review pages/s × 21 random reads (assumed) = 97,000 I/O operations a second (IOPS), or **6,500 per replica**. Instance and volume each sustain 12,000. A lost zone makes it **9,700**. One node carries 12,000 ÷ 21 = **570 peak searches/s**.
- **App service** — 13,900 requests/s × 1&nbsp;ms (assumed) ÷ 60% = 23 vCPU. That is 12 instances of 2 vCPU. **18 instances** leave 12 after a lost zone.
- **Rating contention** — a review holds its business row 10&nbsp;ms (assumed). Collision chance is rate × 0.01&nbsp;s: **20% at 20/s** on one business.
- **Traffic out** — a search and a view send 5.5&nbsp;KB (compressed, assumed). 2,315/s × 5.5&nbsp;KB = 12.7 megabytes (MB)/s, or **33,400&nbsp;GB a month**. Two sessions per user a day (assumed) make **2,315 new connections/s**.

## Core entities
<!--meta block=entities-->

The App service is the only writer; its review transaction writes the rating columns. Each night the platform's scheduler starts one App task. It upserts the name, category and location of changed businesses from the catalogue system's JSON-lines export. Then the place job writes `place_ids`. A repeat writes the same rows; an alarm catches a missed run. A removed business arrives with the category `closed` (assumed): search skips it; a new review gets 400. At launch it bulk-copies the reviews, then sets every average and count with one aggregate query.

- **Business** — the stored rating, and the ids of the places that contain it.
- **Review** — one per user per business.
- **Place** — a city or neighbourhood and its polygon, from public boundary data.

```sql summary="SQL — the three tables and their indexes"
CREATE TABLE business (
  id bigint PRIMARY KEY, name text NOT NULL, category text NOT NULL,
  location geography(Point) NOT NULL,
  place_ids int[] NOT NULL DEFAULT '{}',
  average_rating double precision NOT NULL DEFAULT 0,
  num_reviews int NOT NULL DEFAULT 0);
CREATE INDEX ON business USING gist (location);
CREATE INDEX ON business USING gin (name gin_trgm_ops);
CREATE INDEX ON business (category);
CREATE INDEX ON business USING gin (place_ids);

CREATE TABLE review (
  id bigint PRIMARY KEY, business_id bigint NOT NULL REFERENCES business,
  user_id bigint NOT NULL,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text varchar(5000), created_at timestamptz NOT NULL,
  UNIQUE (user_id, business_id));
CREATE INDEX ON review (business_id, created_at DESC);

CREATE TABLE place (
  id int PRIMARY KEY, name text NOT NULL,
  kind text NOT NULL,
  polygon geography(MultiPolygon) NOT NULL);
CREATE INDEX ON place (lower(name) text_pattern_ops);
```

## The interface
<!--meta block=interface-->

Place lookup returns matches in name order. Places that share a name look alike, because no field names the parent region. The App service checks the token, a JSON Web Token, against the sign-in service's public keys, and its expiry. The token's `sub` field holds the `user_id`.

```http summary="HTTP — search, place lookup, view, review"
GET /businesses?q=pizza&category=restaurants&lat=37.76&lon=-122.42&radius_km=5&page=1
GET /businesses?q=pizza&place_id=1842&page=1
→ 200 { "results": [ { "id": 7, "name": "Tony's Pizza", "average_rating": 4.6,
        "num_reviews": 812 } ], "next_page": 2 }
→ 400 no q and no category; not one of point or place_id; radius over 25

GET /places?name=mission
→ 200 [ { "id": 1842, "name": "Mission District", "kind": "neighbourhood" } ]

GET /businesses/{id} → 200 Business → 404
GET /businesses/{id}/reviews?page=1 → 200 { "reviews": [ … ], "next_page": 2 }

POST /businesses/{id}/reviews  Authorization: Bearer <token>
{ "rating": 5, "text": "optional" }
→ 201 { "review_id": 92, "average_rating": 4.61, "num_reviews": 813 }
→ 409 this user already reviewed this business
→ 400 bad rating or text, or no such open business → 401 no valid token
→ 503 failover, or rating retries exhausted; retry with backoff
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="Writes go to the primary, every read to a replica. Sign-in keys and nightly inputs are not drawn."
flowchart TB
    Client["Client"]
    Client -->|"search, view, POST review"| LB["Load balancer"]
    LB -->|"every call, over three zones"| App["App service ×18"]
    App -->|"review transaction, nightly jobs"| Primary[("Primary store")]
    App -->|"search, place lookup, view"| Replicas[("Read replicas ×15")]
    Primary -->|"synchronous copy"| Standby[("Standby")]
    Primary -->|"asynchronous stream"| Replicas
```

### Components & communication {#architecture-h3-1}

- **Client** — the user's web or phone app. Forced by every functional requirement (FR).
- **Load balancer** — spreads requests over three zones. Forced by availability; without it, a lost instance or zone drops its clients.
- **App service** — serves every call, verifies the token, runs the nightly jobs. Forced by FR-1 to FR-4. Rejected: letting clients call the store, which checks no token and exposes every row.
- **Primary store** — relational, with spatial and trigram indexes. Forced by FR-4 and integrity.
- **Standby** — synchronous copy in a second zone. Forced by availability.
- **Read replicas** — answer every read. Forced by review-page reads.

### Where each requirement lands {#architecture-h3-2}

- FR-1 and latency — read replica: an index per filter (dive 3), place ids (dive 4), at least 9 replicas serving (dive 5).
- FR-2 and FR-3 — read replica: the place name prefix, primary key and newest-first review indexes.
- FR-4 and integrity — primary store: one transaction (dives 1, 2).
- Scale and freshness — 15 replicas and the lag cut-off (dive 5).
- Availability — three zones and the standby (dive 6).

## Deep dives
<!--meta block=deepdives-->

### 1 · A rating that never loses a review → NFR: integrity

**Store the average and count on the business row, and update them in the review's own transaction.** Averaging per search result repeats an aggregate thousands of times per review; a periodic job leaves a review out for hours.

At read-committed isolation, the App service inserts the review, reads `average_rating` and `num_reviews`, then writes `(avg × n + rating) / (n + 1)` and `n + 1` where `num_reviews = n`. If no row changed, it re-reads and retries, at most 5 times, then rolls back and answers 503. A concurrent update waits for the first one's row lock. The store then re-tests `num_reviews = n` on the new row, finds it false and changes nothing ([optimistic concurrency control](../patterns/distributed/coordination/optimistic-concurrency-control.md)). A crash or a 409 rolls back the insert and the rating together.

Deferred: computing the average inside the `UPDATE`. It never retries, but it moves the formula out of service code.

### 2 · One review per user, enforced by the store → NFR: integrity

**Put a `UNIQUE` constraint on `(user_id, business_id)`.** A check in service code fails two ways: two submissions can both pass it before either inserts, and a bulk load can skip it. The constraint refuses the second insert on every path, and the App service answers 409 ([conditional write](../patterns/distributed/coordination/conditional-write.md)). A client retrying after a lost response also gets 409.

### 3 · Place, name and category in one query → NFR: latency

**Give each filter its own index in one store, and let the query planner combine them.** The area uses a spatial index, an R-tree over bounding boxes, with an exact distance test after it. A B-tree on `(latitude, longitude)` scans a whole strip of latitude. The name uses the trigram index, and every typed word must match. From four typed letters, the word-similarity threshold is lowered from 0.6 to 0.24. One wrong letter in a four-letter word can leave 0.25 ("tzco" for "Taco"). Three typed letters need 0.28: "tco" leaves 0.286, a shared first letter only 0.25. Shorter words must match whole.

```sql summary="SQL — one search; q and category are each optional"
SELECT id, name, category, average_rating, num_reviews FROM business
WHERE ST_DWithin(location, $point, $radius_m)  -- or: place_ids @> ARRAY[$place_id]
  AND $word <% name  -- per word; under 3 letters: name ~* '\mal\M'
  -- 3 letters: AND word_similarity($word, name) > 0.28
  AND category = $category AND category <> 'closed'
ORDER BY average_rating DESC, num_reviews DESC, id
LIMIT 20 OFFSET ($page - 1) * 20;
```

Rejected: a separate search engine fed by a [change data capture](../patterns/distributed/coordination/change-data-capture.md) stream (a feed of row changes). It is faster at text but trails the store by seconds and is a second system to run.

### 4 · Neighbourhoods as stored place ids → NFR: latency

**Store on each business the ids of the places that contain it.** A neighbourhood is an irregular polygon a radius cannot describe, and testing polygons per search repeats work. The place job tests each business in the nightly export against the Place polygons, and every business when a boundary file changes.

### 5 · Read replicas for the read load → NFR: scale, freshness

**Serve every search and view from asynchronous read replicas, round-robin, and send only writes to the primary.** Every 5&nbsp;s the App service reads each replica's replay lag and stops reading from one more than 5&nbsp;s behind. A replica under 5&nbsp;s at one poll falls at most 5&nbsp;s further before the next, so a review reaches every reader within 10&nbsp;s. If fewer than 8 replicas qualify, it reads from the 8 least behind and accepts stale reads rather than swamp the 8-vCPU primary. With only 8 at peak, each needs 12,100 IOPS, and p99 can pass 500&nbsp;ms.

Rejected: a result cache, whose unknown hit rate adds a second assumed figure to the search cost.

### 6 · Surviving a zone or a primary → NFR: availability

**Run every tier in three zones, and keep a synchronous standby of the primary in a second zone.** A lost zone leaves two thirds of the App instances and replicas, enough for the peak. When the primary fails, the store promotes the standby, typically in 60 to 120&nbsp;s, and the replicas follow it. Review posts get 503 meanwhile; their 99.9% allows 526 minutes a year. Reads continue.

Rejected: promoting a read replica by hand, which loses the reviews it had not yet received.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Load balancer** — Application Load Balancer, or HAProxy, across three zones.
- **App service** — Amazon Elastic Container Service on 18 EC2 c8g.large, nightly task on EventBridge Scheduler; or Kubernetes and its CronJob.
- **Primary store** — Amazon RDS for PostgreSQL with PostGIS and pg_trgm, db.r8g.2xlarge, 1,200&nbsp;GB gp3; or PostgreSQL with PostGIS.
- **Standby** — RDS with a second availability zone (AZ), Multi-AZ; or PostgreSQL synchronous replication with Patroni.
- **Read replicas** — 15 RDS read replicas, db.r8g.2xlarge, 1,200&nbsp;GB gp3 each; or PostgreSQL streaming replicas.

### Cost
<!--meta polarity=cost-->

- **About $18,800 a month** — at the stated load; AWS list prices as of 2026-11.
- **Read replicas, $12,500** — 15 × $0.956 × 730&nbsp;h + 15 × 1,200&nbsp;GB × $0.115.
- **Traffic out, $3,000** — 33,400&nbsp;GB × $0.09, the first price tier.
- **Service and load balancer, $1,610** — the service is 18 × $0.07976 × 730&nbsp;h = $1,048. The balancer uses 2,315 connections/s ÷ 25 = 93 capacity units: $16 + 93 × $0.008 × 730&nbsp;h = $559.
- **Primary and standby, $1,670** — Multi-AZ $1.912 × 730&nbsp;h + 1,200&nbsp;GB × $0.23.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — two engineers, five weeks to step 1 with its load test, two more for steps 2 and 3.
- **Run** — one engineer part-time, on a shared on-call rotation of four.
- **Watch** — search p99 above 400&nbsp;ms; replica IOPS above 7,500 (11,250 after a lost zone); replica lag above 5&nbsp;s. Also watch review 503s above 0.1%, free storage below 50&nbsp;GB, and 26 hours with no finished nightly task.
- **Pages someone** — Two replicas out: check the primary's write load. Nightly task missed: rerun its export. Failover past 5 minutes: force one by hand. Search p99 past 500&nbsp;ms: compare the query plan with the load test's.

## How it grows
<!--meta block=growth-->

- **Step 1 · One service, one store** — Load balancer, two App instances in two zones, one primary. Meets FR-1 to FR-4 up to 570 peak searches/s, one node's disk limit. About $970 a month before traffic. Measure the assumed search costs and reads per page here.
- **Step 2 · A synchronous standby** — A lost primary stops review posts and can lose acknowledged reviews at any traffic. Add the standby in a second zone. About $840 a month more.
- **Step 3 · Read replicas** — Peak searches pass 570/s. Add replicas up to 15 and App instances up to 18. About $13,500 a month more before traffic. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The biggest flaw: every replica copies all the reviews, though search reads only the business rows.**

### What it buys
<!--meta polarity=pro-->

- **No sync pipeline.** Search reads the rows the review transaction writes.
- **No lost or duplicate reviews.** One transaction writes both rows; the `UNIQUE` pair holds on every write path.

### What it gives up
<!--meta polarity=con-->

- **Review reads fill the disks.** It happens past 1.2× the peak after a zone loss, or with 8 of 15 replicas left. Raise the replica quota, or the node size and volume IOPS.
- **Place ids lag.** A moved business shows old places until the nightly import.
- **One busy business piles up retries.** Near 20 reviews/s, switch to dive 1's deferred `UPDATE`.
- **Rating order ignores relevance.** One 5-star review outranks a well-reviewed 4.8. A typed word of three to seven letters also matches any word with its first two letters: "pizza" finds "Pilates". Better-rated studios then come first unless a category is set.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Store the rating, update it with the review** — The stored columns are a hand-kept [materialized view](../patterns/distributed/coordination/materialized-view.md) (a stored query result), not PostgreSQL's own kind.
- **Give each filter its own index** — Use an R-tree, a trigram inverted index and a plain B-tree in one store.

### Bad
<!--meta polarity=bad-->

- **Insert the review and update the rating separately** — A crash between them, or a duplicate refused after the rating moved, leaves the count wrong.
- **Check for an earlier review in service code** — It lets duplicates through, as dive 2 shows.
- **Add a search engine on day one** — Dive 3 rejects it until search CPU or relevance is the limit.

## Use cases
<!--meta block=usecases-->

- **A directory filtered three ways** — Your users filter on a map area, a misspelt name and a category in one search.
- **One review per user per place** — Let a unique constraint refuse the duplicate.
- **Reads outgrowing one node** — Add read replicas and skip lagging ones.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — designs search, view and review end to end; stores the average rating; moves the one-review rule into the store when nudged.
- **Senior** — sizes reads from users with a peak factor; commits the review and the rating in one transaction; picks an index per filter.
- **Staff+** — keeps one store and names what forces a second system; names the assumed figure to measure first.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — the incremental average-rating update reads num_reviews, writes conditioned on it unchanged, and retries on a lost race
- [Conditional Write](../patterns/distributed/coordination/conditional-write.md) — the one-review-per-user rule is a UNIQUE (user_id, business_id) constraint the engine enforces on insert
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — average_rating and precomputed place_ids turn expensive aggregates and polygon geometry into single column reads
- [Keep It Simple (KISS)](../principles/kiss.md) — ~1 write/sec rules out a message queue, and ~1TB sharding; Postgres extensions put off a search engine until CPU or relevance is the limit
- [Inverted Index](../patterns/distributed/coordination/inverted-index.md) — name matching rides a trigram inverted index, not a B-tree scan

<!-- relationships:end -->
