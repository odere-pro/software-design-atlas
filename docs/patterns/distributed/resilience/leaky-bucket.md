---
title: Leaky Bucket
description: "A bounded queue drained at one fixed rate: bursts become waiting, the output never spikes, and a full queue refuses"
area: distributed-resilience
owner: Oleksandr Derechei
tags: [resilience, backpressure, throughput]
status: stable
aliases: [traffic shaper, leaky bucket as a queue, leaky bucket algorithm, traffic shaping, rate smoothing]
solves: [a batch job sends 500 calls in one second and the partner API rejects almost all of them, the legacy system we call breaks on spikes and can only take a fixed number per second, "I need outgoing traffic to leave at an exact steady rate, not in bursts", a burst of requests should wait in line for a short time instead of being refused]
asks: [How do I pace calls to a third-party API at exactly ten per second and hold the extras?, "Which rate limiting algorithm queues incoming requests and releases them at a constant pace, rejecting any overflow?", "How do I slow down my program so it sends things out evenly, one at a time?", "Our downstream tolerates zero burst, so token bucket is out; how do I size queue capacity against caller timeouts?"]
---

# Leaky Bucket

Put arrivals in a bounded queue and drain it at one fixed rate. A downstream system then sees a steady stream whatever the burst, and a full queue refuses the excess.

## What it is
<!--meta block=description-->

A partner API takes 10 calls a second and refuses the rest. A batch job that fires 500 calls at once is rejected, although its average rate was legal. A leaky bucket is a bounded queue that drains at one fixed rate. Bursts become waiting, and an arrival that finds the queue full is refused. The cost is latency for requests at the back.

## Explained
<!--meta block=explain-->

Arrivals join the queue at any speed, and a drain takes one item out every 1/r seconds. Here r is the drain rate in items per second. The drain rate sets the exact output rate, and the queue capacity C sets how big a burst you absorb. An arrival that finds the queue full is refused. Choose it over a [token bucket](token-bucket.md) when the target cannot take a burst at all, such as a partner API with a hard ceiling. A token bucket lets a burst through at once and holds only the average.

- **Burst delay.** The last queued request waits capacity divided by rate, so size the queue from the longest wait callers accept.
- **Stale work.** If callers give up sooner than the wait, the drain serves requests nobody wants, so keep the wait under their timeout.
- **Per-copy buckets.** A bucket in each copy of a service multiplies the rate, so share one bucket.

**Example.** A partner API allows 10 calls a second. Your bucket drains 10 a second and holds 20. A batch job sends 50 calls at once. 20 enter the queue and 30 are refused straight away, so the job can back off. The queue empties over 2 seconds, and the 20th call waits 2 seconds. On an ideal drain the partner sees 10 calls a second and refuses none; set r a little under its ceiling to absorb timer jitter. A token bucket with the same numbers would have let 20 through in the first instant, and the partner would have refused the extra 10. The cost here is the 2 second wait.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a burst become a steady stream? Arrivals reach the bucket at 1; if there is room each joins the queue at 2, and if the queue is full it is refused at 3; a drain releases exactly one item every 1/r seconds at 4, so the downstream sees a constant rate."
flowchart LR
    Caller["Callers"]
    Rej["Refused: 429 or drop"]
    subgraph LB["Leaky bucket — one rate"]
        Check{"Room in the queue?"}
        Q[("Bounded queue, capacity C")]
        Drain["Drain: one item per 1/r s"]
    end
    Down["Downstream system"]
    Caller -->|"1 arrive, any rate"| Check
    Check -->|"2 room: join the queue"| Q
    Check -.->|"3 full: refused"| Rej
    Q -->|"oldest item next"| Drain
    Drain -->|"4 release at fixed rate"| Down
```

```mermaid caption="What does a burst do to latency? 50 requests arrive at once at 10 a second with room for 20, so 20 are queued, 30 are refused, the 20th queued request waits 2 s, and the downstream never sees more than 10 in any second."
sequenceDiagram
    autonumber
    participant C as Callers
    participant B as Bucket (r = 10/s, C = 20)
    participant D as Downstream
    C->>B: 50 requests in one instant
    Note over B: 20 enter the queue
    B-->>C: 30 refused at once
    loop every 100 ms
        B->>D: release one request
    end
    Note over B,D: queue empty after 2 s, request 20 waited 2 s
```

Read the first diagram as two decisions. At the door, a full queue refuses at once, so the caller learns early and can back off. At the drain, the bucket ignores how many are waiting and releases at the configured rate, so the output is flat.

The bucket also bounds the delay. A request that enters waits at most C divided by r. With C = 20 and r = 10 the worst wait is 2 seconds.

## Variations
<!--meta block=variations-->

- **Queue form (a shaper)** — Arrivals wait in a real queue and leave at the fixed rate. Output is perfectly smooth and bursts become latency. This is the form used to pace traffic out of a router or a client, and it is the one this page describes. A leveling queue ([load leveling](./load-leveling.md)) holds work until a consumer is free and has no rate of its own. A leaky bucket sets the rate and refuses when it is full.
- **Meter form** — Keep a counter that rises with each arrival and drains at the fixed rate. Refuse an arrival that would push it over the limit. Nothing is queued, so nothing is delayed. With the same rate and a bucket size equal to the meter's limit it admits what a [token bucket](./token-bucket.md) would admit. Pick it when you want a verdict, not a queue.
- **Delay or refuse** — Choose what the full bucket does: refuse the newest arrival, drop the oldest, or make the caller wait. Refusing the newest is the usual choice. Dropping the oldest suits data where only the latest value matters.
- **Per-key buckets** — One bucket per client or per tenant, so one noisy caller fills its own queue and not everyone else's. This costs a bucket per key, which a cache with an expiry keeps bounded.
- **Outbound pacing** — Put the bucket on the client side in front of a partner API, with r a little under the partner's published rate. You stay under their limit without waiting to be refused.
- **Shared bucket** — Keep the queue and drain in one place so a whole fleet shares one rate.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Output is exactly steady** — the downstream sees r per second while items wait, and never more. However the arrivals bunch, a target with a hard ceiling is never spiked.
- **Waiting time has a ceiling** — C divided by r bounds how long anything sits in the queue, so you can promise a worst-case delay. A stalled timer breaks the bound, so alarm on output rate.
- **Memory is bounded** — the queue holds at most C items, so a flood cannot grow it without limit.
- **Small and cheap to build** — one queue and one timer, with no per-request accounting beyond the queue itself.

### Cons
<!--meta polarity=con-->

- **Delays a burst even when the downstream is idle** — a harmless spike still waits in line. Use a [token bucket](./token-bucket.md) when the target can take bursts.
- **Latency is the price of smoothness** — the last request in a full queue waits C divided by r.
- **Stale work wastes the drain** — if callers time out sooner than the queue waits, the drain serves requests nobody wants. Keep the worst wait under their timeout.
- **One shared queue does not separate callers** — a single noisy client fills the queue for everyone. Use a bucket per key and a global one behind it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A downstream has a hard rate ceiling** — a partner API, a text message (SMS) gateway or a legacy system that breaks on a spike.
- **You need a flat outgoing stream** — a batch job must write 100 rows a second to a store, not 10,000 in one second.
- **Callers can wait a bounded time** — a delay of a second or two is better for them than a refusal.

### Avoid when
<!--meta polarity=avoid-->

- **Bursts are fine downstream** — a [token bucket](./token-bucket.md) lets them through at once and keeps only the average, so callers are not made to wait.
- **Callers need an answer now** — waiting in a queue is itself a failure, so refuse early with [load shedding](./load-shedding.md).
- **The work must survive a crash** — an in-process bucket loses its queue when the process dies, so use a durable queue with [load leveling](./load-leveling.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Pacing a batch job under a partner API ceiling** — A partner API allows 10 calls a second. Drain your bucket at 8 a second, a little under that ceiling, and let it hold 20. When a batch job sends 50 calls at once, 20 wait and 30 are refused straight away, so the job backs off. The 20th call waits 2.5 seconds, and the partner refuses none.
- **Flattening writes into a store** — A batch job must write 100 rows a second, not 10,000 in one second. Drain the bucket at 100 a second, and the store sees a flat stream.
- **A bucket per client, with a shared one behind** — One noisy client can fill a single queue for everyone. Give each client its own bucket, so it fills its own queue and the others keep their place. Keep a global bucket behind them to hold the downstream to its total rate. A cache with an expiry keeps the per-key buckets bounded.
- **Dropping the oldest when only the latest value matters** — A stream of status updates goes stale fast. When the bucket is full, drop the oldest item instead of refusing the newest. The newest value then always gets in. Keep the queue short, because the older values that still wait are sent first.

### Bad
<!--meta polarity=bad-->

- **A bucket in each copy of the service** — You run four copies of a service, each with its own bucket draining 10 a second. The partner with a ceiling of 10 a second now sees 40 and refuses the extra 30. A bucket per copy multiplies the rate by the number of copies.
- **A queue longer than the caller will wait** — A bucket drains 10 a second and holds 200, so the last request waits 20 seconds. If callers give up after a few seconds, the drain spends its rate on requests nobody is waiting for.
- **Smoothing traffic the target could absorb** — The downstream is idle and takes bursts without harm, yet every spike still waits in line. Callers pay latency and get no protection for it. Use a [token bucket](token-bucket.md) there: it lets a burst through at once and holds only the average.
- **An in-process bucket for work that must not be lost** — The queue lives in the memory of one process. When that process dies, every queued item dies with it. Put work that must survive a crash on a durable queue with [load leveling](load-leveling.md) instead.

## Use cases
<!--meta block=usecases-->

- **A text message gateway that suspends fast senders** — A text message (SMS) gateway suspends senders who exceed their rate. Pace your outgoing messages on the client side.
- **A legacy system that breaks on a spike** — A legacy system rejects or breaks when load spikes. A leaky bucket in front of it turns a burst into a short wait. Its capped queue refuses when full, so a flood cannot become an [unbounded queue](../../../hazards/unbounded-queue.md).
- **Rate limits at the web server** — NGINX limit_req runs a leaky bucket as configuration: rate sets the drain and burst sets the queue. Leave nodelay off when the backend cannot take a burst, because with it burst requests pass at once. Past the burst, NGINX refuses with 503 by default, and limit_req_status changes the code.
- **A rate check that must answer at once** — Some callers need a verdict now, not a place in line. Use the meter form: nothing waits, and an arrival that would push the counter over the limit is refused.
- **A batch job feeding a rate-limited downstream** — A batch job sends faster than the downstream allows. When the queue is full the bucket refuses, and that refusal is [backpressure](../../concurrency/backpressure.md): the job backs off before it retries.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the queue form: a bounded queue, one timer that drains it at a fixed rate, and a refusal when it is full"
class LeakyBucket {
  private queue: Array<{ release: () => void; reject: (e: Error) => void; at: number }> = [];
  private timer: ReturnType<typeof setInterval>;
  private stopped = false;

  constructor(
    private capacity: number,        // C: most items allowed to wait
    ratePerSec: number,              // r: the exact output rate
    private maxWaitMs: number,       // the caller timeout: older entries are skipped
  ) {
    // One timer, one release per tick: the output never bursts.
    // Valid for r up to a few hundred per second; above that, release several
    // items per tick. Ticks drift under load. An idle arrival waits up to one tick, 1/r.
    this.timer = setInterval(() => {
      let next = this.queue.shift();
      while (next && Date.now() - next.at > this.maxWaitMs) {
        next.reject(new Error("waited too long: skipped"));   // stale work wastes no slot
        next = this.queue.shift();
      }
      next?.release();
    }, 1000 / ratePerSec);
  }

  // Rejects every waiting call, so no caller hangs after a shutdown.
  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    for (const e of this.queue.splice(0)) e.reject(new Error("bucket stopped"));
  }

  // Resolves when it is this call's turn. Rejects at once if the bucket is full or
  // stopped, and later if the bucket stops or the wait passes maxWaitMs.
  submit(): Promise<void> {
    if (this.stopped) return Promise.reject(new Error("bucket stopped"));
    if (this.queue.length >= this.capacity) {
      // overflow knob: refuse newest here; drop-oldest would shift the queue head instead
      return Promise.reject(new Error("bucket full: refuse and tell the caller"));
    }
    return new Promise((release, reject) =>
      this.queue.push({ release, reject, at: Date.now() }));
  }
}

// Usage: a partner API that allows 10 calls a second. Draining at 8 leaves room
// for timer jitter. The worst wait is C/r = 2.5 s; maxWaitMs sits 0.5 s above it,
// so tick drift does not skip the 20th call.
const bucket = new LeakyBucket(20, 8, 3000);
async function callPartner() {
  await bucket.submit();             // waits its turn
  return fetch("https://partner.example/api");
}
```

## In the wild
<!--meta block=wild-->

- **NGINX limit_req** — `ngx_http_limit_req_module` since 0.7.21; documented as the leaky bucket method, with `rate` as the drain and `burst` as the queue. {#wild-nginx-limit-req}
- **Shopify GraphQL Admin API** — the meter form, counted in query cost points. The standard plan holds 2,000 points and restores 100 a second; nothing queues. {#wild-shopify-admin-api}
- **uber-go/ratelimit** — Go library, v0.3.1 in 2024; `Take()` blocks each caller. Pass `WithoutSlack` for a fixed rate, because the default allows bursts after idle time. {#wild-uber-go-ratelimit}
- **redis-cell** — Redis module, v0.5.0 in 2025; `CL.THROTTLE` runs the generic cell rate algorithm, which is the meter form. {#wild-redis-cell}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **drain rate** — the exact output rate; set it a little below the downstream ceiling, with room for other callers of the same target
- **queue capacity** — how many items may wait; the worst wait is capacity divided by rate, so size it from the longest delay callers accept
- **overflow policy** — what a full bucket does: refuse the newest, drop the oldest, or block the caller. Bound a blocking caller with a timeout, or the memory cap no longer holds
- **key scope** — one bucket per client or tenant, or one for everyone; per-key stops a noisy caller filling a shared queue
- **max age** — the drain discards items that waited past the caller timeout and releases the next one

### Signals to watch
<!--meta polarity=signal-->

- **queue depth** — how full the bucket is; a depth that stays near capacity means arrivals exceed the drain
- **time in queue** — how long items wait before release, against the caller's timeout
- **refusal rate** — the share of arrivals turned away because the bucket was full
- **output rate** — the measured release rate against the configured one, which shows a stalled or drifting drain

### Failure modes under load
<!--meta polarity=failure-->

- **stale queue** — callers time out before their turn, so the drain spends its capacity on abandoned requests while live ones wait behind them
- **stalled drain** — a blocked timer or a paused process stops all output while arrivals keep filling the queue
- **multiplied rate** — each copy of the service runs its own bucket, so the downstream receives the configured rate times the number of copies
- **lost queue** — an in-memory queue disappears when the process restarts, and every waiting item goes with it
- **shared store down** — a bucket shared across copies needs a fail-open or fail-closed choice. Open lets the downstream take a spike; closed refuses every caller

### Readiness checklist
<!--meta polarity=check-->

- Set the drain rate from the downstream ceiling, not from what you wish to send
- Size the queue so the worst wait stays under the caller's timeout
- Return a clear refusal when the bucket is full, such as 429 with a retry-after header. Set it to queue depth divided by drain rate, rounded up, plus jitter so refused callers do not retry in step
- Share one bucket across all copies that call the same target. Run the drain in one worker that all copies enqueue to. Failing that, give each of n copies a rate of r divided by n
- Test a burst of several times the capacity and check the downstream rate stays flat
- Decide fail open or fail closed for a shared bucket before an outage forces it

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Handling Spikes](../../../themes/spike-handling.md) — Like a token bucket, but no burst passes: arrivals wait, so a fragile target sees a steady rate {#fluency-spike-handling}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Backpressure](../../concurrency/backpressure.md) — A full bucket refuses, which tells the sender to slow down.
- [Retry with Backoff](./retry-backoff.md) — Refused callers retry later, with jitter.

**Alternative to**

- [Token Bucket](./token-bucket.md) — It never lets a burst through, where the token bucket permits one up to its size.

**Variant of**

- [Queue-Based Load Leveling](./load-leveling.md) — It is a leveling queue with a fixed drain rate and a refusal when full.
- [Rate Limiter](./rate-limiter.md) — It is one algorithm a limiter can run. It delays a burst and refuses only when the queue is full.

**Often confused with**

- [Load Shedding](./load-shedding.md) — It delays a burst up to the queue size, then refuses the rest.

**Prevents**

- [Unbounded Queue](../../../hazards/unbounded-queue.md) — A queue capped at C items refuses when full, so the backlog cannot grow without limit.
- [Noisy Neighbour](../../../hazards/noisy-neighbour.md) — Per-key buckets stop one caller filling the shared queue.

**Implemented by**

- [Networking](../../../capabilities/networking.md) — NGINX limit_req smooths bursts into a steady rate, which is this pattern as configuration.

<!-- relationships:end -->
