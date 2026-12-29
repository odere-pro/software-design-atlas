---
title: Busy Front End
description: Heavy background work competes with requests for the same processor and memory
area: hazards
owner: Oleksandr Derechei
tags: [performance, isolation, resource-management, throughput]
status: stable
aliases: [background work on the web tier, busy frontend, heavy work on request threads, thread per request]
solves: [a trivial endpoint got slow whenever people upload files, we moved the heavy work to a background thread and the server still fell over, one expensive operation drags down every other route on the tier, background jobs vanish when we deploy, the web servers pin their CPU resizing images and every page response slows together]
asks: [How do I keep page requests quick when the same web server also has to generate thumbnails or reports?, What is the problem called when a web server does slow jobs itself and starves its normal visitors?, Why do all my web pages become slow when someone sends in a big photo?, CPU-bound tasks spawned from API handlers starve cheap endpoints; should they move to a separate worker tier?]
---

# Busy Front End

A request-handling tier runs heavy work in the background so that the request can return quickly. The request does return quickly. The work keeps using the processor, memory and bandwidth that the tier needs for everyone else. Cheap, unrelated requests then slow down for reasons their own code cannot explain.

## What it is
<!--meta block=description-->

A busy front end is a request-serving process that also does heavy work, such as resizing images, on threads beside the ones answering requests. You recognize it when a trivial endpoint slows in step with how often the expensive one is called. At those times the front end's own processor or memory is near its limit. The defining trait is that the work competes with requests for the same processor and memory, and nothing limits how many jobs start.

## Explained
<!--meta block=explain-->

Starting heavy work on a background thread frees the caller at once, which looks like offloading. The work still uses the same processor and memory as every other request. Nothing caps how many such jobs run together, so their number follows how many users ask. A job held only in memory is also lost when the process restarts, though the caller was told it was accepted. Choose a separate worker tier over more front-end servers. More servers add capacity only in step with their count and leave the coupling in place. The front end writes the job to a queue ([queue-based load leveling](../patterns/distributed/resilience/load-leveling.md)) and returns, and workers drain it at a rate they can sustain. Give the workers more capacity than the normal load needs, so that a backlog shrinks after a burst. If the work must stay in-process, give it a small fixed pool of its own and cap the jobs that wait for it.

- **Later results** Work finishes after the reply, so the caller must poll or be notified of the result.
- **Unbounded queue** A queue with no cap grows in memory and wait time when workers fall behind.

**Example.** A front end with 8 cores handles 400 profile requests a second at 5 ms each, so 2 cores. Each photo upload also starts a thread that spends 2 s of processor time resizing. At 3 uploads a second that is 6 cores, so all 8 are used and any extra work makes profile calls wait. Move resizing to 8 worker cores, which finish 4 jobs a second, behind a queue capped at 100 jobs. A 10 s burst of 6 uploads a second adds 60 jobs and drains 40, so 20 wait. The last starts about 5 s late, and at 3 uploads a second again the backlog clears in about 20 s. Profile latency stays flat.

## How it happens
<!--meta block=causes-->

```mermaid caption="What happens after the early reply? Step 2 releases the caller while the work at step 3 continues on the machine. Nothing limits how many such jobs run at once, so the cheap request at step 4 competes with all of them."
flowchart TB
    A["Expensive request"] -->|"1 · start a background thread"| B["Front-end process"]
    A -->|"2 · return immediately"| C["Caller — looks fast"]
    B -->|"3 · heavy work keeps running"| D["Shared CPU, memory, bandwidth"]
    E["Cheap unrelated request"] -->|"4 · needs the same resources"| D
    D -->|"5 · demand exceeds the host"| F["Every route slows together"]
```

- **Returning early is mistaken for offloading.** Moving the work off the request thread solves a real problem, because the caller no longer waits. It does not change how much processor and memory the work takes from the machine.
- **Presentation and processing share one deployable.** The tier that speaks to clients also holds the business logic, so heavy work has no other place to go. A background thread is then the only separation available.
- **Nothing caps how many jobs run at once.** One background job per request means the concurrency of the heavy work is set by arrival rate, which users choose, not capacity planning.
- **Threads are treated as free.** Each one costs a stack, a scheduling slot and its share of the processor. A thread per request leads to contention and, past the runtime's limit, to failures to start a thread at all.
- **Scaling out the wrong tier hides it for a while.** Adding front-end instances buys headroom only in step with the added machines. The fix seems to work, but the bill grows and the coupling stays.

## What it costs
<!--meta block=cost-->

- **Cheap requests pay for expensive ones.** Latency on an endpoint that does almost nothing depends on whatever else the tier happens to be running.
- **The load has no limit of its own.** Concurrency of the background work follows the arrival rate, so a burst of expensive requests can push resource use past what anyone sized.
- **The two workloads cannot be scaled apart.** Serving more users and doing more heavy work need different amounts of different resources. One deployable forces you to buy both whenever you need either.
- **Failures are opaque and generic.** Timeouts and capacity errors appear on every route. An incident starts with the endpoints that are slow, not the one that causes it.
- **In-process work is lost when the process dies.** A background job has no record outside the memory that runs it. A deploy, a crash or an autoscaler scaling in discards work that the caller was told was accepted.

## Getting out
<!--meta block=mitigation-->

Find the endpoint that runs the heavy work before you move anything. Attribute processor and thread time per route, and compare latency on a cheap endpoint with the call rate of the heavy one.

Then move the work off the machine, not just off the thread. The front end records the job and returns, and a separate worker tier picks it up and does it. Many queues limit message size, so store a large input such as a photo in shared storage. The job carries only a reference to it. **[Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md)** does this: the queue absorbs the burst, and the workers drain it at a rate they can sustain. Use a durable queue outside the process, so an accepted job survives a restart of the front end. If both tiers use one database, limit the workers' connections too, or the heavy work slows requests there.

Size the two tiers independently once they are apart. **[Competing Consumers](../patterns/messaging/competing-consumers.md)** lets you add workers without touching the request path. Throughput on the heavy work then no longer depends on how many front ends run. Give the workers more capacity than the normal arrival rate needs, because workers that only match it never clear a backlog. The work can take longer end to end than it did locally, so you have traded completion time for isolation. Callers need a way to learn the outcome, since the response no longer carries it.

Where the work must stay in-process, limit it. A **[Bulkhead](../patterns/distributed/resilience/bulkhead.md)** (a separate, fixed-size pool for the heavy work) lets that work fill its own pool and not the threads that answer requests. The pool must leave enough cores for the request path at peak, plus some headroom. In the example, requests use 2 of 8 cores, so a pool of 4 threads for processor-bound work leaves 2 cores spare. Check the memory of 4 jobs at once in the same way. Cap the jobs that wait for the pool and refuse more, because waiting jobs sit in the front end's own memory. A pool of 4 finishes only 2 resizes a second, and the example has 3 uploads a second. So there the pool refuses about one upload in three, and the work needs its own tier.

Adding a queue relocates the failure rather than removing it, so decide in advance what happens when the workers cannot keep up. Depth grows without limit unless something stops it, which is [Unbounded Queue](./unbounded-queue.md) in a new place. Cap it and reject at the front door, which is [load shedding](../patterns/distributed/resilience/load-shedding.md). Set the cap to the longest acceptable wait times the total drain rate (workers times the per-worker rate). In the example, a cap of 100 at 4 jobs a second means the last job waits about 25 s.

Add workers before the queue reaches that cap, for example when depth passes half of it. New workers take time to start, so trigger earlier when the rest of the queue can fill before they are ready. Decide too whose work gets dropped first. Give each class its own queue and workers, so low-value jobs cannot delay the rest. Or put a [rate limit](../patterns/distributed/resilience/rate-limiter.md) on the callers whose jobs matter least. Make redelivery safe with an [idempotent consumer](../patterns/messaging/idempotency.md), because a queue that delivers at least once can hand the same job to two workers.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Move the resize behind a capped queue** — An 8-core front end spends 2 cores on profile requests and 6 on resizing. Store each photo and queue a reference. Put resizing on 8 worker cores, which finish 4 jobs a second, behind a [queue](../patterns/distributed/resilience/load-leveling.md) capped at 100 jobs. A 10 s burst of 6 uploads a second leaves 20 jobs waiting and profile latency flat. The cost: 8 more cores, and the last photo starts about 5 s late.
- **Return a handle instead of the result** — Once the work runs after the reply, the response no longer carries the outcome. Reply with a job id the caller polls, or call back when the job is done, as in [async request-reply](../patterns/distributed/routing/async-request-reply.md). The caller then learns of a failed job too. The cost: the client gains a polling loop or a callback endpoint.
- **Give in-process work a small fixed pool** — If an import must stay in the process, run it on its own pool, a [bulkhead](../patterns/distributed/resilience/bulkhead.md). Size the pool below the cores that the request path leaves free at peak, so some headroom stays. Cap the imports that wait for it and refuse more, because they wait in the front end's memory. The cost: imports run no faster than the pool, and still die with the process.
- **Scale workers on queue depth** — Cap the queue at the longest acceptable wait times the total drain rate. Add workers, as [competing consumers](../patterns/messaging/competing-consumers.md), when depth passes half that cap. Front ends follow user traffic and workers follow queued jobs. The cost: a second tier to deploy and watch, and new workers lag by their start-up time.

### Bad
<!--meta polarity=bad-->

- **Start a thread per upload** — Each upload starts a thread that spends 2 s of processor time resizing. At 3 uploads a second that is 6 of 8 cores, and profile calls use the other 2. Any extra upload makes profile calls wait. Nothing caps how many resizes start.
- **Add front-end servers to absorb the load** — More servers add capacity only in step with their count. The heavy work still runs beside the requests on every server, so the cheap endpoint slows again when expensive calls grow. You pay for each new server and keep the coupling.
- **Add a queue with no cap** — An uncapped queue frees the front end's cores, but once the workers fall behind it grows without limit. That moves the overload into memory and wait time, the [unbounded queue](unbounded-queue.md) hazard. Cap it and reject at the front door, so callers get a refusal at once instead of a wait with no end.
- **Hold accepted jobs only in memory** — The front end replies that the job is accepted, then keeps it in a list inside the process. A deploy, a crash or a scale-in ends the process, and the job is gone. The caller gets no error, because it was already told the job was accepted.

## Use cases
<!--meta block=usecases-->

- **A cheap endpoint slows with an expensive one** — A profile or health call gets slower in step with how often uploads or imports arrive. Check whether the expensive handler runs its work on threads beside the request threads.
- **Errors look like generic capacity failures** — Timeouts and out-of-memory errors appear across unrelated endpoints with no single culprit. Look for heavy background work sharing the same processor and memory.
- **An endpoint replies accepted, then works in the process** — An import route returns at once and does the work on the same server afterwards. Move the work to a [worker tier](../patterns/architecture/web-queue-worker.md) before traffic grows.
- **Accepted jobs vanish after a restart** — Users report jobs that were confirmed but never finished, clustered around deploys. The jobs lived only in process memory, so put them on a durable queue.
- **Background jobs share the request thread pool** — Jobs submitted to the same [thread pool](../patterns/concurrency/thread-pool.md) that serves requests starve request handling. Give them a small pool of their own, or their own tier.
- **A gateway that transforms payloads itself** — An [API gateway](../patterns/distributed/routing/api-gateway.md) that converts large payloads spends the tier's cores on that work. Every route slows when transform traffic rises. The reply needs the converted payload, so a queue does not fit. Call a separate transform service on its own servers, and cap the calls that wait.

## In production
<!--meta block=wild-->

- **[Azure Architecture Center, Busy Front End antipattern](https://learn.microsoft.com/en-us/azure/architecture/antipatterns/busy-front-end)** — current; the performance-antipattern entry that describes this hazard and prescribes a queue and separate back end. {#wild-azure-busy-front-end}
- **[Rails 4.2 Active Job](https://rubyonrails.org/2014/12/19/Rails-4-2-final)** — 2014; puts request-triggered work, such as `deliver_later` emails, on a queue once you configure a queue backend. {#wild-rails-active-job}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Unbounded Queue](./unbounded-queue.md) — A queue added to relieve the front end grows without limit unless it is capped and rejects at the front door

**Mitigated by**

- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — Queue the heavy job and let a separate tier drain it at a rate it can sustain
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — Scale the workers against queue depth, independently of how many front ends are running
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Where the work must stay in-process, a small fixed pool with a capped waiting line limits the cores it can take
- [Web-Queue-Worker](../patterns/architecture/web-queue-worker.md) — Put the heavy job on workers that drain a queue, away from the servers that answer users
- [Asynchronous Request-Reply](../patterns/distributed/routing/async-request-reply.md) — Give callers a handle to poll or a callback, since the response no longer carries the outcome
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — Limit the callers whose jobs matter least, so they cannot fill the queue
- [Load Shedding](../patterns/distributed/resilience/load-shedding.md) — Reject new jobs at the front door once the queue cap is hit
- [Idempotency](../patterns/messaging/idempotency.md) — Make redelivered jobs safe, since an at-least-once queue can hand one job to two workers

**Threatens**

- [Thread Pool](../patterns/concurrency/thread-pool.md) — Background jobs sharing the request pool or the same cores starve request handling
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — A gateway that transforms payloads itself spends the tier's cores on that work

<!-- relationships:end -->
