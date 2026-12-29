---
title: Noisy Neighbour
description: One tenant's load degrades everyone sharing the same pool
area: hazards
owner: Oleksandr Derechei
tags: [performance, isolation, resource-management, latency]
status: stable
aliases: [noisy neighbor, noisy tenant, resource contention, noisy neighbour problem]
solves: [our latency doubled with no deploy and a flat request rate, another team's batch job slows our service down, one tenant's traffic degrades everyone sharing the same host, the metric that would explain our slowdown belongs to a workload we cannot see]
asks: [How do I find out which customer is hogging the common database and slowing down everybody else?, What is the name for one customer on a multi-tenant platform using so much that others suffer?, Why is my app slow when it is someone else on the same machine doing all the work?, "P99 rises with steady traffic and zero errors while a nightly export hoards the connection pool, so what is this?"]
---

# Noisy Neighbour

One workload takes too much of a shared resource such as CPU, disk, connections or cache memory. The other workloads wait longer, because nobody set how much each can use.

## What it is
<!--meta block=description-->

A noisy neighbour is a workload that takes far more than its share of a pooled resource (CPU, disk operations, connections, cache space). You recognise it by two signs together. One workload's use of the resource climbs, and another workload's latency doubles with a flat request rate and no errors of its own. The defining trait is an unfair split inside one pool, not overload of the system. The pool is large enough while each workload keeps to its share.

## Explained
<!--meta block=explain-->

Nobody needs to be malicious: a bulk import, a monthly report or a client stuck in a retry loop uses what it can reach. The slowed workloads show p99 latency up while traffic and errors stay normal, because the delay sits in a queue at the shared resource. Choose this diagnosis over system-wide overload on two signs. The slowed workload asks for no more than its usual share, and one other workload takes far more than its own. Partition first: give each class of work its own pool with a [bulkhead](../patterns/distributed/resilience/bulkhead.md). A heavy job then drains only its own pool, but it can still fill what the pools share, such as the disk of one database. Then meter at the entrance: attribute every request to its tenant and cap the top consumer with a per-tenant [rate limiter](../patterns/distributed/resilience/rate-limiter.md).

- **Idle capacity.** Separate pools sit unused while their class is quiet. Isolate further only workloads whose latency you sell or that no limit holds.
- **Attribution before caps.** You cannot cap what the resource never recorded, so tag each request with its tenant before you set limits.

**Example.** A database has a shared pool of 100 connections, and interactive traffic needs 40. A nightly export opens 80 and holds them, so 20 are left for interactive calls. Those calls queue, and their latency climbs while their error rate stays zero. You split the pool: 70 for interactive, 30 for batch. Interactive keeps room for a spike, as long as the database has CPU and disk to spare. The export has 30 connections instead of 80, so it takes about 80 / 30 = 2.7 times longer. The cost is that longer run, and 30 connections that sit mostly idle by day.

## How it happens
<!--meta block=causes-->

Sharing without rules. Several jobs run on the same machine, or several services draw from the same pool of database connections. Nobody wrote down how much of it each one can take. Usually everyone fits. Then one job does something big and takes what everyone else needed too.

The mechanism is contention at an unpartitioned resource. Demand above the resource's service rate produces a queue, and everyone who uses the resource shares that queue. One workload's excess reaches the others as waiting time rather than as an error. The victim does the same work as before and waits longer for it.

Teams buy or drop isolation when they set budgets. Unless someone prices the slow requests, isolation is often the first cost they cut. Multi-tenancy without per-tenant attribution then hides the source. If the resource never learned who was asking, you cannot bill, cap or even name the workload that is taking it.

```mermaid caption="Why does a workload that changed nothing get slower? The queue is at the shared resource, so one tenant's demand becomes every tenant's latency."
flowchart LR
    A["Tenant A starts a bulk import"] -->|"unmetered demand"| R["Shared pool: CPU, IOPS, connections"]
    R -->|"queue forms at the resource"| Q["Every request waits behind A's"]
    Q -->|"B waits in the same line"| B["Tenant B: p99 doubles, no deploy, no extra traffic"]
    B -->|"clients time out and retry"| R
```

- An unbounded batch job — a backfill, an export, an analytics scan — running against the same database, disk or cluster that serves interactive traffic.
- A shared connection or [thread pool](../patterns/concurrency/thread-pool.md) with no per-caller cap. One slow or greedy caller holds most of the pool, and everyone else queues for what is left.
- Co-residency without resource limits: containers or virtual machines packed onto a host with no CPU, memory or I/O limit. The workload that asks for most then gets most.
- A shared cache with no per-tenant memory budget. One workload's entries evict everyone else's, so its hit rate improves while theirs collapse and their load lands on the origin.
- A client in a retry loop: one caller multiplies its own failed load. It spends the pool's capacity on requests nobody is waiting for any more.

## What it costs
<!--meta block=cost-->

- **The victim cannot diagnose it from its own metrics.** They show no deploy, no traffic change and no errors. The first hour of an incident often goes into a service that is behaving correctly.
- **Noisy neighbour latency lands in the slowest requests.** The mean latency hardly moves while p99, the latency of the slowest 1% of requests, doubles. The requests that cross a caller's timeout become failures for that caller, though the service itself logged none.
- **Per-tenant promises stop being keepable.** You sell a latency target per customer, but the resource underneath does not know which customer it serves. One tenant's batch job then spends another tenant's error budget.
- **Capacity planning becomes guesswork.** You can use only the headroom that the heaviest neighbour leaves. You end up provisioning for somebody else's peak and are still surprised.
- **A noisy neighbour escalates through retries.** Victims time out and retry onto the same contended resource, which adds load. Once retries exceed spare capacity, the whole resource is overloaded, not only split unfairly.
- **Trust in the shared platform erodes.** After two unexplained slowdowns teams ask for their own cluster, the cost pooling was meant to avoid.

Consolidation buys utilisation: one shared fleet can run at seventy per cent where ten private ones run at ten. The price is higher tail latency. That trade is often correct, but you know that only if somebody measures both halves. One half is the money saved by sharing. The other is the missed latency targets and the wasted investigation hours. Unmeasured, the saving stays visible in the infrastructure bill and the cost stays hidden.

## Getting out
<!--meta block=mitigation-->

Partition the resource before you go looking for the culprit. Give each class of work its own pool with a [Bulkhead](../patterns/distributed/resilience/bulkhead.md). Use separate connection pools and worker fleets for batch and interactive traffic, so a heavy job uses up only its own. Separate connection pools still share the CPU, disk and cache of one database. When a heavy read fills those too, move it to a replica. A heavy write must stay, so make its batches smaller or run fewer at once until the database has CPU and disk to spare. Give a shared cache a per-tenant memory budget, or partition it, so one tenant's entries cannot evict the rest.

Where workloads share a host, set CPU and memory limits per container through [Container Orchestration](../patterns/distributed/coordination/container-orchestration.md). Kubernetes has no built-in limit for disk throughput, so give a heavy disk user its own disk or host. Partitioning by class needs no culprit named, but two tenants in the same pool can still slow each other. Per-tenant caps cover that case.

Then meter at the entrance. Attribute every request to the tenant or workload that caused it. Then apply a per-tenant [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md), such as a per-key [Token Bucket](../patterns/distributed/resilience/token-bucket.md), or a concurrency limit. A rate limit counts calls, not their cost, so limit concurrency or run time where one call can be heavy. Add up the caps of the tenants that are active at one time. If the sum is more than the capacity, the queue returns. A per-tenant cap stops only the workload above its allowance, while one global cap slows the victims too. Make callers wait longer after each failed try (exponential backoff) and cap the attempts, so the victims' retries add little load.

Where you can, move the heavy work off the interactive path. Run reports against a replica when slightly old data is acceptable, and schedule backfills into a quiet window. Put [backpressure](../patterns/concurrency/backpressure.md) on the producer, so a full queue slows the heavy job and not the other workloads.

Attribution is the first diagnostic step and partitioning the first containment step. Carry workload identity down to the pool and keep per-tenant consumption beside the aggregate. Alarm when requests queue at the resource and the top consumer takes far more than the median. One tenant's high use alone harms nobody until others wait.

Then isolate by what you sell. Give a dedicated [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) to the few workloads whose latency is a contractual promise, and pool the rest. That costs less than a stamp for every workload and more than one shared pool. It pays when missed promises and incident hours cost more than the extra stamps. Report those costs beside the saving from sharing, or the next budget round cuts the isolation. There is one exception. If you cannot limit the disk use of a workload, give it its own disk or host, even with no contract. Your own batch job can be somebody else's noisy neighbour, so put limits on your own workloads too.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Split one pool by class of work** — Interactive traffic needs 40 of 100 database connections, and a nightly export opens 80. Give interactive calls 70 connections and batch 30 with a [bulkhead](../patterns/distributed/resilience/bulkhead.md). Interactive latency holds while its demand stays under 70 and the database has CPU and disk to spare. If the export fills those, move it to a replica. The cost: the export runs about 2.7 times longer, and 30 connections sit mostly idle by day.
- **Tag each request with its tenant, then cap** — Record which tenant made each request, because you cannot cap what the resource never recorded. Then put a per-tenant [rate](../patterns/distributed/resilience/rate-limiter.md) or concurrency limit at the entrance. The top consumer hits its own cap. The others keep their share while the caps of all active tenants add up to no more than the capacity. The cost is a tenant key carried through every call.
- **Reserve hard isolation for latency you sell** — Give a dedicated pool only to the workloads whose response time customers pay for. Let a monthly report and a bulk import share one batch pool. Each separate pool holds capacity that sits unused while its class is quiet. Isolating only the paid path keeps that idle cost to one pool instead of one per workload.

### Bad
<!--meta polarity=bad-->

- **Add capacity to the shared pool** — You read the slowdown as overload and double the pool. A job with no limit, such as a backfill that opens every connection it can, grows into the new capacity. The victims queue again, and you pay for twice the resource. More capacity helps only when the heavy job has a fixed size that then fits. Cap the job first.
- **Debug the victim instead of the pool** — You open the slow service and find a flat request rate and zero errors. The delay sits in a queue at the shared resource: queueing there shows it, and per-tenant attribution names who fills it. The first hour goes into the wrong service.
- **Throttle everyone with one global cap** — You set a single limit on the shared resource without knowing who uses it. The cap slows the victims as much as the heavy tenant, because it cannot tell them apart. The top consumer still takes the largest share of what remains. Attribute first, then cap per tenant.

## Use cases
<!--meta block=usecases-->

- **Latency doubled with no errors** — A service slows down while its request rate stays flat and it logs no errors. Check the pooled resources it shares first. If one workload there takes far more than usual, cap it. If requests queue but none stands out, the resource is overloaded, so add capacity. If nothing queues, look at your own queries.
- **Batch and interactive work on one database** — A nightly export or a monthly report runs against the same connection pool as user requests. Its burst can hold every connection, which is [connection pool exhaustion](connection-pool-exhaustion.md) caused by one workload.
- **One tenant slows the rest** — In a [multi-tenant](../patterns/distributed/routing/multi-tenancy.md) service, one customer starts a bulk import and every other customer sees slower pages. Per-tenant quotas contain the heavy tenant to its own share.
- **A client stuck in a retry loop** — One misbehaving client keeps resending the same calls into a shared pool. A per-key [token bucket](../patterns/distributed/resilience/token-bucket.md) limits its burst and its steady rate, and the calls it refuses never reach the pool.
- **Consolidating workloads onto shared compute** — You pack several services onto one host to save cost with [compute resource consolidation](../patterns/distributed/routing/compute-resource-consolidation.md). That choice creates the exposure, so set declared limits per workload before you merge them.
- **Mixed task classes on one thread pool** — Slow and fast tasks share one [thread pool](../patterns/concurrency/thread-pool.md). A heavy task class can take every worker, and quick tasks wait behind it. Give the class whose latency you sell its own pool, and accept the idle workers it holds while quiet.

## In production
<!--meta block=wild-->

- **[The Tail at Scale, Dean and Barroso](https://research.google/pubs/pub40801/)** — 2013; names contention for shared CPU, caches and memory bandwidth as a cause of tail latency {#wild-tail-at-scale-2013}
- **[Heracles, Lo and colleagues](https://research.google/pubs/heracles-improving-resource-efficiency-at-scale/)** — 2015; a controller tested with Google workloads; adjusts CPU, memory and network isolation so batch can share latency-critical servers {#wild-heracles-2015}
- **[Linux control groups, kernel 2.6.24](https://kernelnewbies.org/Linux_2_6_24)** — 2008; the kernel framework behind per-container limits; hard CPU, memory and disk limits came later {#wild-cgroups-2008}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Monolithic Persistence](./monolithic-persistence.md) — Unlike data in one store makes its workloads share CPU, disk and connections, so one can slow the others.
- [Starvation](./starvation.md) — A noisy neighbour is one cause of starvation: a heavy tenant holding the shared pool.
- [Connection-Pool Exhaustion](./connection-pool-exhaustion.md) — One tenant's burst holding every pooled connection is a noisy neighbour at the connection pool.

**Often confused with**

- [Hot Partition](./hot-partition.md) — Shard-level form: one hot key slows every key sharing its shard

**Mitigated by**

- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Separate pools per class, so a workload exhausts only its own
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — Per-tenant caps divide capacity by policy, not by who asks hardest
- [Backpressure](../patterns/concurrency/backpressure.md) — Slows the producer instead of letting a queue starve co-tenants
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — A queue with a fixed number of workers turns a batch burst into a steady load on the shared resource
- [Partition Around Limits](../principles/partition-around-limits.md) — A partition per tenant, each with its own capacity, keeps a spike inside that tenant's partition
- [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) — A stamp of its own keeps a tenant with a latency promise away from every other tenant's load
- [Resource Organisation](../capabilities/resources.md) — A separate account or project per workload has its own quota, so one workload cannot use up another's.
- [Priority Queue](../patterns/messaging/priority-queue.md) — Separate consumer pools per tenant tier keep one tier's backlog from delaying another tier
- [Container Orchestration](../patterns/distributed/coordination/container-orchestration.md) — CPU and memory limits per container stop one heavy workload from taking the whole host
- [Multi-Tenancy](../patterns/distributed/routing/multi-tenancy.md) — Isolation models and per-tenant quotas contain a noisy tenant.
- [Token Bucket](../patterns/distributed/resilience/token-bucket.md) — A per-key token bucket gives each tenant a bounded burst.
- [Leaky Bucket](../patterns/distributed/resilience/leaky-bucket.md) — A bucket per key contains one tenant's burst.

**Threatens**

- [Thread Pool](../patterns/concurrency/thread-pool.md) — One shared pool lets a slow or heavy task class take every worker
- [Compute Resource Consolidation](../patterns/distributed/routing/compute-resource-consolidation.md) — Consolidation is the deliberate choice that creates the exposure.

<!-- relationships:end -->
