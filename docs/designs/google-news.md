---
title: Google News
description: Aggregate thousands of publishers into precomputed regional feeds and serve an infinite scroll to 100M users in under 200 ms
area: designs-intermediate
owner: Oleksandr Derechei
tags: [caching, read-optimization, latency]
status: stable
aliases: [news aggregator, news feed]
solves: [my feed takes seconds to load because I query and rank millions of rows on every request, new items keep shifting my pages so users see the same post twice or skip past others while scrolling, reads outnumber writes a million to one and one database cannot survive a traffic spike, content shows up hours late because I only poll each source every few hours, my cache expires and every request for the same page stampedes the database at once]
asks: [How do I collect articles from thousands of publishers and show readers in each country an endless list of headlines?, Design a site where people scroll through the latest headlines from many newspapers and click through to the original story., How would I make an app that shows today's stories from lots of different newspapers in one place?, "How should we ingest RSS feeds and publisher webhooks, then serve cursor-paginated regional headline pages from a CDN?"]
---

# Google News

A news aggregator pulls articles from thousands of publishers into an endless feed per region. Every reader in a region sees the same pages, so you build each page once and let an edge cache answer the rest.

## Understanding the problem
<!--meta block=description-->

Tens of thousands of new articles a day meet a billion feed page requests a day. A breaking story can put 10 million readers on one region at once. The aggregator stores an index, not the articles: readers click through to the publisher. One hard part is a scroll that never repeats or skips while new articles arrive. The others are fresh content from publishers on their own schedules, and a read spike no single database survives.

## Explained
<!--meta block=explain-->

A news aggregator polls or receives articles from publishers and stores one row per article, with an id that grows in arrival order. It serves fixed pages of 20, which a content delivery network (CDN) caches at the edge. Each next page is named by the last id seen, so readers share a few URLs. Choose this over a 30-minute cache, whose expiry stampedes the store (dive 2).

- **Edge bill.** The CDN charges per request and byte, so the bill grows with readers.
- **Publisher-bound freshness.** Only pushing publishers arrive within a minute.

**Example.** A breaking story puts 10 million readers on one region, each fetching a page every 10 seconds. The origin builds each page once per expiry (5 seconds for the first); the edge answers the rest.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Ask for a region's feed and get its 20 newest articles, newest-ingested first. Each has its title, summary, publisher, thumbnail, publish time and link. An unknown region is refused.
2. Ask for the next page with the token the last page returned. The scroll never shows an article twice and never skips one stored before its first page was built. It ends after the past 30 days.
3. Click an article and land on the publisher's page directly.
4. Register a publisher by its Really Simple Syndication (RSS) or Atom feed, and its new articles appear. One canonical URL appears once, even when it arrives twice or is edited.

Out of scope: accounts, personalisation, categories, saving, sharing, click analytics, and publishers with neither a feed nor push.

### Non-functional
<!--meta requirement=nfr-->

- **Availability** — 99.9% of feed requests succeed each month. While the origin is down, a reader gets a cached page at most 10 minutes old, not an error.
- **Latency** — a feed page returns within 200&nbsp;ms at p99, measured at the edge, at the peak too.
- **Freshness** — a polled article is in its feed within 30 minutes of appearing in the publisher's feed; a pushing partner's, within 1 minute.
- **Scale** — 100M daily readers, 10 page requests each, 10 regions. A breaking story brings 10M concurrent readers in one region. There are 5,000 publishers and 50,000 articles a day.

## Right-sizing
<!--meta block=sizing-->

- **Pages** — 100M × 10 = 1B a day ÷ 86,400&nbsp;s = **11,600/s** mean.
- **Peak** — 10M readers × one page per 10&nbsp;s (assumed: reading 20 headlines) = **1M/s** in one region. That is 86× the mean, one story's spike (conv-peak-event, a sourced figure's key). At up to 20 new thumbnails a page, the edge serves **21M requests/s**, about 1,300&nbsp;Gbps. At one page a second (10M/s), only the edge bill and quotas change.
- **Origin** — it sees distinct URLs, not readers. Per region a minute: 12 first-page refreshes (5&nbsp;s expiry) and at most 2,000 cursor URLs. Each build of page one starts its own chain of next-page URLs, at most 100 long (both assumed). A scroll reads about 10 in 100&nbsp;s, so 100 ÷ 5 = 20 chains are live. Total: 10 × 2,012 ÷ 60 = 335/s; plan on **500/s**.
- **Store reads** — 500/s, one indexed query each. The store carries about 1,400/s: the 5,700/s comfort line (a safe load) on 16 vCPU (pg-mixed-tps) scaled to 4 vCPU, assumed linear. **35% busy**.
- **Writes** — 50,000 articles ÷ 86,400 = 0.58/s, × 10 during a story = 5.8/s. Polls: 500 publishers every 5 minutes plus 4,500 every 15 = 6.7/s, two row writes each. **About 20 writes/s**, 0.3% of the 6,000/s comfort line (pg-write-rows). Stored: 50,000 × 30 days × 1&nbsp;KB = **1.5 gigabytes (GB)**.
- **Feed Service** — 500/s × 2&nbsp;ms of CPU (assumed) = **1 vCPU**. Two tasks of 2 vCPU are 25% busy; after a zone loss, one is 50%.
- **Bytes** — thumbnails stored: 50,000 × 3 sizes × 10&nbsp;KB × 30 days = **45&nbsp;GB**. A reader-day shows about 100 new articles (assumed): **10B thumbnail fetches** × 8&nbsp;KB = **80 terabytes (TB) a day**. A page is 20 items × 0.5&nbsp;KB of JSON = 10&nbsp;KB, gzipped by the Feed Service to about 4&nbsp;KB (both assumed). Pages: 1B × 4&nbsp;KB = **4&nbsp;TB a day**.
- **Distance** — Sydney to Virginia, 16,000&nbsp;km at 200,000&nbsp;km/s: **160&nbsp;ms** round trip; the farthest miss takes about 170&nbsp;ms.
- **Downtime** — 0.1% × 43,800 minutes = **43.8 minutes a month**.

## Core entities
<!--meta block=entities-->

The Ingestion service writes both tables; the Feed Service reads. A region is a column, not a deployment.

- **Article** — one row per canonical URL. `id` orders the feed; an edit keeps it.
- **Publisher** — a source; `site_domain` is the host that its links use.

The canonical URL is the item's link with https, a lowercase host, and no fragment, trailing slash or `utm_` parameters; others stay.

```sql summary="SQL — the tables and the feed index"
CREATE TABLE article (
  id bigint PRIMARY KEY, -- sequence; commit order = id order
  url_hash bytea NOT NULL UNIQUE, -- SHA-256 of the canonical URL
  url text, region text, publisher_id bigint,
  title text, summary text, thumb_key text,
  published_at timestamptz,
  ingested_at timestamptz, -- deleted nightly past 30 days
  updated_at timestamptz
);
CREATE INDEX article_feed ON article (region, id DESC);
CREATE TABLE publisher (
  id bigint PRIMARY KEY, name text, site_domain text, region text, feed_url text,
  tier text, -- 'major' 5 min | 'standard' 15 min
  next_poll_at timestamptz, etag text, push_secret bytea
);
```

## The interface
<!--meta block=interface-->

The edge obeys `Cache-Control`.

```http summary="HTTP — read the feed, receive a push"
GET /feed?region=US first page
GET /feed?region=US&cursor={opaque} next page; cursor = last id + HMAC of region and id
→ 200 { "articles": [ { "id", "title", "summary", "publisher",
    "thumbnail_url" (append -s, -m or -l) | null, "url", "published_at" } ],
    "next_cursor": "…" | null } null: 30-day window ended
  Cache-Control: public, max-age=5, stale-while-revalidate=30, stale-if-error=595
  cursor pages: public, max-age=60, stale-while-revalidate=30, stale-if-error=540
→ 400 unknown region or bad cursor signature

POST /webhooks/article-published
  X-Publisher-Id, X-Timestamp,
  X-Signature: HMAC-SHA256(push_secret, timestamp + "." + body)
{ "url", "title", "summary", "image_url", "published_at" }
→ 202 stored, or already stored
→ 401 bad signature, or timestamp more than 5 minutes off
→ 422 url host is not the publisher's site_domain

POST /admin/publishers operators only
{ "name", "feed_url", "site_domain", "region", "tier" }
→ 201 { "id", "push_secret" } shown once
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The board: readers reach the origin only on an edge miss."
flowchart LR
    Pub["Publishers · feeds and pushes"]:::ext
    Ingest["Ingestion service"]
    Store[("Article store · primary + standby")]
    Obj[("Object storage · thumbnails")]
    Client["Client / browser"]
    Op["Operators · private network"]:::ext
    Edge["Edge · CDN with shield"]
    LB["Load balancer"]
    Feed["Feed Service"]
    Ingest -->|"poll feed (conditional GET), fetch image"| Pub
    Pub -->|"POST signed push"| LB
    Op -->|"POST /admin/publishers"| LB
    LB -->|"/webhooks, /admin"| Ingest
    Ingest -->|"insert or update article"| Store
    Ingest -->|"put 3 thumbnail sizes"| Obj
    Client -->|"GET /feed, thumbnails"| Edge
    Edge -->|"miss: /feed"| LB
    LB -->|"/feed"| Feed
    Feed -->|"20 rows by region and id"| Store
    Edge -->|"miss: thumbnail"| Obj
    classDef ext stroke-dasharray:4 4;
```

### Components & communication

- **Edge** — a CDN with a shield (one mid-tier cache before the origin). Forced by the peak.
- **Load balancer** — in two zones, forced by availability. It admits `/feed` only with a secret header from the edge, and `/admin` only from the operators' virtual private network, which authenticates them.
- **Feed Service** — stateless; fills edge misses with one query, joined to `publisher` for the name. All tasks share the cursor signing key. Forced by FR-1 and FR-2.
- **Ingestion service** — polls, takes pushes, stores thumbnails. Forced by FR-4 and freshness.
- **Article store** — relational, with a synchronous standby. Forced by FR-1, FR-2 and FR-4; the standby by availability. A key-value store was rejected: the id cursor needs an ordered index, and the URL a unique constraint.
- **Object storage** — thumbnail files. Forced by FR-1 (dive 5).

No API gateway: the feed is public, and the admin route is private.

### Where each requirement lands

- FR-1 — Edge → Feed Service → feed index (dive 2); a failed image shows a placeholder (dive 5).
- FR-2 — id cursor, ordered commits (dive 1); a changed signing key ends live scrolls with a 400.
- FR-3 — the item's `url`; no component.
- FR-4 — Ingestion service, unique URL hash (dives 1 and 3).
- Availability — stale-if-error, two tasks, standby; met only in part (dive 4).
- Latency — Edge (dive 2), thumbnails (dive 5); missed while the origin hangs (dive 4).
- Freshness — tiered polls, signed push; articles over a day late are missed (dive 3).
- Scale — Edge and shield (dive 2).

## Deep dives
<!--meta block=deepdives-->

### 1 · A scroll that never repeats or skips → FR-2

Page by article id, and commit in id order. New articles then land above every cursor.

- **Offset (rejected).** Each new article shifts rows down one, so the next page repeats one.
- **Publish-time cursor (rejected).** A late-polled article has an older time, lands behind the cursors, and is never seen.
- **Id cursor (chosen).** `WHERE region = $1 AND id < $2 ORDER BY id DESC LIMIT 20` reads 20 rows of the feed index, at any depth. Fewer than 20 rows ends the feed.
- **Ordered commits.** If id 101 commits before id 100, a reader paging below 101 never sees 100. So each insert holds a transaction-scoped advisory lock from drawing its id to commit, about 5&nbsp;ms (assumed). At 20 writes/s it is busy 10% of the time.
- **One row per URL.** `INSERT … ON CONFLICT (url_hash) DO UPDATE` turns an edit or a second arrival into an update that keeps the id, publisher and region. So a URL in two regions' feeds shows only in the first. Before the lock, Ingestion skips an item whose title, summary and publish time match the stored row. Otherwise the last arrival wins, so a feed that lags a push restores older text until it catches up.

### 2 · A million pages a second under 200&nbsp;ms → NFR: latency, scale

Cache whole pages at the edge, keyed on region and cursor only.

- **Query per request (rejected).** The peak is 700× what the store carries.
- **Cache-aside, 30-minute expiry (rejected).** Pages run 30 minutes stale, and a hot page's expiry sends every reader to the store: a cache stampede.
- **Shared in-memory list with replicas (rejected).** 1M reads/s × 2 commands ÷ 72,000 per node (cache-node-ops, comfort) is 28 nodes. Reads still cross to the origin.
- **Edge cache (chosen).** With `stale-while-revalidate` the edge answers from its copy while it refetches, so nothing stampedes. A new cursor URL's first reader waits up to 170&nbsp;ms. The shield sends one request per URL per expiry.

### 3 · Fresh articles from 5,000 publishers → NFR: freshness

Poll every feed by tier; partners also push.

- **Tiered polling (chosen).** Workers claim due publishers with `FOR UPDATE SKIP LOCKED`; the claim moves `next_poll_at` 2 minutes ahead. So a crashed poll or a dead feed is retried after 2 minutes. Success moves it one interval ahead. An operator sets the tier: major for the 500 busiest. A conditional `GET` returns 304 if nothing changed. At worst, 15 + 2 = 17 minutes. Ingestion skips an item whose host is not the `site_domain`, so no publisher rewrites another's row.
- **Signed push (chosen).** The partner posts each new article; Ingestion verifies and stores it. With 2&nbsp;s for the image and 35&nbsp;s of page age, the minute holds. A captured push replayed within the 5-minute check can restore an older title.
- **Scraping homepages (rejected).** It breaks on every HTML change and raises legal questions.
- **Old items.** Ingestion skips an unstored item over 24 hours old, so a new publisher's back catalogue stays off the top. An article over a day late is skipped too, missing NFR-3. An undated item keeps its first-seen time, so an undated back catalogue enters at the top. Still listed after 30 days, such an item returns as new.

### 4 · Pages during an outage → NFR: availability

Serve stale pages while the origin recovers.

- **Edge.** `stale-if-error` serves the last page, up to 10 minutes old. The edge gives the origin 2&nbsp;s in all, retries included (CloudFront's response completion timeout). Past `stale-while-revalidate`, a hung origin costs a reader those 2&nbsp;s, missing NFR-2. A page not at the edge errors at once, and every page errors after 10 minutes. Both miss NFR-1.
- **Origin.** Two tasks of each service in two zones.
- **Store.** The synchronous standby takes over in 1 to 2 minutes with no committed article lost. Ingestion retries its writes, so a push can miss its minute.
- **Second cloud region (rejected).** The 43.8-minute budget does not force a doubled origin.

### 5 · Thumbnails → NFR: latency

Resize each lead image once into three sizes, served through the edge.

- **Images in the store (rejected).** 75&nbsp;GB of 50&nbsp;KB originals push the feed index from memory.
- **Publisher image links (rejected).** A publisher can delete an image, leaving a blank.
- **Object storage behind the edge (chosen).** The files are `thumb_key` plus `-s`, `-m` or `-l`. A new image gets a new key, so the edge keeps files 30 days. A lifecycle rule deletes stored files after 31.
- **Missing image.** Ingestion fetches images only from public addresses, redirects included. It stops at 2&nbsp;s, 5 megabytes or 25 megapixels (sizes assumed). Without one, the article is stored with a placeholder, missing FR-1's thumbnail. A failed or changed image is fetched again only when the item's text or time changes (dive 1).

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Edge** — Amazon CloudFront with Origin Shield, or Varnish in sites of your own (not sized), with a grace period for `stale-if-error`. Before launch, raise CloudFront's quotas (250,000 requests/s, 150&nbsp;Gbps) above the peak.
- **Load balancer** — Application Load Balancer, or HAProxy.
- **Feed Service** — Elastic Container Service on Fargate, two Arm tasks of 2 vCPU and 4&nbsp;GB, or Kubernetes.
- **Ingestion service** — the same, two tasks of 1 vCPU and 2&nbsp;GB.
- **Article store** — RDS for PostgreSQL, db.r8g.xlarge with a standby, 100&nbsp;GB gp3, or PostgreSQL with Patroni.
- **Object storage** — Amazon S3, or Ceph Object Gateway.

### Cost
<!--meta polarity=cost-->

- **About $408,000 a month** — at 1B pages a day. AWS United States prices as of 2026-11, illustrative; most regions cost more. A 2-hour peak (7.2B pages, 144B thumbnails) adds $181,000.
- **Edge requests, $330,000** — 30B pages + 300B thumbnails a month × $0.01 per 10,000 (`cf-https`).
- **Edge bytes, $77,000** — 2,400&nbsp;TB of thumbnails + 120&nbsp;TB of pages, from $0.085/GB (`cf-out-us`, first tier) to $0.025 past 1,024&nbsp;TB. Origin Shield requests are extra.
- **Article store, $720** — $0.956 × 730&nbsp;h (rds-pg-r8g-xlarge, two zones) + 100&nbsp;GB × $0.23 (rds-gp3-gb).
- **Origin, $255** — 6 × ($0.03238 + 2 × $0.00356) × 730&nbsp;h (fargate-arm; a Feed task counts twice) = $173. The load balancer is $16 + 7.2 capacity units × $0.008 × 730&nbsp;h = $58, and S3 is $24.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — two engineers: five weeks to step 1, six to step 3.
- **Run** — one part-time engineer, shared on-call.
- **Watch** — edge 5xx above 0.1%; edge p99 above 200&nbsp;ms; feed hit ratio below 95%; origin above 500/s. A region's newest article older than 30 minutes; polls overdue past 2 minutes; store CPU above 60%.
- **Pages someone** — Origin flood: check the cache key, then add capacity. Stale region: check Ingestion and polls. Failover past 5 minutes: force it.

## How it grows
<!--meta block=growth-->

- **Step 1 · One origin behind the edge** — Edge with shield, load balancer, one task of each service, polling only, a single-zone store, object storage. Meets FR-1 to FR-4 at 500 origin requests/s, for the full bill less $450 (step 2).
- **Step 2 · A standby and second tasks** — A single-zone store restore outlasts the 10-minute stale window and the 43.8-minute budget. Add the synchronous standby and a second task of each service: about $450 a month.
- **Step 3 · Signed push** — Polling every 5 minutes misses the partners' 1-minute bound. Add the push endpoint and secrets; no new servers. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

The biggest flaw is the edge bill: almost the whole cost, growing with readers.

### What it buys
<!--meta polarity=pro-->

- **The origin ignores reader count.** About 500 requests/s at one million readers or ten.
- **No second copy to rebuild.** The Feed Service reads the store directly.

### What it gives up
<!--meta polarity=con-->

- **Pages lag the store.** A first page can be 35&nbsp;s old, an edited title 90&nbsp;s.
- **No rate limit stops a flood.** An invented cursor fails the signature check before the store read, but costs CPU. A replayed old cursor costs a read. Past 1,400 reads/s the store slows; with a zone down, the one Feed Service task fills first, at 1,000/s. Readers then get errors (dive 4).
- **One cloud region.** An outage brings waits, then errors (dive 4).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **The same pages for a region** — Fix the page size; key on region and cursor.
- **One row per canonical URL** — Polls, pushes and edits update one row.

### Bad
<!--meta polarity=bad-->

- **A 30-minute expiry on a hot feed** — With cache-aside, expiry causes a stampede (dive 2).
- **A client-chosen page size** — Each size is its own cache entry, so the hit ratio falls and the store takes the spike.

## Use cases
<!--meta block=usecases-->

- **A trickle of writes meets a flood of reads** — Cache each page at the edge.
- **A list that grows while people scroll** — Page by an id that only grows.
- **Many sources on their own schedules** — Poll by tier, take pushes, keep one row per item.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — builds a poller, store and cursor-paged feed; sees that reads dominate.
- **Senior** — replaces offset with an id cursor and caches identical regional pages at the edge. Explains the stampede; removes duplicates by canonical URL.
- **Staff+** — sizes the origin by distinct URLs, not readers, and catches the out-of-order commit gap. Rejects an unforced replica fleet and prices the edge bill.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Cache Stampede](../hazards/cache-stampede.md) — A rejected 30-minute cache expires a hot region's feed and every reader misses at once.

**Demonstrates**

- [Cache-Aside](../patterns/caching/cache-aside.md) — the rejected baseline caches each regional feed with a 30-minute expiry, misses falling to the article store, before moving to an edge cache
- [CDN](../patterns/distributed/routing/cdn.md) — pages and thumbnails are cached at the edge in front of the origin and object storage, so a feed page returns within 200 ms at p99
- [Object Storage](../patterns/distributed/routing/object-storage.md) — the system downloads its own resized thumbnail copy into S3-style object storage and keeps binary blobs out of the database
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — Feed Service instances hold no per-request state, so tasks can be added freely, while the edge carries a breaking-news spike
- [Replication](../patterns/distributed/coordination/replication.md) — the article store keeps a synchronous standby that takes over in 1 to 2 minutes, while a replica fleet for feed reads is rejected
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — Stateless Feed Service tasks sit behind a load balancer in two zones, so a zone loss does not stop the origin

<!-- relationships:end -->
