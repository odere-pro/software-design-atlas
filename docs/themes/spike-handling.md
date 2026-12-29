---
title: Handling Spikes
description: "Absorb, shed, or scale when traffic suddenly surges"
area: themes-scale
owner: Oleksandr Derechei
tags: [scalability, backpressure, availability]
status: stable
aliases: [traffic spikes, burst handling, traffic surge, flash crowd, load spike, overload handling]
asks: [How do I prepare my service for a product launch that will bring five times the normal number of visitors?, "What are the options when far more requests arrive than planned: buffer them, refuse some or add servers?", What should I do when way too many people visit my site all at once?, "Autoscaling takes 90 s but the surge lasts 60 s; how do we combine queueing, load shedding and pre-warmed capacity?"]
---

# Handling Spikes

Traffic rarely arrives at a steady pace: a flash sale, a viral post, or a retry storm can multiply the request rate in seconds. Decide before the spike what to absorb, what to refuse, and when to add capacity.

## The question
<!--meta block=description-->

A system is sized for an expected load, and one day gets far more. The cause can be a marketing push, every client firing a cron job at once, or a retry storm. What happens in the seconds before anyone can add capacity by hand? Three answers exist. Absorb the burst in a buffer, which costs delay. Shed the excess, which loses requests. Scale, which takes time and money. The weakest link saturates first, so contain the damage there.

## Explained
<!--meta block=explain-->

When traffic passes what your system was sized for, you have three answers, and each costs something different. Absorb the burst by queuing the work and draining it at a rate you can sustain, which costs delay. Shed it by refusing the excess so that what gets through succeeds, which costs the refused requests. Scale by adding capacity until it covers the surge, which costs time to start and money while the extra copies run. Use them together. Queue the excess that can wait and refuse the excess that cannot. Scale in the background so the queue drains sooner. Cap the queue's length at the full service rate times the longest wait users accept. When it is full, slow the producers or refuse new work. Without containment, calls to one saturated dependency hold the threads that other calls need, and the overload spreads. Give each dependency its own share of threads, and stop calling one that keeps failing or timing out. Choose shedding over a bigger queue when users would give up before the delay ends.

**Example.** A service handles 1,000 requests a second and normally gets 600. A launch sends 3,000 a second for 60 s. Absorbing queues 2,000 a second for 60 s, a 120,000 request backlog. With 400 a second spare afterward, it takes 300 s to drain. The last spike request waits longest, 120 s: 120,000 are ahead of it, served at 1,000 a second. Shedding refuses those 120,000, but everyone else is served at once. Scaling on load cannot catch this spike: new copies take 90 s to start and the spike lasts 60 s. The copies still shorten the 300 s drain once they are up. Enough copies started before the launch leave no backlog, if the database keeps up.

## The trade-space
<!--meta block=tradespace-->

Absorb, shed, and scale work on different timescales and combine. Scaling is slow, and raises the ceiling only until a shared dependency is full. Absorbing is instant but finite. Shedding is instant and needs no queue, but refuses some requests to save the rest. Refusing also costs some work, so do it before any expensive step. For work that cannot wait, set the rate above which you shed from load-tested capacity. Set the queue's cap from the longest wait users accept. Shed the least important requests first, not at random. Retries from refused callers can turn shedding into a bigger spike, so pace and cap them with [Retry Backoff](../patterns/distributed/resilience/retry-backoff.md).

A spike of repeated reads can be cut before any of the three acts. A [CDN](../patterns/distributed/routing/cdn.md) or [Cache-Aside](../patterns/caching/cache-aside.md) answers repeats from a copy, which can be out of date. [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) merges identical requests that miss the cache together.

Containment of overload (bulkheads, circuit breakers) sits alongside the three answers. It keeps one overwhelmed part from taking down healthy ones. The [Distributed Rate Limiter](../designs/distributed-rate-limiter.md) case study enforces per-client quotas in its API gateways. Such quotas stop one heavy client, not a crowd of light ones.

```mermaid caption="Where does each answer act on one spike? Shedding acts at once at the edge, the queue holds what is admitted, scaling adds workers later, and containment guards each dependency."
flowchart LR
    IN["Spike arrives"] --> GATE{"Can the work wait?"}
    GATE -->|"no, and over the fixed rate or live load saturated: fast 429 or 503"| RJ["Refused; retries paced by backoff"]
    GATE -->|"yes"| Q["Queue absorbs the burst"]
    GATE -->|"no, and under the rate"| W
    Q -->|"queue full"| RJ
    Q -->|"queue filling"| BP["Backpressure slows producers"]
    Q --> W["Workers drain at a steady rate"]
    AS["Autoscaling adds workers, if they start before the spike ends or the backlog drains"] -.-> W
    W --> DEP["Each dependency behind a bulkhead and circuit breaker"]
```

## Patterns that implement the choice
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) {#tour-load-leveling}

Absorb the burst in a queue. A producer can write as fast as the spike demands while a consumer drains it at the rate it can sustain. Use it when the caller can wait and the average rate stays below capacity. The cost is latency and a backlog, and a full queue must slow producers or refuse work.

**Runs as:** Amazon Simple Queue Service (SQS), Amazon SQS, Apache Kafka, Azure Service Bus, Celery.

### [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) {#tour-rate-limiter}

Requests past a safe rate are refused at once, which keeps capacity for those already admitted. A limit per client stops one heavy client. A crowd of new clients can each stay under it, so also cap the total or shed on live load.

**Runs as:** NGINX, AWS WAF, Envoy, API Gateway, Stripe API.

### [Token Bucket](../patterns/distributed/resilience/token-bucket.md) {#tour-token-bucket}

Capacity sets how big a burst you tolerate and the refill rate sets the long-run average. A quiet caller can spend a whole bucketful at once, then is paced to the refill rate. The burst reaches the service behind, so size the bucket to what it can take.

**Runs as:** Envoy, AWS WAF, Go golang.org/x/time/rate, API Gateway, Guava RateLimiter.

### [Leaky Bucket](../patterns/distributed/resilience/leaky-bucket.md) {#tour-leaky-bucket}

Requests join a queue of fixed size and leave at a fixed rate, so a burst becomes waiting. The target sees no spike if every copy of your service shares one bucket. When the queue is full the rest are refused. You pay in delay for the requests that wait.

**Runs as:** NGINX limit\_req, AWS WAF, Shopify GraphQL Admin API, API Gateway, uber-go/ratelimit.

### [Autoscaling](../patterns/distributed/routing/autoscaling.md) {#tour-autoscaling}

Add capacity as the surge builds. A load signal, such as processor use, queue depth or request rate, starts new instances. Throughput grows until a shared dependency, such as the database, is full. Absorb or shed while instances start. If starting takes longer than the spike and its drain, scaling on load cannot help, so add capacity before a surge you can predict.

**Runs as:** Amazon EC2 Auto Scaling, Kubernetes Horizontal Pod Autoscaler, Virtual Machine Scale Sets, Kubernetes Event-driven Autoscaling (KEDA), Karpenter.

### [Backpressure](../patterns/concurrency/backpressure.md) {#tour-backpressure}

Instead of buffering without limit, the receiver tells the sender to pause. The receiver's queue then has time to drain before memory or disk runs out. It works only when the sender obeys the signal. Outside clients may ignore it, so refuse their excess instead.

**Runs as:** TCP receive window, Reactive Streams, HTTP/2 and gRPC flow control.

### [Load Shedding](../patterns/distributed/resilience/load-shedding.md) {#tour-load-shedding}

Backpressure asks the producer to slow down; load shedding refuses when it will not or cannot. The service watches a live signal, such as queue depth or requests in progress. Past a set level it returns a fast 503, so what it does accept can still finish in time.

**Runs as:** Envoy overload manager, Netflix concurrency-limits, Netflix Zuul prioritized load shedding.

### [Bulkhead](../patterns/distributed/resilience/bulkhead.md) {#tour-bulkhead}

Give each dependency its own share of threads or connections. A saturated dependency then fills only its own share, and calls to the others keep running. Shares that end at the same database still fill together.

**Runs as:** Resilience4j, Polly, Envoy, failsafe-go.

### [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) {#tour-circuit-breaker}

[Fail fast](../principles/fail-fast.md) when downstream is saturated. Give each call a timeout, so a slow dependency counts as failing. Once the failure rate crosses a threshold, stop calling it, so no thread waits on it. Callers get an error or a fallback until a trial call, after a cooldown, succeeds.

**Runs as:** opossum, AWS Step Functions + DynamoDB, Resilience4j, Envoy, Polly.

### [CDN](../patterns/distributed/routing/cdn.md) {#tour-cdn}

Serve the static surge from the edge. Cacheable responses live on nodes near the user, so repeat reads for a viral asset are served from the edge. The origin sees only misses and refreshes after a copy expires.

**Runs as:** Akamai, Amazon CloudFront, Cloudflare, Azure Front Door, Fastly.

### [Cache-Aside](../patterns/caching/cache-aside.md) {#tour-cache-aside}

Your code fills the cache on a miss, so a later burst of identical reads hits the cache, not the database. If the entry is missing or expired when the burst arrives, the reads miss together and reach the database. Request coalescing, the next step, limits that.

**Runs as:** Memcached, Amazon ElastiCache, Redis and Valkey, Memorystore, Facebook memcache.

### [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) {#tour-request-coalescing}

A surge on a hot key that is not in the cache sends hundreds of identical misses to the origin at once. A gate in front of the fetch lets the first caller do the work while the rest wait on its result. One gate per process still lets each process send one.

**Runs as:** Go singleflight, Vinyl Cache (formerly Varnish Cache), NGINX proxy cache lock, Amazon CloudFront, Caffeine.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Strategy | Reach for |
| --- | --- | --- |
| Smooth a burst of work that can wait | Absorb | [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) |
| Cap traffic at a fixed safe rate, whatever the server's current load | Shed | [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) |
| Let one client burst briefly but cap its sustained rate | Shed | [Token Bucket](../patterns/distributed/resilience/token-bucket.md) |
| Hold a partner API to a steady rate through one shared bucket | Smooth | [Leaky Bucket](../patterns/distributed/resilience/leaky-bucket.md) |
| Grow capacity for a sustained or scheduled surge | Scale | [Autoscaling](../patterns/distributed/routing/autoscaling.md) |
| Stop a downstream queue from growing without limit, when you control the sender | Signal | [Backpressure](../patterns/concurrency/backpressure.md) |
| Keep one saturated dependency from starving others | Isolate | [Bulkhead](../patterns/distributed/resilience/bulkhead.md) |
| Keep accepted requests fast by refusing work on live saturation (queue depth, in-flight requests) | Shed | [Load Shedding](../patterns/distributed/resilience/load-shedding.md) |
| Stop hammering a downstream that's already failing | Fail fast | [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) |
| Take most of a cacheable read spike off the origin | Edge / cache | [CDN](../patterns/distributed/routing/cdn.md), [Cache-Aside](../patterns/caching/cache-aside.md) |
| Stop hundreds of identical reads from hitting the origin when one hot key expires | Collapse | [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) |

## Related areas
<!--meta block=siblings-->

- [Resilience](./resilience.md) — It covers containing overload too. Go there when the trigger is a failing dependency rather than a load surge.
- [Scalability](./scalability.md) — Go there to raise capacity for lasting growth.
- [Performance](./performance.md) — Caching and edge delivery cut the load of a spike; go there when requests are slow or repeated at normal load.
- [Scaling Writes](./scaling-writes.md) — It covers queues and load shedding for writes; go there when the surge is on writes.
- [Scaling Reads](./scaling-reads.md) — CDN, Cache-Aside and Request Coalescing are also among its read levers; go there when the load is steady read growth.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Securing Availability](./securing-availability.md) — Its gatekeeper refuses hostile requests before they use capacity behind it
- [Gen AI at Scale](./genai-scale.md) — New GPU copies start slowly, because model weights must load first
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Paces retries from shed callers so refusals do not restart the spike

<!-- relationships:end -->
