---
title: Bulkhead
description: Isolates resources so one failure can't sink all
area: distributed-resilience
owner: Oleksandr Derechei
tags: [resilience, isolation, resource-management]
status: stable
aliases: [bulkhead isolation, compartmentalization, thread pool isolation, failure isolation, resource isolation]
solves: [one slow dependency ate every thread and now unrelated endpoints time out too, a single big customer spikes traffic and starves capacity for everybody else, my connection pool is always empty because one chatty endpoint hogs it all, "checkout breaks whenever the recommendation service is slow, even though the two share no code", one runaway background job keeps dragging the whole process down with it]
asks: [How do I cap concurrent calls to each downstream service so a hanging one cannot use up all my threads?, "What is the pattern named after ship compartments, where each dependency gets its own limited share of threads or connections?", How do I stop one slow part of my app from making all the other parts stop working?, "Should each downstream client get its own semaphore or connection pool, and how do I size permits from peak concurrency?"]
favourite: true
---

# Bulkhead

Partitions threads, connections, or other shared resources into isolated compartments per dependency or tenant — so one failing or saturated consumer drains only its own pool, never the rest of the system's.

## What it is
<!--meta block=description-->

One slow dependency can hold every thread in a pool your whole service shares, so unrelated calls such as checkout fail too. A bulkhead gives each dependency its own small, fixed share of the resource. A call takes a permit from its own share or is refused at once, so exhaustion stops at the compartment, as a ship's watertight bulkheads stop a flood.

## Explained
<!--meta block=explain-->

Without a bulkhead, every call draws from one shared pool of threads or connections. When a dependency slows down, its calls hold threads for the full wait, soon take every thread, and calls to healthy dependencies then find none and fail as well. With a separate share per dependency, a refusal names the dependency at fault. Nothing has to detect an error, so it works when a dependency is only slow. Choose it over a [rate limiter](rate-limiter.md) when calls pile up in progress: a limiter caps calls started per second, but when a dependency hangs, any allowed rate still piles up.

- **Idle shares.** Reserved capacity sits unused, so split only the dependencies that can stall.
- **Sizing guess.** A share too small recreates the starvation, so measure peak concurrent calls per dependency first.
- **Shared roots.** Shares on one database fill together, so split that resource too, and pair with a [circuit breaker](circuit-breaker.md).

**Example.** A service has 100 threads. Checkout calls payment at 50 requests a second, each taking 100 ms, so 5 threads are busy. Recommendations get 100 requests a second at 50 ms, so 5 more. Recommendations slow to 10 s. With one shared pool, 100 calls a second need 1,000 threads, the pool is empty after 1 s, and checkout fails. With a bulkhead of 20 threads each, recommendations fill their 20 in 0.2 s and every later call is refused at once, while payment still has 15 of its 20 free. The cost is 40 threads held back, and payment's 20 sit mostly idle at a peak need of 5.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one slow dependency stop taking the workers everything else needs? Each dependency draws from its own fixed set of permits, so exhaustion stops at the compartment wall and Pool B still serves Service B."
flowchart LR
    R["Incoming calls"]
    subgraph BA["Compartment for Service A"]
        PA["Pool A — 10 permits"]
    end
    subgraph BB["Compartment for Service B"]
        PB["Pool B — 10 permits"]
    end
    Reject["Refused on the spot"]
    SA["Service A"]:::ext
    SB["Service B"]:::ext
    R -->|"1 route by dependency"| PA
    PA -->|"2 take a permit, call"| SA
    SA -->|"3 reply, permit released"| PA
    PA -->|"4 permits gone, refuse"| Reject
    R -->|"5 untouched, own permits"| PB
    PB -->|"6 call"| SB
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **[Thread Pool](../../concurrency/thread-pool.md) per dependency** — Dedicate a fixed-size thread pool to each downstream call. Classic and easy to reason about, at the cost of reserving threads that may sit idle most of the time.
- **[Semaphore](../../concurrency/semaphore.md) isolation** — Guard each dependency with a counting semaphore instead of a dedicated pool. Callers still run on a shared executor, but only a bounded number can be in flight per dependency. It costs no extra threads, but a hung call still holds its caller's thread, so the timeout must come from the client library.
- **Process or container isolation** — Run a workload in its own process, container, or node so a crash, memory leak, or CPU spike cannot touch the rest of the fleet. The operating system enforces this, not application code.
- **Per-tenant / per-priority partitioning** — Split pools by customer tier or request priority rather than by downstream service, so one abusive or high-volume tenant cannot starve capacity meant for everyone else.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Contains resource exhaustion** to one compartment instead of letting it cascade system-wide, provided the compartments share no downstream resource (see con 5).
- **A saturated pool is a precise, attributable signal** — it names the dependency whose calls are filling it; check hold time to tell a slowing dependency from an undersized pool.
- **Works even against slow degradation**, not just outright failure, since it never depends on detecting an error.
- **Compartments can be tuned** and paired with other resilience patterns independently, dependency by dependency.

### Cons
<!--meta polarity=con-->

- **More pools mean more configuration**, and reserved capacity that often sits idle — compartment the dependencies that can stall, not every call you make.
- **Static sizing is a guess**; undersize a pool and you recreate the starvation it was meant to prevent, so measure peak concurrency per dependency before fixing the number.
- **Extra threads, connections, or processes** cost more overall than one generously-sized shared pool.
- **Isolates the damage** but does nothing to fix the failing dependency — pair it with a [circuit breaker](./circuit-breaker.md) so the compartment stops dialling a dependency that is already down.
- **Compartments that share one database, egress path or file-descriptor table saturate together**, so isolation on the diagram is not isolation at runtime. Partition the shared resource, or document the correlation.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Multiple call paths or downstream dependencies** currently share one thread or connection pool.
- **A single slow or saturated dependency** must not be allowed to starve calls that do not even use it.
- **You serve multiple tenants or priority classes** from shared infrastructure and need to isolate them.

### Avoid when
<!--meta polarity=avoid-->

- **There is genuinely only one downstream dependency** — there is nothing else to isolate it from.
- **The resource is cheap and effectively unbounded**, so partitioning adds cost without a real benefit.
- **You are considering a [rate limiter](./rate-limiter.md) instead.** A limiter caps arrivals, not calls in flight, so it fits only when nothing you call can stall long enough for work to pile up.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Separate thread shares for payment and recommendations** — Your service has 100 threads, and recommendations slow from 50 ms to 10 s. With 20 threads each, recommendations fill theirs in 0.2 s and later calls are refused at once, while payment keeps 15 of 20 free. You hold back 40 threads.

- **Semaphore permits with a timeout on every call** — Guard each dependency with a counting [semaphore](../../concurrency/semaphore.md) instead of its own pool, so the bulkhead costs no extra threads. A hung call keeps its permit until a deadline expires, so set the [timeout](timeout-deadline.md) in the client library from that dependency's measured latency.

  ```typescript
  // One permit count per dependency; a full share refuses at once.
  class Bulkhead {
    private inFlight = 0;
    constructor(private readonly max: number) {}
    async run<T>(call: () => Promise<T>): Promise<T> {
      if (this.inFlight >= this.max) throw new Error("bulkhead full");
      this.inFlight++;
      try { return await call(); } finally { this.inFlight--; }
    }
  }
  const recommendations = new Bulkhead(20);
  // The client timeout frees a hung call's permit; 2000 ms is a placeholder for measured latency.
  await recommendations.run(() => fetchRecommendations(userId, AbortSignal.timeout(2000)));
  ```

- **One pool per tenant tier** — Split pools by customer tier rather than by downstream service, as in [multi-tenancy](../routing/multi-tenancy.md). One high-volume tenant then fills only its own share, and the capacity meant for everyone else stays free. The cost is one more pool to size and watch per tier.

- **One pool per vendor, shared by two workloads** — In [persona verification](../../../designs/persona-identification.md) the email, identity and screening vendors each get their own worker pool. No vendor can then starve another, at the price of a smaller share for each. Live and recheck work share each pool: every fourth claim takes a due recheck. A pool per workload would isolate them only if the vendor quota were split too. Two pools drawing on one quota fill together.

### Bad
<!--meta polarity=bad-->

- **Two pools on one database** — You give two call paths separate thread pools, but both query the same database. When one path holds every database connection, the other waits on the database anyway, and both pools saturate together. Partition the shared resource too, or document that the compartments fail together.
- **A share sized by guess** — You give payment 3 threads because its load looks small. At 50 calls a second taking 100 ms it needs 5 at once, but 3 threads serve only 30 calls a second, so about 20 calls a second are refused while payment is healthy. Size each share as peak rate times latency.
- **A pool around every call** — You give every dependency its own pool, including the ones that never stall. Each pool reserves idle threads, and the total costs more than one generous shared pool. Compartment only the dependencies that can stall.
- **A full share that keeps calling a dead dependency** — Its share keeps filling with calls to a service that is already down, and each call waits out its timeout before the permit frees. Pair it with a [circuit breaker](circuit-breaker.md) so the compartment stops calling, and answer refused calls from a [fallback](fallback.md).

## Use cases
<!--meta block=usecases-->

- **Several dependencies on one shared pool** — Your service calls several downstream dependencies from one thread or connection pool. One slow dependency can then take every slot and fail calls that never touch it. Give each dependency its own share, so [pool exhaustion](../../../hazards/connection-pool-exhaustion.md) stops at one compartment.
- **A dependency that slows down instead of failing** — Your dependency rarely errors but sometimes answers in seconds instead of milliseconds. Error-based protection sees nothing until timeouts fire. A bulkhead needs no error: stalled calls fill only their own share, and every call past it is refused at once.
- **Tenants or priority classes on shared servers** — You serve several tenants or priority classes from the same infrastructure. Split the pools by tenant or class, so one tenant's burst cannot queue everyone else's work the way a [noisy neighbour](../../../hazards/noisy-neighbour.md) does.
- **Heavy or blocking work beside cheap requests** — Your request workers share a pool with blocking I/O or a heavy background job. Give that work its own bounded pool, so cheap requests keep their latency instead of queuing behind it. Without the split, the slow work holds every worker, and you get a [busy front end](../../../hazards/busy-front-end.md).
- **Code that can crash or leak** — You run a plug-in or workload that can crash, leak memory or spike CPU. Put it in its own process or container, as a [microkernel](../../architecture/microkernel.md) plug-in can be. A crash then stays in that process, and a memory or CPU limit on it caps a leak or spike.
- **Naming the dependency at fault** — You need an alert that names the dependency hurting you. Alert on refusals per share. Rising permit hold time means that dependency is slowing; flat hold time means the share is too small.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a semaphore-bounded worker pool per vendor"
class Bulkhead {
  private inFlight = 0;
  constructor(private readonly name: string, private readonly maxConcurrent: number) {}

  free(): number { return this.maxConcurrent - this.inFlight; }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.free() === 0) throw new Error(`${this.name} pool full — rejecting immediately`);
    this.inFlight++;
    try { return await fn(); }
    finally { this.inFlight--; } // always release the permit, even on error
  }
}
// One compartment per vendor; the email vendor sends our invites.
const pools = {
  idVendor: new Bulkhead("idVendor", 20),
  sanctionsVendor: new Bulkhead("sanctionsVendor", 8),
  invite: new Bulkhead("invite", 10),
};

// Not shown: fn needs a per-call timeout so a hung vendor call frees its permit,
// and run() should export rejection and in-flight counts per pool name.
// A worker only claims a task type whose pool has room. Eight sanctions tasks
// hung on a stalled vendor therefore cannot take the slots ID verification needs.
// This holds while one loop owns each pool; with concurrent loops, reserve the permit before claimTask.
for (const [type, pool] of Object.entries(pools)) {
  if (pool.free() === 0) continue;
  const task = await claimTask(type);          // FOR UPDATE SKIP LOCKED
  // An unhandled rejection ends the Node process, and every compartment with it.
  // failTask records the error and returns the task for a later retry.
  if (task) pool.run(() => runTask(task)).catch((err) => failTask(task, err)).catch(console.error);
}
```

## In the wild
<!--meta block=wild-->

- **Resilience4j** — Active, 2.x; `SemaphoreBulkhead` and `ThreadPoolBulkhead`, one per named instance, are the usual Java bulkhead. {#wild-resilience4j}
- **Polly** — v8 since 2023; its concurrency limiter replaced the v7 bulkhead policy, capping C# calls in flight and queued per pipeline. {#wild-polly}
- **Envoy** — Current; per-cluster `max_connections`, `max_pending_requests` and `max_requests` cap each upstream at the proxy, and Istio's `DestinationRule` `connectionPool` sets them. {#wild-envoy}
- **failsafe-go** — Go library, 0.9 line current; its Bulkhead policy limits concurrent executions and refuses the rest with `ErrFull`, or lets them wait a set time. {#wild-failsafe-go}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Compartment size** — The ceiling of in-flight calls one dependency may hold (maxConcurrentCalls, pool size). Size it from that dependency's measured peak concurrency, not from a shared round number.
- **Wait budget** — How long a caller blocks for a permit before it is rejected (maxWaitDuration, queue capacity). Zero is fail-fast; a bounded wait trades latency for fewer rejections in a burst.
- **Partition dimension** — The axis compartments split along — downstream service, tenant tier, or request priority. It decides which noisy neighbour you are protected from.
- **Isolation mechanism** — Semaphore permits on a shared executor, a dedicated thread pool per dependency, or per-upstream connection and request limits in a sidecar proxy such as Envoy. Permits are cheap and leave callers on shared threads; a pool isolates the threads and reserves them; a proxy needs no library but sees only network calls.
- **Total allocation** — The sum of every compartment against the threads, connections and file descriptors the host actually supplies — the bound is only real if the sum fits.

### Signals to watch
<!--meta polarity=signal-->

- **Compartment saturation** — Permits or threads in use against the ceiling, per compartment. Sustained near-full is the dial being too tight or the dependency degrading.
- **Rejection rate per compartment** — Calls turned away because a compartment was full — attributable to one dependency without further digging.
- **Permit wait and queue depth** — How long callers block before entering a compartment. Rising wait is the leading indicator; rejections are the lagging one.
- **Permit hold time** — How long a call keeps its permit. A hold time drifting upward is the dependency slowing down before any compartment is full.

### Failure modes under load
<!--meta polarity=failure-->

- **Undersized compartment** — Set too small, it rejects calls at ordinary load.
- **Semaphore isolation cannot free a hung caller** — In a blocking runtime a slow dependency holds up to its permit count of shared threads, and the bulkhead has no timeout to free them. Keep the permits summed below the executor and set the timeout in the client; a non-blocking caller holds no thread.
- **Sum of compartments exceeds the host** — Generous compartments can total more threads or connections than the node supplies, so the process runs out before any single bound is reached.
- **Correlated compartments** — Two compartments saturating at once, with one shared database or egress path behind them, is the symptom to watch.
- **Fail-fast under a brief burst** — With a zero wait budget, a burst that would have drained in seconds becomes user-visible rejections — the compartment has no give in it.

### Readiness checklist
<!--meta polarity=check-->

- A load test with one dependency artificially stalled shows the other compartments still serving — isolation proven rather than assumed
- Every compartment exports saturation and rejections under its own name
- Rejection has a user-visible behaviour someone approved — an error, a queued job, a cached answer — and that path runs in tests
- The sum of all compartments was checked against the host's real thread, connection and descriptor limits
- Peak concurrency was observed per dependency during an actual peak, not inferred from average traffic
- Compartments sharing one database, cache or egress path are documented as correlated

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Handling Spikes](../../../themes/spike-handling.md) — Contain the blast radius of overload — a burst aimed at one dependency cannot spend the capacity the others need. {#fluency-spike-handling}
- [Resilience](../../../themes/resilience.md) — Isolate failures to one compartment, so the rest of the service keeps serving while that one is stuck. {#fluency-resilience}
- [Microservices Design](../../../themes/microservices-design.md) — Cap what one slow dependency can consume {#fluency-microservices-design}
- [Scale Units & Stamps](../../../themes/scale-units-and-stamps.md) — The compartment drawn around an entire environment {#fluency-scale-units-and-stamps}

<!-- fluency:end -->

## Check yourself
<!--meta block=selfcheck-->

> **Why does a bulkhead work against slow degradation as well as outright failure?**
>
> It bounds concurrency per dependency and never needs to detect an error, see [pro 3](bulkhead.md#tradeoffs-pro-3).

> **How can an undersized pool defeat the pattern?**
>
> A pool that is too small recreates the starvation it was meant to prevent, so measure peak concurrency before fixing the size, see [con 2](bulkhead.md#tradeoffs-con-2).

> **Why are two compartments not isolated if they share one database?**
>
> They saturate the shared resource together, so the isolation on the diagram is not the isolation at runtime, see [con 5](bulkhead.md#tradeoffs-con-5).

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Circuit Breaker](./circuit-breaker.md) — Isolate, then stop calling the failing pool
- [Thread Pool](../../concurrency/thread-pool.md) — Separate pools are a common bulkhead
- [API Gateway](../routing/api-gateway.md) — Gateway connection pools are a common place to apply it
- [Microkernel / Plugin](../../architecture/microkernel.md) — A plug-in in its own process is a failure boundary around untrusted code
- [Load Shedding](./load-shedding.md) — Shedding is per-instance, so isolation is what stops one saturated pool spending another's capacity
- [Design for Self-Healing](../../../principles/self-healing.md) — Isolation is what keeps a recovery local instead of global
- [Analyse Failure Modes](../../../principles/failure-mode-analysis.md) — Compartments are how a rated blast radius is made small
- [Partition Around Limits](../../../principles/partition-around-limits.md) — Compartments are partitions chosen for failure rather than for capacity
- [Deployment Stamp](../routing/deployment-stamp.md) — The compartment can be an entire deployment, not just a pool
- [Fault Injection](./fault-injection.md) — The isolation claim is unverified until something is deliberately overwhelmed
- [Fallback](./fallback.md) — A call turned away by the bulkhead can be answered from a fallback.
- [Backpressure](../../concurrency/backpressure.md) — A refused call tells callers to slow down
- [Timeout / Deadline](./timeout-deadline.md) — A permit held by a hung call is only freed when a deadline expires
- [Multi-Tenancy](../routing/multi-tenancy.md) — Compartments per tenant keep one tenant's load from spending another's capacity.
- [Semaphore](../../concurrency/semaphore.md) — A bulkhead's permit is a counting semaphore sized per dependency
- [Priority Queue](../../messaging/priority-queue.md) — Per-class queues with their own pools are the messaging form of the compartment.
- [Resource Organisation](../../../capabilities/resources.md) — Accounts, subscriptions and projects give a bulkhead its widest scope; the pool sizes inside stay yours.
- [Fail Fast](../../../principles/fail-fast.md) — A compartment stays small when its calls are refused at once

**Alternative to**

- [Compute Resource Consolidation](../routing/compute-resource-consolidation.md) — Isolate into pools when shared fate is unacceptable, whatever it costs in idle capacity
- [Make Everything Redundant](../../../principles/redundancy.md) — Redundancy survives a loss; a bulkhead keeps the loss small. Pick by which costs less

**Often confused with**

- [Rate Limiter](./rate-limiter.md) — Isolate resources vs. cap request rate

**Prevents**

- [Noisy Neighbour](../../../hazards/noisy-neighbour.md) — One shared pool lets a tenant's burst queue everyone else's work
- [Cascading Failure](../../../hazards/cascading-failure.md) — Isolation stops a failed peer's load landing on everyone
- [Connection-Pool Exhaustion](../../../hazards/connection-pool-exhaustion.md) — Partitioned pools contain exhaustion to one compartment
- [Busy Front End](../../../hazards/busy-front-end.md) — Confines a heavy background workload to its own pool, so cheap requests keep their latency
- [Starvation](../../../hazards/starvation.md) — Compartments stop one class consuming the whole pool
- [Synchronous I/O](../../../hazards/synchronous-io.md) — Gives blocking work its own bounded pool so it cannot starve request workers
- [Head-of-Line Blocking](../../../hazards/head-of-line-blocking.md) — Separate pools stop one slow class from blocking the rest
- [Hot Partition](../../../hazards/hot-partition.md) — A tenant-sized compartment keeps one hot tenant off the shared shards
- [Monolithic Persistence](../../../hazards/monolithic-persistence.md) — Per-workload connection pools stop one workload taking every connection to a shared database
- [Resource Leak](../../../hazards/resource-leak.md) — Contains a resource leak inside one pool

**Demonstrated by**

- [LeetCode](../../../designs/leetcode.md) — failure isolation confines a fault to one compartment instead of sinking every in-flight request
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — the isolation applied per dependency: three pools split by vendor, with live and recheck work sharing each pool by a claim ratio

**Implemented by**

- [Networking](../../../capabilities/networking.md) — Istio-based meshes can cap connections and pending requests per upstream at the proxy.

<!-- relationships:end -->
