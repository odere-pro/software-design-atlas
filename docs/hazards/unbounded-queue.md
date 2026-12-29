---
title: Unbounded Queue
description: "When work arrives faster than it drains, a queue with no cap grows until memory runs out"
area: hazards
owner: Oleksandr Derechei
tags: [concurrency, resource-management, backpressure, throughput]
status: stable
aliases: [unbounded buffer, memory blowup, unlimited queue, infinite queue, queue overflow, unbounded map]
solves: [the backlog grows until the process runs out of memory, producers outran the workers and the depth never came back down, queue depth climbs and the heap climbs with it until we get an out-of-memory kill, there is no cap on in-flight work and the pod gets killed]
asks: [How do I choose a maximum size for an in-memory work buffer and decide what happens when it fills?, What is the mistake called where a waiting list inside a program has no size limit and eventually crashes it?, Why does my program keep using more and more memory when too many jobs are waiting?, "Why does our thread pool executor, built on a LinkedBlockingQueue without a capacity, run the JVM into OOM during spikes?"]
---

# Unbounded Queue

An in-memory buffer or per-key map with no capacity limit can accept entries faster than it removes them. Every entry stays in memory, so memory use grows with the backlog. When memory runs out, the whole process fails, not only the queue.

## What it is
<!--meta block=description-->

An unbounded queue is an in-memory buffer with no limit on how many items it holds. You see queue depth and memory use climb together while producers outrun consumers. When memory runs out, the process fails, and a restart loses every queued item. A less visible form is a per-key map, such as rate-limiter buckets, that only adds entries. The defining trait is that nothing limits the size, so no rule says what to do with extra work.

## Explained
<!--meta block=explain-->

An unbounded queue stays short while workers keep up, so the missing limit does not show. When work arrives faster than workers drain it, the backlog grows until memory runs out and the process fails. The restart loses every queued item. Long before that, the waits grow too, so you do work whose result no longer matters. Choose a bound over a bigger machine: while arrivals outrun the workers, more memory only delays the failure and lengthens the wait. Size the bound as the drain rate times the longest wait after which an item is still useful, not from the memory you have. Then pick what happens when the queue is full: block the producer, refuse the new item, or drop one. Blocking is a form of [backpressure](../patterns/concurrency/backpressure.md), a signal that tells producers to slow down.

- **Lost work.** A bound turns overload into refused or dropped items. Decide which work can be lost, and tell clients to wait before they retry.
- **Sizing.** Too small a bound rejects normal bursts.

**Example.** Four workers resize images at 10 a second each, so 40 a second. A 10-minute spike brings 100 a second, so the queue grows by 60 a second. At 50 KB an item, 20,000 items fill a heap of 1 gigabyte (GB) after about 333 s. The process fails, and the restart loses every waiting job. A result is still useful if its job waits at most 5 s, so the bound is 40 x 5 = 200 items. The spike fills that queue in about 3 s. From then on 60 a second are refused with an HTTP 503 (service unavailable), and each admitted job waits at most about 5 s.

## How it happens
<!--meta block=causes-->

```mermaid caption="How does a gap between two rates become a crash? The queue keeps every job that the workers cannot drain in time. The service slows down first, and the process fails when memory runs out."
flowchart TB
    P["Producers enqueue 100 jobs/s"] -->|"accepted unconditionally"| Q[("Task queue, no capacity limit")]
    Q -->|"drained at 40 jobs/s"| W["Fixed worker pool"]
    Q -->|"the other 60 jobs/s stay in memory"| H["Heap fills — every queued item is a live object"]
    H -->|"collector works harder, queued work ages"| D["Waits and garbage collection time grow first"]
    D -->|"memory exhausted"| O["The process fails: it is killed, exits, or stays up but broken"]
```

- **A queue created with no capacity argument.** Many blocking queues set no practical limit by default, such as a `LinkedBlockingQueue` created with no size. A plain in-memory list sets none either. A fixed worker count does not bound the queue: `Executors.newFixedThreadPool` puts an unbounded `LinkedBlockingQueue` behind its threads. The missing limit does harm only when the queue backs up.
- **Producers outpacing consumers.** A spike enqueues work far faster than a fixed pool of workers can drain it. A marketing campaign, a viral event or a [retry storm](./retry-storm.md) can cause one. The drain can also stop, when a consumer retries one bad message for ever. Each item then sits in memory until a worker reaches it.
- **A per-key state map that is never evicted.** It adds one entry for each client, session or key at first sight, and never removes one. The map grows with the number of different keys ever seen, not with current load. Memory use climbs for as long as new keys arrive.
- **No backpressure in the accept path.** Work is taken in unconditionally, with no signal back to the producer to slow down when the buffer is already deep. Arrivals do not slow to the drain rate, so the backlog has no limit.

## What it costs
<!--meta block=cost-->

- **The whole process breaks, not only the queue.** An `OutOfMemoryError` hits whichever thread next fails to allocate, such as a request thread. By default the Java virtual machine (JVM) keeps running in a broken state, and the health endpoint can still answer. With `-XX:+ExitOnOutOfMemoryError` it exits, so a supervisor can restart it. A container's memory limit can also kill it.
- **The growth is easy to miss.** With a per-key map, memory creeps up over days and no error fires. Under a spike, depth climbs within minutes. Without a graph of queue depth or heap use, you see only slower responses, and then the failure.
- **Latency and garbage collection (GC) pressure degrade well before the crash.** As depth grows, queued work waits minutes instead of milliseconds. With 4 workers draining 40 jobs a second, the wait is 5 s at 200 jobs deep and about 8 minutes at 20,000. A job can also finish after its caller gave up. The garbage collector uses more CPU as the heap fills, so the service is slow before it fails.
- **Recovery can loop.** The restart loses everything buffered in memory. If the load that caused the failure continues, the new process fills the same unbounded buffer and fails again. The loop ends when arrivals fall below the drain rate, or when you set a bound.

## Getting out
<!--meta block=mitigation-->

Give the queue a **bounded capacity**, and decide what happens when it is full. Size the bound as the drain rate times the longest wait after which an item is still useful. Check that a full queue also fits in memory with room to spare.

Match the full-queue rule to the workload. **Block** the producer until space frees up when it is an internal stage that can wait, as a [bounded producer-consumer queue](../patterns/concurrency/producer-consumer.md) does. This is backpressure: it slows the producer to the drain rate. Do not block a request thread, because the waiting requests then pile up in its pool instead. **Refuse** the item at once with a 503 on request paths that must answer fast, which is [load shedding](../patterns/distributed/resilience/load-shedding.md). Tell refused callers to back off before they retry, or the refusals can start a retry storm. **Drop** an item and count the drop in a stream that tolerates loss, such as analytics. Drop the oldest when only the latest value matters, as a [ring buffer](../patterns/concurrency/ring-buffer.md) can. Drop the newest to keep the work already admitted.

A bound limits the backlog and does not add capacity. If a bound of the right size refuses normal bursts, or refusals or drops continue outside spikes, add workers. First check that the resource behind them can serve more. If one bad message stops the consumer, move it to a [dead-letter channel](../patterns/messaging/dead-letter-channel.md) so that the drain starts again.

Some cases have no queue object to bound. For a burst of concurrent operations, cap in-flight work with a fixed number of [semaphore](../patterns/concurrency/semaphore.md) **permits**. Refuse a caller that cannot get one within a short time, or the waiting callers become the unbounded queue. For the per-key map, use an **eviction policy**. Remove idle entries, or cap the entry count and evict the least recently used (LRU), as in a [bounded in-process cache](../patterns/caching/in-process-cache.md). An idle limit alone lets a flood of new keys fill memory, so add the count cap when outsiders can create keys. Set the cap above the number of keys active at one time. In a flood the cap also evicts keys in use, and their state starts again. For a rate limiter that resets the limit, so limit the creation of new keys too. Check that the cap times the entry size fits a share of the heap.

Alert on queue depth against its bound, the age of the oldest item, and heap use after garbage collection. For a map, alert on the entry count. You then see a climb before memory runs out.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Bound the queue from the drain rate** — Four image workers drain 40 jobs a second. A result is useful if its job waits at most 5 s, so cap the queue at 40 x 5 = 200 items. When a spike brings 100 a second and fills the queue, refuse the extra 60 with a 503. Admitted jobs wait at most about 5 s, and memory stays bounded. The cost: refused clients must retry later, so tell them when.
- **Block the producer between internal stages** — Put a bounded blocking queue between two stages of an internal pipeline. When the slower stage falls behind, the faster one waits at the full queue instead of filling the heap. That wait slows the producer before memory can overflow, and it reaches further upstream only where every earlier queue is bounded too. The cost: the whole pipeline runs at the pace of its slowest stage.
- **Drop the oldest where only the latest matters** — A feed of current readings loses nothing of value when an old reading goes. Use a fixed-size ring buffer that overwrites the oldest entry when full. Memory stays fixed, and a slow reader always sees recent data. The cost: a reader that falls behind skips readings, so use this only where a stale item is worthless.
- **Cap in-flight work with a semaphore** — A service makes one downstream call per request, and pending calls pile up in memory. There is no queue object to bound. Take a permit from a fixed-size semaphore before each call and release it after. Past the limit, refuse at once, or let the caller wait for a short, fixed time. The cost: you must tune that limit, and one set too small rejects normal bursts.

### Bad
<!--meta polarity=bad-->

- **Buying a bigger machine** — The image queue grows by 60 jobs a second. At 50 KB a job, a 1 GB heap fills in about 333 s. Doubling the heap to 2 GB moves the failure to about 667 s, which a longer spike still reaches. By then 40,000 queued jobs take 1,000 s to drain at 40 a second, so most wait far past the useful 5 s. More memory buys a later failure and longer waits.
- **Sizing the bound from free memory** — A cap set just under the 20,000 items that fill a 1 GB heap can prevent the crash. At 40 jobs a second, the last item waits about 500 s, a hundred times the useful 5 s. Workers spend the spike on work that nobody wants anymore. Size the bound as the drain rate times the longest useful wait.
- **A per-key map that only adds** — A rate limiter keeps one bucket per client in a map and never removes one. Memory climbs with every client ever seen, not with current load. No queue depth alarm fires, because there is no queue. Remove an entry when its key has been idle long enough for its bucket to refill, and cap the number of entries. Otherwise the process ends in the same out-of-memory failure.
- **A consumer stuck on a poison message** — One message fails on every attempt, and the consumer keeps retrying it. Producers keep adding work behind it, and a queue with no cap grows until memory runs out. The restart then loses every item queued behind the bad one. Cap the depth so the stall shows up as refusals, and move the bad message to a dead-letter channel.

## Use cases
<!--meta block=usecases-->

- **Adding a queue to absorb bursts** — A buffer can smooth spikes in front of a busy front end. With no cap, it can fill memory and cause an outage of its own. Set its depth limit and its full-queue rule when you add it, not after the first crash.
- **Reviewing a thread pool** — Check the pool's work queue for a limit. Without one, overload shows only as slow answers until memory runs out, because no caller is refused. Give the queue a bound and refuse work past it.
- **Pipelines with uneven stages** — A queue between stages grows with no error when one stage is slower than the one before it. Bound each queue so the slow stage blocks the one upstream. A route of many steps has a queue per step, so check every one.
- **Merging many producers into one consumer** — A fan-in collector receives from several sources and drains through one. When their combined rate outruns that drain, as in a burst on several sources at once, its input grows without limit. Bound its input and choose whether to block, reject or drop.
- **Broker queues and channels** — A broker queue with no depth or age limit keeps accepting work that can expire before anyone reaches it. Set both limits, and decide what happens to a message past them. Give an in-process channel a fixed buffer too. An unlimited one never makes the sender wait, so it gives no backpressure.
- **A single-threaded request handler** — An object that runs every request on one thread queues callers' requests in front of it. When callers outpace that thread, the queue grows without limit. Bound it. At the cap, make an internal stage wait, and refuse a caller on a request thread.

## In production
<!--meta block=wild-->

- **[Welsh, Culler and Brewer, SEDA (SOSP)](https://www.cs.princeton.edu/courses/archive/fall04/cos518/papers/seda.pdf)** — 2001; queues between stages can be finite, so a full one blocks the sender or sheds load. {#wild-seda-2001}
- **[Slack job queue outage](https://slack.engineering/scaling-slacks-job-queue/)** — reported 2017; slow jobs let the backlog fill the memory of Redis, so new jobs failed to enqueue. {#wild-slack-job-queue}
- **[Reactive Streams 1.0](https://en.wikipedia.org/wiki/Reactive_Streams)** — 2015; a standard for backpressure between async stages, so no receiver must buffer without limit; in Java 9 as Flow. {#wild-reactive-streams-2015}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Poison Message](./poison-message.md) — A stuck consumer lets an unbounded queue grow without limit.
- [Busy Front End](./busy-front-end.md) — Adding a queue to relieve a busy front end recreates this hazard unless the depth is capped
- [Retry Storm](./retry-storm.md) — Retried work spikes arrivals and fills the queue

**Often confused with**

- [Resource Leak](./resource-leak.md) — The per-key map form is a memory leak driven by key count, not load

**Mitigated by**

- [Backpressure](../patterns/concurrency/backpressure.md) — Signal the producer to slow down before the buffer can overflow
- [Producer-Consumer](../patterns/concurrency/producer-consumer.md) — A bounded blocking queue makes a fast producer wait instead of growing without limit
- [Token Bucket](../patterns/distributed/resilience/token-bucket.md) — A refill rate at or below the drain rate stops intake from outrunning the consumer for long
- [Fail Fast](../principles/fail-fast.md) — Rejecting at the cap is failing fast instead of buffering forever
- [Ring Buffer](../patterns/concurrency/ring-buffer.md) — A ring buffer is one way to bound the queue
- [Semaphore](../patterns/concurrency/semaphore.md) — Fixed permits cap in-flight work when there's no queue object to bound
- [Load Shedding](../patterns/distributed/resilience/load-shedding.md) — Refusing work past a limit keeps the queue shallow.
- [Leaky Bucket](../patterns/distributed/resilience/leaky-bucket.md) — A leaky bucket caps its queue at a fixed size and refuses when full, so memory stays flat.
- [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) — Move the stuck message aside so the queue drains
- [In-Process Cache](../patterns/caching/in-process-cache.md) — A cap on the number of entries, with eviction, bounds a per-key map

**Threatens**

- [Message Queue](../patterns/messaging/message-queue.md) — A broker queue with no depth or age limit keeps accepting work no one will finish
- [Thread Pool](../patterns/concurrency/thread-pool.md) — A work queue with no limit turns overload into slow answers until the heap is exhausted
- [Channels](../patterns/concurrency/channels.md) — A channel with an unlimited buffer removes the backpressure the channel would otherwise give
- [Pipe-and-Filter](../patterns/architecture/pipe-filter.md) — Between pipeline stages it grows silently when one filter is slower than the one before.
- [Fan-In](../patterns/messaging/fan-in.md) — When its sources together outrun the collector, its input grows without limit
- [Routing Slip](../patterns/messaging/routing-slip.md) — A route of many steps has a queue per step, and any one of them can back up
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — A buffer that absorbs bursts can fill memory when it has no cap
- [Active Object](../patterns/concurrency/active-object.md) — An active object's request queue grows without limit when callers outpace its single thread
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — A per-client bucket map never evicted grows without limit
- [Actor Model](../patterns/concurrency/actor-model.md) — Actor mailboxes default to unbounded in most runtimes
- [Batching](../patterns/concurrency/batching.md) — A batch buffer with no cap grows when flushes are slower than arrivals

<!-- relationships:end -->
