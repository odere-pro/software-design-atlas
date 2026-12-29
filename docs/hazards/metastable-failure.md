---
title: Metastable Failure
description: "An outage that outlasts its trigger because the system's own retries, cold caches and late answers keep the overload going"
area: hazards
owner: Oleksandr Derechei
tags: [resilience, availability, backpressure, throughput]
status: stable
aliases: [self-sustaining overload, stuck in overload, congestion collapse, death spiral, metastable state]
solves: [the traffic spike ended an hour ago but the service is still failing with CPU pinned, every time we restart the overloaded service it falls over again within seconds, we fixed the cause of the outage but the system would not recover until we cut traffic by hand, "the database stays overloaded long after the cache was flushed, though request volume is back to normal", "the postmortem found only a small trigger that was already gone, and no bug"]
asks: [How do I bring back a service that stays down at normal load even though the original trigger has passed?, What do you call an outage that feeds itself and keeps going after whatever started it has disappeared?, Why does my site stay broken when the rush of visitors is over and nothing else is wrong?, Goodput stays near zero because client retries and an empty cache amplify load; how do we break the loop?]
---

# Metastable Failure

A short trigger pushes a system into overload. The system's own retries, cold caches and late answers keep it there after the trigger is gone.

## What it is
<!--meta block=description-->

A metastable failure is an outage that keeps itself going after its trigger, such as a spike or a cache flush, has passed. User traffic is back to normal but errors are not. Queues are full, CPU is often pinned, and useful throughput is near zero. Restarting often does not help. The defining trait is persistence: the system stays down at a load it handles on a normal day. Retries, a cold cache or a stale backlog hold it there.

## Explained
<!--meta block=explain-->

Something inside the system raises the load for each useful answer, and goes on doing so after the trigger has gone. Clients retry, a cold cache sends every read to the database, and a queue serves requests whose callers gave up. A restart fails when the loop lives in a cold cache or in client retries. The new instance has an empty cache and meets the same retries. A full restart that clears a stale backlog can help, if you hold the load down while it starts. Recovery usually needs the load cut below normal on purpose, then raised in steps. So decide in advance who gets refused.

**Example.** A database serves 1,000 reads a second. The cache has a 95 percent hit rate, so the app sends 10,000 reads a second and the database sees 500. A deploy flushes the cache. Now it sees 10,000, ten times its limit. Queries take over 2 s, clients time out at 1 s and retry twice, and almost no read succeeds, so the cache stays cold. An hour after the deploy the database still sees 30,000 reads a second. The way out is to shed everything but 800 a second until the cache fills, then reopen in steps. The cost is minutes of refused requests.

## How it happens
<!--meta block=causes-->

The failure is a loop that starts from a vulnerable state. In that state the system runs fine, but its capacity depends on a warm cache, short queues or callers that do not retry. A database at half its limit can be in it, as in the example. A large enough trigger tips the system into overload. After that the loop below holds it there, and the end of the trigger does not end the outage.

```mermaid caption="Why does the outage outlive its trigger? Late answers cause retries and wasted work, and failed reads keep the cache cold. Each of these raises the load per useful answer, so the overload continues."
flowchart TB
    T["Trigger: spike, cache flush, slow dependency"] -->|"pushes load past capacity"| O["Overload: queues grow, latency passes the client timeout"]
    O -->|"slows answers"| W["Answers arrive late: work done, nobody reads it"]
    W -->|"callers time out"| R["Callers retry"]
    O -->|"reads fail"| C["Cache stays cold: only successful reads refill it"]
    W -->|"wastes capacity"| L["More load per useful answer"]
    R -->|"adds attempts"| L
    C -->|"sends every read to the database"| L
    L -->|"holds load past capacity after the trigger ends"| O
```

- Running with little spare capacity: idle capacity looks like waste, so the fleet is sized for the steady state. Even a modest spike can then push it into overload.
- Capacity that depends on state: a cache with a 95 percent hit rate lets you size the database for 5 percent of reads. An empty cache sends it 20 times that, and refills only from the reads that succeed.
- Work that is repeated: each timed-out call can be retried by the client, the library and the gateway, so one failure becomes several attempts. [Retry storms](./retry-storm.md) are a common sustaining effect.
- Work that is wasted: a queue serves requests in arrival order. Once the wait is longer than the client timeout, callers have left before their requests are served. The server does the work and sends the answer to nobody.
- Recovery that costs capacity: cold restarts, reconnect waves, connection setup and replicas catching up all take capacity when you have none to spare.
- No control that watches goodput, the useful answers per second: dashboards show request rate and CPU, which look busy and healthy. So nothing refuses requests when useful output has collapsed.

## What it costs
<!--meta block=cost-->

- **The outage does not end when the trigger does.** The deploy is rolled back or the spike is over, and the system is still down. Time spent on the trigger does not bring it back.
- **Restarts often do not help.** Each failed restart adds time, so the incident gets longer with each try.
- **Recovery usually means turning customers away.** You refuse good traffic on purpose for part of the incident.
- **The root cause is hard to find.** The trigger was often small and brief, and the loop is spread over many components. The postmortem has no single bug to point at.
- **It comes back.** Any trigger that is large enough starts the loop again. A fleet that survived a spike last quarter can fail on a smaller one now, if its load has grown.
- **Capacity numbers are wrong.** The capacity you planned for holds only while caches are warm and queues are short. In an incident you have much less.

## Getting out
<!--meta block=mitigation-->

Removing the trigger is not enough: break the loop. Cut the load below what the system can serve now, which is less than on a normal day. Then bring it back in steps. [Load shedding](../patterns/distributed/resilience/load-shedding.md) does this when it measures saturation, and it must refuse early and cheaply so that a refusal costs almost nothing. Shed until queues drain, caches fill and goodput recovers. Then let traffic back in stages, because a full reopening can be a new trigger. If you have no automatic shedding, give operators a manual control that does the same. It can be a [rate limiter](../patterns/distributed/resilience/rate-limiter.md) at the edge, a feature flag, or a way to pause a batch job. Extra capacity can also end the overload, but only if it is large enough to carry the retries and the cold cache.

Then take away what keeps the loop going. Cap retries with a budget and spread them with [backoff and jitter](../patterns/distributed/resilience/retry-backoff.md), so that retries add only a small share of load. Pass a deadline with every request through [timeouts and deadlines](../patterns/distributed/resilience/timeout-deadline.md). Drop a request whose deadline has passed before you do the work, so the server stops answering callers who left. When a queue of waiting callers grows long, serve the newest requests first, because the oldest callers are the likeliest to have left. That order is called adaptive last-in-first-out (LIFO). Also drop entries that have waited past a cap shorter than the client timeout. The two together are the [bounded queue wait](../patterns/distributed/resilience/load-shedding.md#variations-item-5) form of shedding. Do not use it on jobs that must all run. A [circuit breaker](../patterns/distributed/resilience/circuit-breaker.md) in front of a struggling dependency gives it quiet time to recover. Let the breaker close in steps too. If it closes at once, the full load comes back and can start the loop again.

Reduce the dependence on warm state. If the cache in front of a database can be empty, size the database for the cold-cache load, where every read misses. If that costs too much, limit the misses you let through to what the database can serve, and warm the cache in steps. [Request coalescing](../patterns/distributed/resilience/request-coalescing.md) helps when many callers want the same key, which is a [cache stampede](./cache-stampede.md). It does little when the misses are spread over many keys. Keep spare capacity where recovery is expensive.

Test the recovery, not just the failure. Use [fault injection](../patterns/distributed/resilience/fault-injection.md) in a test environment: apply a trigger, remove it and measure whether goodput returns on its own. Use peak load and the real retry policies, because the loop can be absent at a lower load. A system that needs a manual cut to recover then shows it in the test, not in the next incident. Put goodput on the dashboard and alert on it, because request rate and CPU do not show this state.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Shed below normal, then reopen in steps** — A deploy flushes the cache in front of a database that serves 1,000 reads a second. It now sees 10,000. You shed everything but 800 a second until the cache fills, then raise the limit in steps. You pay minutes of refused requests, and the database gets the quiet it needs to refill the cache. See [load shedding](../patterns/distributed/resilience/load-shedding.md).
- **Cap retries as a share of traffic** — Clients time out at 1 s and retry twice. A slow database then sees up to three times the reads. You give each client a retry budget with backoff and jitter, so retries add only a small share of load. That removes one loop, but a cold cache can still hold the overload up, so pair the budget with load shedding. See [retry with backoff](../patterns/distributed/resilience/retry-backoff.md).
- **Drop requests whose callers already gave up** — A worker queue fills during a spike. The oldest requests belong to callers who timed out long ago. You pass a deadline with each request and serve the newest first. The server drops late work unserved, so its capacity goes to answers someone still waits for. See [timeouts and deadlines](../patterns/distributed/resilience/timeout-deadline.md).
- **Test recovery, not just survival** — In a test environment at peak load, you apply a trigger, such as a cache flush, then remove it. You watch whether useful output returns on its own, without a manual load cut. If it does not, a loop probably sustains the outage, and you found it before an incident did. See [fault injection](../patterns/distributed/resilience/fault-injection.md).

### Bad
<!--meta polarity=bad-->

- **Restart the fleet and hope** — The service stays down after the spike, so you restart every instance. Each restarted instance has an empty cache and meets the same retries. It fails again, and the incident gets longer with each restart. The loop here lives in the retries and the cold cache, and a restart clears neither.
- **Wait for the trigger to pass** — You see traffic back to normal and wait for errors to follow. They do not. An hour after the deploy the database still sees 30,000 reads a second, because retries and a cold cache hold the load up. Waiting fails because the outage no longer depends on its trigger.
- **Fail over to a cold standby** — The primary is pinned at full CPU, so you promote the standby. The standby meets the full load with a cold cache, so it can overload in the same way. The next failover repeats the failure, and you have several stuck nodes instead of one. See [failover](../patterns/distributed/coordination/failover.md).

## Use cases
<!--meta block=usecases-->

- **A deploy that flushes a cache** — A cache in front of a database hides most of the read load. Check what the database sees on a cold start. At a 95 percent hit rate, an empty cache sends it 20 times its normal reads, and refills only from reads that succeed. See [cache-aside](../patterns/caching/cache-aside.md).
- **Clients that retry on a short timeout** — When client timeouts are shorter than server latency under load, every slow answer can become extra requests. Review the retry policy for this loop before a spike tests it, because retries are a common sustaining effect. See [retry storm](retry-storm.md).
- **A queue whose callers can give up** — A backlog of requests whose callers left keeps consumers busy with worthless work. Watch for it on any queue-fed worker whose callers wait for the answer and send no deadline. See [message queue](../patterns/messaging/message-queue.md).
- **A failover plan for a busy tier** — A standby that takes the full load cold can fail the same way as the primary. Plan how much load it takes first, or the failover repeats the outage.
- **An outage that outlived its trigger** — User traffic is back to normal, CPU is pinned and useful throughput is near zero. First check that the trigger is really gone, for example that a bad deploy is rolled back. Then treat this as a sustaining loop, and cut load below normal on purpose to break it.
- **A metrics pipeline that never catches up** — In some stores, old rows insert more slowly than live ones. A pipeline that fell behind can then stay behind, even at its normal input rate. Plan to drop or skip stale data to let it recover.

## In production
<!--meta block=wild-->

- **[Bronson, Aghayev, Charapko and Zhu, Metastable Failures in Distributed Systems](https://doi.org/10.1145/3458336.3465286)** — 2021, HotOS; named the hazard, its vulnerable state and its sustaining effect. {#wild-bronson-hotos-2021}
- **[AWS service event, Northern Virginia region](https://aws.amazon.com/message/12721/)** — 2021; a surge of connection attempts and retries kept internal network devices congested. {#wild-aws-us-east-1-2021}
- **[Facebook adaptive LIFO and controlled-delay queues](https://queue.acm.org/detail.cfm?id=2839461)** — 2015; Ben Maurer, Fail at Scale: serve newest first and time out queued work under load. {#wild-facebook-fail-at-scale-2015}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Retry Storm](./retry-storm.md) — A retry storm is the most common sustaining loop inside a metastable failure.

**Often confused with**

- [Cascading Failure](./cascading-failure.md) — It persists after its trigger and can sit inside one component.
- [Cache Stampede](./cache-stampede.md) — A cold cache is one trigger and one sustaining effect among several.
- [Thundering Herd](./thundering-herd.md) — A herd is one burst; a metastable failure persists after its trigger.

**Mitigated by**

- [Load Shedding](../patterns/distributed/resilience/load-shedding.md) — Cutting load below what the system can serve now breaks the loop and lets goodput return.
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Retries are the most common sustaining effect, and a budget with backoff and jitter limits them.
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — A deadline lets the server drop late requests unserved instead of wasting work.
- [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) — A breaker gives a struggling dependency quiet time to recover.
- [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) — When many callers miss on the same key, sharing one fetch cuts the reads that a cold cache sends to the database.
- [Fault Injection](../patterns/distributed/resilience/fault-injection.md) — Applying a trigger, removing it and checking that goodput returns shows whether a loop sustains the outage.
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — An operator can lower a limit at the edge to cut load below normal.

**Threatens**

- [Cache-Aside](../patterns/caching/cache-aside.md) — A cold cache after a flush sends every read to the database, and reads that time out do not refill it
- [Message Queue](../patterns/messaging/message-queue.md) — A backlog of requests whose callers gave up keeps the consumers busy with worthless work
- [Failover](../patterns/distributed/coordination/failover.md) — A cold standby that takes the full load can overload too, and the next failover repeats the failure
- [Metrics & Monitoring](../designs/metrics-monitoring.md) — Where old data is slower to ingest than live data, a backlog can keep the pipeline behind long after the outage.
- [Hedged Request](../patterns/distributed/resilience/hedged-request.md) — Hedged requests add copies as latency rises, so without a budget they deepen the overload

<!-- relationships:end -->
