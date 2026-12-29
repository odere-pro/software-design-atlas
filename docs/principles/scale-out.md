---
title: Design to Scale Out
description: "Grow by adding machines, and never depend on any one of them"
area: principles-systems
owner: Oleksandr Derechei
tags: [scalability, throughput, load-balancing, state-management]
status: stable
aliases: [horizontal scaling, scale out, scaling out, horizontal scalability, scale out vs scale up]
solves: [we are already on the biggest machine we can rent and traffic is still climbing, when the one server reboots the whole product is down, users get logged out every time we deploy, we started a second copy of the service and everything broke, every maintenance window is scheduled downtime because it all runs on one box]
asks: [How do I prepare my application code so that any instance can serve any user's request?, What is the principle that says to add more identical servers instead of buying a bigger one?, Is it better to get many small computers or one very big one when more people visit my site?, "Before we enable autoscaling, how should we externalise sessions and size connection pools against the database limit?"]
---

# Design to Scale Out

A system designed to scale out grows by adding interchangeable instances, not by making one machine larger. It can then grow past the largest machine and keep running when one machine fails. The cost is coordination between instances. Write the code for several instances from the start, and add instances only when a signal calls for them.

## What it says
<!--meta block=description-->

Design to scale out, also called horizontal scaling, means that you add capacity by adding instances. A second copy is not enough: write the code so that any copy can do the work of any other. The idea is a design principle in Microsoft's Azure Application Architecture Guide (2017). It is also the x-axis of the Scale Cube in Abbott and Fisher's The Art of Scalability (2009). Preparing the code takes little work before launch. Afterwards, it takes a migration.

## Explained
<!--meta block=explain-->

Scale-out adds capacity by adding instances. It demands two properties of your code: any instance can serve any request, and losing one mid-request costs the user no more than a retry. A bigger machine is simpler. It is right until you reach the largest one or must survive losing it. Keep per-user state in a store every instance can read. Write updates as atomic operations, because two instances can write the same record at once. Make retried writes idempotent (applying one twice has the effect of once), because a lost request can be sent again. Copying a tier that was not the bottleneck only lets more queries compete for the shared database, so find the constrained tier first. Connection pools multiply by instance count. Take the database limit, subtract what other clients need, and divide by the most instances that can run at once to get each pool. An autoscaler reacts after load arrives, so watch waiting work as well as processor use, and make instances start fast.

**Example.** A shop runs 4 app instances, each holding 20 database connections: 80 against a database that accepts 100. Traffic doubles, so the team doubles to 8 instances, and the database refuses connections because 8 x 20 is 160. The database's connection limit was the constraint, not the app. They cap each instance at 10 connections, 80 in total, and add a read copy for browsing, which can show data slightly behind. Earlier, each cart lived in one instance's memory, so a deploy that replaced instances lost carts. Moving carts to a shared store fixed that. The cost is that every cart read is now a network call instead of a memory read.

## Why it helps
<!--meta block=rationale-->

One machine has a hard limit on capacity, and everything on it fails together. No amount of tuning removes either fact. You can keep buying cores until you reach the largest instance. If the code still depends on one machine, the next step is a rewrite under load, the worst time to attempt one. The shared failure is the stronger argument. While one machine serves everything, its reboot, its crash and its maintenance window are all your downtime. With four instances on separate machines, losing one costs a quarter of your capacity. Customers do not notice if the other three have room for the lost share and failed requests are retried. This also needs user state in a shared store, not on the lost instance.

Four signals say that it is time to run several instances. You are within a factor of two of the biggest machine you can rent, which leaves at most one more doubling. A single reboot now costs more than the extra complexity. Load swings widely across the day, for example ten-fold, so fixed peak capacity is wasteful. Or the work splits cleanly by key and takes too long on one machine. Without any of the four, one larger machine is the simpler answer. Still write the code so that you can add a second instance later.

## Applying it
<!--meta block=applying-->

Most of these rules start to matter when you run a second instance:

- Keep no per-client state in an instance's memory. A cart, a session or a wizard step held there ties the user to that machine. The next deploy replaces the machine, and it can fail at any time. Move the state to a store that every instance can read, and any instance can answer the next request. That is [Stateless Service](../patterns/distributed/routing/stateless-service.md).
- Give application instances no identity and no local data that matters. Let nothing depend on an instance number or a hostname, and write nothing to local disk except a cache. Put data that must survive the loss of a machine in a shared store. Database nodes are the exception: they keep an identity and data, so they need copies.
- Assume more than one writer from the first line of code. A read-modify-write is often correct only because one process runs it. With two processes, updates can be lost and no error appears. Write it as a conditional update or an atomic operation while the change is small, not after the totals are wrong.
- For work that must run only once, put the trigger outside the instances. A scheduled job started by every replica runs as many times as you have replicas. Use a scheduler that survives the loss of a machine. Let it send one message for each run, and let [Competing Consumers](../patterns/messaging/competing-consumers.md) hand it to a free instance. A queue can deliver a message twice, so make the job safe to repeat.
- Put every instance that receives requests behind one address, and let health checks remove the failed ones. A [Load Balancer](../patterns/distributed/routing/load-balancer.md) then sends new requests to the other instances. Requests that reach a failed instance before the check notices must be retried. Avoid a [Sticky Session](../patterns/distributed/routing/sticky-session.md). Pinning a client to one instance restores the machine dependence you removed. If the session state lives there, the failure of that instance ends the session.
- Scale the tier that is constrained, and by the method that tier allows. Stateless tiers scale by copying. A stateful tier scales reads by copying too, through [Replication](../patterns/distributed/coordination/replication.md) to read copies that can lag behind. It scales writes by splitting the data, which is [Sharding](../patterns/distributed/routing/sharding.md), a much less reversible decision.
- Make an instance quick to start before you automate starting them. [Autoscaling](../patterns/distributed/routing/autoscaling.md) helps only when new instances are ready before the spike ends. An instance that needs four minutes of boot, migration and cache warming cannot answer a spike that lasts two. Move slow work out of start-up. Build the machine image in advance, and fill caches on first use if the store behind them can take the extra reads.
- Make a lost request safe to send again. On a planned shutdown, stop taking new requests and allow more time than your longest request needs to finish. A crash gives no such time. Key each write by request id, so a retried write is applied once. An atomic increment alone applies a retry twice.

The shared session store is a small job before launch. Once users are logged in, it is a migration with a cut-over plan.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Move the cart out of instance memory** — A shop keeps each cart in one instance's memory, so a deploy that replaces instances loses carts. Put carts in a shared store every instance reads. Any instance now serves any request, and a deploy loses no carts. The cost is a network call on every cart read instead of a memory read.

- **Size each pool from the fleet maximum** — A database accepts 100 connections, and other clients need 20 of them. The fleet can reach 8 instances, counting the extra ones that a deploy starts. Divide the remaining 80 by 8, and cap each pool at 10. The full fleet then stays under the database limit, with no refused connections at peak traffic.

- **Update shared state as one atomic operation** — Two instances will write the same record at once. Send the change as a single atomic operation, so neither writer overwrites the other's update.

  ```typescript
  // Lost update: two instances read 5, both write 6
  const n = await store.get(key);
  await store.set(key, n + 1);

  // Atomic: the store applies both increments, result 7
  await store.incr(key);
  ```

- **Make retried writes idempotent** — An instance vanishes mid-request in a checkout service. The client sends the order again, with the same request key, to another instance. Record the key in the same atomic write as the order, and skip a key already applied. The retry then creates no second order.

### Bad
<!--meta polarity=bad-->

- **Copy the tier that was not the bottleneck** — A shop's database is saturated, and the team doubles its app instances from 4 to 8. Users send no more requests, but the app can now run twice as many queries at once. The database can get slower while the change looks like progress. Find the constrained tier before adding instances.
- **Pin each client to one backend** — An app keeps per-user state in instance memory. Sticky sessions send each client back to the same instance. When that instance fails, the user's session is lost. New instances take little of the old load either, because existing clients stay pinned.
- **Autoscale on processor use alone** — Processor use stops at 100%. A full fleet then looks the same with ten waiting requests or ten thousand. The autoscaler can then add too few instances, and the backlog lasts longer. Scale on waiting work per instance too, and make instances start fast.

## Use cases
<!--meta block=usecases-->

- **You are reaching the largest machine you can buy** — Once no bigger machine exists, more machine capacity can come only from more machines. Make instances interchangeable before that day, because the change costs a migration once traffic is live.
- **You must survive losing a machine** — A single big node takes the service down when it fails. With interchangeable instances on separate machines, losing one costs a share of capacity. The rest absorb its traffic if they have headroom, and its failed requests can be retried.
- **You deploy by replacing instances** — A rolling deploy removes instances while traffic flows. Keep per-user state in a shared store, so replaced instances take no carts or sessions with them.
- **Workers drain a queue** — Background jobs pulled from a shared queue scale by adding consumers. Throughput grows with the consumer count until another limit is reached, such as the database they write to or the queue's partition count.
- **Load swings through the day** — Let an autoscaler change the instance count, and pay for peak capacity only during the peak. If load grows faster than instances start, keep spare instances running or run a fixed fleet sized for the peak.
- **You are building a service before launch** — Stateless request handling, atomic updates and idempotent writes take little extra work to design in now. Retrofitting them after launch means migrating live state and rewriting write paths.

## Taken too far
<!--meta block=overreach-->

Adding instances to a tier that was not the constraint adds no throughput and hides the real constraint. In a load test, send more requests than the tier can serve. Stop adding instances when one more does not raise throughput. The limit has then moved to something that every instance shares, often the database. Spare instances for failures are a separate decision.

Many small nodes also have costs that one big node does not. State that was read from memory is now behind a network call, with its own timeout and its own failures. Every instance carries its own runtime, its own connection pool and its own cold cache. The hit rate of each local cache falls, because each instance sees a smaller share of the requests. Every instance is also one more thing to patch and observe.

Autoscaling on a late signal can be worse than fixed peak capacity, because it adds instances only after the overload starts. Add up the whole delay between load arriving and capacity meeting it: metric interval, evaluation, boot and warm-up. Keep headroom for the load growth that you expect in that time, or run a fixed fleet sized for the peak. Instances that share a zone, a configuration or a release can fail together, so spread them and roll changes out gradually.

## Sources and cases
<!--meta block=wild-->

- **[Chaos Monkey](https://www.infoq.com/news/2012/07/chaos-monkey/)** — Netflix, open-sourced 2012; terminates instances at random, so a service that cannot lose one shows it early. {#wild-chaos-monkey}
- **[McSherry, Isard and Murray on scaling cost](https://www.usenix.org/conference/hotos15/workshop-program/presentation/mcsherry)** — 2015; many published data platforms needed hundreds of cores to beat one thread, or never did. {#wild-cost-paper}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Distributed Cache](../patterns/caching/distributed-cache.md) — Per-user state moves to a store every instance reads
- [Replication](../patterns/distributed/coordination/replication.md) — Read copies add read capacity to a stateful tier; they add no write capacity
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — Added instances stay idle until something spreads work across them
- [Autoscaling](../patterns/distributed/routing/autoscaling.md) — Match instance count to measured load instead of to a guess
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — Add consumers to a queue, and throughput grows until a shared store or the partition count limits it
- [Sharding](../patterns/distributed/routing/sharding.md) — When the application tier can grow, the database is often the next limit, and sharding splits its writes
- [Minimize Coordination](./minimize-coordination.md) — Coordination is the ceiling that horizontal scale runs into
- [Partition Around Limits](./partition-around-limits.md) — Scale out until you meet a limit, then partition around that limit
- [Build for the Needs of the Business](./build-for-business.md) — The growth the business plans for is what justifies horizontal scale
- [Make Everything Redundant](./redundancy.md) — More instances only count as spares if any one can vanish unnoticed

**Alternative to**

- [Sticky Session](../patterns/distributed/routing/sticky-session.md) — Pinning a client to one backend restores the machine dependence scale-out removes

**Enables**

- [Compute](../capabilities/compute.md) — Rented compute with autoscaling is where scale-out is put to work.

**Requires**

- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — Any instance can answer any request only when no instance keeps the user's state to itself

<!-- relationships:end -->
