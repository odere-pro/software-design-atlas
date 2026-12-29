---
title: Object Pool
description: Reuses a fixed set of expensive objects
area: gof-extra
owner: Oleksandr Derechei
tags: [low-level-design, resource-management, latency]
status: stable
aliases: [resource pool, connection pool, object pooling, resource pooling]
solves: [opening a fresh database connection on every request is dominating my response time, the database is rejecting me because my service opened too many connections at once, the TCP handshake and auth cost more than the query I actually wanted to run, garbage collection pauses keep spiking because I allocate a huge buffer per request, I have no ceiling on how much of a scarce external resource my service grabs]
asks: [How do I keep a few ready-made database clients open and lend them out to each request?, What is the technique where callers borrow a prebuilt instance and hand it back instead of making a new one?, "Making this thing is slow, so can I make a few once and share them by taking turns?", "Threads hit the borrow timeout because an error path never returns its connection; how should checkout, reset and sizing work?"]
---

# Object Pool

Keeps a fixed set of expensive-to-build objects alive and hands them out on loan — so callers borrow and return rather than allocate and discard.

## What it is
<!--meta block=description-->

An object pool keeps a set of already-built objects ready for reuse. A client acquires one, uses it and releases it, instead of building and discarding one each time. It pays off when construction is costly, such as a database connection, and the fixed size also caps use of a scarce resource.

## Explained
<!--meta block=explain-->

An object pool keeps a fixed set of already-built objects, such as database connections, and lends one out per use. A caller takes one, uses it and gives it back. You pay the setup cost once and not on every request. The pool's size also caps how many of a scarce resource are open at once. Choose it over creating objects on demand only when construction is measurably slow or the resource must be capped. For an object a modern runtime creates in nanoseconds, a pool is overhead and a new way to fail.

- **Dirty returns.** An object returned dirty leaks one caller's data to the next, so reset it on return.
- **Leaks.** An object never returned shrinks the pool until everyone waits, so return it in a finally block and set a borrow timeout.
- **Deadlock.** A task holding one object while waiting for another from the same pool can deadlock, so borrow one at a time.
- **Shared sizing.** Size the pool against the total across every service that shares the resource.

**Example.** A database allows 100 connections, and opening one takes 30 ms of handshake. A pool pays that 30 ms once per connection, not on every request. A service runs 10 copies and gives each a pool of 8: 80 connections, 20 spare. A request that fails and forgets to return its connection loses one per failure. After 8 failures in one copy, that copy has none left. Each request there waits the 2 s borrow timeout and then errors, while the other 9 copies stay fine. A finally block that returns the connection ends the leak. Had you set 12 per copy, 10 x 12 = 120 would exceed the 100 the database allows.

## How it works
<!--meta block=structure-->

```mermaid caption="When is a pooled object reused, and when is it destroyed? It goes back to idle after a clean reset, and is destroyed when its reset or validation fails, or it expires or is evicted."
stateDiagram-v2
    [*] --> Idle: create
    Idle --> InUse: acquire
    InUse --> Idle: release, reset
    InUse --> Destroyed: reset fails
    Idle --> Destroyed: fails validation, expiry, eviction
    Destroyed --> [*]
    note right of Idle: sits in the free list, ready to lend
    note right of InUse: checked out by one client
```

## Variations
<!--meta block=variations-->

- **Fixed or elastic** — A fixed pool holds a constant number of objects. An elastic one grows toward a maximum under load and shrinks when idle. Fixed gives predictable resource use; elastic trades that for adaptability.
- **Blocking or fail-fast acquire** — When the pool is empty, acquire can block until an object is returned, usually with a timeout. It can also fail immediately, so the caller can back off. Blocking smooths bursts; fail-fast surfaces exhaustion sooner.
- **Validation on borrow / return** — Test the object before handing it out, so a client rarely gets a dead one. For a connection, the test is a ping or a socket check. The object can still die between the check and first use.
- **[Thread Pool](../../concurrency/thread-pool.md)** — The most common specialization: a pool whose objects are worker threads, fed a queue of tasks. Reuses the expensive thread rather than the result of its work.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Spreads the cost of expensive construction** across many uses instead of paying it every time.
- **Caps how many of a scarce resource** are in use at once, at a fixed ceiling.
- **Cuts constant allocate-and-discard churn** and the garbage-collection pressure it creates.
- **Keeps acquire wait near zero** while the pool holds an idle object; once it is exhausted, callers wait up to the acquire timeout.

### Cons
<!--meta polarity=con-->

- **Reused objects keep their old state** — forget to reset one and it leaks data between clients.
- **An object borrowed and never returned** is lost, and enough such leaks starve the whole pool.
- **Adds real machinery to build and maintain**: sizing, validation, eviction, thread safety.
- **For cheap objects**, a modern allocator or garbage collector often beats a pool outright.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Building the object is genuinely expensive** — connections, threads, sockets, large buffers.
- **Each object is used briefly** but acquired again and again at high frequency.
- **You need a hard cap** on how many of a scarce resource are alive at once.

### Avoid when
<!--meta polarity=avoid-->

- **The objects are cheap to create** — pooling adds overhead and buys nothing.
- **Their state is large or awkward** to wipe clean before the object is reused.
- **Callers hold each object** for long or unpredictable spans: reuse is rare and a slow holder starves the pool.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A connection pool sized against the database's total limit** — The database allows 100 connections, and opening one takes 30 ms of handshake. You run 10 copies of the service with a pool of 8 each: 80 connections, 20 spare. Because you sized against the total, you can check the new sum before you add a copy, and avoid refused connections.

- **Return in a finally block, with a borrow timeout** — Wrap every borrow so the connection goes back even when the request fails. Reset on return; if the reset fails, discard the object rather than return it dirty. The timeout turns a silent hang into a visible error; the finally block ends the [leak](../../../hazards/resource-leak.md).

  ```typescript
  const conn = await pool.acquire({ timeoutMs: 2000 });
  try {
    return await conn.query(sql);
  } finally {
    try { await conn.reset(); pool.release(conn); } catch { pool.destroy(conn); }
  }
  ```

- **Validate a connection on borrow** — Ping the connection before handing it out, so a caller rarely gets a dead one. The check costs one round trip per borrow. It turns stale state into a replacement inside the pool, not a connection error in the caller. A connection can still die between the check and first use, so the caller still handles that one error.

- **Fail-fast acquire where a caller can back off** — When the pool is empty, acquire fails at once instead of blocking. The caller backs off or sheds the request, so exhaustion surfaces immediately, not as a growing line of waiting callers. Blocking acquire smooths short bursts instead. Choose fail-fast where a quick error is worth more to the caller than a late answer.

### Bad
<!--meta polarity=bad-->

- **Pooling objects that are cheap to build** — You pool small objects that a modern runtime creates in nanoseconds. Every use now pays for acquire, release, reset and thread safety, and nothing gets faster for it. You have also added new ways to fail, such as a leaked object or a dirty one, for no gain.
- **Releasing objects without a reset** — A request leaves its session state on the object and releases it. The next caller borrows the same object and reads the first caller's data. Reuse is what makes this leak possible, so reset on return is part of the pattern, not an option. If the state is large or awkward to wipe, do not pool the object at all.
- **Sizing each copy's pool on its own** — Each of 10 service copies gets a pool of 12, because 12 looked safe for one copy. Together they can open 120 connections, and the database allows 100. Whichever connection opens past the 100th is refused, in whichever copy asked, so the failure looks random.
- **Holding one object while waiting for another** — A task borrows a connection, then asks the same pool for a second one. When as many tasks as the pool holds do this at once, each holds one and waits for one, and none can finish. The pool deadlocks with no error until the borrow timeout fires. Borrow one object at a time from a pool.

## Use cases
<!--meta block=usecases-->

- **A service in front of a database with a connection cap** — The database allows a fixed number of connections. Every new one pays a handshake. A pool pays the handshake once per connection and caps how many are open. A traffic spike then waits at the pool, up to the acquire timeout, instead of overrunning the database.
- **A cache client on a latency-critical path** — Opening a connection per call puts a handshake into every request. The [distributed cache design](../../../designs/design-distributed-cache.md) pools connections to take that handshake cost out of the p95/p99 latency tail.
- **A rate limiter checked a million times a second** — Each check must finish inside a tight latency budget. Connection setup cannot sit on that path. In the [distributed rate limiter](../../../designs/distributed-rate-limiter.md), a pool keeps live connections open, so setup is paid once per connection and not on every check.
- **A code grader that needs a runtime per submission** — Container startup is expensive next to one grading run. The [LeetCode design](../../../designs/leetcode.md) keeps a pool of pre-warmed runtimes, so a submission borrows one ready to run instead of waiting on startup.
- **Many short tasks that each need a thread** — Creating a thread per task pays thread setup every time. Nothing then caps how many run. A [thread pool](../../concurrency/thread-pool.md) reuses a fixed set of worker threads fed from a task queue.
- **Large buffers allocated and thrown away at a high rate** — Constant allocate-and-discard churn of big buffers drives garbage-collection pressure. Reusing buffers from a pool cuts that churn, as long as you clear each buffer before the next caller gets it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a bounded generic pool with a borrow-and-return helper"
interface PoolOptions<T> {
  readonly create: () => T;   // build a fresh object (the expensive step)
  readonly reset: (obj: T) => void;  // wipe per-use state before reuse
  readonly destroy: (obj: T) => void; // close a dropped object; must not throw
  readonly max: number;       // hard ceiling on live objects
}

class ObjectPool<T> {
  private readonly idle: T[] = [];
  private live = 0;
  constructor(private readonly opts: PoolOptions<T>) {}

  // … cut: blocking wait with timeout, validate on borrow, eviction (destroy and live--), double-release guard.
  acquire(): T {
    const reused = this.idle.pop();
    if (reused !== undefined) return reused;
    if (this.live >= this.opts.max) throw new Error("pool exhausted");
    const obj = this.opts.create(); // a throwing build must not use up capacity
    this.live++;
    return obj;
  }

  release(obj: T): void {
    try { this.opts.reset(obj); }
    catch { this.opts.destroy(obj); this.live--; return; } // failed reset: close it, then free its slot
    this.idle.push(obj);
  }

  // Borrow, run, return even if work throws. Synchronous work only: a Promise would be released before it settles; for async, make use async and await work(obj) inside the try.
  use<R>(work: (obj: T) => R): R {
    const obj = this.acquire();
    try { return work(obj); } finally { this.release(obj); }
  }
}
```

## In the wild
<!--meta block=wild-->

- **HikariCP** — Default Java database (JDBC) connection pool in Spring Boot since 2.0; keeps connections warm and lends them out under a hard ceiling. {#wild-hikaricp}
- **PgBouncer** — PostgreSQL connection pooler; transaction mode returns a server connection to the pool when each transaction ends, so many clients share few backends. {#wild-pgbouncer}
- **Apache Commons Pool** — 2.x, the generic pool behind DBCP2; a PooledObjectFactory builds, validates and destroys objects. An optional evictor, started by durationBetweenEvictionRuns, retires idle ones. {#wild-commons-pool}
- **Go sync.Pool** — Since Go 1.3; reuses temporary buffers. It sets no cap and can drop items at any time, so it does not suit connections. {#wild-go-sync-pool}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Maximum pool size** — The hard ceiling on live objects (HikariCP maximumPoolSize, Commons Pool maxTotal). Doubles as the cap on the scarce downstream resource. The sum across all app instances must stay under the resource limit, for example the database max_connections. To find the number, watch peak active objects (the utilization signal) under realistic load. Set the ceiling just above that peak, within this instance's share of the limit.
- **Acquire timeout** — How long acquire() blocks on an empty pool before failing (HikariCP connectionTimeout, Commons Pool maxWait). Bounds exhaustion into a fast error instead of an indefinite hang.
- **Validation on borrow / return** — Test an object before lending it (Commons Pool testOnBorrow / testOnReturn / testWhileIdle, HikariCP connection validation / keepaliveTime). A dead connection or socket is then discarded, not handed to a client.
- **Idle eviction and max lifetime** — When to retire objects (HikariCP idleTimeout and maxLifetime, Commons Pool maxIdle and minEvictableIdleDuration). In Commons Pool, minEvictableIdleDuration works only when durationBetweenEvictionRuns is positive, because that starts the evictor. Recycling long-lived objects avoids servers dropping connections the pool still believes are good.
- **Minimum idle / warm size** — A floor of pre-created objects kept ready (HikariCP minimumIdle). A burst after idle then does not pay the full construction cost on its first requests.
- **Leak detection threshold** — How long a borrow may be held before the pool logs a leak warning (HikariCP leakDetectionThreshold). Set it above your slowest legitimate hold; it logs the leak and does not reclaim the object.
- **Return granularity** — When a borrowed connection goes back to the pool (PgBouncer pool_mode: session, transaction or statement). Returning per transaction lets far more clients share few server connections.

### Signals to watch
<!--meta polarity=signal-->

- **Pool utilization** — Active versus idle versus total objects (HikariCP exposes ActiveConnections, IdleConnections, TotalConnections). Sustained near-100% active means the pool is exhausted or close to it. Check for a slow downstream or a leak before you raise the size.
- **Callers awaiting acquire** — Callers blocked waiting for a free object, that is, the pool queue depth (HikariCP PendingConnections). A rising value precedes acquire timeouts.
- **Acquire wait time** — Time from pool acquire() to receiving an object. Near zero when warm; climbing wait time is the early sign of contention before exhaustion.
- **Acquire timeout / failure rate** — Count of acquires that hit the timeout without getting an object. It is the direct symptom of exhaustion or a leak.

### Failure modes under load
<!--meta polarity=failure-->

- **Pool exhaustion** — Every object is borrowed; new callers block until the acquire timeout and then fail. Often a downstream slowdown holding objects longer, not more traffic.
- **Object / connection leak** — A borrowed object is never returned (missing release in an error path). The available count decays toward zero and the pool eventually serves no one. To tell a leak from exhaustion under a slow downstream, check active objects after traffic drops. With a leak, the count stays at the ceiling. After a slowdown, it falls once the downstream recovers.
- **Stale object handed out** — With validation off, the pool lends out an object that the far end has already closed (idle-killed connection, half-open socket). The object fails on first use with a connection error that does not name the pool as the cause.
- **State bleed between clients** — Per-use state is not reset on release, so the next borrower inherits it. Examples are an uncommitted transaction, a set session variable and leftover buffer contents.

### Readiness checklist
<!--meta polarity=check-->

- Maximum pool size is sized against the downstream limit, counting every app instance that shares it
- Acquire has a bounded timeout so exhaustion fails fast instead of hanging
- Objects are validated on borrow or bounded by a max lifetime
- Per-use state is reset on release and borrow/return is balanced, with leak detection enabled
- Idle and max-lifetime eviction are configured to match how long the far end keeps objects alive

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Performance](../../../themes/performance.md) — Reuse expensive objects to cut allocation cost. {#fluency-performance}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Semaphore](../../concurrency/semaphore.md) — The pool's size cap works like a counting semaphore over its objects

**Has variant**

- [Thread Pool](../../concurrency/thread-pool.md) — A thread pool is an object pool of workers

**Often confused with**

- [Flyweight](../structural/flyweight.md) — Share immutable state vs. reuse whole objects

**Prevents**

- [Improper Instantiation](../../../hazards/improper-instantiation.md) — Spreads construction cost across many uses, and caps the scarce resource underneath
- [Resource Leak](../../../hazards/resource-leak.md) — Centralises acquire and release so a missed return is bounded and detectable; the object is lost unless a hold limit reclaims it

**Exposed to**

- [Connection-Pool Exhaustion](../../../hazards/connection-pool-exhaustion.md) — Can fall into connection pool exhaustion when a fixed pool whose borrowers slow down runs dry while traffic stays flat

**Demonstrated by**

- [Distributed Cache](../../../designs/design-distributed-cache.md) — shows connection pooling removing handshake cost from the p95/p99 latency tail
- [Distributed Rate Limiter](../../../designs/distributed-rate-limiter.md) — a pool of live connections amortises setup cost across a million checks a second inside the latency budget

<!-- relationships:end -->
