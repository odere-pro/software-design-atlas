---
title: Thundering Herd
description: "Many callers rush one resource at the same instant, set off by one event or a shared clock"
area: hazards
owner: Oleksandr Derechei
tags: [concurrency, availability]
status: stable
aliases: [thundering herd problem, stampede, dogpile effect, herd effect]
solves: [every waiter was released at the same instant and rushed the same resource, concurrency spikes for one second while the per-minute rate looks ordinary, the dependency came back and every waiting client hit it at once, all our tokens expire on the same clock so the crowd re-forms on a rhythm]
asks: [How do I stop hundreds of cron jobs from all starting at midnight and overwhelming the same database?, What is it called when a lock is freed and all the sleeping processes wake together to fight over it?, Why does everything break when everybody asks for the same thing at exactly the same moment?, "After a failover, synchronized reconnects without jitter flatten the recovering backend again; what is this failure mode?"]
---

# Thundering Herd

A whole crowd of callers starts at once, because a lock unlocks, a service comes back or many timers fire together. The crowd rushes a resource that can serve only a few of them, so the resource gets a peak it was never sized for.

## What it is
<!--meta block=description-->

A thundering herd is many callers that rush one resource at the same instant. One event can release them all, such as a freed lock or a dependency that comes back. Or they share a clock, such as a midnight schedule. You see a spike in concurrency, not in traffic: the minute looks ordinary and one second does not. The defining trait is timing, not volume: the same calls, spread over the minute, fit the resource.

## Explained
<!--meta block=explain-->

A thundering herd forms when many callers reach one resource at the same instant, because one event released them or one clock started them. The resource is sized for normal arrivals, a few at a time. Now it gets the whole crowd: some callers are served, and the rest wait, time out or fail. Callers that fail together often retry together, so the crowd comes again. When all callers want the same answer, do the work once with [request coalescing](../patterns/distributed/resilience/request-coalescing.md). When each caller needs its own work done, add a random delay (jitter) to each, or admit a few at a time through a gate. Choose these over more capacity when the peak is short, because extra capacity costs money all day. The cache form is a [cache stampede](cache-stampede.md).

- **Follower wait.** With coalescing, every caller waits for the one result and shares its failure.
- **Added delay.** Jitter delays some callers by up to the whole window, so use it only where they can wait.
- **Slower recovery.** Admitting traffic in steps lengthens an outage. Start with what the resource can serve cold, then raise the limit as it warms.

**Example.** A hot cache entry gets 2,000 requests a second and takes 500 ms to rebuild from the database. When it expires, every request in the next 0.5 s misses. At least 1,000 rebuilds then start against a database that handles 100 at a time. With coalescing shared across the fleet, the first request rebuilds and the others wait for its result, so the database sees 1 query. Coalescing inside each instance leaves one query per instance. Jitter does not help here: it spreads the expiries of many entries, and this is one entry. The price: requests wait up to 500 ms, and if the rebuild fails, they all fail with it.

## How it happens
<!--meta block=causes-->

The crowd forms in one of two ways. In a release, one event sets many callers going at once, usually after they waited for it. With a shared clock, timers that were set together fire together. The first three items below are releases, and the last three are shared clocks.

Shared clocks appear without a plan. Clients that start together poll together, and values written together expire together. Each item is a normal, correct mechanism, so its owner sees no fault. The team that owns the shared resource pays for it.

```mermaid caption="How does the crowd form, and why does it come back? One event or one clock starts it, and the overloaded resource then collects the next crowd."
flowchart LR
    W["Callers wait for one resource"] -->|"one event releases them all"| R["Whole crowd arrives at once"]
    T["Timers set to the same instant"] -->|"all fire together"| R
    R -->|"more calls than it can serve"| C["Resource is overloaded"]
    C -->|"service slows, new callers wait"| W
    C -->|"failed callers retry after the same delay"| T
```

- Wake-all: a notification wakes every waiter for something that only one can hold. One wins, and the rest wake, fail and wait again.
- Recovery: a dependency comes back and every blocked client reconnects at once. The service meets its highest concurrency while its caches are still cold.
- Cold start: a deploy or a scale-up starts many instances together. They load the same configuration, fill the same caches and open connections at the same time.
- Shared expiry: leases, tokens and cache entries issued together expire together, so every holder renews at once.
- Clock alignment: a job on the hour, a nightly batch or one poll interval for all clients. The timers fire in the same second across the fleet.
- Synchronized retry: callers that fail together retry after the same fixed delay. Each failed wave returns, with new callers added to it.

## What it costs
<!--meta block=cost-->

- **Your capacity plan misses it.** The plan uses requests per second averaged over a minute. The herd's calls all arrive in one second of it, so the plan looks safe until calls fail.
- **Much of the work can be wasted.** Often only one caller can win, or all want the same answer. The others then spend context switches, connections or a full recomputation for nothing.
- **Most callers in that second are slow.** The first few are served at the usual speed and the rest wait behind them. Averaged over a minute, normal requests outnumber the slow ones, so the chart looks fine.
- **Recovery is the worst moment for it.** A dependency that just came back has cold caches and empty pools. The reconnect wave arrives before they are warm, so the dependency can fail again.
- **It returns while the callers stay aligned.** An hourly herd brings the same failed calls and the same alert every hour, until someone changes the schedule.

A load test hides it too, when the test starts its clients at random times. You can pay for the herd in two ways. One is capacity for its peak, which is idle most of the time. The other is jitter, coalescing and a stepped recovery, with capacity for the normal load. When the herd recurs, changing the callers is usually cheaper than the extra capacity, but someone must own that work.

## Getting out
<!--meta block=mitigation-->

First compare the highest number of requests in flight with the number that the resource can serve at once. Act only where it is higher. For a recovery there is nothing to measure yet, so estimate it from the number of clients. Then choose the move by what the callers want.

**All callers want the same answer.** Use [request coalescing](../patterns/distributed/resilience/request-coalescing.md): one caller does the work and the others get its result. Inside one process this still leaves one call per instance, so share it across the fleet when the instances alone exceed the limit. Cap the wait with a [timeout](../patterns/distributed/resilience/timeout-deadline.md), because one stuck call holds every waiter. After the timeout, fail or serve an old value. If each waiter then makes its own call, the herd is back. Coalescing also releases its waiters together. When each one then calls another resource, add jitter to that call or limit it, or the herd moves there, as in the Canva outage. One hot cache entry has two more moves: refresh it before it expires, or serve the old value during the rebuild.

**Each caller needs its own turn.** Where only one can hold the resource, wake one waiter and leave the rest asleep. Where several can, put a gate such as a [semaphore](../patterns/concurrency/semaphore.md) in front and admit a fixed number at a time. A semaphore usually counts inside one process, so divide the limit among the instances. The price is a queue. If 1,000 calls of 0.5 s arrive at a gate of 100, then 200 finish each second and the last one finishes after 5 s. Calls with a shorter timeout fail while they wait. When no caller needs the answer now, put the work in a queue and let workers take it at a steady rate ([load leveling](../patterns/distributed/resilience/load-leveling.md)).

**The callers share a clock.** Add jitter, a random delay, to expiries, schedules, reconnects and retries, as [retry with backoff](../patterns/distributed/resilience/retry-backoff.md) does for each retry. Start new instances in small batches. To size the window, divide the number of callers by the rate that the resource can spare for them. Jitter does nothing for one hot entry, because all its readers miss at the same expiry, whenever that is.

**A dependency comes back after an outage.** Plan this case before it happens, because the herd is at its largest and the resource at its weakest. Let a [rate limiter](../patterns/distributed/resilience/rate-limiter.md) admit a fraction of the traffic. Start with what the resource can serve with cold caches, then raise the limit in steps while you watch its concurrency. Refused clients must retry with jitter, or they form the next herd. [Circuit breakers](../patterns/distributed/resilience/circuit-breaker.md) that opened together also send their trial calls together, so add a random time to each cooldown.

To detect a herd, count the requests in flight at the resource every second, and alarm before they reach its limit. An average over a minute hides the peak. A peak at a fixed time points to a shared clock. A peak right after a deploy, a recovery or a lock release points to a released crowd.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Coalesce one hot entry across the fleet, with a timeout** — A hot cache entry takes 2,000 requests a second and 500 ms to rebuild. The database serves 100 queries at a time. Let the first request rebuild and the others wait for its result, so the database sees 1 query instead of 1,000 or more. Cap the wait with a timeout, because a stuck rebuild holds every waiter.
- **Wake one waiter when a popular lock frees** — Each release hands the lock to one waiter and leaves the rest asleep. In the ZooKeeper lock recipe, each waiter watches only the waiter just ahead of it, so one release wakes one client. The lock store then sees one attempt per release, not one from every waiter.
- **Spread reconnects over a random window** — One deploy drops 5,000 sockets, and the connection tier accepts 500 a second. A 10 s window would use all of that rate and leave nothing for normal connects. Give each client a random delay of up to 20 s, which averages 250 a second. A window of 2 s still sends 2,500 a second, five times what the tier accepts.
- **Admit traffic in steps after an outage** — The herd is largest at recovery, and the dependency returns with cold caches and empty pools. Admit a small fraction, watch concurrency at the dependency, and raise each step only as caches and pools warm. The steps lengthen recovery, but the dependency does not fail again under the full crowd.

### Bad
<!--meta polarity=bad-->

- **Use only jitter on one hot entry** — Jitter spreads the expiries of many entries. All readers of one hot entry still miss at the same expiry, whenever that is. Coalesce its misses, refresh it early or serve the old value during the rebuild.
- **Coalesce per instance in a very large fleet** — Each instance lets one request rebuild and holds the rest. The database still gets one query per instance, all in the same instant. Share the coalescing across the fleet when the instances alone exceed what the database serves at once.
- **Back off without jitter** — Clients that fail together compute the same backoff delay and retry together. Each retry wave lands in one instant, so the herd returns as a retry storm. Add a random part to every delay, so the retries spread out.
- **Fix a herd that does no harm** — Fifty pollers fire together against a database that serves thousands of queries at once. Time spent on spreading them buys nothing. Compare the requests in flight with the limit first, and act only where they exceed it.

## Use cases
<!--meta block=usecases-->

- **A dependency comes back after an outage** — Callers wait for the whole outage, so recovery releases the largest crowd. Look for the herd here first, and plan a stepped return of traffic before you need it.
- **A popular distributed lock is released** — The release wakes every waiter, and they all call the lock store at once. Only one can take the lock, so the rest fail and wait again. Expect this wherever many callers wait for one lock and all of them are notified.
- **A fleet shares one circuit-breaker cooldown** — Breakers that opened together allow their trial calls together. The recovering dependency gets one call from every instance in the same instant instead of a few.
- **A deploy or load balancer reset drops every socket** — Clients that reconnect without a random delay all arrive in the same instant. The connection tier gets every dropped client inside one second instead of its normal connect rate, right after your deploy.
- **Jobs run on a shared schedule such as midnight** — Every job starts at the same moment and calls the same store. The minute looks ordinary, while the first second can exceed what the store serves at once. Compare the requests in flight in that second with the store’s limit before you spread the jobs.
- **A crawler's rate limit window resets** — A per-domain limit holds the fetchers back, and at the reset they all try again. The limiter admits the whole quota of the window in the first instant, so the target site gets a burst. Give each fetcher a random delay, or use a token bucket with a small burst allowance.

## In production
<!--meta block=wild-->

- **[Accept() scalability on Linux](https://www.usenix.org/legacy/event/usenix2000/freenix/full_papers/molloy/molloy_html/index.html)** — Molloy and Lever, 2000; one connection woke every thread blocked in `accept()`, until a patch woke only one {#wild-accept-wake-one-2000}
- **[Canva outage](https://www.canva.dev/blog/engineering/canva-incident-report-api-gateway-outage/)** — 2024; 270,000 delayed downloads of one file finished together, and the browsers then sent 1.5 million API requests a second {#wild-canva-2024}
- **[Linux EPOLLEXCLUSIVE](https://man7.org/linux/man-pages/man2/epoll_ctl.2.html)** — Linux 4.5, 2016; an event on a shared descriptor wakes one or more epoll waiters instead of all of them {#wild-epollexclusive-2016}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Retry Storm](./retry-storm.md) — When a herd's calls fail, retries without jitter bring the same crowd back as a retry storm.
- [Cascading Failure](./cascading-failure.md) — A herd hitting a shrunken fleet can start a cascade

**Often confused with**

- [Cache Stampede](./cache-stampede.md) — The cache-specific case: the shared resource is one expensive value to recompute
- [Metastable Failure](./metastable-failure.md) — A metastable failure outlasts the burst that started it.

**Mitigated by**

- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — A queue absorbs the burst; consumers drain at their own rate
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — Admits a fraction of the crowd, so a recovering resource warms up before it takes full traffic
- [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) — When all callers want the same answer, the first does the work and the rest get its result
- [Semaphore](../patterns/concurrency/semaphore.md) — Permits admit a fixed number at a time, and each release lets one more waiter in
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — Caps how long coalesced waiters wait for a slow or stuck call

**Threatens**

- [Cache-Aside](../patterns/caching/cache-aside.md) — Entries written together expire together, so every miss recomputes at once
- [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) — A fleet shares one cooldown, so every half-open trial call lands in the same instant
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Clients that fail together retry together unless the delay is jittered
- [Lease](../patterns/distributed/coordination/lease.md) — Leases granted together expire together, and the holders all renew in the same instant
- [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) — When a popular lock frees, waiters that all retry at once overload the lock store
- [Scheduling](../patterns/concurrency/scheduling.md) — Shared schedules such as midnight release the crowd at once
- [WebSocket](../patterns/messaging/websocket.md) — A deploy or balancer reset makes every dropped socket reconnect in the same instant.
- [Fan-Out](../patterns/messaging/fan-out.md) — One publish to many branches reaches every consumer at once, and they can all call the same store.
- [Instagram](../designs/instagram.md) — A design where one celebrity post fires a burst of fan-out writes that arrive together.
- [Web Crawler](../designs/web-crawler.md) — Fetchers that wait for one domain's rate limit would all retry at once; the design adds jitter to each retry.
- [YouTube](../designs/youtube.md) — In a viral clip's first minute, every edge location misses the same files at once
- [Persona Identification & Sanction Check](../designs/persona-identification.md) — A design that avoids it: each task retries after a jittered delay, and workers share the breaker state
- [Long Polling](../patterns/messaging/long-polling.md) — A restart or balancer reset makes every long-polling client re-ask at once.

<!-- relationships:end -->
