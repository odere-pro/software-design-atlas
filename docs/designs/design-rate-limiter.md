---
title: Rate Limiter
description: "Resolve an endpoint's policy, delegate to a swappable limiting algorithm behind one interface, and answer each request allow-or-deny with a retry hint"
area: designs-foundational
owner: Oleksandr Derechei
tags: [low-level-design, extensibility, polymorphism, state-management]
status: stable
aliases: [throttler]
solves: ["one client hammers my API and starves everyone else, so I must cap each caller per second", different endpoints need different throttling rules and I do not want a giant if/else deciding which one runs, adding a new throttling algorithm means editing my orchestrator and every call site instead of dropping in one class, my in-memory quota tracker keeps growing because I never drop clients that stopped calling, two concurrent requests both read the same remaining quota and both slip past the limit]
asks: [How do I write a class that checks a caller's quota per route and says how many milliseconds to wait?, "Design an in-process component that lets API callers through or refuses them, with a different quota rule for each route.", "How do I code something that says no when a person asks too many times, and says when to return?", "How do I structure token bucket and sliding window log as strategies with per-client locking, idle eviction and safe reload?"]
---

# Rate Limiter

This design caps how many requests a client can make to an endpoint inside a time window. It checks the caller's quota, lets the request through if there is room, and turns it away with a retry hint if not.

## Understanding the problem
<!--meta block=description-->

A limiter for an API gateway takes a clientId and an endpoint and checks the client's quota under that endpoint's policy. It answers allowed or denied with the quota left and a retry delay.

## Explained
<!--meta block=explain-->

A single-process limiter looks up the policy for the endpoint and hands the request to a limiting algorithm behind one small interface. It returns allowed or denied, with the quota left and a wait. The algorithm can be swapped, which is the [Strategy](../patterns/gof/behavioral/strategy.md) pattern. One choice is a [token bucket](../patterns/distributed/resilience/token-bucket.md): each call spends a token, and tokens refill steadily. Choose this design when one process owns all the counters and each endpoint needs its own algorithm.

- **Racing threads.** Two threads can both see one token and pass. Lock each caller's counter.
- **Unbounded memory.** A counter is kept for every id that called. Drop idle ids.
- **Reload resets.** Rebuilding limiters gives an abuser a full quota. Change settings in place.

**Example.** /search has capacity 1000 and a refill of 10 tokens a second. A new client starts full and can burst 1,000 requests. Later its bucket holds 0.3 tokens. It needs 0.7 more, and 0.7 × 1000 ÷ 10 is 70, so the answer is denied, retry after 70 ms.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. At startup, load one config entry per endpoint. An entry names an algorithm and its parameters. Endpoint `*` sets the default policy.
2. `allow(clientId, endpoint)` enforces that endpoint's limit for that client. With capacity 3 and no refill, call 4 is denied.
3. Return `allowed`, `remaining` (quota left after this call) and `retryAfterMs`. The last is null when allowed, and −1 when a denial can never end because refill is 0.
4. An endpoint with no entry uses the default policy. With no `*` entry the default is a token bucket with capacity 100 and a refill of 10 a second.
5. Offer a token bucket and a sliding window log per endpoint. An unknown algorithm fails the load with an error naming the endpoint.
6. `reload(entries)` applies new limits while the process runs. One invalid entry rejects the whole reload and keeps the old limits.

Load, assumed: 100 endpoints, 32 caller threads, 2,000 calls a second on average and 10,000 at peak, one process. Out of scope: many servers, metrics.

### Non-functional (constraints)
<!--meta requirement=nfr-->

- **Extensibility** — a new algorithm is 1 class plus 1 factory case; 0 lines change elsewhere.
- **Isolation** — one client's calls change 0 results for another.
- **Honest retry** — for both algorithms, a repeat after `retryAfterMs` is allowed; 1 ms earlier is denied.
- **Thread safety** — 32 threads on one client with capacity N and no refill get exactly N allowed.
- **Latency** — `allow` has a p99 under 1 ms at 10,000 calls a second.
- **Bounded memory** — state stays under 1 gigabyte (GB) at 10,000 new client ids a second for an hour, admitting 0 extra calls.
- **Reload safety** — lowering a limit never returns spent quota (growth step 3).

## Right-sizing
<!--meta block=sizing-->

**Rate.** Peak 10,000 calls a second is 5 times the average, from clients that retry together after a dependency recovers.

**CPU.** At an assumed 1 µs a call, 10,000 × 1 µs is 10 ms a second, 1% of one core. One client at 1,000 calls a second holds its lock 0.1% of the time.

**Entry size, assumed.** A bucket entry is 0.2 KB (key 60 B, map node 40 B, bucket 48 B). A log entry adds 8 B a timestamp, up to 100: 0.2 KB + 100 × 8 B = 1.0 KB.

**Growth without removal.** 10,000 new ids a second × 0.2 KB = 2 megabytes (MB) a second: 1 GB in 500 s.

**Growth with idle removal.** An entry lives for its idle time plus the 60 s between sweeps. The worst bucket idle time is capacity ÷ refill: for /search, 1000 ÷ 10 = 100 s. So an entry lives 100 + 60 = 160 s: 160 s × 10,000 = 1.6M entries × 0.2 KB = 320 MB. At this peak each new id calls once. A log starts with 4 timestamp slots, so its entry is 0.2 KB + 4 × 8 B, rounded up to 0.25 KB. A log with a 60 s window gives 120 s × 10,000 × 0.25 KB = 300 MB. The bound holds for bucket idle times up to 440 s: 500 s minus the 60 s between sweeps. Log entries reach 1 GB in 400 s, so a log window can be at most 340 s.

**Sweep.** 1.6M entries at an assumed 50 ns take 80 ms a minute: 0.13% of a core.

## Core entities
<!--meta block=entities-->

- **RateLimiter** — the only public surface. Holds an endpoint → `Limiter` map, with `*` as default, behind one reference that `reload` replaces.
- **Limiter** — the interface every algorithm implements.
- **RateLimitResult** — an immutable [value object](../patterns/ddd/value-object.md): `allowed`, `remaining`, `retryAfterMs` (nullable `Long`).
- **LimiterFactory** — builds a `Limiter` from a config entry.
- **TokenBucket** — one client's state: `tokens` (a whole number of thousandths), `lastRefillMs`, and `dead`, set by the sweeper on removal.
- **RequestLog** — one client's state: kept timestamps, newest last, and `dead`.
- **Sweepable**, **Reconfigurable** — optional one-method interfaces (growth steps 2 and 3).
- **Request, Client, Endpoint — not classes.** Each is an argument or a map key.

## The interface
<!--meta block=interface-->

```json summary="The config (one entry per endpoint; * is the default)"
[
  { "endpoint": "/search", "algorithm": "TokenBucket",
    "algoConfig": { "capacity": 1000, "refillRatePerSecond": 10 } },
  { "endpoint": "/login", "algorithm": "SlidingWindowLog",
    "algoConfig": { "maxRequests": 100, "windowMs": 60000 } }
]
```

```python summary="The public API"
class RateLimiter:
    def allow(self, client_id: str, endpoint: str) -> RateLimitResult:
        m = self._limiters  # one read of the map
        return m.get(endpoint, m["*"]).allow(client_id)

    def reload(self, entries: list[dict]) -> None: ...  # raises ConfigError

class Limiter:  # exactly one method
    def allow(self, key: str) -> RateLimitResult: ...
```

`allow` never raises. `reload` raises `ConfigError` for an unknown algorithm or a missing or out-of-range parameter, and changes nothing. Every parameter is a whole number of at least 1, but `refillRatePerSecond` can be 0. The map always holds `*` (FR-4).

## How the system is built
<!--meta block=architecture-->

At startup the factory builds one limiter per config entry for `RateLimiter`.

~~~mermaid caption="RateLimiter resolves an endpoint to a limiter; each algorithm keeps its own per-client state."
classDiagram
    class RateLimiter {
        -Map~String,Limiter~ limiters
        +allow(clientId, endpoint) RateLimitResult
        +reload(entries) void
    }
    class Limiter {
        <<interface>>
        +allow(key) RateLimitResult
    }
    class Sweepable {
        <<interface>>
        +sweep(nowMs) void
    }
    class Reconfigurable {
        <<interface>>
        +update(params) void
    }
    class LimiterFactory {
        +create(entry) Limiter
    }
    class RateLimitResult {
        -bool allowed
        -int remaining
        -Long retryAfterMs
    }
    class IdleSweeper {
        +run() void
    }
    class TokenBucketLimiter {
        -Map~String,TokenBucket~ buckets
    }
    class SlidingWindowLogLimiter {
        -Map~String,RequestLog~ logs
    }
    class TokenBucket {
        -long tokens
        -long lastRefillMs
        -bool dead
    }
    class RequestLog {
        -long[] timestamps
        -bool dead
    }
    RateLimiter o-- "*" Limiter : owns per endpoint
    RateLimiter ..> LimiterFactory : builds via
    RateLimiter --> IdleSweeper : starts, gives current map
    IdleSweeper ..> Sweepable : calls sweep
    RateLimiter ..> Reconfigurable : calls update
    LimiterFactory ..> Limiter : creates
    Limiter ..> RateLimitResult : returns
    Limiter <|.. TokenBucketLimiter
    Limiter <|.. SlidingWindowLogLimiter
    Sweepable <|.. TokenBucketLimiter
    Sweepable <|.. SlidingWindowLogLimiter
    Reconfigurable <|.. TokenBucketLimiter
    Reconfigurable <|.. SlidingWindowLogLimiter
    TokenBucketLimiter o-- "*" TokenBucket : per client
    SlidingWindowLogLimiter o-- "*" RequestLog : per client
~~~

### Components & communication {#architecture-h3-1}

- **RateLimiter** — forced by FR-2, FR-4, FR-6. Without it callers pick the limiter. Rejected: each limiter looks up its endpoint, leaving reload no single reference to swap.
- **Limiter** — the one-method contract. Without it `RateLimiter` branches on the algorithm name.
- **LimiterFactory** — knows every algorithm. Without it a bad name is not caught at load.
- **RateLimitResult** — the answer. A bare boolean drops the wait.
- **TokenBucketLimiter**, **TokenBucket** — a bucket per client.
- **SlidingWindowLogLimiter**, **RequestLog** — a log per client. A fixed-window counter was rejected: it passes twice the quota at a window edge.
- **IdleSweeper**, **Sweepable** — remove idle state.
- **Reconfigurable** — update in place.

### Where each requirement lands {#architecture-h3-2}

- FR-1, FR-5 — `LimiterFactory` (deep dive 1).
- FR-2 — `allow` and the limiters (deep dives 2, 3).
- FR-3 — `RateLimitResult`, retry rules (deep dive 3).
- FR-4 — default limiter (deep dive 2).
- FR-6 — `reload` (deep dive 6).
- Extensibility — interface and factory (deep dive 1).
- Isolation — a map per limiter (deep dive 2).
- Honest retry — retry rules (deep dive 3).
- Thread safety — entry lock (deep dive 4).
- Latency — one lookup, one lock (deep dive 2).
- Bounded memory — `IdleSweeper`, except at a refill of 0 (deep dive 5).
- Reload safety — `Reconfigurable`, with three exceptions (deep dive 6).

## Deep dives
<!--meta block=deepdives-->

### 1 · How does a new algorithm plug in? → NFR: extensibility

**Put each algorithm behind a one-method `Limiter` interface, and build it in one factory.**

- **A base class (rejected).** The algorithms share no state.
- **One method (chosen).** No algorithm carries a method it does not use. `Sweepable` and `Reconfigurable` are separate for the same reason.
- **A factory switch (chosen).** The `algorithm` name picks the class.
- **A registry (rejected).** Only run-time registration needs it.

### 2 · Where does each client's state live? → NFR: isolation, latency

**Each limiter owns a map from client id to a small state entry.** One client's entry is never read for another.

- **Default policy.** All endpoints without an entry share one default limiter, so a client has one bucket across them. One limiter per unmapped endpoint grows without bound.
- **Refill on demand.** A bucket computes its refill from elapsed time when a call arrives. A refill thread is rejected: it scans idle clients.
- **Latency.** A call holds its entry's lock about 1 µs (assumed), so behind 31 other threads it waits 31 µs, under 1 ms. Measure p99 in the 32-thread test.

### 3 · How does a denial say when to come back? → NFR: honest retry

**Compute the wait from the algorithm's own state, round up, and read a monotonic millisecond clock.**

- **Token bucket.** Count in thousandths of a token, so a refill of 10 a second adds 10 a millisecond. With a double, rounding can add 1 ms to the wait. After refill, if `tokens ≥ 1000` spend 1000 and return `remaining = floor(tokens ÷ 1000)`. Otherwise `remaining = 0` and `retryAfterMs = ceil((1000 − tokens) ÷ refillRate)`, or −1 when `refillRate` is 0.
- **Sliding window log.** Drop timestamps at or before `now − windowMs`. If fewer than `maxRequests` remain, append `now` and return `remaining = maxRequests − size`. Otherwise `remaining = 0` and `retryAfterMs = t + windowMs − now`, where `t` is the (size − maxRequests + 1)th oldest timestamp: when enough drop out to leave room.

### 4 · How do two calls for one client stay correct? → NFR: thread safety

**Lock each client's entry, not the limiter.** Two threads that both read one token admit two calls ([race condition](../hazards/race-condition.md)).

```python summary="TokenBucketLimiter.allow — one lock per client entry"
def allow(self, key: str) -> RateLimitResult:
    while True:
        e = self._entries.get_or_create(key, self._new_entry)  # atomic
        with e.lock:
            if e.dead:
                continue  # retry on a fresh entry
            now = monotonic_ms()
            p = self._params
            e.tokens = min(p.capacity * 1000, e.tokens + max(0, now - e.last_ms) * p.refill)
            e.last_ms = now
            allowed = e.tokens >= 1000
            if allowed:
                e.tokens -= 1000
            remaining = e.tokens // 1000 if allowed else 0
            retry = None if allowed else -1 if p.refill == 0 else ceil((1000 - e.tokens) / p.refill)
        return RateLimitResult(allowed, remaining, retry)  # built outside the lock
```

- **Entry lock.** One lock per limiter is rejected: it serialises clients.
- **Atomic get-or-create.** A plain map can lose or duplicate an entry, so the map is concurrent.
- **Clock read.** Read `now` inside the lock. Outside, a thread can hold a time older than the stored one; `max(0, …)` stops a negative difference.

### 5 · How does memory stay bounded? → NFR: bounded memory

**Remove an entry once its state equals a new client's.**

- **When an entry can go.** A bucket, when its refilled tokens equal capacity; a log, when every timestamp has left the window.
- **Refill 0 misses the 1 GB limit.** Removing a spent bucket returns its quota, so it stays. 5M spent clients fill 1 GB. Use refill 0 only where fewer clients can call.
- **Who removes it.** `IdleSweeper` runs `sweep(nowMs)` every 60 s on each `Sweepable` limiter. Each run reads the current map, so it finds limiters that a reload added.
- **The race.** A thread can hold an entry the sweeper just removed. Its spend is lost, and the next call gets a full new bucket. So the sweeper marks the entry dead under its lock. A thread that finds a dead entry retries `get_or_create`.

```python summary="TokenBucketLimiter.sweep — the sweeper side of dead"
def sweep(self, now_ms: int) -> None:
    for key, e in list(self._entries.items()):
        with e.lock:
            if self._refilled(e, now_ms) >= self._params.capacity * 1000:
                e.dead = True
                self._entries.pop(key)
```

- **A least-recently-used (LRU) size cap (rejected).** It evicts an active client, who then gets a full burst.

### 6 · How do limits change while running? → NFR: reload safety

**Validate and build every new entry first, then replace one reference.**

- **First version: rebuild all** (growth step 1). Fresh limiters hold no client entries, so lowering a limit gives a spent client a full quota.
- **Later version: update in place** (growth step 3). After all entries validate, `reload` calls `update(params)` on each limiter whose algorithm is unchanged, then swaps the map. Reloads run one at a time, under one lock. The next call caps the bucket at its new capacity; spent quota stays spent.
- **Three exceptions.** A new algorithm, a removed entry, or a first own entry after using the default moves clients to a limiter that never counted their calls. A spent client can get one full quota, which misses Reload safety. To stop an abuser at once, lower the limit in force, `*` included: that updates in place.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **RateLimiter** — no AWS service; a Java 21 class with a volatile map. The sketches are Python for brevity.
- **Limiter** — a Java interface.
- **LimiterFactory** — a Java switch.
- **RateLimitResult** — a Java record.
- **TokenBucketLimiter, TokenBucket** — Java over `ConcurrentHashMap` and `synchronized`.
- **SlidingWindowLogLimiter, RequestLog** — Java over a `long[]` ring that starts at 4 slots and doubles: 8 B a timestamp.
- **IdleSweeper, Sweepable** — a `ScheduledExecutorService`.
- **Reconfigurable** — a Java interface.

### Cost
<!--meta polarity=cost-->

- **Nothing to run** — in-process; AWS prices as of 2026-11.
- **Memory** — about 320 MB of heap at the sizing peak.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — one engineer: 4 days to step 1 with a 32-thread test, 2 days each for steps 2 and 3.
- **Watch** — `allow` p99 over 1 ms; heap over 500 MB; a sweep over 200 ms; a failed reload.
- **Pages someone** — Heap over 1 GB: check the sweeper runs and no refill is 0. A client above its quota: rerun the 32-thread test. Every call denied after a reload: check its parameters.

## How it grows
<!--meta block=growth-->

- **Step 1 · Two algorithms, a lock per client** — `RateLimiter`, the factory, `RateLimitResult` and both limiters. `reload` rebuilds. Meets FR-1 to FR-6 at 10,000 calls a second. It misses Bounded memory and Reload safety.
- **Step 2 · Idle sweeper** — At 10,000 new ids a second the map reaches 1 GB in 500 s. Add `IdleSweeper`, `Sweepable` and the `dead` flag.
- **Step 3 · In-place reload** — Rebuilding returns spent quota when you lower a limit. Add `Reconfigurable` and the keep-and-update reload.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **Cheap new algorithms.** One class, one case.
- **Separate clients.** Counters never mix.
- **No refill timer.** Buckets refill on the next call.
- **Exact retry hint.** A caller learns when to return.

### What it gives up
<!--meta polarity=con-->

- **One process.** A second server counts the same client on its own, so a shared limit lets through up to twice the quota. A restart or a deploy empties every counter, so even a denied client gets a full quota.
- **Three reloads return quota.** See deep dive 6.
- **No slow bucket.** The lowest refill above 0 is 1 token a second. A limit such as 5 a minute needs the window log.
- **Locking cost.** Every call takes a lock.
- **A fixed idle bound.** An idle time or log window over the bound in Right-sizing breaks the 1 GB limit. A refill of 0 can too.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Choose the algorithm per endpoint** — Login uses the window log; search the token bucket.
- **Return the wait** — A client sleeps retryAfterMs, then retries. At −1 it stops.

### Bad
<!--meta polarity=bad-->

- **Check, then update, with no lock** — Two threads pass on the last token.
- **Rebuild limiters to lower a limit** — A spent client gets a full quota.

## Use cases
<!--meta block=usecases-->

- **One gateway process owns every counter** — The guarantee ends with a second server.
- **Endpoints need different rules** — One allows bursts, another caps a rolling window.
- **Callers must know when to return** — The wait stops early retries.

## What's expected at each level
<!--meta block=levels-->

- **Junior** — builds a `RateLimiter`, a `Limiter` interface, a value result and a factory.
- **Mid-level** — draws the boundaries, handles unknown endpoints and gets the retry math right for one algorithm.
- **Senior** — fixes the check-then-act race with a per-client lock, caps refill for a long-idle client, and names the unbounded map.
- **Staff** — explains when an idle entry can go, argues rebuild against in-place reload, and names the second-server break.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Race Condition](../hazards/race-condition.md) — The base allow is check-then-act: two threads of one client both read one token and both pass until the bucket is locked.
- [Resource Leak](../hazards/resource-leak.md) — A bucket or log is kept for every clientId that ever called, so the maps grow until idle keys are evicted.

**Demonstrates**

- [Strategy](../patterns/gof/behavioral/strategy.md) — interchangeable limiting algorithms sit behind one Limiter interface; RateLimiter does not know which runs
- [Token Bucket](../patterns/distributed/resilience/token-bucket.md) — the flagship algorithm — a per-client bucket that refills at a steady rate and permits bursts up to capacity
- [Open/Closed Principle](../principles/open-closed.md) — adding an algorithm is a new class plus one factory case; RateLimiter and existing limiters stay untouched
- [Interface Segregation Principle](../principles/interface-segregation.md) — Limiter is a single allow(key) method, so no algorithm carries state or behaviour it does not use
- [Value Object](../patterns/ddd/value-object.md) — RateLimitResult is an immutable record of allowed/remaining/retryAfterMs, set once and read-only
- [You Aren't Gonna Need It (YAGNI)](../principles/yagni.md) — no registry until run-time registration is needed; update(params) arrives only at growth step 3
- [Monitor Object](../patterns/concurrency/monitor-object.md) — thread safety comes from synchronizing each client's check-and-update on the bucket object's own lock
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — The design is a rate limiter: one allow call per client and endpoint returning allowed, remaining and retry-after
- [Sliding Window](../patterns/distributed/coordination/sliding-window.md) — Sliding Window Log is one of the per-endpoint algorithms, keeping a queue of timestamps per client
- [Immutability](../patterns/functional/immutability.md) — RateLimitResult is a read-only value, set once so the answer cannot change in flight
- [Factory Method](../patterns/gof/creational/factory-method.md) — LimiterFactory reads the algorithm discriminator from heterogeneous config and constructs the matching Limiter subtype

<!-- relationships:end -->
