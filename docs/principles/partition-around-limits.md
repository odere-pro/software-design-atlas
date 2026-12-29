---
title: Partition Around Limits
description: "Name the ceiling you will hit first, then split before you reach it"
area: principles-systems
owner: Oleksandr Derechei
tags: [partitioning, isolation, resource-management]
status: stable
aliases: [split before the limit, capacity partitioning, partition by ceiling, scale limits]
solves: [one table got so big that every query against it times out, we hit a limit we did not know the platform had and everything stopped, one customer sends so much traffic that everyone else slows down, we split the data and one of the pieces still takes almost all the load, my queue backs up under load and adding more consumers does not drain it any faster]
asks: ["How do I work out which resource will run out first as we grow, and divide the system in time?", "Which design guideline says to divide data, connections or compute so that no single part reaches its maximum capacity?", Our app keeps growing. How do I know what will fill up first and when to break it into pieces?, "We are near max connections and account quotas; does sharding by tenant raise the cap, or is a pooler enough?"]
---

# Partition Around Limits

Everything you build on has a ceiling: rows per table, connections per pool, requests per account, messages per queue, cores per account. Find the one you will reach first. Then divide the work so that no single unit comes close to it, and so that a unit which does reach it fails alone.

## What it says
<!--meta block=description-->

Divide a system so that no single part reaches a limit that stops its growth. The principle comes from Microsoft's Azure Application Architecture Guide (2017), which applies it to database, network and compute limits. It does not mean that every large table needs a split. Name the ceiling you will reach first, with its number and your current use. Only then choose where the line goes. A split aimed at the wrong ceiling adds complexity and removes no limit.

## Explained
<!--meta block=explain-->

A partition has a ceiling of its own only when it has its own copy of the resource that runs out. Ten tables in one database still share that database's connections. When each partition has its own copy, you grow by adding partitions. Ceilings exist at each layer: rows per table, connections per pool, requests per second per account and messages per queue. The one that binds is the one you reach first, and it can be one that you did not plan for. First try to cut the use of that ceiling, or to raise it, for example with a bigger machine. Partition when measuring shows that neither is enough. The key and the level of the split then decide whether it works.

- **Early splitting.** You pay for joins and tooling too soon. Start when the time until you reach the ceiling nears the time a split takes.
- **Costly to move.** A new key means moving the rows, so choose a key whose meaning survives product changes.
- **More to run.** Each partition on its own server needs backup, monitoring and patching, so each one adds running cost.

**Example.** A chat service stores 400 million messages in one table. Storage is at 20%, but the app uses 450 of the database's 500 connections. Splitting the table solves nothing; a connection pooler does. Later, writes reach 80% of what the largest server handles, so the team splits the data across servers. One customer sends 60% of traffic, so with a customer-id key one partition does most of the work (a hot partition). They key by a hash of the conversation id. Listing one customer's messages queries every partition, so they keep a per-customer index. It updates after each write, so it can lag briefly. They split the big customer's index over several partitions: it takes 60% of index writes.

## Why it helps
<!--meta block=rationale-->

An unpartitioned unit has one set of ceilings. You can raise them with a bigger machine, a new setting or a higher quota, until the hardware or the provider allows no more. When each partition has its own copy of the scarce resource, you add a partition instead. The second gain is containment: when one partition exhausts its limit, the others keep working. That fails when requests waiting for the full partition use up something they all share, such as a connection pool. The key decides who sees the errors. A customer key limits them to some customers; a hashed key limits them to a share of the data, which can belong to any customer. A [Bulkhead](../patterns/distributed/resilience/bulkhead.md) rests on the same argument.

Partitioning also makes capacity easier to plan. You can load-test one partition to its own ceiling. If load spreads evenly and the partitions share nothing, multiply that figure by their number. Then plan the next split against your growth rate, and alert at a percentage of a number you know. If nobody has measured that ceiling, customers can find it for you, during an incident.

## Applying it
<!--meta block=applying-->

Name the ceiling first, and only then choose where the line goes:

- Write down the limit you are partitioning around, with its number and your current use. Ten nodes do nothing for a per-account request quota, because all ten still count against it. If nobody can state the ceiling, nobody can tell whether the split will help. Then try the cheaper step: cut the use of that ceiling, or raise it.
- Pick the key by how traffic distributes, not by what is convenient to read. A key that concentrates load gives you a [Hot Partition](../hazards/hot-partition.md), which does most of the work while the others idle. Hash an identifier with many values, none of which carries a large share of the traffic. Do not partition write-heavy data by time range alone, because every current write lands on the newest range. Avoid surname ranges too, since common names fill some ranges far more than others. Time ranges fit when you drop data by age and a second key spreads the writes. No choice of key spreads one [Hot Key](../hazards/hot-key.md), so cache it for reads or split it for writes. Hashing gives up range scans and ordering across keys. For those, keep a read model: a second copy of the data, arranged for such reads. Chart the load of each partition against the mean to catch skew.
- Partition at the lowest level that solves the problem. The levels run from a table, through a database, a service and a cluster, up to a whole account. Each step up adds more to operate and is harder to reverse. Splitting one table is cheaper to reverse than splitting an account, though it still needs a backfill. A second account needs its own copy of what the workload runs on, including the parts that were fine.
- Remember that queues, caches, pools and accounts partition too. When one tenant's slow requests hold every worker in a shared pool, that is a [Noisy Neighbour](../hazards/noisy-neighbour.md) problem. Give tenants separate pools, or cap how many requests each tenant can have running at once. A [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) caps requests per second, so slow requests can still hold the workers.
- Carry the partition key with the work. A request that does not name its partition needs a lookup first, or must go to all of them. If it goes to all, it takes as long as the slowest one. Put the key in the path, the message header or the token. Give the queries that cannot carry it a read model of their own.
- Choose a scheme that survives resizing, and rehearse the resize. With a modulus of the partition count, most keys move when you add one partition. Use [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) or an explicit range map instead, because a system that keeps growing needs another split. Or fix a high number of logical partitions up front and move whole partitions between servers. Rehearse on a production-sized copy, time it, and compare row counts per partition before you switch traffic.
- Let the domain draw the line where it already has one. A [Bounded Context](../patterns/ddd/bounded-context.md) that owns its data can take its schema and its load to its own store. That boundary follows business meaning, so related data stays together. When one context alone nears its ceiling, or the domain offers no boundary, use [Sharding](../patterns/distributed/routing/sharding.md) on a key that spreads load.
- **Set the split trigger from the time left.** Read the ceiling from the engine or provider docs and confirm it by load-testing one unit. Start when time to the ceiling falls below the time a rehearsed split takes, plus a margin your team sets.

When you can neither cut the use nor raise the ceiling enough, two questions decide the design. Which ceiling binds first, and which key or boundary keeps each part below it? Do not split until you can answer both.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Measure each ceiling before you split** — The chat service's storage is at 20%. The app uses 450 of the 500 connections the database allows. Connections bind, so you add a connection pooler to cut the connections the app holds. The table stays whole, and you skip a split that solves nothing.
- **Key by a value that spreads** — The chat service splits its data. One customer sends 60% of traffic, so a customer-id key makes a [hot partition](../hazards/hot-partition.md). Key by a hash of the conversation id, and load spreads if no conversation dominates. Listing one customer's messages reaches every partition, so you keep a per-customer index. It updates after each write, so it can lag briefly. Split the big customer's index over several partitions: it takes 60% of index writes.
- **Place keys with consistent hashing** — The chat service places hashed conversation ids with [consistent hashing](../patterns/distributed/routing/consistent-hashing.md). Adding a partition then moves only about the new partition's share of the keys. A plain modulo over the partition count moves most of them. Rehearse the move on a production-sized copy, because a move you have never run can fail on the day you need it.
- **Give each tenant its own ceiling** — One pool serves every tenant, and one tenant's slow requests can hold all of it. Give the heavy tenant a pool of its own, or cap how many requests each tenant can have running at once. This answers the [noisy neighbour](../hazards/noisy-neighbour.md).

### Bad
<!--meta polarity=bad-->

- **Splitting the table because it feels big** — The team splits the 400-million-row table inside the same database. Storage was at 20%, so nobody was near that ceiling. The app still opens 450 of the 500 connections, so the connection ceiling still binds. The system now carries cross-partition joins and more tooling.
- **Keying by customer when one customer dominates** — Partitioning by customer id looks natural, because most queries filter by customer. One customer sends 60% of traffic, so one partition takes at least 60% of the load. It reaches its ceiling first, while the others share the rest. The key decides where load lands, and this one concentrates it.
- **Splitting long before the limit** — You partition on day one against a ceiling that growth may never reach. You pay for joins across partitions, extra tooling, and backup, monitoring and patching on every server. The headroom you get is headroom you do not need.

## Use cases
<!--meta block=usecases-->

- **A store nearing its row or storage ceiling** — First check whether you can archive old rows or move to a bigger machine. If neither is enough, split the data with [sharding](../patterns/distributed/routing/sharding.md) on a key that spreads load.
- **A database near its connection limit** — Your app opens most of the connections the database allows, while storage has room. First cut the connections the app holds, for example with a connection pooler that shares a few server connections among many clients. Split across servers only when measuring shows that the pooled app still nears the limit.
- **Calls near a per-account request ceiling** — More nodes do not help, because every node counts against the same quota. Keep your calls below it with a [rate limiter](../patterns/distributed/resilience/rate-limiter.md). To go past it, ask for a higher quota, or split the work across accounts where the provider allows that.
- **A shared pool where one tenant can take everything** — One heavy tenant can exhaust the pool and [starve](../hazards/starvation.md) the others. Give that tenant a pool of its own, or cap how many requests each tenant can have running at once.
- **A monolith whose parts reach different ceilings** — Split along the boundaries a [bounded context](../patterns/ddd/bounded-context.md) has already drawn. Give each part its own data store. Each part then has its own ceilings, and data the domain keeps together stays together.

## Taken too far
<!--meta block=overreach-->

Partitioning before you are near any ceiling costs you now, for a benefit that may never come. From day one you write joins that span servers, transactions that need coordination between them, and tooling that must know which server holds what. The limit can be two years or two orders of magnitude away. One machine can hold more than you estimate, so load-test it before you split.

The line is expensive to move once you draw it. An early split fixes the key before you have traffic to observe, and a new key means moving the rows. Requests that cross partitions cost more too. A query that goes to every partition takes as long as the slowest one. A write that must change two partitions together needs a distributed transaction. A unique constraint on a column outside the key can no longer be checked inside one partition. A secondary index covers one partition only, or needs partitions of its own. Before you split, agree the largest share of requests that can wait for more than one partition, and then track it. If the share goes above that limit, the line is in the wrong place, or those queries need a read model.

The work to operate the system then grows with the count. Each partition on its own server is one more thing to back up, restore, patch, monitor, fail over and rebalance. A shell script written for four of them can fail at four hundred. Keep the number of servers as low as the binding ceiling permits; many logical partitions can share one server. The ceiling itself can also move. A provider can raise a quota on request or lower it, and a version upgrade can change what a storage engine handles. Measure again before the next split.

## Sources and cases
<!--meta block=wild-->

- **[AWS Service Quotas](https://docs.aws.amazon.com/servicequotas/latest/userguide/configure-cloudwatch.html)** — 2019; lists the quotas of an account, and lets you set a CloudWatch alarm on some of them. {#wild-aws-service-quotas}
- **[McSherry, Isard and Murray on scaling cost](https://www.usenix.org/conference/hotos15/workshop-program/presentation/mcsherry)** — HotOS 2015; splitting has a cost: many data-parallel systems need hundreds of cores to beat one. {#wild-cost-paper}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Multi-Tenancy](../patterns/distributed/routing/multi-tenancy.md) — Per-tenant partitions give each tenant its own ceiling
- [Design to Scale Out](./scale-out.md) — When more instances still share one ceiling, partition the resource that they share
- [Sharding](../patterns/distributed/routing/sharding.md) — Split the data when one store's ceiling is the one you hit first
- [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) — Adding a partition should not reshuffle everything already placed
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — A partition that shares no pool with the others also limits how far a failure spreads
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — Your own limit, set below an external quota, keeps your calls from reaching that quota
- [Bounded Context](../patterns/ddd/bounded-context.md) — A bounded context that owns its data already gives a boundary along which you can split
- [Scalability](../themes/scalability.md) — The theme covers the ways to add capacity once you know which ceiling you reach first

**Prevents**

- [Hot Partition](../hazards/hot-partition.md) — The key decides where load lands, so pick one that spreads the traffic and not only the rows
- [Noisy Neighbour](../hazards/noisy-neighbour.md) — Give each tenant its own ceiling instead of one shared pool
- [Hot Key](../hazards/hot-key.md) — Partitioning alone only moves a hot key; cache that key for reads or split it for writes
- [Starvation](../hazards/starvation.md) — A pool or a cap for each tenant stops one tenant from taking the whole shared pool

<!-- relationships:end -->
