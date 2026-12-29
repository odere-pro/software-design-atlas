---
title: Hedged Request
description: "Send a second copy of a slow read to another replica and take the first answer, cutting tail latency for a few percent more load"
area: distributed-resilience
owner: Oleksandr Derechei
tags: [resilience, latency, availability]
status: stable
aliases: [backup request, speculative retry, speculative execution, request hedging, tied request]
solves: [my median latency is fine but one request in a hundred takes hundreds of milliseconds, a page that calls many servers is slow whenever any one of them stalls, "one replica pauses for a moment and users see the slowest responses, with no errors anywhere", "timeouts and retries do not help because the slow call does not fail, it is just late"]
asks: [How do I bring down p99 read times by asking another replica when the first one is late?, What is it called when you ask a second server after a short wait and use whichever replies first?, One server is sometimes slow to reply; can I ask another one too and use the quicker reply?, Our fan-out search waits on stragglers; should we issue a duplicate read after the p95 delay and cancel the loser?]
---

# Hedged Request

Send a second copy of a read to another replica when the first is slow, and take the first answer. One slow server then no longer sets your slowest responses.

## What it is
<!--meta block=description-->

A few requests to a replicated service are very slow, though nothing has failed. A page that fans out to many servers waits on the slowest. A hedged request sends a second copy to another replica when the first is later than usual. It uses whichever answer comes first and cancels the other. A timeout and a retry help only by abandoning the first attempt; a hedge keeps it running.

## Explained
<!--meta block=explain-->

You send a read to one replica and start a timer. Set the timer to a high percentile of your normal latency, often the 95th (the time that 95 of 100 requests beat). If the answer comes first, nothing more happens. If the timer fires first, you send the same request to a second replica, use the first answer that arrives and cancel the other. Slow answers here come from pauses and noisy neighbours, not errors. A short timeout plus a retry also dodges them, but it abandons the first attempt and starts over; a hedge keeps it running. Choose a hedge when the problem is lateness, not failure.

- **Extra load.** Every hedge is another request, so set the delay high and cap hedges with a budget.
- **Doubled writes.** A duplicated write can run twice, so hedge only reads and idempotent calls (safe to repeat).
- **Shared slowness.** If all replicas are slow for the same reason, a copy waits as long as the original.
- **Cancel needed.** A copy with no cancel signal keeps running, so pass one through.

**Example.** A read hits one of 3 replicas with a median of 5 ms and a p95 of 12 ms. About 1 request in 100 stalls for 400 ms. You hedge after 12 ms. About 5 percent of requests send a copy, so load rises 5 percent. A request is now slow only if both replicas stall, about 1 in 10,000 if the stalls are independent. The slow case answers near 17 ms (12 ms wait plus 5 ms on the second replica). The p99 falls from 400 ms to about 20 ms. If the database behind all 3 replicas stalls, both copies stall and nothing improves.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one slow replica stop setting your slowest answers? The client sends to replica A at 1 and starts a timer at 2 set to the 95th-percentile latency; if A has not answered when it fires, a copy goes to replica B at 3, the first answer wins at 4, and whichever replica lost is cancelled at 5."
flowchart LR
    Client["Client"]
    subgraph Policy["Hedge policy"]
        Timer["Timer: hedge delay = p95"]
    end
    A["Replica A"]
    B["Replica B"]
    Client -->|"1 send request"| A
    Client -->|"2 start timer"| Timer
    Timer -->|"3 no answer yet: send a copy"| B
    A -->|"4 first answer wins"| Client
    B -->|"4 or this one does"| Client
    Client -.->|"5 cancel the loser"| A
    Client -.->|"5 or this one"| B
```

```mermaid caption="What changes with a slow replica? Without a slow replica the answer comes before the timer and no second copy is sent; with one, the copy goes out at the hedge delay and the second replica's answer is used."
sequenceDiagram
    autonumber
    participant C as Client
    participant A as Replica A
    participant B as Replica B
    C->>A: read key (hedge delay 12 ms)
    alt A answers within 12 ms
        A-->>C: value
        Note over C: about 95 of 100 requests, no hedge
    else A is slow
        Note over C: 12 ms pass, no answer
        C->>B: same read
        B-->>C: value at 17 ms
        C-)A: cancel
        Note over C: A would have answered at 400 ms
    end
```

Walk the first diagram. The client sends to one replica and starts a timer. You read the delay from your latency histogram, so it fires for only the slowest few percent. When it fires, the copy goes to a different replica and the first answer wins. Cancelling the other saves work only if the server can drop it.

The sequence shows the cost. Every hedge is one extra request, so the hedge delay also controls how much load you add. At p95 you add about 5 percent, at p50 you would add 50.

Fan-out makes the tail worse. A page that gathers answers from 100 servers is as slow as the slowest of them. If each server is slow 1 time in 100, about 63 of 100 pages wait on at least one slow server. The arithmetic is from Dean and Barroso's "The Tail at Scale" (2013).

## Variations
<!--meta block=variations-->

- **Delayed hedge** — Wait for a high percentile of normal latency, then send the second copy. It adds a few percent of load and gets most of the gain. In the paper's Bigtable measurement, a second request after 10 ms cut the 99.9th percentile of a 1,000-key read from 1,800 to 74 ms. It cost about 2 percent more requests.
- **Tied requests** — Send to two replicas at once, each told about the other. The replica that starts work first cancels the other copy. It removes the wait for the timer and cuts most duplicate work, because the peer's copy is dropped if still queued. Both can run if they start within one network delay of each other. It needs servers that can cancel a peer's queued copy.
- **Immediate duplicate** — Send both copies at the same moment and take the first answer. Latency is lowest and load doubles, so it fits only small, critical reads.
- **Budgeted hedging** — Cap hedges with a [token bucket](./token-bucket.md); see the hedge budget under Operating it.
- **Backup tasks for stragglers** — A batch job starts a second copy of the last few unfinished tasks on other machines. [MapReduce](../coordination/mapreduce.md) did this to stop one slow machine holding a whole job open. It is the same idea at task level, with a longer time scale.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Cuts the slowest answers sharply** — the second copy must be slow as well. With independent slowness, the tail drops from about 1 in 100 to about 1 in 10,000.
- **Pays only for the slow few** — a delay at the 95th percentile adds about 5 percent of requests, not a copy of all traffic.
- **Works when nothing is broken** — a replica that is slow for a moment throws no error. A [circuit breaker](./circuit-breaker.md) that counts only errors does not trip, and hedging still helps.
- **Needs no knowledge of the cause** — pauses, compactions and noisy neighbours all look the same to a timer.

### Cons
<!--meta polarity=con-->

- **Adds load exactly when load hurts** — if the backend is already near full, extra copies make it slower. Cap hedges with a budget, and stop hedging when the backend reports it is saturated.
- **Duplicates side effects** — a hedged write can run twice, so hedge only reads and operations that are [idempotent](../../messaging/idempotency.md).
- **Does nothing for correlated slowness** — a slow shared database or a slow query is slow on every replica. The second copy then waits as long as the first.
- **Needs working cancellation** — without it the losing copy runs to the end, and the duplicate work stays. Pass a cancel signal through and test that servers honour it.
- **Multiplies copies across tiers** — a fan-out tier whose backends also hedge sends many more requests than either would alone. Hedge at one tier, or share one budget down the call chain.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A read can go to any of several replicas** — a key-value store, a search shard or a cache fleet with full copies.
- **Your p99 is many times your median** — the slow slice comes from pauses and noise, not from the work itself.
- **One response gathers many answers** — fan-out makes the slowest server the one that matters, so the tail dominates the page.

### Avoid when
<!--meta polarity=avoid-->

- **The request changes state** — a duplicate write is a bug unless the call is safe to repeat. Use [idempotency](../../messaging/idempotency.md) first, or do not hedge.
- **The backend is already overloaded** — extra copies deepen the overload, so refuse early with [load shedding](./load-shedding.md) instead.
- **Identical requests arrive together** — many callers asking for the same key need to share one call, which is [request coalescing](./request-coalescing.md), the opposite move.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Hedge each shard call of a fan-out read** — The slowest shard sets the page's latency. Hedge each shard call after a high percentile of its normal latency. In The Tail at Scale, a second Bigtable request after 10 ms cut the 99.9th percentile of a 1,000-key read from 1,800 to 74 ms. It cost about 2 percent more requests.

- **Hedge only while a budget has tokens** — Allow a hedge only while a [token bucket](token-bucket.md), refilled per request, has tokens. Size it just above the share of requests slower than the delay, about 5 percent at p95. When latency rises across the whole fleet, the bucket empties and hedges fall back to that refill share. The cap limits how much load they can add to a [metastable failure](../../../hazards/metastable-failure.md). To stop hedging fully, watch for a saturation signal from the backend.

- **Cancel the losing copy inside the caller's deadline** — Let the caller's [deadline](timeout-deadline.md) cap the total wait, and set the hedge delay well inside it. Send the second copy to another replica. Give both copies a signal that fires at the deadline or once an answer has arrived. Then check that the server drops cancelled work, or the losing replica runs to the end anyway.

  ```typescript
  async function hedged<T>(call: (replica: string, s: AbortSignal) => Promise<T>,
      [a, b]: [string, string], delayMs: number, deadline: AbortSignal): Promise<T> {
    const done = new AbortController();
    const signal = AbortSignal.any([done.signal, deadline]);
    const first = call(a, signal);
    const second = new Promise<void>((go) => {
      const timer = setTimeout(go, delayMs);
      first.then(() => clearTimeout(timer), () => { clearTimeout(timer); go(); });
    }).then(() => { signal.throwIfAborted(); return call(b, signal); });
    try {
      return await Promise.any([first, second]);  // fails only if both copies fail
    } finally {
      done.abort();
    }
  }
  ```

### Bad
<!--meta polarity=bad-->

- **Hedging a payment write** — You hedge a charge call because its p99 is slow. Both copies reach the server, so the customer is charged twice. A hedged write can run twice. Hedge only reads and calls made safe to repeat with [idempotency](../../messaging/idempotency.md).
- **Hedging against a saturated backend** — The backend is near full, so every replica answers slowly. Each hedge adds a request exactly when load hurts, and latency climbs further. Cap hedges with a budget, and stop hedging when the backend reports it is saturated.
- **Hedging at every tier of a call chain** — A fan-out tier hedges its calls, and each backend hedges its own calls below it. The copies multiply, so one request sends many more than either tier would alone. Hedge at one tier, or share one budget down the call chain.
- **Hedging when the shared database is the slow part** — Three replicas all read from one database. When that database stalls, the second copy waits as long as the first, so the tail does not move. Without a budget, load climbs toward double. A low hedge win rate is the sign. Find and fix the shared cause instead.

## Use cases
<!--meta block=usecases-->

- **A cache fleet where every node holds the same data** — Any node can answer, so a copy costs one extra read. A node slowed by a noisy neighbour throws no error. A circuit breaker that counts only errors does not trip on it, and a hedge still routes around it. Pick a node on another host or zone.
- **A key-value read whose p99 is many times its median** — The slow slice comes from pauses, not from the work. A second replica usually answers at normal speed. A delay at the 95th percentile adds about 5 percent of requests.
- **A gRPC Java client calling a replicated read service** — Set a hedging policy in the service config. Its fields are hedgingDelay, maxAttempts (capped at 5) and nonFatalStatusCodes. grpc-java supports it; Go and C++ do not yet. Use round_robin, since under pick_first every copy reaches the same server. Retry throttling applies to hedges too, which limits the extra load.
- **A Cassandra table with uneven read latency** — Set the table's speculative_retry option. The coordinator then sends a read to another replica when the first is slower than a set percentile or time. You get a delayed hedge with no client change.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — send to the first replica, hedge to another after a delay, return the first answer and cancel the rest"
async function hedged<T>(
  replicas: string[],
  call: (replica: string, signal: AbortSignal) => Promise<T>,
  hedgeDelayMs: number,                      // set to a measured p95, not a guess
  spendToken: () => boolean,                 // hedge budget: false when it is empty
): Promise<T> {
  const aborts: AbortController[] = [];
  const attempt = (replica: string) => {
    const ac = new AbortController();
    aborts.push(ac);
    return call(replica, ac.signal);
  };

  const primary = attempt(replicas[0]);
  const secondary = new Promise<T>((resolve, reject) => {
    let fired = false;
    const fire = () => {
      if (fired) return;
      fired = true;
      const other = replicas.find((r) => r !== replicas[0]);
      // no other replica or no token: send no copy, wait for the first attempt
      if (other === undefined || !spendToken()) { primary.then(resolve, reject); return; }
      attempt(other).then(resolve, reject);
    };
    const timer = setTimeout(fire, hedgeDelayMs);          // slow: hedge at the delay
    primary.then(
      () => clearTimeout(timer),                           // fast: no copy is sent
      () => { clearTimeout(timer); fire(); },              // failed early: hedge now
    );
  });

  try {
    return await Promise.any([primary, secondary]);        // first answer wins
  } finally {
    aborts.forEach((a) => a.abort());                      // cancel whoever is left
  }
}
```

## In the wild
<!--meta block=wild-->

- **Envoy hedge_policy** — Since 1.11 (2019), `hedge_on_per_try_timeout` sends a retry at the per-try timeout and keeps the first request in flight. {#wild-envoy-hedge-policy}
- **Finagle BackupRequestFilter** — In finagle-core, Twitter's Scala remote-call library; sends a backup request at a latency percentile, with `maxExtraLoad` capping the extra load. {#wild-finagle-backup-requests}
- **gRPC hedging policy** — In grpc-java, not yet Go or C++. Sends up to `maxAttempts` copies (at most 5), each `hedgingDelay` apart, without waiting for failure. {#wild-grpc-hedging}
- **Apache Cassandra speculative retry** — Since 2.0.2 (2013), the per-table `speculative_retry` option sends a read to another replica past a set percentile or time. {#wild-cassandra}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **hedge delay** — the wait before the second copy goes out, a high percentile of measured latency, such as p95. A lower delay cuts more tail and adds more load. Measure it on first-attempt latency only, not on the hedged result, or the delay drifts down as hedging improves the tail
- **maximum attempts** — how many copies may be in flight for one request; each extra copy adds load for a smaller gain
- **hedge budget** — a cap on the share of requests allowed to hedge, often a token bucket refilled per request. It puts a ceiling on the extra load. Size it just above the share of requests slower than the delay percentile, about 5 percent at p95
- **eligible operations** — which calls may hedge; reads and idempotent calls only
- **replica choice** — the copy goes to a different replica, not one on the first one's host or zone. Skip hedging when no other replica is healthy

### Signals to watch
<!--meta polarity=signal-->

- **hedge rate** — the share of requests that sent a second copy; it should sit near the share above the delay percentile
- **hedge win rate** — how often the second copy answered first; a low rate means the extra load brings little gain
- **tail latency** — p99 and p99.9 with and without hedging, so the gain is measured
- **backend request rate** — total requests reaching the replicas, which rises with every hedge

### Failure modes under load
<!--meta polarity=failure-->

- **overload amplification** — the backend slows under load, more requests pass the hedge delay, more copies are sent and the backend slows further
- **correlated slowness** — every replica is slow for one shared reason, so most requests pass the hedge delay. Without a budget, load approaches double with no gain in latency
- **cancel not honoured** — losing copies keep running and use capacity
- **stale delay** — the hedge delay was set once, the latency profile moved, and the policy now hedges nearly everything or nothing

### Readiness checklist
<!--meta polarity=check-->

- Hedge only reads and idempotent calls
- Set the hedge delay from a measured percentile and review it as latency shifts
- Cap hedges with a budget and turn them off when the backend is saturated
- Check that servers drop cancelled work
- Compare tail latency and backend load before and after

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Resilience](../../../themes/resilience.md) — Answers lateness where retries only answer failure, at the price of a few percent extra load {#fluency-resilience}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Timeout / Deadline](./timeout-deadline.md) — A deadline caps the total wait, and the hedge delay sits well inside it.
- [Token Bucket](./token-bucket.md) — A token bucket can cap the share of requests allowed to hedge.
- [MapReduce](../coordination/mapreduce.md) — Batch frameworks hedge slow tasks the same way, with backup copies
- [Circuit Breaker](./circuit-breaker.md) — Hedging covers slow calls that raise no error, so a breaker that counts only errors stays closed
- [Load Shedding](./load-shedding.md) — Shed load when hedging would deepen an overload

**Alternative to**

- [Retry with Backoff](./retry-backoff.md) — Hedging handles a call that is late; it does not wait for a failure first.

**Requires**

- [Idempotency](../../messaging/idempotency.md) — A copy sent twice is safe only if the call can be repeated with the same effect.
- [Replication](../coordination/replication.md) — Needs another replica holding the same data

**Often confused with**

- [Request Coalescing](./request-coalescing.md) — Hedging duplicates one request on purpose to dodge a slow replica.
- [Scatter-Gather](../../messaging/scatter-gather.md) — Copies one read to replicas and keeps the first; scatter-gather merges different answers

**Prevents**

- [Head-of-Line Blocking](../../../hazards/head-of-line-blocking.md) — A copy on another replica means a caller no longer waits behind one slow lane.

**Exposed to**

- [Metastable Failure](../../../hazards/metastable-failure.md) — Unbudgeted hedges feed an overload loop; a hedge budget caps the load they add

**Implemented by**

- [Load balancers, proxies & gateways](../../../comparisons/load-balancers-and-gateways.md) — Envoy's route hedge_policy hedges at the proxy, so callers write no timer
- [Key-value & cache stores](../../../comparisons/key-value-stores.md) — Cassandra's speculative_retry table option hedges reads at the coordinator

<!-- relationships:end -->
