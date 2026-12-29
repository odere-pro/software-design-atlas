---
title: Sliding Window
description: "Aggregates the recent past in bounded state, aging events out instead of resetting"
area: distributed-data
owner: Oleksandr Derechei
tags: [performance, state-management, throughput, resource-management]
status: stable
aliases: [rolling window, sliding window counter, windowing, moving window, sliding window log, sliding window rate limiter]
solves: [my per-minute counter resets on the boundary and lets through double the rate for a moment, "I need the count for the last hour, not for the current hour", keeping every event so I can count the recent ones is eating all the memory, the average over the whole day hides the spike that happened ten minutes ago, each fetcher enforces its own limit so the real rate is the limit times the fleet size]
asks: ["How do I limit each user to 100 requests in any 60 seconds, not per clock minute?", What is the counting method that always looks back over the last few minutes and forgets older entries?, "How do I count how many times something happened in the past hour, right up to now?", Should I store a timestamp per request in Redis or blend the previous and current counters to save memory?]
---

# Sliding Window

A sliding window covers a moving interval that ends now. An aggregate over it answers for the last T, not for the current clock period.

## What it is
<!--meta block=description-->

A fixed clock-minute counter resets at the boundary, so a caller can send a full allowance just before it and another just after. A sliding window keeps a running total over the last T seconds, ending now, and drops events as they age out. It serves rate limits and trending counts, and its bill is memory per key.

## Explained
<!--meta block=explain-->

Because old events age out as time passes, a limit or a count holds over any recent minute and not just each clock minute. In a [rate limiter](../resilience/rate-limiter.md) the window bounds a counter per caller; in stream analytics it bounds the aggregate itself, so trending means the last hour. Choose the exact version, one stored timestamp per event, only when the window is short or the traffic per key is thin. At fleet scale use the cheaper version, a weighted blend of the previous and current counters, whose error is bounded by one window total.

- **Memory per key.** Cost is keys alive times what one key holds. Compute it before choosing a version.
- **Quiet keys linger.** Their state never leaves. Expire a key after one window of silence.
- **Shared window.** Many servers need a shared store. Decide before it is down whether to fail open (let traffic through) or fail closed (block it).

**Example.** You limit each user to 100 requests a minute. A fixed counter lets a user send 100 at 0:59 and 100 at 1:01, 200 in 2 s. An exact sliding log fixes that but stores 100 timestamps of 8 bytes per user, 800 bytes, so 1 million active users cost 800 megabytes. A weighted counter stores 2 counters of 8 bytes, 16 bytes per user, 16 megabytes in all. At 1:15 with 100 in the previous minute and 20 so far, it counts 100 times 0.75 plus 20, which is 95. The cost is that this is an estimate, not an exact count.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a count stay pinned to the last T seconds rather than to the current clock minute? Each touch, an arrival at 1 or a question at 3, first retires the buckets older than T, so no timer sweeps the keys; the answer at 5 is whatever is still inside the window — so the state kept is set by the window length, not by how long the stream has been running."
flowchart LR
    Src["Event source"]:::ext
    Keeper["Window keeper"]
    subgraph W["The window — the last T seconds"]
        Buckets[("Sub-interval counters")]
    end
    Caller["Caller asking 'how many in the last T?'"]:::ext
    Src -->|"1 event arrives"| Keeper
    Keeper -->|"2 retire buckets older than T, add to the newest"| Buckets
    Caller -->|"3 ask"| Keeper
    Keeper -->|"4 retire old buckets, sum the rest"| Buckets
    Keeper -->|"5 answer for now minus T to now"| Caller
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens to a second burst just after the minute boundary under each window? The fixed window resets to zero, so twice the intended rate passes in two seconds. The sliding window still counts the first hundred, because it measures back from now and nothing has aged out yet."
sequenceDiagram
    autonumber
    participant C as Caller
    participant F as Fixed window counter
    participant S as Sliding window counter
    Note over C,S: the limit is 100 per minute
    C->>F: 100 requests at 10:00:59
    F-->>C: allowed — the 10:00 minute now holds 100
    C->>S: the same 100 requests
    S-->>C: allowed — the last 60s now holds 100
    Note over F: 10:01:00 — the counter resets to zero
    C->>F: 100 more requests at 10:01:00
    F-->>C: allowed — 200 served inside two seconds
    C->>S: the same 100 more requests
    S-->>C: refused — the first 100 are still inside the window
```

## Variations
<!--meta block=variations-->

- **Fixed (tumbling) window** — Count inside whole clock intervals and reset at each boundary. It is one counter and one timestamp per key, the cheapest thing that works. Its weakness is the boundary. A burst on each side falls in a different window, so up to twice the intended volume passes in a moment. Keep it when the question is about a calendar period, such as a month of billing.
- **Hopping window** — A fixed-length window that advances by a slide shorter than itself, so consecutive windows overlap. An example is "the last five minutes, recomputed every minute". The edge error shrinks from the window length to the slide. The cost is that each event belongs to several windows at once: the length divided by the slide. State kept per window grows by the same factor.
- **Sliding log** — Keep one timestamp per event, drop everything older than the window on each touch, and count what remains. It is exact at every instant and answers questions a counter cannot, such as when the allowance next frees up. Memory grows with the events inside the window, so at fleet rates the log is the whole bill.
- **Sliding counter (weighted approximation)** — Hold two totals per key, one for the previous window and one for the current. Multiply the previous total by the fraction of it still inside the window. State is two numbers per key whatever the traffic, and Cloudflare chose this form for its rate limiting in 2017. The estimate assumes the previous window's arrivals were evenly spread, so its error reaches that window's whole total. If 100 arrive at 0:59.9, by 1:59 they weigh almost nothing and about 100 more pass. That is near double the limit inside one true minute. A burst at the window's start is overcounted instead.
- **Session window** — Let the data define the length: the window stays open while events keep arriving and closes after a gap of inactivity. It is how a user's activity is grouped into sessions when no fixed interval means anything. Per-key state lives until the gap timer fires, so an abandoned key holds memory for the length of the gap. The session of a key that never goes quiet never closes.
- **Decayed / exponential window** — Evict nothing. Scale every count down on a schedule or on each touch, so old events lose weight gradually instead of being removed all at once. There is no window edge and no per-event state, so it costs about what a fixed counter costs. The number is a weight, not a count: it ranks well but you cannot audit it.
- **Sliding bucket window** — Split the window into N sub-interval counters per key and retire the oldest as the clock advances. State is N numbers per key whatever the traffic, and the edge error is one bucket's traffic. Shards that align their buckets can add their counters position by position.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **A burst cannot be split** across a boundary and admitted twice, because the window always measures back from now. That is exact for the log; the weighted counter and bucketed windows leak at most one window total or one bucket.
- **State is bounded** by the window length, not by the age of the stream. Everything older is evicted, so a counter that has run for a year costs what one started this morning costs.
- **Window length sets how fast the result reacts.** A shorter window reacts faster, a longer one smooths, and nothing else in the design has to change.
- **Recency is explicit**, so yesterday's spike cannot dominate today's ranking — which is what makes "trending" mean anything.
- **Bucketed windows on a shared** alignment add position by position, so per-shard counters merge into a fleet-wide answer without replaying any events.

### Cons
<!--meta polarity=con-->

- **Exact window costs memory per event.** It keeps one entry per event still inside it, so memory tracks traffic, not key count. Sub-interval counters cost a fixed amount per key instead and blur the edge by one bucket.
- **Finer buckets cost more per key.** State is the bucket count times the number of keys, whatever the request rate. For a one-minute window, one-second buckets hold 60 counters per key, and ten-second buckets hold 6.
- **Eviction is work the arrival** path did not have before. Amortize it on read and write, because a timer that sweeps every key at once turns steady cost into a periodic latency spike.
- **A window that holds across** a fleet needs shared state, so every request waits for a round trip to the store. Decide in advance whether requests pass or fail when the store is down.
- **Windows keyed to wall-clock time inherit clock skew**: two hosts disagree about when an event leaves. The edge of the window differs between them by the offset between their clocks.
- **Subtracting an event** as it exits means keeping it for a full window length. A sliding total over 30 days therefore keeps fine-grained data for 30 days. The running total is cheap, but the stored events behind it are not. This holds for sums and counts. A max or min cannot be subtracted, so it needs per-bucket partials or a monotonic queue of candidates.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The question is "in the last T"**, counted back from now. Examples are the current rate, what is trending, and how many errors came in the last five minutes.
- **A boundary reset would be exploitable or misleading**: a caller can double its rate across the edge. On a dashboard, a spike disappears as soon as a new hour starts.
- **The stream is unbounded** and only the recent past has to survive, so you need the state to stop growing without throwing the answer away.
- **The aggregate has to react** while the change is happening, not at the next boundary. A limiter then frees allowance as old events age out, so callers do not all retry at one shared reset.

### Avoid when
<!--meta polarity=avoid-->

- **The boundary genuinely does not matter**: a tumbling window is one counter and one reset, and paying for a sliding one buys nothing.
- **The period is defined by the calendar** — "requests this month" on an invoice is a fixed window by definition. A sliding window answers a different question.
- **Every event is being kept anyway**. Query the store, or precompute the rollup as a [Materialized View](./materialized-view.md), rather than maintaining a second copy of the recent past.
- **The window is long** and the keys are many, so exact logs and fine buckets do not fit in memory. Use the weighted counter or one decayed count per key, or sample the stream.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A per-user limit of 100 requests a minute on a weighted counter** — You hold two 8-byte counters per user. That is 16 megabytes for 1 million active users. An exact log would cost 800 megabytes. The estimate multiplies the previous minute by the share still inside the window. The price is a count off by at most one window total.

  ```typescript
  function estimate(prev: number, curr: number, elapsedMs: number, windowMs: number): number {
    const stillInside = (windowMs - elapsedMs) / windowMs; // share of the previous window
    return prev * stillInside + curr;
  }

  // 15 s into the minute, 100 last minute, 20 so far
  estimate(100, 20, 15_000, 60_000); // 95, under the limit of 100
  ```

- **Login attempts per account on an exact sliding log** — Each account sends a few attempts, so one timestamp each stays cheap. In one Lua script on a Redis sorted set, remove the expired entries, count the rest, and add a unique member only under the limit. You get an exact count and can say when the next attempt frees up. Expire the key after one window of silence, or every quiet account keeps its set.

- **A trending list over the last hour from bucketed counters** — Each shard keeps the hour as aligned sub-interval buckets per item. You add the shards position by position for the fleet-wide ranking, with no events replayed. Old buckets are dropped, so yesterday's spike cannot stay at the top of today's list.

- **An error alert over the last five minutes** — Give the Prometheus rate() function a five-minute range of your error counter. It measures back from the moment of evaluation, so a burst of errors at 10:59 still counts at 11:01. A fixed five-minute block resets at 11:00, so an alert evaluated at 11:01 misses the burst.

### Bad
<!--meta polarity=bad-->

- **A sliding window for the monthly quota on an invoice** — The calendar defines the billing period, so the quota needs a fixed window. A sliding 30 days mixes requests from two billing periods.
- **An exact log for a busy key at fleet rates** — The log keeps one entry per event inside the window. Memory therefore grows with traffic, not key count. Switch to the weighted counter or sub-interval buckets, which cost a fixed amount per key.
- **A timer that sweeps every key at once to evict old events** — The sweep does all the eviction at one moment. Each request that overlaps it sees a latency spike. Evict a little on each read and write instead.
- **A sliding maximum kept by subtracting the event that leaves** — Subtraction works for sums and counts. A maximum cannot be undone when its event exits.

## Use cases
<!--meta block=usecases-->

- **Per-caller API limits** — A fixed counter lets a caller send a full allowance either side of the boundary, double the rate in two seconds. A window measured back from now closes that gap. At fleet scale use the weighted counter, two counters per caller, and accept an estimate.
- **A rate that has to hold across many workers** — Several workers share one allowance. An example is the requests that a crawler sends to one domain. Keep the window in a shared store, so the limit holds fleet-wide. Decide fail-open or fail-closed before that store goes down.
- **Trending and recent-activity rankings** — You rank by what happened in the last hour, not since launch. Old events age out, so the ranking follows the current spike instead of an old one. If you only rank and never audit the number, a decayed count costs less and has no window boundary to blur.
- **Operational counts on a dashboard or alert** — You ask how many errors arrived in the last five minutes. A spike stays visible for the full five minutes instead of vanishing when a fixed block resets.
- **Aggregates over an unbounded stream** — Only the recent past matters, and the stream never ends. A sliding or hopping window in a stream processor bounds state by the window length. A job that has run for a year then keeps no more state than a new one at the same event rate.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a weighted sliding counter: two numbers per key, whatever the traffic"
class SlidingWindowCounter {
  private previous = 0;                    // the completed window's total
  private current = 0;                     // the in-progress window's total
  private windowStart = 0;                 // when the in-progress window opened
  constructor(private readonly windowMs: number) {}
  // Age the counters forward to `now`. One step back is still weighted; two is gone.
  private roll(now: number): void {
    const elapsed = now - this.windowStart;
    if (elapsed < this.windowMs) return;
    this.previous = elapsed < 2 * this.windowMs ? this.current : 0;
    this.current = 0;
    this.windowStart = now - (elapsed % this.windowMs);
  }

  // Estimated arrivals in [now - windowMs, now].
  count(now = Date.now()): number {
    this.roll(now);
    // How much of the previous window is still inside the sliding one.
    const overlap = 1 - (now - this.windowStart) / this.windowMs;
    return this.previous * overlap + this.current;
  }

  tryAdd(limit: number, now = Date.now()): boolean {
    if (this.count(now) >= limit) return false;
    this.current += 1; return true;
  }
}
// new SlidingWindowCounter(60_000).tryAdd(100): 100 arrivals at 10:00:59 still
// count as 100 at 10:01:00 (previous window fully inside) and about 98 at
// 10:01:01, so a burst there is refused after only 2 more are admitted, not
// forgiven.
```

## In the wild
<!--meta block=wild-->

- **Apache Flink** — `SlidingEventTimeWindows` in the DataStream API takes a size and a slide. This page calls that a hopping window. {#wild-apache-flink}
- **Kafka Streams** — `SlidingWindows` since 2.7 (KIP-450) is a true sliding aggregation over the last T; `TimeWindows` with an advance is the hopping form. {#wild-kafka-streams}
- **Redis and Valkey sorted sets** — Valkey forked 2024; `ZREMRANGEBYSCORE` trims, `ZCARD` counts, `ZADD` a unique, timestamp-scored member only under the limit. {#wild-redis-sorted-set}
- **Cloudflare rate limiting** — 2017 design weights the previous minute's counter by its share still inside the window, plus the current counter. {#wild-cloudflare-rate-limiting}
- **Prometheus** — `rate()` over a range vector such as `http_requests_total[5m]` measures the five minutes ending at evaluation time. {#wild-prometheus}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Window length** — The interval the answer covers. It is the meaning of the number, not a performance setting.
- **Granularity** — Bucket width for a bucketed window, or the slide for a hopping one. It sets the edge error and the state together: halve it and you halve the error while doubling the buckets carried per key.
- **Idle-key expiry** — How long a key keeps its window after its last arrival. Without one, per-key state grows with every key ever seen instead of with the keys currently active.
- **State placement** — Local to the replica, or in a store every replica shares. Local state adds no network call but enforces per replica, so the fleet-wide limit is yours multiplied by the replica count. Shared state holds fleet-wide but adds a call to each request.
- **Lateness policy** — How long a closed window still accepts events that arrived out of order. Flink calls it allowed lateness, and Kafka Streams calls it the grace period. Events that miss it are dropped, or routed somewhere they can be reconciled.

### Signals to watch
<!--meta polarity=signal-->

- **Window state size and key cardinality** — Memory use is the number of keys that hold a window times the state that each one holds. Track both.
- **Share of events arriving after their window closed** — The measure of whether the lateness allowance matches reality. A rising share means the answers leave out more events, with no error raised.
- **Eviction cost and its shape** — How much time each arrival spends on removing old state. Check whether that cost is spread across requests or comes as a periodic spike.
- **Round-trip latency of the shared window operation** — Every request that checks a shared window waits for the store. The 99th percentile latency of the store is therefore part of your own.
- **Clock offset between the hosts keeping or querying the window** — Two hosts with different clocks disagree about when an event leaves. The offset is how far the edge of the window can move.

### Failure modes under load
<!--meta polarity=failure-->

- **Key cardinality explodes and memory follows** — A per-key window is bounded per key and unbounded in keys. A surge of new keys, such as a scan from many addresses, fills the heap while each window still looks small.
- **Coarse buckets admit more than intended** — The edge error is one bucket of traffic. Wide buckets save memory, but callers can exceed the limit by that amount during a burst.
- **The sweep stalls requests** — A timer that evicts every key at once puts the whole eviction cost into one moment.
- **A hot key serializes on the shared store** — One popular key sends every replica to the same entry. The read-modify-write on that entry then limits the throughput for the key.
- **Out-of-order events land after their window closed** — The window has already given its answer, so the late events are missing from it. The total then drifts from the source of record, and no error is raised.

### Readiness checklist
<!--meta polarity=check-->

- The window length is written down with what the number means to its reader, before anyone changes it to save memory
- Per-key state is bounded by an idle expiry
- Memory was computed as bytes per key times active keys: two numbers per key for the counter, one timestamp per event for the log
- The edge error of the chosen granularity was calculated and compared with the limit or threshold that it feeds
- A load test drove a burst straight across the window boundary and the admitted volume stayed within the limit plus the known edge error
- The behaviour when a shared window store is unreachable was chosen deliberately and exercised with the store switched off
- Late and out-of-order events have a stated allowance and a defined fate beyond it, and the rate of them is exported

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Streaming](../../../themes/streaming.md) — Aggregate the last T of an unbounded stream, ageing old events out. {#fluency-streaming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Count-Min Sketch](./count-min-sketch.md) — Decaying or rotating the sketch's counters is this window applied to an approximate count
- [Aggregator](../../messaging/aggregator.md) — The aggregator's completion condition is usually a window over arrival time

**Alternative to**

- [Token Bucket](../resilience/token-bucket.md) — Two shapes of the same allowance: remember arrivals, or refill credit
- [Materialized View](./materialized-view.md) — Precompute the windowed rollup instead of keeping a second copy of the recent past.

**Variant of**

- [Rate Limiter](../resilience/rate-limiter.md) — The window is how the limiter counts: an allowance over any recent minute, not each clock minute.

**Exposed to**

- [Clock Skew](../../../hazards/clock-skew.md) — Hosts disagree about when an event leaves, so the effective window wobbles by the drift.

**Demonstrated by**

- [Top-K](../../../designs/top-k.md) — The Top-K case study argues true-sliding against tumbling as its Staff-level distinction
- [Rate Limiter](../../../designs/design-rate-limiter.md) — Shows the log variant beside token bucket, each with different per-key state; a fixed-window counter is rejected

**Implemented by**

- [Data & Analytics](../../../capabilities/data-analytics.md) — Managed stream processing, such as a managed Apache Flink service, provides windowed aggregation
- [Observability Platform](../../../capabilities/observability-platform.md) — A Prometheus-style metric store answers rate() over the last five minutes at query time.
- [Key-value & cache stores](../../../comparisons/key-value-stores.md) — Redis and Valkey sorted sets build the exact sliding log: trim, count, add only under the limit

<!-- relationships:end -->
