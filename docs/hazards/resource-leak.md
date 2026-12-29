---
title: Resource Leak
description: "A resource acquired but never released, shrinking capacity until new requests hang or fail"
area: hazards
owner: Oleksandr Derechei
tags: [concurrency, resource-management, lifecycle, error-handling]
status: stable
aliases: [connection leak, handle leak, file descriptor leak, unreleased connection, socket leak]
solves: [memory keeps growing until we restart the process, we restart the service every night to keep it healthy, open file handles and connections climb and never come back down, available capacity shrinks over days until everything blocks]
asks: [How do I find the code path that borrows a database connection and forgets to give it back?, What is the problem called when a program opens files or sockets and never closes them?, "My program works fine at first, then says too many open files; what did I do wrong?", Our pool's in-use count stays high after traffic stops and callers hang on acquire; is an exception path skipping close?]
---

# Resource Leak

A limited resource, such as a database connection, a file handle, a semaphore permit or a lock, is acquired but never handed back. The usual reason is an error that skips the release. Each leak takes one more out of use, until new requests hang or fail.

## What it is
<!--meta block=description-->

A resource leak is a limited resource, such as a connection, file handle, permit or lock, that is acquired and never released. Usually an exception or early return skips the release. In [exhaustion](connection-pool-exhaustion.md), the number in use falls after traffic stops. A number that stays up points to a leak, unless a query never ends or holders wait for each other. A pool with no acquire timeout hangs its callers; file handles end in a "too many open files" error.

## Explained
<!--meta block=explain-->

An error path that skips one release takes one resource out of use, usually until the process restarts. No error shows it, because the next request still finds a free one. The free count falls with each such error until none is left. From then on, a pool with no acquire timeout makes every caller wait forever. Choose a release bound to the scope over a convention that every author must remember, because one forgotten path is enough to empty the pool. Then add a timeout on every acquire, so that the next leak ends in an error instead of a hang. The timeout returns nothing, so you still have to find the code that kept the resource.

- **Early reclaim.** A hold limit that takes resources back can also cut off a slow but legitimate borrower.
- **Ownership handoff.** A release bound to the scope does not cover a resource that you hand to another thread.

**Example.** A service has a pool of 10 database connections and takes 20 requests a second. One in a hundred requests hits an error path that skips the release, so 20 x 0.01 = 0.2 connections leak a second. The pool is empty after 10 / 0.2 = 50 s, and every request then hangs while the processor idles. A Python with-block that returns the connection on exit closes the leak on every path. If another leak empties the pool later, a 2 s acquire timeout gives each caller an error after 2 s, not a silent hang.

## How it happens
<!--meta block=causes-->

```mermaid caption="How does one skipped release hang every caller? Each failed request orphans one connection, so the pool empties after its size divided by the leak rate: seconds at a high error rate, days at a low one."
flowchart TB
    A["Request acquires a pooled connection"] -->|"the work throws, or returns early"| B["Control jumps past the release call"]
    B -->|"nothing binds the release to the scope"| C["Connection orphaned — one fewer in the pool"]
    C -->|"once more per failed request"| D["Available count only ever falls"]
    D -->|"the last connection leaks"| E["Pool empty"]
    E -->|"no acquire timeout"| F["Every caller hangs, and the pool raises no error"]
```

- **No guaranteed release on the error path.** The acquire and the release sit in separate statements, so an exception or early return between them skips the release and orphans the resource.
- **No cap on acquisition makes it worse.** The code opens a new connection or handle each time instead of stopping at a limit of its own. The leak then runs into the limit of the database or the operating system. That limit then refuses new ones to every service that shares it.
- **Unclear ownership.** A resource passes across threads or calls, and nobody is named to release it. Then nobody releases it, or two holders do, which is just as damaging.
- **Nothing shows the leak early.** No alert watches the number in use, and with no acquire timeout the empty pool raises no error.

## What it costs
<!--meta block=cost-->

- **The pool runs empty.** After the last resource leaks, no acquire succeeds. Callers wait forever, or get an error where the acquire has a timeout. Leaked file handles end in an error from the operating system.
- **No error names the pool.** With no acquire timeout, the pool raises no exception and the database looks idle, while users see timeouts.
- **Request threads are consumed too.** Where each request has its own thread, a blocked caller keeps it, so the web tier's [thread pool](../patterns/concurrency/thread-pool.md) fills with parked threads. The server then stops answering requests that need no connection as well.
- **The leak is cumulative and delayed.** One lost resource per error is easy to miss. The service then fails all at once, often long after the first skipped release.
- **Double release corrupts the pool.** A second release can hand one resource to two callers, or raise the permit count above its limit.

## Getting out
<!--meta block=mitigation-->

First stop new leaks. Bind the release to the scope, so that the error path frees the resource as surely as the normal path. Use a `with` or `using` block, `try`-with-resources in Java, a destructor in C++ or `defer` in Go, which runs when the function returns. A plain `finally` block works too, with one limit: if one release in it throws, the releases after it are skipped. Give each resource its own block.

A scope does not cover a resource that you hand to another thread. Pass ownership with it, and let exactly one holder release it, which also rules out the double release. Until the receiver has accepted it, the sender is that holder. An entry kept per client or per key has no scope at all, so give it an expiry.

Then put a [timeout](../patterns/distributed/resilience/timeout-deadline.md) on every acquire. When the pool is empty, a caller gets an error you can alert on instead of waiting forever. The timeout does not return leaked resources. A [semaphore](../patterns/concurrency/semaphore.md) needs the same two parts: a timed acquire, and a release in `finally` that runs only if the acquire succeeded.

Then find the leak that you already have. Watch the number in use, because it shows a leak before the pool is empty. A count that climbs and does not fall back when traffic drops points to one. An [object pool](../patterns/gof/extra/object-pool.md) caps how many are out. With a hold limit it can also log the code that borrowed a connection and kept it, as HikariCP does with `leakDetectionThreshold`. Some pools can take the connection back too, such as Apache Commons Database Connection Pool (DBCP) with abandoned-connection removal turned on. Set a reclaim limit above your longest legitimate use, or it cuts off work in progress. DBCP counts from the last statement, so there it must be longer than your longest statement or pause.

Contain the damage while you look. Give each dependency its own pool and its own share of request threads, a [bulkhead](../patterns/distributed/resilience/bulkhead.md). A leak then blocks the callers of one dependency, not every request thread on the server. Where several services share one database, cap the connections of each service there, or one leak can use the whole limit. A restart brings the leaked connections, handles and permits of that process back, but the leak starts again, so it only buys time.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Release bound to the scope** — Acquire the connection, then put its release in a finally block. A throw or an early return then frees the connection as surely as the normal path. No author has to remember the error path in this function. A connection handed to another thread still needs explicit ownership.

  ```typescript
  async function loadOrder(pool: Pool, id: string) {
    const conn = await pool.acquire({ timeoutMs: 2000 });
    try {
      if (!id) return null; // early return still releases
      return await conn.query("select * from orders where id = $1", [id]);
    } finally {
      conn.release(); // runs on return, throw and success
    }
  }
  ```

- **A 2 s acquire timeout** — Give every acquire a timeout, so a caller that cannot get a connection fails after 2 s. When a leak has emptied the pool, it shows up as errors in the logs, not a silent hang. The timeout does not return leaked connections; you still have to find the missing release.

- **Stop traffic to tell leak from exhaustion** — When the pool is empty, take one instance out of rotation and watch its pool. If the count in use falls, slow holders filled the pool, so look for a slow query or dependency. If it stays up, look for a missing release. First rule out a query that never ends, and tasks that hold one connection while they wait for a second.

- **Explicit handoff across threads** — When a worker passes an open file handle to another thread, pass ownership with it and release in the receiver. The sender's scope ends early, so a release there frees a handle still in use. The sender releases it only when the handoff fails.

### Bad
<!--meta polarity=bad-->

- **Release only on the happy path** — A service calls release as the last line, and 1 request in 100 throws before it. At 20 requests a second that leaks 0.2 connections a second. A pool of 10 is empty in 50 s. With no acquire timeout, every request then hangs and the pool raises no error.
- **A bigger pool as the fix** — At the same 0.2 leaks a second, a pool of 20 is empty in 100 s. That buys 50 s, not a cure: the pool still drains, and the missing release stays in the code.
- **A hold limit below legitimate use** — A pool reclaims any connection held past a short limit to catch leaks. A slow but legitimate report query loses its connection mid-run and fails. Set the limit above your longest legitimate use.
- **Waiting without a timeout** — Callers block on acquire with no limit. Once the last connection has leaked, every caller waits forever and the pool raises no error. An alert on errors stays silent. The database looks idle while users see only timeouts.

## Use cases
<!--meta block=usecases-->

- **Code with early returns or throws** — Any function that takes a connection, file handle, lock or permit and can exit on an error path. Each such exit is a place a release can be skipped.
- **Callers hang while the processor idles** — Requests stall with no crash and no error, and available resources fell one at a time before it. Check for a leak before you add capacity.
- **A pool that stays empty after a spike** — Load has dropped but the number in use has not. Plain exhaustion ends once slow holders finish, so this points to a resource that was never returned. First rule out a query that never ends, and tasks that hold one connection while they wait for a second.
- **Lazy iterators over files or cursors** — A caller that stops reading early leaves the handle open until something closes the iterator. Close it in a finally block on every exit.
- **Per-client state that never expires** — A rate limiter creates one bucket per client id. Each new client adds one, and none comes back until idle keys are evicted. Check eviction before you add memory.
- **Grants held under a lease** — A holder that never releases keeps the grant until the lease expires. Set the lease above your longest legitimate hold, or keep it short and let the holder renew it while it works. Otherwise a slow holder loses its grant mid-work. After a leak, others wait until the lease ends.

## In production
<!--meta block=wild-->

- **[Transloadit Redis incident](https://transloadit.com/blog/2025/09/us-east-redis-connection-exhaustion-post-mortem/)** — 2025; an error path left Redis connections open until the servers hit their connection limits and refused other workers {#wild-transloadit-2025}
- **[CWE-772, Missing Release of Resource after Effective Lifetime](https://cwe.mitre.org/data/definitions/772.html)** — 2009, still updated; lists real leaks of file handles, sockets and memory {#wild-cwe-772-2009}
- **[Java try-with-resources, Java Specification Request (JSR) 334](https://jcp.org/en/jsr/detail?id=334)** — 2011, in Java 7; closes each declared resource when the block exits, also after an exception {#wild-jsr-334-2011}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Connection-Pool Exhaustion](./connection-pool-exhaustion.md) — A leak stays after traffic stops; exhaustion drains once slow holders finish, so check pool use after the spike.
- [Unbounded Queue](./unbounded-queue.md) — A leak fills because entries are never released, even at low load; an unbounded queue fills because work arrives faster than it is handled

**Mitigated by**

- [Thread Pool](../patterns/concurrency/thread-pool.md) — A fixed set of reused workers replaces ad-hoc threads that nobody stops
- [Object Pool](../patterns/gof/extra/object-pool.md) — One place for checkout and return caps the resources in use, and leak tracking shows which code kept one
- [Semaphore](../patterns/concurrency/semaphore.md) — A release in a finally block returns each permit; a timed acquire makes a lost one visible
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — A caller that cannot get a resource fails fast instead of blocking forever.
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Separate pools and thread shares keep one leak from blocking every request thread

**Threatens**

- [Lease](../patterns/distributed/coordination/lease.md) — A holder that never releases keeps the grant until the lease expires
- [Big Compute](../patterns/architecture/big-compute.md) — A burst pool that nobody releases keeps billing after the job ends
- [Iterator](../patterns/gof/behavioral/iterator.md) — An abandoned lazy iterator keeps its handle open until it is closed.
- [Rate Limiter](../designs/design-rate-limiter.md) — The Rate Limiter design leaks one bucket per client id until idle keys are evicted.

<!-- relationships:end -->
