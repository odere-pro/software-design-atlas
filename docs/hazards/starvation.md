---
title: Starvation
description: Some work waits without bound while everything else keeps being served
area: hazards
owner: Oleksandr Derechei
tags: [concurrency, resource-management, throughput, latency]
status: stable
aliases: [thread starvation, resource starvation, priority starvation, queue starvation, writer starvation, indefinite postponement]
solves: [low-priority jobs sit in the queue for hours and some never run at all, one heavy tenant takes the whole pool and everyone else times out, my writers can never get the lock because readers keep arriving, requests time out but the error rate is zero and the machine looks idle, the backlog drains but the oldest items in it never move]
asks: [How do I guarantee that less urgent tasks eventually run when important ones never stop coming in?, What is it called when a scheduler keeps skipping the same task forever although nothing is deadlocked?, Why does my job never get its turn while all the other jobs keep going through?, Should we use aging or reserved workers when strict priority scheduling lets p99 wait grow unbounded for batch traffic?]
---

# Starvation

A fairness failure: one class of work is passed over again and again and never reaches the front. Throughput and the machine look healthy, and often the error rate does too.

## What it is
<!--meta block=description-->

Starvation is work that never gets its turn. One class of requests, threads or messages is passed over again and again, so it waits without bound while everything else is served normally. In a full [deadlock](./deadlock.md) nobody progresses; here throughput is on target and often no error appears. It is also not a [race condition](./race-condition.md), a wrong result from bad timing. Here the allocation policy works as configured, and the same class keeps losing.

## Explained
<!--meta block=explain-->

Starvation grows from a policy that guarantees no class a minimum share. Suppose the preferred class arrives as fast as the server drains it. The server never runs out of that work, so the other class never runs. Give the other class a guarantee through [scheduling](../patterns/concurrency/scheduling.md). Aging raises an item's priority as it waits; a reserved share holds some workers for one class. Both bound the wait without removing the preference, but each has a condition. Aging needs total demand to fit capacity, and a reserve must cover its class's arrival rate.

- **Aging delays urgent work.** Aged low-priority jobs compete with urgent ones, so urgent latency rises until you add capacity.
- **Reserved share idles.** A slice held for one class bounds its wait but sits unused when that class is quiet.

**Example.** A queue has 4 workers that each handle 25 jobs a second, so 100 a second. Urgent jobs arrive at 100 a second and report jobs at 5 a second, served only when no urgent job waits. The reports never run, and after 10 minutes 3,000 are waiting while throughput and error dashboards are green. Reports start two levels below urgent, and aging raises a report one level every 10 s, so after 20 s it ties with urgent jobs. Ties go to the older job, so the report runs. Demand is now 105 against 100, so the backlog grows by 5 a second until you add capacity. Until then every wait lengthens, the 20 s included.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does a starved request differ from a stuck one? The worker never idles and step 6 keeps firing, so throughput stays at target — step 5 is simply never reached, and the low queue's oldest item ages without bound."
flowchart LR
    Hot["Greedy class — keeps arriving"]
    Cold["Victim class"]
    subgraph Server["One shared server, strict preference"]
      HighQ[("High queue")]
      LowQ[("Low queue")]
      Worker["Worker"]
    end
    Done["Served"]
    Hot -->|"1 enqueue, without pause"| HighQ
    Cold -->|"2 enqueue once"| LowQ
    Worker -->|"3 take the preferred queue first"| HighQ
    HighQ -->|"4 never empty"| Worker
    Worker -.->|"5 step never reached"| LowQ
    Worker -->|"6 complete"| Done
```

The setup usually has the same three parts. The first is a shared server, such as a [thread pool](../patterns/concurrency/thread-pool.md), a lock or a set of consumers. The second is a policy that decides who goes next. The third is a class of arrivals that the policy keeps preferring. These setups are common:

- **Strict priority under sustained load.** The low class runs only when the high class is empty, and under a steady stream of urgent work it never is. A [priority queue](../patterns/messaging/priority-queue.md) that always drains the highest level first works this way by design: it protects urgent work and promises the low class nothing.
- **Lock preference policy.** A [read-write lock](../patterns/concurrency/rw-lock.md) that admits every arriving reader while readers are present holds the writer out for as long as one read overlaps the next. A lock that prefers writers starves the readers instead, under a steady stream of writers.
- **Unfair or barging locks.** Barging means that a running thread takes a lock ahead of the threads that queue for it. A thread releases a lock or a [semaphore](../patterns/concurrency/semaphore.md) permit and takes it again before the queued waiter finishes waking. The waiter can be passed over many times in a row. Barging is faster than fairness, so many lock and semaphore implementations use it by default.
- **An undersized share of a partitioned resource.** Split the pool per class and each class waits only on its own capacity. Size one compartment below its arrival rate and its queue grows without bound, as the [bulkhead](../patterns/distributed/resilience/bulkhead.md) page warns. Here no rival is preferred: the compartment is overloaded, so every item is served, but each waits longer than the last.
- **Retry amplification under first-come admission.** With no per-caller cap, each retry is new work. A client that times out and retries multiplies its share and crowds out the quiet callers. They then time out and retry too.

## What it costs
<!--meta block=cost-->

The first cost is that your usual instruments do not show it. Throughput holds at target and the workers stay busy. If nothing limits the wait, the error rate stays at zero too, so every alarm that watches errors stays green. If callers do time out, the errors name the timeout and not the policy that caused it. The fault is the order in which work is served, and host metrics such as processor use do not record that.

Starvation hides in averages too: the victim is a minority, so the mean barely moves. Latency is recorded at completion, so a class that never completes records none. Only its queue depth and the age of its oldest item climb. Until you chart per-class tail latency and oldest-item age, a customer often reports the incident first.

Then comes the business cost: work that is never done, with no error. You meet the total service-level target and miss it for one class, so the number you report is not what those customers get. The backlog drains at a healthy rate while its oldest entries never move. A job that somebody marked as deferrable can have a deadline that nobody wrote down. Examples are a password reset, a refund and a compliance export.

## Getting out
<!--meta block=mitigation-->

Measure first: chart tail latency and the age of the oldest item for each class. Without them you cannot check any fix below. Then choose by cause. For strict priority, use aging or a reserved share. For a lock that passes waiters over, use its fair mode. For one heavy or retrying caller, use a cap for each caller or fair scheduling. For long tasks that hold every worker, use separate pools or a reserved share. For an undersized pool, add capacity to that pool. Most moves cost the preferred class something. A bounded wait serves nobody by itself: it only makes the starvation visible.

- **Aging.** Raise an item's priority as it waits, so a long enough wait eventually wins. This is the standard answer, and it bounds the worst case while total demand fits capacity. It costs you part of the strict-priority guarantee, because an item that has waited long enough now delays urgent work.
- **Reserved share.** [Partition around limits](../principles/partition-around-limits.md): give each class a guaranteed slice of capacity, such as one worker or a fixed share of the pool. The wait is then bounded, but only while the slice covers that class's arrival rate. Size what is left for the other classes, or the slice moves the problem to them. You pay in utilisation, since the reserved slice idles whenever its class is quiet.
- **Fair queueing.** The fair mode of a lock, a read-write lock or a semaphore serves waiters in arrival order, so none is passed over. In Java, the `tryLock()` call with no timeout ignores that mode. Fair scheduling takes turns across classes or callers, so a heavy one cannot crowd out the rest. Both cost bookkeeping and some peak throughput. Under overload, arrival order makes every waiter wait instead of one: order is bounded, not delay. Fair scheduling makes only the class over its share wait.
- **Bounded waits.** A timed acquire or a queue-time [deadline](../patterns/distributed/resilience/timeout-deadline.md) turns an unbounded wait into an error. It does not serve the starved work. With aging, set the deadline longer than an item needs to reach the front, or it expires first. The error makes the starvation visible on the error-rate dashboard that was staying green.
- **Isolation into separate pools.** A [bulkhead](../patterns/distributed/resilience/bulkhead.md) gives each class its own workers, so one class can no longer take another's. If the pools share one database, give each class a share of its connections too, or one class can still take them all. Size every compartment against its own arrival rate: undersize one and its queue grows without bound.
- **Per-caller caps.** A [rate limiter](../patterns/distributed/resilience/rate-limiter.md) refuses each caller's excess. Set each cap well below the server's capacity, so one noisy tenant or retrying client cannot take the whole server. If the caps add up to more than the capacity, many busy callers can still fill it together. The heavy caller pays in refused requests.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Age the waiting jobs** — Report jobs age one level every 10 s and start two levels below urgent work. After 20 s a report ties with urgent work and runs, because ties go to the older job. The bound needs capacity: at 105 jobs a second against 100, every class waits longer until you add workers.
- **Reserve a share of workers for the minority class** — Go from 4 workers to 6, and hold one for reports only. It does 25 jobs a second and 5 reports arrive, so their wait has a bound. The cost: that worker is idle 80% of the time. The other 5 do 125 urgent jobs a second against 100 arriving. With one of the original 4 held back, urgent work gets only 75, and its own queue grows.
- **Watch the oldest item per class** — Chart the age of the oldest queued item per class beside per-class tail latency, not average latency. A class that never runs records no latency, but its oldest-item age climbs and shows the stall while the backlog is still small.
- **Cap the wait so the victim fails loudly** — Give each queued request a deadline. A starved request then fails with an error instead of hanging forever, so the starvation shows up where you already look. The deadline does not get the work served, so pair it with aging or a reserved share. With aging, set the deadline longer than an item needs to reach the front. Otherwise it expires first, and its retry starts again at age zero.

### Bad
<!--meta polarity=bad-->

- **Strict priority with no guaranteed share** — A queue serves report jobs only when no urgent job waits. Urgent jobs arrive at 100 a second, exactly what 4 workers drain, so the idle moment never comes. After 10 minutes 3,000 reports are waiting. Nothing failed, so nothing alerts.
- **Judging health by throughput and averages** — Throughput is on target and no errors appear, so those dashboards stay green. A minority victim barely moves the average. You learn about it from the people whose work never finished. Chart each class by itself.
- **A read-write lock that always admits new readers** — Readers keep arriving, so the lock stays in read mode. A waiting writer never gets in. Every read succeeds and the update never lands. Use a fair lock, where a new reader waits behind a writer that is already queued. A lock that always prefers writers only reverses the problem: under a steady stream of writers the readers starve.
- **An undersized compartment** — Splitting each class into its own compartment stops one class crowding out another. Make one compartment too small for its own arrival rate, and its queue grows without bound. The other compartments are served normally, so the total looks healthy. Size each compartment from the rate of the class it serves.

## Use cases
<!--meta block=usecases-->

- **A priority queue fed by a steady urgent stream** — Compare the urgent arrival rate with the drain rate. If urgent work can arrive as fast as the workers clear it, low-priority items never run. Add aging or a reserved share before the backlog builds.
- **One thread pool for long and short tasks** — Long tasks can arrive fast enough to hold every thread. Short tasks then queue behind them without limit. Give the short tasks their own pool or a reserved slice of threads, so a burst of long work cannot take every thread.
- **Many tenants on one shared pool** — If the pool serves requests in order of arrival, a noisy tenant can take all of it. The quiet tenants starve. Give each tenant its own bounded share, so one tenant's load cannot crowd out the rest.
- **Reviewing a semaphore or lock hand-off** — Check who gets a permit on release. If the releasing thread can take it straight back, the queued waiters can starve while that thread keeps working. Hand the permit to the longest waiter. Expect lower throughput, because the permit stays unused while that waiter wakes.
- **A job class that never finishes on a healthy system** — Workers are busy and throughput is on target, yet one class never completes. That points to starvation, but first rule out a deadlock confined to that class's threads, which leaves other work moving too. Then look at the policy that picks the next item.

## In production
<!--meta block=wild-->

- **[Courtois, Heymans and Parnas, readers and writers paper](https://doi.org/10.1145/362759.362813)** — 1971; two solutions: one can make writers wait indefinitely, the other readers {#wild-courtois-1971}
- **[Java ReentrantLock fairness flag](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/locks/ReentrantLock.html)** — Java 5, 2004; barging by default; fair mode favours the longest-waiting thread, at a throughput cost {#wild-java-reentrantlock-fair}
- **[Kubernetes API Priority and Fairness](https://kubernetes.io/docs/concepts/cluster-administration/flow-control/)** — stable since v1.29, 2023; fair queuing limits how far one client can starve others at its priority level {#wild-k8s-apf}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Noisy Neighbour](./noisy-neighbour.md) — Starvation is the victim's symptom; a noisy neighbour is one way to produce it.
- [Connection-Pool Exhaustion](./connection-pool-exhaustion.md) — A shared pool is where starved callers pile up

**Often confused with**

- [Deadlock](./deadlock.md) — Under deadlock the threads in the cycle never progress; under starvation the system progresses fine while one victim never does
- [Head-of-Line Blocking](./head-of-line-blocking.md) — In starvation a policy keeps picking other work; in head-of-line blocking one stuck item holds everything behind it
- [Priority Inversion](./priority-inversion.md) — Priority inversion is one way a task is starved of central processing unit (CPU) time.
- [Race Condition](./race-condition.md) — Race outcome depends on timing; starvation is a fixed policy bias

**Mitigated by**

- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Give each class its own compartment so no class can crowd out another; size each one for its own arrival rate
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — Cap the wait so a starved caller fails loudly instead of hanging forever
- [Scheduling](../patterns/concurrency/scheduling.md) — Raise priority with waiting time, or reserve a slice of capacity for each class
- [Partition Around Limits](../principles/partition-around-limits.md) — Give each tenant or class its own bounded share instead of a first-come claim on one pool
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — Cap each caller so a noisy tenant or retrying client cannot take the whole pool

**Threatens**

- [Priority Queue](../patterns/messaging/priority-queue.md) — Low-priority items are never served while high-priority work keeps arriving
- [Read-Write Lock](../patterns/concurrency/rw-lock.md) — A stream of readers can keep a writer out indefinitely
- [Thread Pool](../patterns/concurrency/thread-pool.md) — A fixed pool is a common site where long tasks crowd out the rest
- [Semaphore](../patterns/concurrency/semaphore.md) — A semaphore whose release lets the releasing thread retake the permit starves the queued waiters.
- [Persona Identification & Sanction Check](../designs/persona-identification.md) — A worked case: every fourth claim takes a due recheck, so live work cannot shut rechecks out

<!-- relationships:end -->
