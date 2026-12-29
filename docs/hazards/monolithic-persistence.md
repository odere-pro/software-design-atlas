---
title: Monolithic Persistence
description: "Every kind of data in one store, whatever its access shape"
area: hazards
owner: Oleksandr Derechei
tags: [performance, isolation, data-access]
status: stable
aliases: [one database for everything, single-store persistence, one-size-fits-all database, single database for everything]
solves: [writing logs to the same database slows down checkout, we keep uploaded files as rows in the main database, a jobs table gets polled by every worker all day long, "every app and batch job reads and writes one shared database, and unrelated workloads exhaust its connections together", business records and telemetry share one backup and one retention policy]
asks: ["How do I decide which data to move out of our only Postgres instance: logs, queue rows, blobs or orders?", "What is the antipattern of putting logs, files, sessions and payments all into the same Postgres instance?", Is it bad to keep all my different kinds of information in the same place?, Append-heavy telemetry and blobs evict index pages and eat IOPS our OLTP transactions need; should we split them out?]
---

# Monolithic Persistence

One store holds all the data of the system, whatever its shape: business records, logs, queued work, large files, cached values, telemetry. Unrelated workloads then compete for the same capacity, and the engine suits only some of them.

## What it is
<!--meta block=description-->

Monolithic persistence is one data store for everything the system keeps, chosen once and not revisited as the kinds of data multiplied. You recognise it in the mix of load, not in one slow query. The busiest tables hold log rows, events and job state, and the transactions that users need wait behind them. The defining trait is unlike workloads competing for one engine's connections, memory and disk. One kind of data that outgrows its store is a different problem.

## Explained
<!--meta block=explain-->

Log lines, job rows, files and payment records share one engine's connections, memory and disk. Each kind of data was added alone, and each addition was small. A high-volume stream of appended rows then takes capacity from the transactions users wait for. The engine also holds data it was not built for: large files, for example, can push index pages out of memory. The cure is to move a workload to a store built for it, but only when its share of the load justifies one more store. Try isolation inside the one store first, because it keeps the shared transaction.

- **Lost transactions.** An order and its job in separate stores share no transaction. An outbox row, saved with the order, delivers the job later.
- **More systems.** Every store you add needs backups, monitoring and on-call, so justify each split with its share of the load.

**Example.** A database volume allows 10,000 I/O operations a second. Application logging takes 6,000, the job workers take 2,500, and checkout needs 3,000 at peak: 11,500 in all. If the volume shares I/O in proportion to demand, checkout gets 3,000 / 11,500 x 10,000, about 2,600, so it queues. Real engines share differently, so measure. Move the logs to a log store, and the rest asks for 5,500, which leaves 45% spare. The jobs can stay until they grow. Moving them to a queue leaves about 3,000, plus any outbox rows.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does checkout queue when no checkout query is slow? Unlike workloads share one engine, and together they ask for more than it has. The workload with the largest share leaves first."
flowchart LR
    L["Application logging, 6,000 I/O/s"] -->|"appends rows"| DB[("One engine: connections, memory, 10,000 I/O/s")]
    J["Job workers, 2,500 I/O/s"] -->|"poll, claim and update job rows"| DB
    C["Checkout, 3,000 I/O/s"] -->|"runs transactions"| DB
    DB -->|"11,500 asked of 10,000"| Q["Checkout gets about 2,600 and queues"]
    L -.->|"move first"| LS[("Log store")]
    J -.->|"move next, if jobs grow"| MQ[("Job queue")]
```

- **One store is what the team can already run.** A second engine means new backups, monitoring, failure modes and expertise. Adding a table to the existing store is the cheaper decision on the day it is made.
- **The data kinds arrived one at a time.** No review compared the sum of all the additions with the capacity of the store.
- **A relational store can hold almost anything.** A column takes a document, a file or a serialized payload. Teams take "it can store this" to mean "it suits this", and the difference shows mostly at volume.
- **One transaction is convenient.** It can cover the business write and its audit record, which is a real guarantee. Data that does not need the guarantee, such as log lines, then stays in the same store too.
- **The access patterns were never written down.** Logs are sequential writes at high volume, and business records are small random reads. Large files are read rarely, and cached values live for minutes. Each needs something different from a store. Without that list, the case for a split is hard to make.

## What it costs
<!--meta block=cost-->

- **Unrelated workloads slow each other.** The rate of a background writer can set the latency of a user's read. Performance then depends on activity that the affected code has no link with. This is [Noisy Neighbour](./noisy-neighbour.md) inside one store.
- **Capacity runs out for every workload at once.** Connections, memory and I/O are pooled. The load that uses them up slows or fails every operation that shares the pool, not only its own.
- **Unsuited data costs more than it needs to.** Large files held as rows use buffer memory that index lookups need, and they make every full backup larger. Cached values are written durably, although losing them does no harm.
- **Retention and durability often get one setting for all.** Business records kept for years and telemetry kept for two weeks share a backup schedule, a replication policy and a restore time. Either the telemetry is protected more than it needs, or the records less.
- **Scaling is mostly all-or-nothing.** The main lever is a bigger machine for everything. When that runs out, the team splits the whole store, when moving one high-volume workload was perhaps enough.
- **Maintenance and recovery are shared.** An index build or a migration on a heavy table takes I/O from every workload. An engine upgrade affects them all at once. A full restore takes as long as all the data needs, not only the business records.

## Getting out
<!--meta block=mitigation-->

Start with numbers, because every split has a price. For each workload, measure its share of the I/O and of the connections. Write down its access shape: sequential or random, read or write, small or large. MySQL, for example, lists reads and writes for each table in the view `sys.schema_table_statistics`. Count the open connections of each client too. If you do not have these numbers yet, a bigger machine buys time while you collect them.

Before you add a store, try isolation inside the one you have. Give each workload its own connection pool, a **[Bulkhead](../patterns/distributed/resilience/bulkhead.md)** that caps how many connections it can hold. Send reports to a read replica. Split the log table by date and drop whole old partitions, because deleting row by row adds I/O. This frees space, but new log rows arrive as fast as before. The pools still share one disk, so then add up the I/O that all workloads ask for at peak. Decide how much capacity to keep spare for growth and short peaks, for example 30%. If the sum leaves that much, stop here. If it leaves less, move a workload out. Above the full capacity, a cap only chooses who waits.

Look at the workloads that need no transaction with the business records, and first move the one with the largest share of the load. Often that is logs and telemetry: they are append-only, and no user request waits to read them. Send them to a log store, such as the ones compared in [Observability Platform](../capabilities/observability-platform.md). Write each line to a local file and let an agent forward it, so that a slow log store does not slow a request. Audit records are not logs. One that must commit with the order can move only with an outbox.

Queued work is often next. Workers poll the jobs table, claim rows and update their state, and all of that loads the transactional store. A message queue, with workers as **[Competing Consumers](../patterns/messaging/competing-consumers.md)** on it, takes that load away. Most queues can deliver a job twice, so a second run must do no harm. A job created with an order also loses the shared commit: the order can commit and the job never be sent. Such a job needs an outbox. While the jobs table is a small share of the load, keep it.

Other data also moves only when its share of the load justifies it. Large files go to **[Object Storage](../patterns/distributed/routing/object-storage.md)**: upload the file first, then save its key in the record. Delete a file that no record names only when it is older than any upload and save can take, for example one day. Cached values go to an in-memory cache that is allowed to lose them. A read-heavy view can live in a store shaped for reading, through **[Command Query Responsibility Segregation (CQRS)](../patterns/architecture/cqrs.md)**. That view is late by the time a change takes to reach it, so its readers must accept old data.

Split business data last, along ownership and not by size. A **[Bounded Context](../patterns/ddd/bounded-context.md)** that owns its store can be scaled and operated on its own. A split that ignores ownership leaves two stores that are often read together, which can be worse than one. Writes that cross the two stores lose their shared transaction. An **[Outbox](../patterns/distributed/coordination/outbox.md)** makes the second write reliable: a row saved in the same transaction as the business write, which a relay delivers later. The relay can deliver a row twice, so the second store must accept a repeat. Two separate writes without it lead to [Dual-Write Inconsistency](./dual-write-inconsistency.md).

Every store you add is one more thing to back up, monitor, patch and be on call for. Decide the number on purpose. Add a store only when a measured share of the load justifies it, not because a team prefers the product.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Move the heaviest workload out first** — A database volume allows 10,000 I/O operations a second, and its workloads ask for 11,500. A cap only chooses who waits. Logging takes 6,000, and no user request reads the log lines, so send them to a log store. The rest asks for 5,500, so checkout stops queuing. The cost: one more store. Audit rows that must commit with the order stay, or move with an outbox.
- **Replace the polled job table with a queue** — The logs are out, but the job workers have grown to 7,500 I/O operations a second. With checkout's 3,000, that is 10,500 against a limit of 10,000. Move the jobs to a queue, and about 3,000 remain, plus outbox rows. A job created with an order needs such a row, or it can be lost. A job can arrive twice, so a second run must do no harm.
- **Give read-heavy views their own store** — One view is read far more often than written. Its reads are now the largest share of the load. Let it live in a store shaped for reading, as [CQRS](../patterns/architecture/cqrs.md) does. The transactional tables keep their I/O. The cost: the view shows changes late, and its readers must accept that.
- **Split business data last, by ownership** — The logs and jobs are out. The business data alone now asks for more than one store can give. Split it by [bounded context](../patterns/ddd/bounded-context.md). Each context then operates and scales its own store. Writes that cross two contexts need an outbox, and every added store needs its own backups and on-call.

### Bad
<!--meta polarity=bad-->

- **Every workload on one volume** — Logging takes 6,000 I/O operations a second, the job workers 2,500 and checkout 3,000 at peak. That is 11,500 against a limit of 10,000. If the volume shares I/O in proportion to demand, checkout gets about 2,600 and queues. Logs and jobs hold 8,500, so tuning must halve checkout's I/O before everything fits. The cause is the mix of load.
- **Splitting the largest tables first** — A large table that few requests touch costs disk and backup time, but little I/O. Move it, and the logs and the job workers still compete with checkout, so users wait as before. Choose by share of the load, not by size.
- **Two stores written without a shared transaction** — The order goes to one store and its audit record to another, each written separately. If one write succeeds and the other fails, the stores disagree and nothing reconciles them. This is [dual-write inconsistency](dual-write-inconsistency.md). Save an outbox row with the order so that a relay can retry the second write.
- **Services that share one database** — You split the code into [microservices](../patterns/architecture/microservices.md), but every service keeps its tables in one database. Unlike workloads still share one engine. One busy service can slow the others, the [noisy neighbour](noisy-neighbour.md) case. The services deploy apart but slow down together.

## Use cases
<!--meta block=usecases-->

- **Checkout slows but no query is slow** — Look at which tables take the most I/O. If log rows, events or job state top the list, unlike workloads are probably competing for one engine. Rule out lock waits first, because they also slow a query that is fast alone.
- **Workers poll a table for jobs** — Polling, claiming and updating job rows load the database that users wait for. If that is a large share of the load, move the jobs to a queue.
- **Logs and telemetry land in the transactional database** — No user request reads these rows, but writing them takes I/O from transactions. They are often the first workload to move out.
- **Large files stored inside records** — Files in rows fill the disk and memory that transactions use. Move them to [object storage](../patterns/distributed/routing/object-storage.md) and keep only the key in the record.
- **Planning to break up a monolith** — Read each workload's share of I/O and connections, and its access shape. Try isolation inside the store first. Then move logs, jobs and files if their share justifies it. Split business data last, and only if it still needs it, by the [business area](../patterns/distributed/routing/functional-partitioning.md) that owns it.

## In production
<!--meta block=wild-->

- **[Azure Architecture Center, Monolithic Persistence antipattern](https://learn.microsoft.com/en-us/azure/architecture/antipatterns/monolithic-persistence)** — current guide; its sample moves logs out, and database use peaks near 75%, not 100% {#wild-azure-monolithic-persistence-2017}
- **[Martin Fowler, PolyglotPersistence](https://martinfowler.com/bliki/PolyglotPersistence.html)** — 2011; argued for picking a store by how each kind of data is used, at a cost in complexity {#wild-fowler-polyglot-persistence-2011}
- **[GitHub, partitioning the mysql1 cluster](https://github.blog/engineering/infrastructure/partitioning-githubs-relational-databases-scale/)** — 2021; moved its busiest tables off one main MySQL cluster, and average load per host halved {#wild-github-mysql1-2021}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Noisy Neighbour](./noisy-neighbour.md) — The single-store case: unlike workloads in one engine can slow each other.
- [Dual-Write Inconsistency](./dual-write-inconsistency.md) — Splitting stores breaks the shared transaction, and unsynchronised writes then diverge.

**Mitigated by**

- [Bounded Context](../patterns/ddd/bounded-context.md) — Split business data along ownership, so each context can operate and scale its own store
- [Object Storage](../patterns/distributed/routing/object-storage.md) — Large binary content leaves the record, which keeps only the key that points at it
- [CQRS](../patterns/architecture/cqrs.md) — Gives a read-heavy view its own store, so its reads leave the transactional one
- [Functional Partitioning](../patterns/distributed/routing/functional-partitioning.md) — Gives each business area its own store, so the areas no longer share one engine
- [Outbox](../patterns/distributed/coordination/outbox.md) — Saves a row in the order's transaction, so a relay can retry the write to the second store
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — Workers take jobs from a real queue instead of polling a table in the transactional store
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Separate connection pools cap how many connections one workload can hold, before any store is split

**Threatens**

- [Microservices](../patterns/architecture/microservices.md) — Services that share one database keep unlike workloads on one engine

<!-- relationships:end -->
