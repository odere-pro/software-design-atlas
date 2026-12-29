---
title: Rate Limiter
description: Caps how many requests a client can make in a window
area: distributed-resilience
owner: Oleksandr Derechei
tags: [resilience, backpressure, resource-management]
status: stable
aliases: [throttling, throttle, rate limiting, api throttling, request quota]
solves: [one client is making thousands of calls a second and starving everyone else, a buggy script stuck in a loop took down our api overnight, we burned through our paid quota on a third-party api in two days, i need free users capped at a hundred calls an hour but cannot enforce it across servers, scrapers keep pounding my endpoints and driving database load through the roof]
asks: [How do I restrict each API key to a fixed number of calls per minute and refuse the rest?, What is the mechanism that counts calls per user and answers with HTTP 429 once an allowance is used up?, How do I stop one person from using my site too many times in a short while?, "Should we use a token bucket or sliding window, with shared counters across gateway replicas, to enforce per-tenant allowances?"]
favourite: true
---

# Rate Limiter

Caps how many requests a client can make in a fixed window, rejecting or delaying the rest so no single caller can overrun shared capacity.

## What it is
<!--meta block=description-->

One caller's script stuck in a loop can send a thousand requests a second, and the shared database serves all of them while every other customer sees a slow site. A rate limiter keeps a counter per caller and refuses requests over an allowance per time window, usually with HTTP 429. At a server-side limit the excess is refused by default, not queued, so one runaway client pays for its own load.

## Explained
<!--meta block=explain-->

It keeps a counter per key, such as an API key or a user. A call over the allowance gets HTTP 429 (too many requests) at once, so one runaway client cannot use up capacity everyone shares. Put it where traffic meets, such as the gateway. Choose it over a queue when overload should be refused, not held, because a limiter drops the excess and a queue stores it. Backpressure instead asks the caller to slow down and refuses nothing. Choose it over a [bulkhead](bulkhead.md) when the danger is the request rate, not calls stuck in progress.

- **Real bursts refused.** Set the burst allowance from real traffic, not the steady rate.
- **Per-copy counters.** Each copy multiplies the limit, so share one store. When it is down, failing open admits all calls; failing closed refuses all.
- **Shared keys.** One office address blocks all its users together.

**Example.** A database handles 1,000 requests a second. Twenty customers normally send 20 a second each, 400 in all. Then one customer's script loops and sends 1,000 a second instead of 20, so the database sees 380 plus 1,000, which is 1,380, and every customer slows down. With a limit of 100 a second per API key, the looping client gets 100 through and 900 refused with 429, and the database sees 480. The cost shows up with three gateway copies that each count alone: the real limit is 300 a second. A shared counter fixes that, but it adds one lookup to every request.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one runaway caller stop spending everybody else's capacity? The gateway counts per key and refuses the excess before it ever reaches the shared database."
flowchart LR
    Client["Caller"]:::ext
    subgraph GW["Gateway — where the traffic converges"]
        Lim["Limiter: allowance per key"]
    end
    Counters[("Counter store, one key per caller")]
    Svc["Your service"]
    DB[("Shared database")]
    Client -->|"1 request, carrying its key"| Lim
    Lim -->|"2 spend the key's allowance"| Counters
    Lim -->|"3 inside the allowance, forward"| Svc
    Lim -->|"4 over it, 429 + Retry-After"| Client
    Svc -->|"5 bounded load"| DB
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How does a token bucket decide one request? It first adds the tokens earned since the last call, computed at request time as the sketch does, so no timer is needed; then it spends one token or refuses."
flowchart LR
    Req["Request arrives"] -->|"check quota"| Bucket{"Token available?"}
    Bucket -->|"yes"| Allow["Consume token, forward request"]
    Bucket -->|"no"| Deny["Reject, 429 plus Retry-After"]
    Refill["Refill: elapsed time × rate, capped"] -->|"added before the check"| Bucket
```

## Variations
<!--meta block=variations-->

- **[Token Bucket](./token-bucket.md)** — Tokens accumulate at a fixed rate up to a cap; each request spends one, so bursts up to the bucket size are allowed as long as tokens remain.
- **[Leaky Bucket](./leaky-bucket.md)** — Requests drain at a constant rate, so spikes become a steady outflow. As a queue it delays requests and refuses only when the queue is full; as a meter it refuses at once with no queue.
- **Fixed window counter** — Count requests per key inside a whole-second or whole-minute window. Simple, but a burst straddling the window boundary can momentarily double the intended rate.
- **[Sliding window](../coordination/sliding-window.md) (log or counter)** — Weight the current and previous window by elapsed time, or keep a rolling log of timestamps, to smooth out the boundary problem at some extra memory cost.
- **Distributed rate limiting** — Back the counter with a shared store, such as Redis, its open-licence fork Valkey, or Memcached, so the limit holds across a fleet instead of resetting per process.
- **Client-side limiting** — Hold the counter in the caller and meter your own outgoing requests to fit under a ceiling someone else enforces — a paid API's quota, a scrape target's tolerance. The algorithms are identical, but the overflow waits instead of being refused.
- **Two-tier limiting** — A cheap in-process limiter filters first and a shared one enforces the fleet-wide limit, as in Envoy's local and global rate limiting. The local tier absorbs floods before they reach the shared service; every request it passes still pays the shared check.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **A rate limiter protects shared capacity** from being monopolized by one noisy or abusive client.
- **A limiter keeps load on downstream systems and databases** predictable and bounded.
- **A limiter is cheap to implement and reason about** — a counter, a clock, and a key.
- **A rate limiter gives callers an explicit, machine-readable signal** to back off instead of silent failure.

### Cons
<!--meta polarity=con-->

- **Legitimate bursts get rejected** right alongside abusive ones unless the burst allowance is sized from real traffic rather than the steady rate.
- **Per-instance counters multiply the real limit** by the replica count, so fleet-wide enforcement needs a shared counter store — which then sits on every request path and needs its own fail-open or fail-closed decision.
- **Choosing window size and rate** is a tuning exercise, not a fixed answer.
- **A hard cap turns a rare spike** into visible errors rather than degraded-but-working service, unless the work that can wait sits behind [load leveling](./load-leveling.md).
- **A key that many users share** sheds all of them together when it trips, as with one office behind a single address or one partner's gateway.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A shared resource** — an API, a database, a downstream service — must survive noisy or abusive clients.
- **You need to enforce a fair-use policy** or a paid-tier quota.
- **Predictable load matters more than accepting every request** that arrives.

### Avoid when
<!--meta polarity=avoid-->

- **You need to absorb bursts** rather than reject them — a [queue](./load-leveling.md) buffers, a limiter sheds.
- **The bottleneck is concurrent work in flight**, not request rate — isolate it with a [Bulkhead](./bulkhead.md) instead.
- **The caller can be told to slow down** cooperatively — that is [Backpressure](../../concurrency/backpressure.md), not a hard cap.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Limit each API key at the gateway.** — One customer's script loops at 1,000 requests a second against a database that handles 1,000. A 100-a-second limit per key admits 100 and refuses 900 with 429, so the other nineteen customers see no slowdown.

- **Share one counter across the gateway fleet.** — Three gateway copies that each count alone turn a 100-a-second limit into 300. Back the counter with a shared store and make increment-and-check one atomic operation, or two copies both admit request 101.

- **Size the burst from real traffic.** — A [token bucket](token-bucket.md) refills at the steady rate up to a cap, and each request spends one token. Set the cap from the bursts your real callers send, so a page that fires ten calls at once still gets through. On refusal, set retry-after to (1 − tokens) / rate seconds, the wait for the next token.

  ```typescript
  type Bucket = { tokens: number; last: number };

  function allow(b: Bucket, ratePerSec: number, burst: number, now: number): boolean {
    const refill = ((now - b.last) / 1000) * ratePerSec;
    b.tokens = Math.min(burst, b.tokens + refill);
    b.last = now;
    if (b.tokens < 1) return false; // answer 429 with retry-after
    b.tokens -= 1;
    return true;
  }
  ```

- **Meter your own calls under someone else's ceiling.** — When a paid API or a scraped site sets the limit, hold the counter in your caller. Let the overflow wait, which costs latency, not lost requests. A [web crawler](../../../designs/web-crawler.md) bounds its rate per domain this way.

### Bad
<!--meta polarity=bad-->

- **Keying the limit on a shared office address.** — Every user behind one office address shares one key. One heavy user trips the limit, and the whole office is refused together. Limit on an identity the caller cannot rotate or pool, such as the API key, and give known aggregators their own allowance.
- **A fixed window in front of a target that cannot take a spike.** — A per-minute counter lets a caller spend its full allowance in the last second of one window. It can spend it again in the first second of the next. The target sees double the rate for a moment. Use a [sliding window](../coordination/sliding-window.md) when that spike would hurt. It costs extra state per caller.
- **Capping work that could have waited.** — A hard cap on a nightly job turns a rare spike into visible 429 errors, and the job drops work it could have finished a minute later. Buffer work that can wait behind [load leveling](load-leveling.md). Keep the cap for work that cannot wait.
- **Using a limiter to protect a failing dependency.** — A limiter caps calls that would succeed. When the downstream is failing, the limiter still admits its full allowance, and every admitted call fails and holds a thread. Stop calls that would fail with a [circuit breaker](circuit-breaker.md), and keep the limiter for the request rate.

## Use cases
<!--meta block=usecases-->

- **Plan quotas on a public API.** — You sell plans by request volume. Key the limiter on the API key and answer over-quota calls with 429 and a retry-after header, so the client's [retry with backoff](retry-backoff.md) knows when to try again instead of failing blind.
- **Tenants sharing one pool.** — Many tenants share one database in the pool model of [multi-tenancy](../routing/multi-tenancy.md). Key the limiter on tenant id, so one busy tenant cannot take capacity from its [neighbours](../../../hazards/noisy-neighbour.md).
- **A retry wave after an outage.** — Clients that all retry at once can keep a recovering service down. A per-caller cap bounds what each caller's [retry storm](../../../hazards/retry-storm.md) or a synchronized [herd](../../../hazards/thundering-herd.md) can offer. Size the allowances so their sum fits what the recovering resource can serve, or the capped wave still keeps it down.
- **An expensive miss path.** — A URL shortener limits on the miss path, because a scan of the code space looks like a flood of misses. Count misses per caller, not all requests, and refuse a caller past its miss allowance, so a scanner stops while ordinary callers stay fast. See [Bitly](../../../designs/bitly.md).
- **Requests that cost very different amounts.** — When one request can cost far more than another, charge each request its cost from the bucket instead of one token, measured in the resource that costs money. A [chat assistant](../../../designs/chatgpt.md) keys admission to a per-user budget this way, so a few heavy users cannot spend the shared capacity.
- **A vendor quota you share across clients.** — Your service calls a vendor API under one quota for all your clients. Cap each client's request rate, so one client cannot use up the quota the others need. See [persona identification](../../../designs/persona-identification.md).

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a token bucket per tenant, and a tighter one per flow"
class TokenBucket {
  private last = Date.now();
  private tokens: number;
  constructor(private capacity: number, private refillPerSec: number) { this.tokens = capacity; }

  tryConsume(cost = 1): boolean {
    const now = Date.now();                       // refill lazily, on each call
    this.tokens = Math.min(this.capacity, this.tokens + (now - this.last) / 1000 * this.refillPerSec);
    this.last = now;
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }

  retryAfterSec(cost = 1): number { return Math.ceil((cost - this.tokens) / this.refillPerSec); }
}

// One bucket per key, so one tenant's onboarding burst cannot drain the
// vendor quota every other tenant is queued behind.
// In-process only: each replica enforces alone. Buckets are never evicted:
// drop one once it is full after idle, and cap the key count.
const buckets = new Map<string, TokenBucket>();
function limiterFor(key: string, capacity: number, refillPerSec: number): TokenBucket {
  let b = buckets.get(key);
  if (!b) buckets.set(key, (b = new TokenBucket(capacity, refillPerSec)));
  return b;
}

// API edge: a tenant submitting personas for verification. Burst 100, refill 10/s.
const client = limiterFor(`client:${clientId}`, 100, 10);
if (!client.tryConsume()) throw new Error(`429 Retry-After ${client.retryAfterSec()}`);

// The resend endpoint is bounded far tighter — a handful of links per flow per hour.
const resend = limiterFor(`resend:${flowId}`, 3, 3 / 3600);
if (!resend.tryConsume()) throw new Error(`429 Retry-After ${resend.retryAfterSec()}`);

// Fleet-wide: do the same refill, check and subtract inside one Redis Lua script (EVAL),
// which runs atomically. If the store is unreachable, follow the fail-open or
// fail-closed rule chosen for this limit.
```

## In the wild
<!--meta block=wild-->

- **NGINX** — current; the `limit_req` module runs a leaky bucket per key, often the client IP, and refuses what overflows the burst. {#wild-nginx}
- **Envoy** — current; a local token-bucket filter absorbs bursts before the global filter sends request descriptors to a shared gRPC rate-limit service. {#wild-envoy}
- **Stripe API** — current; per-account requests-per-second limits, refused with 429, and clients told to back off exponentially with jitter. {#wild-stripe-api}
- **GitHub REST API** — current; 5,000 requests an hour per authenticated user, reported in `x-ratelimit-remaining` and `x-ratelimit-reset` headers. {#wild-github-rest-api}
- **Amazon API Gateway** — current; usage plans set a token-bucket rate and burst per API key and answer over-limit calls with 429. {#wild-amazon-api-gateway}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Rate and window** — The requests per unit of time each key is allowed — the ceiling itself.
- **Burst capacity** — How much unused allowance a caller may spend at once (token-bucket capacity, NGINX `burst`, which queues the excess unless `nodelay` serves it at once). Start from the caller's observed peak requests in one window, set capacity just above it, then tune from throttle rate per key.
- **Key dimension** — What the count is attributed to — API key, authenticated user, IP, route, or a pair of them; NGINX sets it in `limit_req_zone`. IP alone is shared behind a network address translation (NAT) gateway and cheap to rotate.
- **Algorithm** — Token bucket to admit bursts, leaky bucket to smooth them away, sliding window to close the fixed-window boundary gap.
- **Reject behaviour** — What an over-rate caller gets: a status code, a Retry-After header, or a delay instead of a refusal. NGINX `limit_req_status` defaults to 503, so set 429. Add jitter to Retry-After so refused callers do not return in one wave.
- **Counter placement** — In-process counters, or a shared store every replica reads. The first is free and enforces per replica; the second enforces fleet-wide and joins the request path.
- **Request cost** — The tokens one call spends, so an expensive search costs more than a read and the limit tracks load, not count.

### Signals to watch
<!--meta polarity=signal-->

- **Throttle rate per key and route** — The share of requests refused. One key dominating means an abusive caller; every key throttling means the cap is too low.
- **Utilization against the limit** — How close each key runs to its ceiling — the headroom that tells you whether a tier is priced right before anyone complains.
- **Counter-store latency and availability** — With a shared store the limiter inherits its p99 and its uptime on every request.
- **Return traffic after a rejection** — How much refused traffic comes straight back. A client ignoring Retry-After turns a cap into a busier loop, not a quieter one.
- **Key cardinality** — How many distinct keys hold counters. A sudden jump is key rotation or a fan-out designed to slip under a per-key cap.

### Failure modes under load
<!--meta polarity=failure-->

- **Fixed-window boundary burst** — A burst straddling the window edge admits up to twice the intended rate in a short span.
- **Per-instance undercount** — Without a shared store each replica counts alone, so the fleet-wide limit is the configured one multiplied by the replica count.
- **Counter store unreachable** — The limiter admits everything or refuses everything, as its default decides. Fail open when the cap protects availability and the backend is healthy; fail closed when it guards a paid quota, cost or abuse; alarm on the fallback either way.
- **Clock skew across instances** — Windows keyed to wall-clock time drift apart on hosts with unsynchronized clocks, so resets land at different moments and the effective rate wobbles.
- **Rejection is not free** — At flood scale, identifying the caller and answering the 429 is itself work. A limiter alone does not survive a volumetric attack; the cheap refusals have to happen further out, at the connection or the edge.
- **Non-atomic counter update** — Two replicas read the same count and both admit, so the fleet overshoots under concurrency. Make increment-and-check one store operation: for a fixed window, `INCR` and `EXPIRE` in one `MULTI` block; for a token bucket, a Lua script run with `EVAL`. Redis and Valkey both run either.

### Readiness checklist
<!--meta polarity=check-->

- A caller cannot buy a fresh allowance by rotating IPs, sessions or keys — the dimension counted against is one they cannot cheaply change
- What a throttled caller sees was agreed with whoever owns the API contract: the status, the headers, and whether a client is expected to retry
- The behaviour when the counter store is unreachable was chosen deliberately and exercised with the store switched off
- A load test drove a burst across the window boundary and the admitted rate matched the intended one
- Throttle counts are exported per key and per route, so one abusive caller is distinguishable from a cap set too low for everybody
- Callers that must never be throttled — health checks, the control plane, payment callbacks — run on an exempt path or their own allowance

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [System Design Interview](../../../themes/system-design-interview.md) — Protect the system from overload by refusing what exceeds a rate it can actually serve. {#fluency-system-design-interview}
- [Handling Spikes](../../../themes/spike-handling.md) — Shed load above a safe rate, so the traffic that is admitted still gets served properly. {#fluency-spike-handling}
- [API Design](../../../themes/api-design.md) — Cap what any one caller can consume so the boundary stays fair {#fluency-api-design}

<!-- fluency:end -->

## Check yourself
<!--meta block=selfcheck-->

> **Why does a per-instance counter let more traffic through than the limit?**
>
> Each replica counts alone, so the real limit multiplies by the replica count, see [tradeoffs-con-2](rate-limiter.md#tradeoffs-con-2).

> **Why size the burst allowance from real traffic and not the steady rate?**
>
> Otherwise legitimate bursts are rejected along with abusive ones, see [tradeoffs-con-1](rate-limiter.md#tradeoffs-con-1).

> **When do you want a bulkhead instead of a limiter?**
>
> When the bottleneck is concurrent work in flight rather than request rate, see [usage-avoid-2](rate-limiter.md#usage-avoid-2).

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [API Gateway](../routing/api-gateway.md) — The gateway is where limits are usually enforced
- [Gatekeeper](../routing/gatekeeper.md) — A gatekeeper is a common place to enforce the limit
- [Pagination](../routing/pagination.md) — Without a page cap a caller stays inside its request budget and still asks for the whole table
- [Partition Around Limits](../../../principles/partition-around-limits.md) — Rate limiting is how a shared ceiling gets divided on purpose
- [Priority Queue](../../messaging/priority-queue.md) — Prefer high-value callers when deciding whose requests to turn away
- [Multi-Tenancy](../routing/multi-tenancy.md) — Keyed by tenant id, it is the pool model's fairness control.
- [Retry with Backoff](./retry-backoff.md) — A 429 with a retry-after hint tells clients when to retry.
- [Reverse Proxy](../routing/reverse-proxy.md) — Often enforced at a reverse proxy, before requests reach any backend
- [Command](../../gof/behavioral/command.md) — Limited work can be queued as commands

**Alternative to**

- [Queue-Based Load Leveling](./load-leveling.md) — Shed excess vs. buffer it
- [Load Shedding](./load-shedding.md) — A per-client quota answers fairness; shedding answers whether this instance can cope at all

**Has variant**

- [Token Bucket](./token-bucket.md) — Token- and leaky-bucket are the classic algorithms
- [Leaky Bucket](./leaky-bucket.md) — A leaky bucket smooths bursts into a steady outflow, for a target that cannot take any burst.
- [Sliding Window](../coordination/sliding-window.md) — A sliding window closes the fixed-window boundary gap, at the cost of extra state per caller.

**Often confused with**

- [Bulkhead](./bulkhead.md) — Isolate resources vs. cap request rate
- [Backpressure](../../concurrency/backpressure.md) — Reject over-rate vs. ask upstream to slow
- [Circuit Breaker](./circuit-breaker.md) — A limiter caps calls that would succeed; a breaker stops calls that would fail.
- [Semaphore](../../concurrency/semaphore.md) — Caps calls per window, not how many run at once

**Prevents**

- [Noisy Neighbour](../../../hazards/noisy-neighbour.md) — Unmetered tenants take pool capacity from their neighbours
- [Retry Storm](../../../hazards/retry-storm.md) — Caps what a runaway retry loop can offer a shared resource
- [Thundering Herd](../../../hazards/thundering-herd.md) — Sheds a synchronized wave the resource is not sized for
- [Cascading Failure](../../../hazards/cascading-failure.md) — A cap lowered to the capacity that is left protects the survivors
- [Busy Front End](../../../hazards/busy-front-end.md) — Guards a tier that does heavy work in-process
- [Metastable Failure](../../../hazards/metastable-failure.md) — An edge limit lets an operator cut load below normal to break the loop.
- [Starvation](../../../hazards/starvation.md) — Capping a heavy caller keeps quiet callers from starving

**Exposed to**

- [Race Condition](../../../hazards/race-condition.md) — A counter read on two threads at once admits request 101 past the limit
- [Unbounded Queue](../../../hazards/unbounded-queue.md) — Per-client buckets grow with every client ever seen unless idle keys are evicted

**Demonstrated by**

- [Distributed Rate Limiter](../../../designs/distributed-rate-limiter.md) — shows the pattern's mechanics realised across a gateway fleet: identify client, check quota, reject overflow with headers
- [ChatGPT](../../../designs/chatgpt.md) — admission control keyed to a per-user budget is a rate limiter deliberately measuring the resource that actually costs money
- [CamelCamelCamel](../../../designs/camelcamelcamel.md) — respecting the ~1 req/sec/IP ceiling on outbound crawling is the rate limit that shapes the entire system
- [Bitly](../../../designs/bitly.md) — A URL shortener limits on the miss path, because a scan of the code space looks exactly like a flood of misses
- [Gopuff](../../../designs/gopuff.md) — a delivery surge is paid in availability queries first, because browsing is sheddable and ordering is not
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — a limiter that stops calls which would succeed, drawn beside the breaker that stops calls which would fail
- [Rate Limiter](../../../designs/design-rate-limiter.md) — A low-level design of the limiter itself, split into a contract and swappable per-endpoint algorithms
- [Facebook Post Search](../../../designs/fb-post-search.md) — Rate limiting applied at the edge of a read-heavy path
- [Web Crawler](../../../designs/web-crawler.md) — per-domain request rate is bounded to keep the crawler a polite guest on every site

**Implemented by**

- [Networking](../../../capabilities/networking.md) — Enforceable at the managed gateway rather than in the service.
- [Load balancers, proxies & gateways](../../../comparisons/load-balancers-and-gateways.md) — The edge products that enforce this pattern before traffic reaches your services.

<!-- relationships:end -->
