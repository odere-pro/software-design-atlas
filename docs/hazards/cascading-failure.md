---
title: Cascading Failure
description: One failure's load lands on its peers and takes them down in turn
area: hazards
owner: Oleksandr Derechei
tags: [resilience, availability, isolation, resource-management]
status: stable
aliases: [cascade failure, cascading outage, domino failure, failure propagation, chain reaction outage, cascading failures]
solves: [one instance died and its traffic took down the ones that were still healthy, the outage spread from one service to the whole fleet in minutes, restarting the dead node just moves the overload onto the next one, each round of failures takes down more machines than the last]
asks: [How do I work out the spare capacity a cluster needs so losing a node does not topple the others?, What is it called when servers fall over one after another because each survivor inherits more work?, One of our computers broke and then all the others broke too; why does that happen?, "At 90% utilization behind a load balancer, a health check eviction overloads the remaining replicas; how much headroom avoids collapse?"]
favourite: true
---

# Cascading Failure

One component fails and its share of work lands on the peers still up. Those peers pass their limits and fail too, often faster each time. If nothing stops the chain, a partial fault becomes a total outage.

## What it is
<!--meta block=description-->

A cascading failure spreads because of the response to it. One instance dies and its traffic goes to the survivors. Without spare capacity another one saturates and dies too, which leaves the same work for fewer machines. You recognize it by the spread. Instances drop out faster and faster, restarted ones die under the load, and services that never called the first one fail too. The defining trait is that each failure causes the next. The trigger is often small.

## Explained
<!--meta block=explain-->

Failover moves a failed unit's load onto its peers. Losing one of N instances raises each survivor's load to N/(N - 1) times what it was. If no load is shed, a fleet survives a loss only when utilization stays below (N - 1)/N. Above that line a survivor overloads and dies, and the next loss is worse. Retries and cold restarts, which start with empty caches, add load on top. While offered load exceeds what the rest can serve, waiting does not help. Drop traffic, or add capacity that is already warm. Buy headroom for the first loss, shed load beyond it, and rehearse the loss.

- **Idle capacity** Headroom means paying for partly idle machines: in the example, 10 instances run at 70%, where 8 can carry the load at 87.5%.
- **Slow recovery** Bring capacity back with retries off and traffic ramped, or restarts die under the full backlog.

**Example.** A fleet of 10 instances each handles 1,000 requests a second and carries 9,000, so 90%. One crashes and the other 9 take 1,000 each, at the ceiling. Queues grow and a health check evicts one. Now 8 face 1,125 each. All are over their ceiling, so the next loss follows as soon as queues fill. At 70%, 7,000 a second, the same loss gives 778 each, two give 875, and three reach 1,000. That gap lets you shed traffic or add capacity. The price is carrying 7,000 on 10 instances, where 8 can serve it at 87.5%.

## How it happens
<!--meta block=causes-->

The usual mechanism is failover into a fleet with no spare capacity. Failover hands a failed unit's share to its peers at once and in full. When that load passes their capacity, each failure causes the next one, and the trigger no longer matters. The second mechanism is waiting. Callers with no deadline hold threads and connections on a slow dependency until they fail too, and the failure climbs the call chain.

Underneath is a capacity decision that nobody wrote down. Utilization targets are set for cost and normal latency, by whoever sizes the fleet. The failover logic often belongs to another team. So the headroom can be cut in a budget review, and the gap shows only during an incident.

```mermaid caption="Why does one lost instance lead to the next? Its share moves to fewer survivors, and retries and cold restarts add load on top."
flowchart LR
    T["One instance fails"] -->|"its share is redistributed"| L["Each survivor carries N/(N−1) times its load"]
    L -->|"utilization crosses capacity"| S["Another instance saturates and fails"]
    S -->|"fewer instances, larger share each"| L
    S -->|"callers retry, it restarts cold"| R["Retries and cold restarts"]
    R -->|"extra load on top"| L
```

- Running the fleet close to its ceiling: there is no headroom for a failed peer's share, so the first loss can start the chain.
- Failover that redistributes everything at once: the full load of the dead unit arrives on its peers instantly, rather than being shed or admitted gradually.
- Shared resources that couple unrelated paths, such as one connection pool, one database or one cache. Pressure on one call path then consumes capacity that the other paths depend on.
- Retries stacked on top of redistribution: callers of the failing unit multiply their requests just when the survivors are absorbing its traffic.
- Health checks that evict an overloaded-but-working instance, removing capacity at the moment capacity is scarcest and handing its share to the rest.
- Cold restarts under full traffic: a fresh instance has empty caches, connections and buffers. It is slower than the one it replaced, and can fail before it warms.

## What it costs
<!--meta block=cost-->

- **A partial fault becomes a total outage.** You can lose the whole service rather than the part that broke. The redundancy you paid for then gives you no availability.
- **Recovery waits for a person.** Without automatic shedding or an open breaker, the outage lasts until somebody cuts the load or adds capacity.
- **Restarts fail until the load is turned down.** An instance that comes back under the full load can die before it warms. So recovery takes as long as cutting the load and raising it again in steps, not as long as the first fault.
- **The outage crosses ownership lines.** Services that never called the failing one go down through shared pools and shared infrastructure. The teams that are paged are often not the team that can fix it.
- **The postmortem chases the wrong thing.** The trigger is usually small and gets the attention. The real finding is that the fleet had no headroom for one loss, and the people who decided that are often not in the review.

The cascade's own cost is capacity: the survivors cannot serve the load that the whole fleet carried. With queues full and retries in flight, it can tip into a [metastable failure](./metastable-failure.md). That state keeps feeding itself after the fault has cleared. Leaving it usually needs load cut well below the level that started it. Holding utilization below (N&nbsp;−&nbsp;1)/N means buying idle capacity permanently. Shedding load costs less, but users get refusals when it runs. Most systems need some of each.

## Getting out
<!--meta block=mitigation-->

Decide in advance where a failure is allowed to stop. Give each dependency its own pool with a [bulkhead](../patterns/distributed/resilience/bulkhead.md), so a slow one cannot take every thread. Paths with separate pools can still share one database or cache, so cap how much of it each path can use. Split the fleet into [cells](../patterns/distributed/routing/deployment-stamp.md) or shards that each serve a slice of traffic. A failed unit's load then stays in its own cell, as long as the router does not send that traffic to other cells. A small cell needs more headroom: with 4 instances, stay below 75%. Containment does not prevent the first failure; it limits the size of the outage.

During a cascade, refuse work early, because a refusal costs less than a request that fails late. Shed low-value traffic at the edge with [load shedding](../patterns/distributed/resilience/load-shedding.md) while there is still capacity for the rest. Keep queues short, and drop a request that has waited past its [deadline](../patterns/distributed/resilience/timeout-deadline.md). Size the queue bound from the measured service rate times the latency you can afford, and set each deadline below the caller's timeout. [Fail fast](../principles/fail-fast.md) when a dependency is slow, because callers that wait hold threads and connections. A [circuit breaker](../patterns/distributed/resilience/circuit-breaker.md) in front of the failing component does that automatically once it opens. It also stops callers from sending more load to a component that is trying to recover. Cap retries with a [retry budget](../patterns/distributed/resilience/retry-backoff.md#variations-item-4), a share of recent requests, and stop retrying once it is spent. Retries then add no more than that share to the load. Do not let a health check evict an instance that is overloaded but still answering, and cap how many it can remove at once.

Recovering from a cascading failure is a procedure, not a restart. Turn traffic down and disable retries. Bring capacity back, warm it, then raise traffic in steps. If you skip a step, the backlog can take down each instance as it returns.

Buy headroom before the next failure. Treat (N&nbsp;−&nbsp;1)/N as an upper bound, and set the target lower. After one loss, each survivor must still be below the load at which latency starts to climb. Find that load with a load test. Then rehearse the loss of one unit near peak traffic with [fault injection](../patterns/distributed/resilience/fault-injection.md), and be ready to stop. Write the target down with the team that sizes the fleet. In production, watch for load per instance that rises while total traffic is flat and the count of healthy instances falls. That points to redistribution. Rising latency alone does not, because a traffic peak or a slow shared dependency also raises it on every peer.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Size the fleet to survive one loss** — Your 10 instances each handle 1,000 requests a second. Carry 7,000, so 70%, and one loss leaves 778 each; two leave 875. Retries add load and latency climbs before 1,000, so use that gap to shed traffic or add capacity. The cost: 30% of the capacity sits idle, and you run 10 instances where 8 can carry the load at 87.5%.
- **Refuse excess work at the edge** — After a loss, the survivors can serve less than the traffic offered. Put [load shedding](../patterns/distributed/resilience/load-shedding.md) at the edge so admitted load stays under the reduced capacity. A [rate limiter](../patterns/distributed/resilience/rate-limiter.md) does this only if you lower its limit: a limit set for 10 instances admits too much for 8. Some users get a refusal. The rest get served, instead of every instance overloading in turn.
- **Stop callers from overloading a failing dependency** — Put a [circuit breaker](../patterns/distributed/resilience/circuit-breaker.md) in front of a failing dependency. Once it opens, callers fail fast instead of sending it more retries, so it gets room to recover. Pair it with a [fallback](../patterns/distributed/resilience/fallback.md) so callers return a working answer. The cost: until it closes, callers get the fallback's answer, not the dependency's.
- **Rehearse the loss before it happens** — Use [fault injection](../patterns/distributed/resilience/fault-injection.md) to kill one instance near peak traffic, and watch the survivors' latency and queue depth. If they hold, the headroom is measured, not assumed. If latency climbs, lower the normal load on each instance or add instances. The cost: a controlled failure you must be ready to stop.

### Bad
<!--meta polarity=bad-->

- **Running at 90% and trusting failover** — Ten instances carry 9,000 requests a second against a ceiling of 1,000 each. One crashes and the other 9 sit at the ceiling. Queues grow and a health check evicts one. Now 8 face 1,125 each. Every instance is over its ceiling, so the next loss follows as soon as queues fill. Failover moved the load; it did not remove it.
- **Waiting for the overload to clear** — The trigger is gone, but offered load still exceeds the reduced capacity. Retries and restarts keep adding to it. Without automatic shedding, the outage lasts until somebody cuts the load below that capacity or adds instances that are already warm.
- **Adding cold instances under full load** — [Autoscaling](../patterns/distributed/routing/autoscaling.md) adds instances that start with empty caches. They join under the full backlog and die before warming up, so each new instance becomes one more failure. Ramp traffic onto new capacity instead of handing it the whole queue.
- **Evicting busy instances on a failed health check** — A [health check](../patterns/distributed/resilience/health-endpoint.md) that fails when an instance is slow takes it out of the pool. But it was still serving traffic. Its share moves onto the rest, which are just as busy. Each eviction raises the load on the survivors, so the checks drive the cascade they were meant to contain.

## Use cases
<!--meta block=usecases-->

- **Planning capacity behind a load balancer** — Losing one of N instances raises each survivor's load to N/(N - 1) times what it was. Treat (N - 1)/N as an upper bound: under 90% for 10 instances. Then rehearse the loss, and lower the target if latency climbs. At 90%, one loss puts every survivor at its ceiling.
- **Failures spreading across healthy instances** — Instances drop out faster and faster, and restarted ones die under the load. That points to a cascade rather than separate faults, once you rule out a bad rollout and a broken shared dependency. Cut traffic before you restart anything, because waiting keeps the survivors overloaded.
- **A shared pool or thread set across call paths** — Pressure on one call path can starve every other path that uses the pool. Split capacity with a [bulkhead](../patterns/distributed/resilience/bulkhead.md), so a failure lands on its own slice and the other paths keep their share.
- **A blocking caller in a call chain** — A caller with no time limit holds its threads on a slow dependency. The slowness then passes up the chain. Give every hop a [timeout](../patterns/distributed/resilience/timeout-deadline.md) and set each deadline below its caller's, so the stall stops at the first hop instead of climbing the chain.
- **Restarting a fleet after an outage** — Restarted instances start with empty caches and meet the full backlog. Bring capacity back with retries off and traffic ramped, or the restarts die and the outage starts again. Expect recovery to take longer than a single restart.

## In production
<!--meta block=wild-->

- **[Michael Nygard, Release It!](https://toolshed.com/2007/05/cascading_failu.html)** — 2007; its Cascading Failures antipattern: a failure in one layer breaks the layer that calls it. {#wild-release-it-2007}
- **[Google, Site Reliability Engineering, chapter 22](https://sre.google/sre-book/addressing-cascading-failures/)** — 2016; "Addressing Cascading Failures" covers overload, retries, cold caches and load shedding. {#wild-google-sre-2016}
- **[Gmail web outage](https://gmail.googleblog.com/2009/09/more-on-todays-gmail-issue.html)** — 2009; overloaded request routers refused traffic, which moved to the other routers until nearly all were overloaded. {#wild-gmail-2009}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Synchronous I/O](./synchronous-io.md) — A blocking caller is one way a cascade crosses a hop: parked threads pass the slowness on
- [Retry Storm](./retry-storm.md) — A retry storm adds load to a failing peer until the failure spreads.
- [Connection-Pool Exhaustion](./connection-pool-exhaustion.md) — A shared pool lets pressure on one call path starve every other path, which is how the cascade crosses services.
- [Networking](../capabilities/networking.md) — Health checks take a failing backend out of the pool, but its share moves to the rest, so the pool needs headroom.
- [Regions & Availability](../capabilities/regions.md) — Sizing zones for a lost neighbour stops the chain
- [Thundering Herd](./thundering-herd.md) — Cold restarts meeting the full backlog act as a herd

**Often confused with**

- [Metastable Failure](./metastable-failure.md) — A cascade is defined by spread, and a metastable failure by self-sustaining persistence.

**Mitigated by**

- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Separate compartments keep a failure inside one slice of the system
- [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) — An open breaker stops callers from sending more load to a failing dependency
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — Bounded waits stop the stall propagating up the call chain
- [Fallacies of Distributed Computing](../principles/fallacies-of-distributed-computing.md) — Assuming that the network fails puts a deadline on every call, so one hung peer cannot hold every thread
- [Make Everything Redundant](../principles/redundancy.md) — Size copies so losing one leaves the rest under capacity
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — A limit lowered to the capacity that is left keeps excess load off the survivors
- [Load Shedding](../patterns/distributed/resilience/load-shedding.md) — Refuse work past capacity, so the overload stops at the first hop instead of spreading
- [Design for Self-Healing](../principles/self-healing.md) — Code that stops calling a dependency it knows is down keeps its threads and connections for other work
- [Analyse Failure Modes](../principles/failure-mode-analysis.md) — Walking the dependencies at design time shows where a failure can spread, so you can stop it there
- [Fault Injection](../patterns/distributed/resilience/fault-injection.md) — Injecting one component's failure shows whether its load overloads the peers
- [Fallback](../patterns/distributed/resilience/fallback.md) — A fallback gives callers a working answer so they do not fail with the dependency.
- [Fail Fast](../principles/fail-fast.md) — Callers that fail fast stop holding threads on the failing dependency
- [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) — Cells limit the slice of traffic that a failed unit's load can reach
- [Design for Operations](../principles/design-for-operations.md) — Keep liveness to the process, so the restarts meant to heal cannot spread the outage

**Threatens**

- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — Redistributing a dead node's share overloads the survivors
- [Autoscaling](../patterns/distributed/routing/autoscaling.md) — New cold instances join under full load and die before warming up
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Retries add load to an already saturated dependency
- [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) — Evicting a node for failing a health check shifts its load onto the rest
- [Layered / N-Tier](../patterns/architecture/layered.md) — Climbs a layered stack tier by tier when downward calls lack timeouts

<!-- relationships:end -->
