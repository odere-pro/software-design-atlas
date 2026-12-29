---
title: Token Bucket
description: Caps the average rate but lets short bursts through
area: distributed-resilience
owner: Oleksandr Derechei
tags: [resilience, throughput, resource-management, availability]
status: stable
aliases: [token bucket algorithm, rate limiting algorithm, request throttling, API throttling, burst limiter]
solves: [one client is hammering my API and starving everyone else, I need to allow short bursts of traffic but cap the sustained rate, my fixed-window counter lets double the requests through at the window boundary, a flood of requests is overwhelming my backend and I need to throttle callers, how do I let each user make N requests a second while still allowing an occasional spike]
asks: [How do I set a refill speed and a maximum saved-up allowance for each API key?, Which rate limiter lets a caller who has been quiet save up unused allowance and spend it all at once?, How can I let people save up unused turns and then use them all quickly?, How should I size capacity and refill rate for a gateway limiter when the downstream absorbs only fifty requests?]
---

# Token Bucket

Meters work against a bucket of tokens that refills at a steady rate — letting callers burst up to the bucket's size, then pacing everything to the refill rate.

## What it is
<!--meta block=description-->

Real traffic is spiky, so a strict constant-rate limiter refuses honest bursts, and a fixed-window counter can let double the rate through at a window edge. A token bucket holds up to a set number of tokens and refills at a steady rate. Each request takes one, so a quiet caller can burst a full bucket, then is paced to the refill rate.

## Explained
<!--meta block=explain-->

A token bucket lets a caller send bursts while holding its long-run average to a set rate. Picture a bucket that holds up to C tokens and gains r tokens a second until it is full. Each request takes a token, and if the bucket is empty the request is refused or made to wait. A caller who has been quiet finds a full bucket and can spend it all at once, then is held to r a second. Capacity sets the biggest burst and the refill rate sets the average. Choose it over a fixed-window counter, which lets double the rate through at a window edge. Choose it over a [leaky bucket](leaky-bucket.md), which releases work at a constant rate with no burst, unless the target cannot take a burst at all. Envoy, Go's x/time/rate and AWS API Gateway all run it.

- **Per-copy buckets.** Each copy multiplies the allowed rate, so keep one shared bucket, which adds an atomic call to every request.
- **Big bursts.** A big bucket can overload a fragile downstream, so size capacity to what it absorbs.
- **Tuning.** Both numbers need tuning, so start from measured traffic.

**Example.** A bucket holds 100 tokens and refills 10 a second. A client quiet for 30 s finds it full at 100, not 300, because refill stops at capacity. It sends 100 requests at once and all pass. In the next second 50 more arrive: 10 pass on the new tokens and 40 are refused. Over any 60 s the most it can send is 100 plus 600, which is 700. If the downstream takes only 50 a second, the first burst is twice what it can absorb, so capacity should have been 50.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a caller who has been quiet get to spend a burst without ever beating the average? Step 2 tops the bucket up from the clock and stops at C, so the burst is bounded by the bucket and the long run by the refill rate."
flowchart LR
    Caller["Caller"]
    L["Limiter"]
    subgraph Bkt["One bucket per caller"]
        Tokens[("Token count + last-refill time")]
    end
    Svc["Protected service"]:::ext
    Caller -->|"1 request"| L
    L -->|"2 add elapsed x r tokens, capped at C"| Tokens
    L -->|"3 spend one token"| Tokens
    L -->|"4 forward the request"| Svc
    Svc -->|"5 response"| Caller
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens when the bucket runs dry? The limiter refuses the request and tells the caller when to come back, so the burst allowance and the sustained rate stay separate promises."
sequenceDiagram
    autonumber
    participant C as Caller
    participant L as Limiter
    participant B as Bucket
    participant S as Service
    C->>L: request
    L->>B: add elapsed x r tokens, clamp to capacity C
    alt tokens at least the request's cost
        L->>B: subtract the request's cost
        L->>S: forward
        S-->>C: 200
    else too few tokens
        L--xC: 429 with Retry-After
        Note over L,B: the caller is paced to r until tokens accrue again
    end
```

## Variations
<!--meta block=variations-->

- **Token bucket against leaky bucket** — As a queue, a leaky bucket holds arrivals and drains them at a constant rate, so nothing bursty leaves it. As a meter it queues nothing, and with the same rate and size it admits exactly what a token bucket admits. Use the queue form for smooth output, and the token bucket when a burst is fine.
- **Lazy (on-demand) refill** — Instead of a background timer dripping tokens in, store a `lastRefill` timestamp and, on each request, add `elapsed × rate` tokens (capped at capacity). No thread and no scheduler.
- **Distributed / shared bucket** — Keep the token count in a shared store so a whole cluster enforces one global rate rather than one rate per replica. Correctness then rests on an atomic check-and-decrement (for example a Redis Lua script).
- **Weighted / cost-based tokens** — Let an expensive request cost more than one token — by payload size, query complexity, or price tier — so the limit tracks real work rather than raw request count.
- **Hierarchical buckets** — Layer buckets: a per-user bucket plus a global bucket, and a request must draw a token from every level it passes through. This bounds any single caller and the aggregate at once.
- **GCRA (meter-form leaky bucket)** — The generic cell rate algorithm comes from asynchronous transfer mode (ATM) traffic control. It stores one timestamp per key, the next request's theoretical arrival time, not a count and refill time. A request conforms when it arrives no earlier than that time minus the burst allowance.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Allows bursts up to capacity** while bounding the long-run average rate — two independent dials.
- **Cheap and O(1)**: each bucket is a token count plus a last-refill timestamp.
- **Lazy refill** needs no background timer or scheduler thread.
- **Fairer than a fixed-window counter**, which lets a double burst slip across the window boundary.

### Cons
<!--meta polarity=con-->

- **Per-instance buckets do not share state**; N replicas allow up to N× the intended global rate.
- **A global limit needs an atomic shared store**, adding a dependency and per-call latency.
- **Large capacity lets bursts through** — a big burst can overwhelm a fragile downstream.
- **Choosing capacity and rate is real tuning**; wrong values throttle honest traffic or leak too much.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You must cap the average request rate** but want to tolerate short, natural bursts.
- **You are building an API limiter keyed per user**, per API key, per tenant, or per IP.
- **You want to shape offered load** to a downstream's real capacity.
- **A fixed-window counter is too coarse** or unfair at its window edges.

### Avoid when
<!--meta polarity=avoid-->

- **You need a strictly constant output rate** with no bursts: use the [leaky bucket](./leaky-bucket.md) in its queue form, or a [queue](./load-leveling.md), which delays arrivals instead of refusing them.
- **One process serves one caller and nothing downstream needs protection** — a local limiter then adds tuning and no protection.
- **The limit must be exact and global** but you cannot afford an atomic shared store — rethink the requirement.
- **You actually want to buffer excess work** rather than shed it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Lazy refill on each request** — Store a token count and a last-refill time per key. On each request, add elapsed time times the rate from a monotonic clock, cap it at capacity, then take a token. You need no timer thread, and each bucket costs two numbers.

  ```typescript
  class TokenBucket {
    private tokens: number;
    private last = performance.now();
    constructor(private capacity: number, private perSec: number) {
      this.tokens = capacity;
    }
    tryTake(cost = 1): boolean {
      const now = performance.now();
      this.tokens = Math.min(this.capacity, this.tokens + (Math.max(0, now - this.last) / 1000) * this.perSec);
      this.last = now;
      if (this.tokens < cost) return false;
      this.tokens -= cost;
      return true;
    }
  }
  ```

- **Capacity sized to what the downstream absorbs** — Your downstream takes 50 requests a second, and you refill 10 a second. Set capacity to 50, not 100. A caller back from a quiet spell then bursts 50 at once, which the downstream absorbs, and is paced to 10 a second after that.

- **One shared bucket for a cluster** — Your limiter runs on several replicas but the limit is global. Keep the token count in a shared store and take tokens with an atomic check-and-decrement, such as a Redis Lua script. The cluster then enforces one rate, and every request pays one extra call. Keep a local bucket at each copy's share for when the store is unreachable.

- **Expensive requests cost more tokens** — A search query costs far more work than a lookup. Charge it several tokens, by payload size or query complexity, instead of one. The limit then tracks real work, so a few heavy calls cannot exhaust the backend. Keep the highest cost at or below capacity: the bucket never holds more, so a costlier request is always refused.

### Bad
<!--meta polarity=bad-->

- **A local bucket on each of N replicas** — You set 100 a second in each copy of the service and run four copies. Each copy keeps its own count, so the cluster lets 400 a second through. The global limit you meant to enforce never exists, and adding a replica raises it again.
- **A big bucket in front of a fragile downstream** — You set capacity to 100 to be generous, but the downstream takes 50 a second. A quiet client spends all 100 tokens at once and every request passes. The first burst is twice what the downstream absorbs, so the limiter lets through the overload it was meant to stop.
- **A token bucket where output must be perfectly smooth** — Your target cannot take any burst, yet a full bucket admits its whole capacity at once. The average holds, but the spike still lands. Use the leaky bucket in its queue form, which delays arrivals and drains them at a constant rate.
- **A token bucket to hold excess work** — You want every job done eventually, but an empty bucket refuses the request. The work is shed, not queued, so jobs are lost unless each caller retries. Put a queue in front of the worker when you mean to buffer.

## Use cases
<!--meta block=usecases-->

- **A public API limited per key** — You cap each user, API key, tenant or IP address separately. A burst from one tenant spends only that tenant's tokens, so the others keep their full rate.
- **Replacing a fixed-window counter** — Your counter resets each minute, so a caller can send a full window at the end of one minute and another at the start of the next. A bucket caps any instant burst at its capacity, but a minute still admits capacity plus a minute of refill, so set capacity below the old quota.
- **A budget for hedged requests** — You send a second copy of slow requests to cut tail latency. Draw each extra copy from a bucket, so hedging stops when the budget runs dry instead of doubling load during an outage.
- **Intake that a consumer must keep up with** — A producer can write faster than its consumer drains. Refill at the consumer's measured drain rate and refuse the excess, so the backlog stays within one bucket's capacity and the producer backs off or retries.
- **A per-user limit inside a global limit** — You need to bound any single caller and the total at once. Make each request draw a token from the per-user bucket and the global bucket, so neither limit can be exceeded.
- **Calling a third party with a quota** — A vendor allows a fixed request rate. Give each copy of your service a local bucket at its share of that rate, so the copies together stay inside the quota even when a shared counter is unavailable.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a token bucket with lazy refill"
class TokenBucket {
  private tokens: number;
  private lastRefill = performance.now();

  constructor(
    private readonly capacity: number,     // burst size — the most you may spend at once
    private readonly refillPerSec: number, // steady-state rate
  ) { this.tokens = capacity; }            // start full

  /** Seconds to wait: 0 if the request is allowed now, more if it should be rate-limited. */
  tryConsume(cost = 1): number {
    // shared bucket: run these same steps inside one Redis EVAL script, and read the clock with TIME (the store's clock, not the client's)
    if (cost > this.capacity) return Infinity; // cost above capacity can never pass
    // lazy refill: no timer — compute accrued tokens from elapsed time
    const now = performance.now();
    const elapsedSec = Math.max(0, now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsedSec * this.refillPerSec);
    this.lastRefill = now;
    if (this.tokens < cost) return (cost - this.tokens) / this.refillPerSec; // bucket empty → shed the request
    this.tokens -= cost;
    return 0;
  }
}

// 10 requests/second sustained, bursts up to 20
const bucket = new TokenBucket(20, 10);
const wait = bucket.tryConsume();
if (wait > 0) throw new Error("429, retry after " + Math.ceil(wait) + "s");
```

## In the wild
<!--meta block=wild-->

- **Envoy** — Local rate-limit filter, current releases; a `token_bucket` block sets capacity and refill, and each matching request spends one token. {#wild-envoy}
- **Go `golang.org/x/time/rate`** — Maintained; its `rate.Limiter` is documented as a token bucket that starts full and refills at a steady rate. {#wild-go-x-time-rate}
- **Guava `RateLimiter`** — Since Guava 13, still `@Beta`; unused permits accumulate into a burst (`SmoothBursty`), then permits pace to the fixed rate. {#wild-guava-ratelimiter}
- **AWS API Gateway** — Current; throttling is documented as a token bucket, with a rate (refill) and a burst (capacity) per stage, method or route. {#wild-aws-api-gateway}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Bucket capacity (burst size)** — The maximum number of tokens, and so the largest instantaneous burst you permit (`max_tokens`, `burstLimit`, the burst `b`).
- **Refill rate** — Tokens added per unit time; this is the enforced steady-state average rate (`tokens_per_fill` / `fill_interval`, `rateLimit`, the rate `r`).
- **Token cost per request** — Whether every request costs one token or expensive ones cost more, weighting the limit by real work rather than raw count.
- **Bucket key granularity** — Keys per IP, API key, tenant or global set how many buckets exist and what each one caps.
- **On-empty behaviour** — Reject immediately (shed load, such as HTTP 429) or block and wait for a token (throttle) when the bucket is empty; Go exposes the two as `Allow` and `Wait`.

### Signals to watch
<!--meta polarity=signal-->

- **Throttle and rejection rate** — The fraction of requests denied for lack of a token (the 429 count) — a limit that is biting hard.
- **Available tokens and fill level** — How full buckets are; buckets that sit persistently empty mean the configured rate is below offered load.
- **Offered rate against configured rate** — Incoming request rate measured against the refill rate, to see how close callers run to the cap.
- **Token-store latency and errors** — For a shared bucket, the added latency per check and the error rate of the atomic store.

### Failure modes under load
<!--meta polarity=failure-->

- **Per-instance divergence** — Local buckets multiply the global rate (see the trade-offs). Compare the summed admit rate across replicas with the intended global rate.
- **Shared-store hot key** — A single key backing a global bucket becomes a contention and latency hotspot at high request volume. Split one global bucket into k sub-buckets that each take 1/k of the rate and are picked at random, or have each node lease tokens in batches from the shared bucket. The limit becomes approximate.
- **Oversized burst** — Watch downstream errors and latency right after a full bucket drains; if they spike while the average is in budget, cut capacity.
- **Clock skew on lazy refill** — A coarse or non-monotonic clock distorts the elapsed-time calculation, leaking too many or too few tokens. Clamp elapsed at 0, read a monotonic clock locally, and in a shared store use the store's own clock (Redis `TIME`), not each client's.
- **Shared token store down or slow** — Callers of the bucket's shared store must fail open (no limit, downstream exposed) or fail closed (every caller refused). Pick one per route, and fall back to a local bucket with a short timeout on the store call.

### Readiness checklist
<!--meta polarity=check-->

- Decide global or per-instance; if global, hold bucket state in an atomic shared store (for example a Redis check-and-decrement script).
- Set capacity and refill rate from the downstream's measured capacity, not from a guess. Refill is the downstream's sustained safe rate minus headroom. Capacity is the most it absorbs in one burst, or refill times the longest burst you tolerate.
- Return 429 with a Retry-After (or equivalent) so clients back off instead of retrying instantly. Wait = (cost − tokens) / refill rate, rounded up. A cost above capacity can never pass.
- Emit throttle-rate and rejection metrics with alerts on sustained shedding.
- Choose the bucket key deliberately and bound the number of buckets so memory stays finite.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Handling Spikes](../../../themes/spike-handling.md) — Cap the average rate while letting a short burst through. {#fluency-spike-handling}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Hedged Request](./hedged-request.md) — A hedge budget is a token bucket applied to the extra copies.
- [Load Shedding](./load-shedding.md) — An empty bucket sheds the request
- [Backpressure](../../concurrency/backpressure.md) — 429 with Retry-After pushes callers to slow down
- [Retry with Backoff](./retry-backoff.md) — Retry-After tells clients when to retry

**Alternative to**

- [Sliding Window](../coordination/sliding-window.md) — A token bucket buys the same smoothness by refilling credit instead of remembering arrivals
- [Leaky Bucket](./leaky-bucket.md) — The leaky bucket is the strict twin that smooths output completely, at the cost of queueing delay.
- [Queue-Based Load Leveling](./load-leveling.md) — Refuses excess where load-leveling queues it

**Variant of**

- [Rate Limiter](./rate-limiter.md) — Token Bucket is the classic rate-limiting algorithm — it permits bursts up to the bucket size, then paces to the refill rate.

**Prevents**

- [Unbounded Queue](../../../hazards/unbounded-queue.md) — A refill rate at or below the drain rate stops intake from outrunning the consumer for long
- [Noisy Neighbour](../../../hazards/noisy-neighbour.md) — A per-key bucket caps what one tenant can take, so a burst spends that tenant's own tokens.

**Demonstrated by**

- [Distributed Rate Limiter](../../../designs/distributed-rate-limiter.md) — the whole limiter is a working token bucket sharded across Redis, capping sustained load by refill rate and bursts by bucket depth
- [Rate Limiter](../../../designs/design-rate-limiter.md) — Rate Limiter implements Token Bucket end to end, including on-demand refill and retry-time math

**Implemented by**

- [Networking](../../../capabilities/networking.md) — Application programming interface (API) Gateway throttling and Envoy's local rate-limit filter expose the bucket directly, so rate and burst are the two knobs you actually set.

<!-- relationships:end -->
