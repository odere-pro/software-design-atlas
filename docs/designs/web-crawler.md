---
title: Web Crawler
description: Fetch and extract text from 10 billion web pages in under five days — without losing progress or overloading any site
area: designs-foundational
owner: Oleksandr Derechei
tags: [scalability, throughput, error-handling]
status: stable
aliases: [spider, web spider]
solves: ["I need to download and extract text from billions of web pages within days, without overloading any one website", "one worker does the whole fetch-and-parse job, so when it dies mid-page I lose all of its progress", my fetchers keep hammering the same site and getting throttled or blocked, different links keep handing me the exact same page and I waste time re-processing duplicates, a page full of self-referential links keeps my fetchers looping forever on one site]
asks: [How do I follow links across the internet and save the text of every site I reach?, Design a system that a search engine team uses to discover and collect pages from the whole internet., "How can a program visit every website by itself, read the words and keep them?", "How should I design a URL frontier with per-domain rate limits, DNS caching and deduplication across many fetcher nodes?"]
---


# Web Crawler

A web crawler starts from seed URLs, downloads each page, keeps its text and follows its links outward. Here it gathers training text for a language model. Three forces pull against each other: finish fast, never lose a fetched page, and stay polite to every site.

## Understanding the problem
<!--meta block=description-->

A crawler fetches a page, extracts its text, finds the outbound links and repeats. One machine cannot cover the web in a sensible window, so the design pipelines fetching and parsing through queues. Three problems make it hard: never losing a fetched page, never overloading one site, and checking every link against everything already seen.

## Explained
<!--meta block=explain-->

A web crawler splits the work into two stages joined by [queues](../patterns/messaging/message-queue.md). Fetchers download pages and store them in blob storage in bundles of about 1,000. Parsers read a bundle back, keep the text and send the links they find to the frontier, the list of URLs still to visit. Choose separate stages over one process, because the fetch fails most, and a failure then repeats only one message. Each site gets at most one request a second through an atomic claim, and a [Bloom filter](../patterns/distributed/coordination/bloom-filter.md) remembers every URL already seen.

- **Skipped pages.** The Bloom filter wrongly marks a few new URLs as seen, so they are never fetched.
- **Name lookups.** Resolving millions of domains is slow, so each fetcher runs a resolver.

**Example.** A fetcher takes `https://a.example/x` and sets the claim for `a.example`. A second fetcher trying that domain loses and puts its message back. The winner fetches the page and adds it to a bundle.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. From a seed list, fetch the pages reachable within 15 link hops.
2. Extract the text of every fetched page and store it where a later job can read it. Keep the text until that job has read it and the raw HTML 7 days.

Out of scope: training the model, non-text media, JavaScript-rendered content, and login-gated pages.

### Non-functional
<!--meta requirement=nfr-->

- **Fault tolerance** — a crash of any one worker, or the failover of one cache node, loses no page already stored. A URL that fails 5 times is set aside without blocking others.
- **Politeness** — obey `robots.txt` Disallow and Crawl-delay, counting a delay above 30 seconds as 30. Start at most 1 request a second to each registrable domain (`blog.a.example` and `a.example` count as one) unless Crawl-delay says slower.
- **Efficiency** — the whole crawl completes in under 5 days.
- **Scalability** — handle 10B pages of about 30 KB HTML and 30 links each. Reach at least 95% of the pages reachable within 15 hops.

Out of scope: malicious sites, a cost limit, legal or privacy compliance, and the combined load on a host serving many domains.

## Right-sizing
<!--meta block=sizing-->

**Inputs.** 10B pages of 30 KB HTML, 30 links and 10 KB text. Assumed, to load-test: 100M hosts, 0.5 s a fetch, 2,500 fetches a second per 16-vCPU machine, 10 ms of parse CPU a page.

**Rate.** 5 days is 432,000 s: 10B pages need 23,148 a second. A daily `robots.txt` refresh for 100M hosts adds 500M fetches, 1,157 a second. The needed rate is 24,300 successful fetches a second, with no peak factor.

**Fetchers.** 24,300 × 0.5 s keeps 12,150 connections open. At 2,500 a second each, that rate needs 10 machines; a spare makes 11. All 11 do 27,500 a second and fetch the 10.5B in 4.4 days. Ten take 4.9 days. In 5 days 11 can do 11.9B, so 1.4B (13%) are left for dead links, one fetch each, and repeats, up to four a URL. Assume both fit; a sample crawl checks it. HTML is 24,300 × 30 KB = 5.8 Gbps, so bandwidth does not bind. A lookup for every fetch is 2,500 a second a fetcher.

**Politeness.** At 1 a second a domain yields at most 432,000 pages in 5 days, so 24,300 domains must be in flight. A site above the cap is not crawled in full. Assume this loses under 2% of pages. Each of the two Bloom filters loses up to 1%, so with the cap 4% is lost. One point is left above the 95% target. Assume 0.5 for links cut too early (dive 3) and 0.5 for failed parses and dead letters (dive 1). A sample crawl checks these.

**Seen-set.** 23,148 pages a second × 30 links = 694,440 URL checks a second. A Bloom filter at 1% false positives needs 9.585 bits a URL. Size for 12B URLs: 10B pages, 1.4B spare fetches and 0.6B (assumed) never fetched, such as disallowed ones. That is 12B × 9.585 / 8 = 14.4 gigabytes (GB), and as much for content hashes. One filter object is capped at 128 megabytes (MB). Each of the two filters is 120 objects of 100M items, about 120 MB each. A shard holds 16 objects, 1.9 GB. Cache load is 694,440 URL checks, 23,148 content checks, 24,300 claims and up to 24,300 lost claims: 766,188 operations a second. With 11 fetchers it is 867,000. Fifteen shards take 57,800 each; a node sustains 72,000 in a plain benchmark (source record cache-node-ops).

**Frontier.** Each new URL is sent once: up to 12B messages held up to 5 days, so 14 days' retention. With 11 fetchers, 11,000 messages wait in unflushed bundles and 13,750 are being fetched. Up to 55,000 are deferred (an assumed 27,500 lost claims a second for 2 s). That is 79,750 in flight; the limit is 120,000.

**Storage.** HTML is 300 terabytes (TB), kept 7 days; text is 100 TB. An object per page means 20B S3 requests; 1,000-page bundles mean 20M.

**Parsers.** With 11 fetchers, 26,190 pages a second × 10 ms = 262 vCPU: 17 machines of 16 vCPU. **Domain table.** 100M rows × 2 KB = 200 GB.

## Core entities
<!--meta block=entities-->

- **Frontier message** (queue) — `{url, depth, attempts}`, one per URL still to fetch.
- **HTML bundle** (blob storage, `html/{id}`) — about 1,000 records `{url, depth, html}`.
- **Text bundle** (blob storage, `text/{id}`, the output) — records `{url, depth, text}`; the text is null if parsing failed. It has the id of its HTML bundle, so a replay overwrites it.
- **Domain row** (table, key `host`, one per robots.txt) — `{robots_rules, crawl_delay_ms, robots_fetched_at}`.
- **Claim** (cache, `claim:{domain}`) — exists while the domain's delay runs; it gates each fetch.
- **Seen-sets** (cache, `{t}:seen:{0..119}`, `{t}:content:{0..119}`) — Bloom filters of normalised URLs and content hashes, created with capacity 100M and error 1%. A key goes to object SHA-256 mod 120. Tag `t` is one of 15 names placed one per shard; object i takes tag i mod 15.

## The interface
<!--meta block=interface-->

```python summary="Pseudocode — the boundary and the two loops"
input:  seeds  # a script sends each seed
output: text/{id} bundles in blob storage

def fetch(m):  # visibility 120 s
    d = registrable_domain(m.url)
    rules = domain_row(host(m.url))
    if rules and fresh(rules) and disallowed(m.url, rules): return frontier.delete(m)
    ms = min(max(rules.crawl_delay_ms or 0, 1000), 30000) if rules else 1000
    if not cache.set(f"claim:{d}", 1, nx=True, px=ms) or primary_age(d) < 30:  # dive 1
        return frontier.defer(m)  # 2 s + jitter
    try:
        if not rules or stale(rules):
            new = get_robots(host(m.url))  # 4xx but 429 = allow all
            if (new.crawl_delay_ms or 0) > ms: cache.set(f"claim:{d}", 1, px=30000)
            domain_table.put(new)
            return frontier.defer(m)
        html = http_get(m.url, max_bytes=5_000_000, timeout=10)
    except Final4xx: return frontier.delete(m)
    except FetchError as e:
        if e.status in (429, 503): cache.set(f"claim:{d}", 1, px=30000)
        return retry_or_dead_letter(m)
    bundle.append(m, html)
    if bundle.full():  # 1,000 pages or 10 s
        key = blob.put(bundle)
        extraction_queue.send(key)
        frontier.delete_all(bundle.messages)

def retry_or_dead_letter(m):
    if m.attempts + 1 >= 5: dlq.send(m)
    else: frontier.send({**m, "attempts": m.attempts + 1}, delay=30 * 2 ** m.attempts)
    frontier.delete(m)

def extract(key, receive_count):
    for page in blob.get(key):
        try: text, links = parse(page.html)
        except: text, links = None, []
        out.append((page.url, page.depth, text))
        seen = cache.bf_add("content", hash(page.html)) == "seen"
        if seen and receive_count == 1: continue
        pending += [(l, page.depth + 1) for l in normalise(links) if page.depth < 15]
    blob.put(text_key(key), out)
    unseen = cache.bf_madd("seen", pending)
    frontier.send_all(pending if receive_count > 1 else unseen)
```

## How the system is built
<!--meta block=architecture-->

**URL Fetchers** pull URLs from the **Frontier queue** and read robots rules from the **Domain table**. They take a claim in the **Politeness and seen-set store**, download the page and write bundles to **Blob storage**. A bundle's key goes to the **Extraction queue**, a [claim check](../patterns/messaging/claim-check.md). **Parser Workers** write text, check links and content against the store, and send unseen links to the frontier. What fails 5 times goes to the **Dead-letter queue**.

**Why each exists.** The Extraction queue replaces a direct call, which loses a bundle when no parser is up. The Domain table replaces fetcher memory, which a restart loses.

```mermaid caption="Work moves through queues, pages as bundles in blob storage, claims and seen-sets in one cache cluster."
flowchart TB
    Frontier[("Frontier queue")] -->|"next URL"| Fetcher["URL Fetchers"]
    Fetcher -->|"GET page"| Web["External sites"]:::ext
    Fetcher -->|"robots rules"| Domain[("Domain table")]
    Fetcher -->|"claim domain"| Store[("Politeness and seen-set store")]
    Fetcher -->|"HTML bundle"| Blob[("Blob storage")]
    Fetcher -->|"bundle key"| Extract[("Extraction queue")]
    Fetcher -->|"retry or deferral"| Frontier
    Fetcher -->|"5th failure"| DLQ[("Dead-letter queue")]
    Extract -->|"bundle key"| Parser["Parser Workers"]
    Extract -->|"5th receive"| DLQ
    Parser -->|"read HTML, write text"| Blob
    Parser -->|"seen checks"| Store
    Parser -->|"unseen links"| Frontier
    classDef ext stroke-dasharray:4 4;
```

- **FR-1** — Frontier queue, Fetchers, link seen-set (dives 3, 4).
- **FR-2** — Parser Workers, text bundles (entities).
- **NFR-1** — delete after send, retries, Dead-letter queue (dive 1).
- **NFR-2** — Domain table, claim (dive 2).
- **NFR-3** — fetcher and parser pools, bundles, local resolvers (dive 3).
- **NFR-4** — Bloom filters on 15 shards (dive 4).

## Deep dives
<!--meta block=deepdives-->

### 1 · Losing no page, retrying what fails → NFR: fault tolerance

**Decision:** two stages joined by queues. A frontier message is deleted only after its bundle is stored and the key is sent.

If a fetcher crashes before the send, another gets the messages. A crash between send and delete leaves a duplicate bundle, which the parser tolerates (dive 4). Each parse is isolated, and a load test sets its time limit and the bundle's visibility. If one fails, crashes or hangs, the page's text is stored as null, its links are lost, and the bundle goes on.

A fetch fails on a name lookup, connection or encryption error, timeout, 429 or 5xx. The URL becomes a new message with `attempts + 1`, delayed 30 to 240 seconds, and the original is deleted ([retry with backoff](../patterns/distributed/resilience/retry-backoff.md)). Any other 4xx, such as 404 or 410, is final: the URL is dropped. The fifth failure goes to the [dead-letter queue](../patterns/messaging/dead-letter-channel.md). **Rejected:** letting the frontier move a message to the dead-letter queue after 5 pickups. Each deferral after a lost claim is a pickup, so URLs of busy domains reach 5.

Each cache shard has a replica. A failover loses a few seconds of writes, so a few links repeat and a claim can be missing. After each claim, a fetcher reads the shard's primary address from its client library. It defers the message if it has seen that address for under 30 s, the longest delay.

### 2 · Holding each site to its rate → NFR: politeness

**Decision:** each fetch first wins an atomic claim on its domain. This [distributed lock](../patterns/distributed/coordination/distributed-lock.md) is a `SET NX PX`: it succeeds for one fetcher, and the key expires after the crawl delay.

A loser defers its message 2 seconds plus jitter, so waiters do not return together ([thundering herd](../hazards/thundering-herd.md)). A 429 or 503 sets the claim to 30 s, the longest delay, so the whole domain waits. A longer `Retry-After` is not honoured.

If in-flight messages pass 100,000, send a delayed copy, attempts unchanged, then delete the original. A delayed message is not in flight.

`robots.txt` is fetched once per host. The fetch takes the domain's claim, so the URL waits for the next one. If the new Crawl-delay is longer than the claim, the claim is first set to 30 s. A redirect of `robots.txt` waits for a new claim on its target's domain. A 4xx other than 429 means allow all; a failed fetch retries the URL. Rules are fetched again after 24 hours.

**Rejected:**

- **Sliding-window counter**: needed only above 1 request a second.
- **Frontier partitioned by domain hash**: the claim is local, but a dead fetcher stalls its shard and one large domain keeps one fetcher busy.
- **First-in-first-out queue with the domain as message group**: a blocked group hides others, because the queue scans only the first 120,000 messages.

### 3 · Finishing in five days → NFR: efficiency

**Decision:** size both pools and bundles as sizing does. Parsers autoscale on queue depth. A spare fetcher covers a lost one until Auto Scaling replaces it.

The main bottleneck is name lookups. A domain's pages arrive hours apart, after its stored address has expired, so each fetcher runs its own recursive resolver. The cloud's shared resolver limits packets per network interface, below a fetcher's lookups (sizing).

Traps (loops, link farms) are cut by rules. URLs are normalised before the seen check: lowercase host, no fragment, sorted query. The fetcher stores a redirect as a page that holds only a link to the target. The target passes the seen check, robots rules and claim, and counts as a hop. The queue is unordered, so a page first found by a longer path keeps that depth. Some links within 15 hops are then cut (sizing).

### 4 · Reaching 10 billion pages without repeats → NFR: scalability

**Decision:** two [Bloom filters](../patterns/distributed/coordination/bloom-filter.md), for URLs and for content hashes, on a sharded in-memory cluster. False positives skip about 1% of new URLs, and the links of about 1% of new pages (sizing).

**Rejected:** an exact store. One relational primary tops out near 100,000 row writes a second (source record pg-write-rows), a seventh of the check rate. A key-value table needs 300B conditional writes, about $187,500.

A page whose content hash was seen keeps its text, but its links are dropped. The later job must drop copies. A redelivered bundle (receive count above 1) records its hashes and URLs but sends all its links, so a crash loses no links.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Frontier queue** — SQS standard, or Apache Pulsar, which has delayed delivery.
- **URL Fetchers** — 11 EC2 c8g.4xlarge in an Auto Scaling group on public subnets, or Kubernetes nodes.
- **Extraction queue** — SQS standard, or RabbitMQ.
- **Parser Workers** — 17 EC2 c8g.4xlarge in an Auto Scaling group, or Kubernetes jobs.
- **Blob storage** — S3, or Ceph Object Gateway.
- **Domain table** — DynamoDB on-demand, or PostgreSQL.
- **Politeness and seen-set store** — ElastiCache for Valkey 8.1 or later, 15 shards of cache.m7g.large with replicas, or Redis with RedisBloom.
- **Resolver** — Unbound on each fetcher, recursing without forwarding, or any recursive resolver.
- **Dead-letter queue** — SQS standard, or RabbitMQ.

### Cost
<!--meta polarity=cost-->

- **About $12,800 for the 5-day crawl** — plus a month of storage; AWS list prices as of 2026-11. The other 2B URLs (sizing) add at most $1,000.
- **Storage, 31%** — text 100 TB, $2,300 a month; HTML for 7 days, $1,600.
- **Queues and compute** — SQS about 5B requests, $2,000; fetchers and parsers $2,000; cache $450.
- **Rest** — Domain table $2,000 (21B pickup reads, 500M robots writes); blob requests $100. Outbound traffic is $2,300: 26 TB at 2.5 KB a fetch (assumed). Public subnets avoid a network address translation (NAT) gateway, $13,500.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — 2 engineers, 4 weeks to step 1.
- **Run** — 1 engineer on call for the crawl.
- **Watch** — successful fetches under 24,300 a second for 15 minutes; in-flight frontier messages over 100,000; a cache shard over 63,000 operations a second.
- **Pages someone** — in flight over 100,000: defer with delayed copies (dive 2); fetch rate low: check resolver errors.

## How it grows
<!--meta block=growth-->

- **Step 1 · Fetch, parse, store** — both pools, bundles in blob storage and the URL seen-set on 15 shards. The fetch and check rates force it. Run it only on your own test sites: nothing holds NFR-2 yet.
- **Step 2 · Politeness** — the first outside site needs NFR-2. Add the Domain table, robots rules, and the claim on the existing store.
- **Step 3 · Failure handling** — if 0.1% of fetches fail (assumed), that is 24 a second. Add attempts, backoff, status rules and the dead-letter queue.
- **Step 4 · Content dedup** — a 100,000-page sample shows over 5% exact duplicates. Add the content filters, 14.4 GB. This is the board in architecture.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **A failure costs one message or bundle.**
- **No site sees more than its rate.** One claim per domain holds all fetchers.

### What it gives up
<!--meta polarity=con-->

- **The numbers are assumed.** Fetch rate, failures, parse time, host count and lost claims need a load test (sizing).
- **Some pages are skipped.** Failed parses and dead letters (dive 1), Bloom false positives (dive 4), long first paths (dive 3) and the per-domain cap (sizing) each lose some.
- **Rules can be stale.** A page forbidden today may still be fetched (dive 2).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Claim check between fetch and parse** — A message names a stored bundle, so a crashed parser re-reads it.
- **Atomic claim with jitter** — The claim expires after the crawl delay; losers defer with jitter.

### Bad
<!--meta polarity=bad-->

- **One process that fetches, parses and enqueues** — A failed fetch loses the whole unit. Split the stages.
- **A content hash as the only trap defence** — A trap that changes its page each visit never matches a hash. Normalise URLs and cap depth.

## Use cases
<!--meta block=usecases-->

- **Harvesting text for model training** — Split fetch and parse behind queues.
- **Fetching across many domains** — Give each site a claim.
- **A flaky step ahead of a costly one** — Put a durable [message queue](../patterns/messaging/message-queue.md) between them.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — lays out the data flow and covers `robots.txt` basics.
- **Senior** — splits the monolith into queued stages, explains the per-domain race and its claim, and shows the crawl fits the window.
- **Staff+** — prices the seen-set and picks a Bloom filter with its error cost, bounds in-flight deferrals, anticipates name lookups and traps.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Thundering Herd](../hazards/thundering-herd.md) — When a per-domain rate-limit window resets, every waiting fetcher can retry in lockstep, so per-fetcher jitter spreads the retries.

**Demonstrates**

- [Pipe-and-Filter](../patterns/architecture/pipe-filter.md) — splits the fragile single-process crawler into independently retryable fetch and parse stages
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — pools of interchangeable fetchers and parser workers pull from shared queues, adding machines to add throughput
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — failed fetches back off as a new frontier message with attempts + 1 and a delay of 30 to 240 seconds
- [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) — the fifth failed fetch moves a URL to a dead-letter queue (DLQ), and a bundle goes there after 5 receives
- [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) — Redis SET NX with a crawl-delay time to live (TTL) gives one fetcher an atomic per-domain claim, closing the per-domain race
- [Bloom Filter](../patterns/distributed/coordination/bloom-filter.md) — a probabilistic set of URLs and content hashes skips known URLs and the links of copied pages
- [Object Storage](../patterns/distributed/routing/object-storage.md) — raw HyperText Markup Language (HTML) and extracted text live in S3 for durability and low cost at hundreds of terabytes
- [Message Queue](../patterns/messaging/message-queue.md) — the frontier and the extraction hand-off are durable managed queues, so a worker that dies mid-URL repeats messages, not its stage's work
- [Claim Check](../patterns/messaging/claim-check.md) — the queue message carries only a bundle key while the multi-megabyte HyperText Markup Language (HTML) sits in blob storage
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — an atomic claim on the domain, held for the crawl delay, caps requests to about one per second per domain across all fetchers

<!-- relationships:end -->
