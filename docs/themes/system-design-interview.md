---
title: System Design Interview
description: "From a vague prompt to a design that holds up — the framework, and the patterns behind each deep dive"
area: themes-starting
owner: Oleksandr Derechei
tags: [scalability, availability, latency]
status: stable
aliases: [SDI, design interview, designing a system, system design round, HLD interview, system design framework]
asks: ["How do I split 45 minutes between requirements, entities, API, a high-level diagram and deep dives?", Is there a step-by-step method for answering open-ended architecture questions when applying for a senior engineering job?, I have a job test where I must draw how a big app works; where do I start?, "In a whiteboard architecture round, when should I stop sketching breadth and go deep on scaling, contention and failure modes?"]
---

# System Design Interview

A system design interview asks you to architect something like Ticketmaster or Uber in boxes and arrows, not code. This page gives you a framework for turning a vague prompt into a working design. It then maps the patterns for scale, speed and failure.

## The question
<!--meta block=description-->

A system design interview gives you a one-line prompt, such as design Ticketmaster or a rate limiter. You have about 45 to 60 minutes to draw a design in boxes and arrows. A five-step framework (requirements, entities, API, high-level design, deep dives) balances breadth and depth against the clock. The deep dives are the late, detailed follow-ups on speed, scale and failure, and this theme maps the patterns you reach for there.

## Explained
<!--meta block=explain-->

Work through a fixed order in which each step builds on the last. Agree the functional requirements (what it does) and the non-functional ones (how fast, how large, how consistent). List the core entities, define the API, draw the high-level design, then go deep. The high-level design satisfies the functional requirements and the deep dives satisfy the non-functional ones. Keep the first sketch simple, with only what a user needs to book a ticket, and only then make it fast, correct and large. On slow reads, check the query's index first, then reach for a [cache](../patterns/caching/cache-aside.md) or [content delivery network (CDN)](../patterns/distributed/routing/cdn.md). On spikes, use a [message queue](../patterns/messaging/message-queue.md) for work that can wait, or a [rate limiter](../patterns/distributed/resilience/rate-limiter.md). When one database cannot hold the data or take the writes, use [sharding](../patterns/distributed/routing/sharding.md) (splitting data across databases by key). Say what each costs.

- **Too much breadth.** Limit the high-level design to 10 to 15 minutes, or too little time is left to show depth.
- **Early dives go wrong.** Going deep before requirements are agreed means going deep on the wrong thing.
- **Patterns without prices.** Naming a pattern earns little. Say what it costs and why you accept it.

**Example.** Ticketmaster in 45 minutes: requirements 5, entities 2, API 5, high-level design 13, leaving 20 for deep dives, introductions and questions. The sketch is client, API, booking service, database. Then the deep dives. Two users must not buy one seat, so a short transaction marks a free seat held for 10 minutes. A payment that lands after that is refunded. A sale draws 500,000 users for 50,000 seats, so a waiting room admits users in turn, at the rate booking can take. Reads of the seat map are cached. Each choice has a cost. A held seat looks sold for up to 10 minutes. Most of the 500,000 wait. A cached map can show a held seat as free.

## The trade-space
<!--meta block=tradespace-->

The order below follows the Hello Interview delivery framework; Alex Xu's System Design Interview (2020) uses four steps: scope, high-level design, deep dive, wrap-up. **Requirements** — the functional features and the non-functional qualities, agreed with the interviewer up front. **Core entities** — the nouns the system persists and the API exchanges (a user, an event, a ticket), which usually map straight onto your tables. **API / interface** — the endpoints that meet the functional requirements, most often representational state transfer (REST), sometimes GraphQL or gRPC. An optional **data flow** step suits data-heavy infrastructure problems. Then **high-level design**, and finally the **deep dives**.

The last two steps trade against each other. The high-level design gives up speed and scale to stay simple. The deep dives give up that simplicity to meet the numbers you agreed: low latency, strong consistency where money moves, and scale. Most patterns below belong in a deep dive, not in the first sketch. Each tour step names what its pattern costs.

Rubrics differ by company; Hello Interview finds four common themes. **Problem navigation**: recognise and prioritise the core challenge — for Ticketmaster that is the booking flow, not authentication. **Solution design**: a high-level design that weighs trade-offs instead of reciting one true answer. **Technical excellence**: know current technologies and good practice, and show how you would apply them. **Communication and collaboration**: explain your thinking clearly and work with the interviewer. Every level must finish a complete design; a senior candidate finishes the basics sooner and shows depth in a few places.

**How to build the fluency:** work backwards from a handful of canonical problems rather than memorising answers. Hello Interview's 2025 order is [Bitly](../designs/bitly.md), [Dropbox](../designs/dropbox.md), [Ticketmaster](../designs/ticketmaster.md), [News Feed](../designs/fb-news-feed.md), [WhatsApp](../designs/whatsapp.md), [LeetCode](../designs/leetcode.md), [Uber](../designs/uber.md), [Web Crawler](../designs/web-crawler.md), [Ad Click Aggregator](../designs/ad-click-aggregator.md), and [Post Search](../designs/fb-post-search.md). Each uses some of the patterns in the tour below. They recur across problems, so deep dives start to look familiar.

```mermaid caption="In what order do you work, and which requirements does each design step satisfy?"
flowchart LR
    R["Requirements"] -->|"the nouns it names"| E["Core Entities"]
    E -->|"endpoints exchanging them"| A["API / Interface"]
    A -->|"draw the boxes"| H["High-Level Design"]
    A -->|"data-heavy problems only"| D["Data Flow (optional)"]
    D -->|"then the boxes"| H
    H -->|"then go deep"| DD["Deep Dives"]
    H -. "satisfies functional reqs" .-> R
    DD -. "satisfies non-functional reqs" .-> R
```

## Patterns the deep dives reach for
<!--meta block=tour-->

```mermaid caption="Which boxes does a design often have after its deep dives?"
flowchart TB
    Client["Client"]:::ext -->|"HTTP request"| LB["Load Balancer"]
    LB -->|"route to instance"| Server["Server"]
    Server -->|"read / write rows"| DB[("Database")]
    Server -->|"cache hot reads"| Cache[("Cache")]
    Server -->|"enqueue async work"| Queue["Message Queue"]
    Server -->|"store large blobs"| Blob["Object Storage"]
    Blob -->|"origin fetch"| CDN["CDN"]
    CDN -->|"serve media"| Client
    classDef ext stroke-dasharray:4 4;
```

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Stateless Service](../patterns/distributed/routing/stateless-service.md) {#tour-stateless-service}

Per-client state lives in a shared store, so any instance can serve any request. That makes adding, removing and replacing servers cheap. The cost is a store call on each request that needs the state, and the store must scale too.

**Runs as:** Spring Session, AWS Lambda, Kubernetes.

### [Load Balancer](../patterns/distributed/routing/load-balancer.md) {#tour-load-balancer}

A load balancer spreads requests across identical instances and stops sending to one that fails its health checks. The balancer adds a network hop, and without a redundant copy it is a single point of failure.

**Runs as:** HAProxy, Application Load Balancer, NGINX, Azure Application Gateway, AWS Elastic Load Balancing.

### [Sharding](../patterns/distributed/routing/sharding.md) {#tour-sharding}

When one database can no longer hold the data or keep up with writes, split it across instances by a partition key. Queries that do not carry the key must ask every shard. Defend your choice of key: a poor one overloads one shard.

**Runs as:** Vitess, Spanner, MongoDB, Citus, Elasticsearch.

### [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) {#tour-consistent-hashing}

One answer to "how do you decide which shard a key lives on?" A hash ring moves only a fraction of the keys when you add or remove a node. Hash modulo N moves most of them. One very popular key still sits on one node.

**Runs as:** Apache Cassandra, Akamai, Ketama, Envoy.

### [Cache-Aside](../patterns/caching/cache-aside.md) {#tour-cache-aside}

A common move when reads are still too slow with the right index. The app fills the cache on a miss, so repeated reads come from memory. The cost is stale data: say how an entry is invalidated and when it expires.

**Runs as:** Memcached, Amazon ElastiCache, Redis and Valkey, Memorystore, Facebook memcache.

### [CDN](../patterns/distributed/routing/cdn.md) {#tour-cdn}

A cache at edge locations serves copies of static and media content from near the user. A changed file can stay stale at the edge until it expires or you purge it.

**Runs as:** Akamai, Amazon CloudFront, Cloudflare, Azure Front Door, Fastly.

### [Object Storage](../patterns/distributed/routing/object-storage.md) {#tour-object-storage}

Images, video and other large blobs belong in object storage, because they add size and load to a database. Keep a reference in the row and let the CDN serve the object from the edge. The row and the object are written separately, so plan a cleanup for one without the other.

**Runs as:** Amazon Simple Storage Service (S3), Amazon S3, Google Cloud Storage, Azure Blob Storage, Ceph Object Gateway.

### [Replication](../patterns/distributed/coordination/replication.md) {#tour-replication}

Copies on more than one node let reads fan out and let the system survive losing one. A read from a copy can be stale. Waiting for a copy to confirm slows each write, and not waiting can lose the newest writes in a failover.

**Runs as:** PostgreSQL streaming replication, S3, MongoDB replica sets, Ceph, Apache Kafka.

### [Message Queue](../patterns/messaging/message-queue.md) {#tour-message-queue}

The answer to "what if this step is slow, or spikes?" when the caller does not need the result at once. A queue absorbs bursts, as long as the consumers catch up afterwards. The price is added latency and possible duplicate delivery.

**Runs as:** RabbitMQ, Amazon SQS, Azure Service Bus, Apache Artemis, Azure Queue Storage.

### [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) {#tour-rate-limiter}

A cap per client keeps one abuser from taking all the capacity. A [retry storm](../hazards/retry-storm.md) usually comes from many clients, so stopping one also needs a cap on the total and clients that back off. Either cap can reject legitimate bursts.

**Runs as:** NGINX, AWS WAF, Envoy, API Gateway, Stripe API.

### [Idempotency](../patterns/messaging/idempotency.md) {#tour-idempotency}

Once you add retries or an at-least-once queue, the same request can arrive twice. Store a key with each booking's payment so that a repeat does not charge the customer twice. The cost is a key store to run, and a repeat after the key expires is not caught.

**Runs as:** Stripe API, Powertools for AWS Lambda, Kafka idempotent producer.

<!-- tour:end -->

## When the interviewer pushes on…
<!--meta block=decide-->

| If they push on… | Non-functional concern | Reach for |
| --- | --- | --- |
| Reads are too slow | Latency | An index first, then [CDN](../patterns/distributed/routing/cdn.md) for static or media, [Cache-Aside](../patterns/caching/cache-aside.md) for hot rows, read [replicas](../patterns/distributed/coordination/replication.md) when reads dominate |
| One database can't hold the data or keep up with writes | Storage and write scale | [Sharding](../patterns/distributed/routing/sharding.md) to split by key, [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) to place keys; read load alone takes a cache or replicas first |
| Any instance must serve any user | Horizontal scale | [Stateless Service](../patterns/distributed/routing/stateless-service.md), [Load Balancer](../patterns/distributed/routing/load-balancer.md) |
| Traffic spikes swamp the system | Spike handling | [Message Queue](../patterns/messaging/message-queue.md) and [Load Levelling](../patterns/distributed/resilience/load-leveling.md) for work that can wait, [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) to refuse the excess, a waiting room to admit users in turn, [Autoscaling](../patterns/distributed/routing/autoscaling.md) (for ramps, not instant bursts) |
| A dependency keeps failing or hanging | Fault isolation | [Timeout](../patterns/distributed/resilience/timeout-deadline.md) when it hangs, [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) when it keeps failing, [Retry & Backoff](../patterns/distributed/resilience/retry-backoff.md) for brief faults only, [Bulkhead](../patterns/distributed/resilience/bulkhead.md) to contain the damage |
| A retried booking must not double-charge | Effect applied once, despite retries | [Idempotency](../patterns/messaging/idempotency.md) for the call, [Inbox](../patterns/distributed/coordination/inbox.md) to drop repeated messages, [Outbox](../patterns/distributed/coordination/outbox.md) so no event is lost |
| A booking spans payment and seat services and must undo partial work | Multi-service consistency | [Saga](../patterns/distributed/coordination/saga.md), with idempotent steps |
| Large media bloats the database | Database size and load | [Object Storage](../patterns/distributed/routing/object-storage.md), [CDN](../patterns/distributed/routing/cdn.md) |
| Data must survive losing a node | Durability / redundancy | [Replication](../patterns/distributed/coordination/replication.md) for a lost node (wait for a replica's acknowledgment, or a failover can lose the newest writes), [Write-Ahead Log](../patterns/distributed/coordination/write-ahead-log.md) for a crash and restart |
| Two users can claim one seat | Contention | [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md), [Pessimistic Locking](../patterns/distributed/coordination/pessimistic-locking.md), in one short transaction; for a hold of minutes, store its end time in the seat's row |

## Where each deep dive goes deeper
<!--meta block=siblings-->

- [Scalability](./scalability.md) — Vertical versus horizontal scaling, sharding, and consistent hashing in full — the growth deep dive.
- [Performance](./performance.md) — Load balancing, caching, and the latency budget behind every "make it faster" follow-up.
- [Resilience](./resilience.md) — Circuit breakers, bulkheads, and retries for the "what happens when it fails?" deep dive.
- [Spike Handling](./spike-handling.md) — Absorb, shed, or scale when traffic suddenly surges — the burst deep dive.
- [CAP Theorem](./cap-theorem.md) — The consistency-versus-availability choice you commit to in the non-functional requirements.
- [Consistency & Replication](./consistency-and-replication.md) — Keeping copies in agreement — replicas, quorums, and logs behind the durability answers.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Build for the Needs of the Business](../principles/build-for-business.md) — Requirements step: the business owns the numbers

**Has variant**

- [ML System Design](./ml-system-design.md) — ML counterpart that adds data, model and evaluation phases

<!-- relationships:end -->
