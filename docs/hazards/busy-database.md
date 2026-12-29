---
title: Busy Database
description: The database spends its shared capacity running application logic
area: hazards
owner: Oleksandr Derechei
tags: [performance, data-access, separation-of-concerns]
status: stable
aliases: [database CPU saturated, business logic in stored procedures, fat database, database doing the application's work]
solves: [the database is at full CPU and returning hardly any data, our stored procedures format the output and apply the business rules, throughput is capped by one database while the app servers are idle, we cannot add capacity because the bottleneck is the one shared database, the only place the business rules live is inside the data store]
asks: [How do I move string formatting and calculations out of SQL so the data store has CPU to spare?, What is the antipattern called when too much computing happens inside SQL procedures and triggers?, "Should my database do the sums and tidy up the text, or should my program do it?", Triggers and stored functions burn most of our primary's cores on few rows; which logic belongs in the app tier?]
---

# Busy Database

So much processing is pushed into the data store that it spends its capacity running application logic rather than storing and retrieving data. Most requests share this tier, and it is usually the hardest one to add capacity to.

## What it is
<!--meta block=description-->

A busy database is a data store doing the application's work: formatting values, joining strings, converting result sets, evaluating business rules in procedures and triggers. The store's processor is near its limit while it returns little data and the application servers have capacity to spare. A missing index can show the same signs. The defining trait is where the processor time goes: here to computing on a few rows, in a slow query to reading many.

## Explained
<!--meta block=explain-->

Each step of this work runs correctly and close to its data, so nobody notices that it uses up shared capacity. But every request that needs data shares the one store. The load grows with each display format and each rule that somebody adds, and no single change looks expensive. Work that only reshapes data can move to the application. Work that shrinks the result stays in the store, because moving it out sends every row across the network. The price is that the moved work needs spare application capacity and new tests. If work must stay near the data and is still costly, compute it on a schedule and store the result.

- **Opposite failure** A total computed in the application needs every row sent across the network, so the volume of data becomes the new problem.
- **Staleness** A precomputed result can be as old as one refresh interval plus the refresh run. You must run and watch the refresh job.

**Example.** A 16-core database serves 500 order-list requests a second. Each spends 30 ms of its processor time: 24 ms building display strings and 6 ms finding rows. That is 500 x 30 ms = 15 cores busy, 94%, so throughput stops near 530 requests a second. Four 4-core application servers are almost idle. Move the formatting there, and the database needs 500 x 6 ms = 3 cores, 19%. If formatting costs the same in the application, it takes on 12 cores of work, 75% of its 16. The same rows are returned, as raw values instead of strings, so the network load stays about the same. The price is a code change and new application tests.

## How it happens
<!--meta block=causes-->

```mermaid caption="Where does the store's processor time go? In the order-list case, finding rows takes 6 ms of each request and formatting takes 24. The shared store is almost full while the application tier is almost idle."
flowchart LR
    R["500 order-list<br/>requests a second"] -->|"reach"| A["Application tier<br/>4 × 4 cores, almost idle"]
    A -->|"sends one query each"| S[("Shared store, 16 cores<br/>15 busy, 94%")]
    S -->|"6 ms a request"| K["Find rows<br/>filter, join, limit<br/>stays: shrinks the result"]
    S -->|"24 ms a request"| M["Format<br/>dates, currency, names<br/>moves: only reshapes"]
    M -. "move out" .-> A
```

- **The store is treated as a service rather than a repository.** It can run code, so teams ask it to. Nothing about writing the procedure shows that it uses shared capacity.
- **Queries are written to return display-ready output.** They format dates and currency and build names. They also shape the result into the format the client expects, so the calling code can pass it on unchanged.
- **Over-correcting for over-fetching.** A team fixing [Extraneous Fetching](./extraneous-fetching.md) learns to move work toward the data. It then goes too far. After the work that shrinks the result, it also moves work that only changes its form.
- **Procedures are chosen as the place for business rules.** They offer one place to deploy, one language and no application release to coordinate. That looks simpler to maintain. It also puts the rules on the shared tier, which often has the least spare capacity.
- **Nobody sees the price of work on the shared tier.** A costly procedure passes its tests, because one call on a quiet store is fast. The processor time it takes from other requests shows only under load.
- **Analytical reads run on the operational store.** Reports and ad hoc queries read many rows, so they are a second load, not the computing described above. They use up the same processor, so less is left for user requests.

## What it costs
<!--meta block=cost-->

- **The bottleneck is where it is hardest to relieve.** You add application capacity by adding instances. A store moves to a bigger machine until there is no bigger one. After that, procedures and triggers on the write path stay limited by the one primary until somebody splits the data over several stores. That split is a project, not a setting.
- **Every query waits behind it.** The store is shared, so near saturation the processor time spent on formatting one report is not available to unrelated queries. Response times rise for every operation that uses the store, not only for the report.
- **Throughput stops growing while capacity is unused.** Requests per second stay flat while the application tier is almost idle. You pay for servers that the system cannot use.
- **Metered stores bill for the computation.** Some managed stores sell capacity as one unit that combines processor, memory and I/O. Logic that runs in the store uses up units bought for data access.
- **The logic is harder to test and to change.** Rules in procedures often sit outside the application's tests, its code review and its release process. A mistake is then more likely to reach production, so the team avoids changing them.

## Getting out
<!--meta block=mitigation-->

First confirm that the store is computing. For each statement, compare three numbers: processor time, rows or pages read, and rows returned. SQL Server lists all three for cached query plans in the view `sys.dm_exec_query_stats`. High processor time with few reads and few rows returned points to computing. Many reads for few rows returned point to a missing index or a large total, so read the query plan before you move anything. Then run the statement on a test copy with and without the suspect work. The difference in processor time is what a move frees. Start with the statement that frees the most: the difference times its calls.

Then divide the work by what it does to the result. Filters, totals and row limits shrink the result, so they stay in the store with the joins and sorts they need. Formatting, string building and conversion to XML or JSON only reshape it, so they move out. A business rule moves out when one query can return the few rows that it needs. Put the rules in a **[Service Layer](../patterns/enterprise/service-layer.md)**, the application code that runs each use case. The next rule then has a place outside the database. First list every program that writes to these tables. A trigger checks all of them, but a service layer checks only the callers that go through it. Send each program through the service layer before you drop the trigger, or keep the trigger. Keep unique and foreign-key constraints in the store. To stop new cases, record the processor time of each new statement in the load test before a release.

The application must have room for the work it receives. A **[Stateless Service](../patterns/distributed/routing/stateless-service.md)** tier keeps no session in its own memory, so you add room by adding instances behind the load balancer. Each new instance opens its own connections to the store. Keep the sum of all connection pools below the store's connection limit.

Do not go too far. If the application adds up the rows itself, every row crosses the network to produce one number, and the busy database has become [Extraneous Fetching](./extraneous-fetching.md). Before you move any work, compare the bytes and the queries of one request before and after. If the request then sends every row to compute one value, or runs one query for each row, leave the work in the store.

Take reports off the operational store. A report reads many rows, so the test above does not find it: group the store's load by user or by application instead. A read replica, from **[Replication](../patterns/distributed/coordination/replication.md)**, serves read-only report queries, and its data is late by the replica lag. Heavy analysis moves to a separate **[Big Data](../patterns/architecture/big-data.md)** analytics path, so it stops competing with requests.

Some work must stay close to the data and is still expensive. A **[Materialized View](../patterns/distributed/coordination/materialized-view.md)** computes the result once on a schedule, so each request only looks it up. The refresh still runs on the store, so this pays only while one refresh costs less than the requests it replaces. Set the refresh interval by how old a result the reader accepts, and watch the refresh job.

If you cannot move the old procedures all at once, move them one at a time, as the [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md) does. Put a facade in front, one fixed entrance that every caller uses, and let it call either the old procedure or the new code. A trigger has no caller to redirect. If its rule only checks data, turn on the new code in every application instance, then drop the trigger. If it changes data, pause writes, switch every instance, drop the trigger and then resume. Measure the store's processor use after each move.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Move display formatting into the application** — A 16-core database runs at 94%, with 500 order-list requests a second at 30 ms each. The query reads few rows, and without the formatting it takes 6 ms on a test copy. Move the formatting out, and the database needs 3 cores, 19%. The application takes on 12 cores, 75% of its 16, so check first that it has this room. The rows returned stay the same.
- **Keep filters, joins and totals in the store** — Split the work by what it does to the result. Filters, totals and row limits shrink what crosses the network, so leave them in the database with the joins they need. Formatting dates and currency only reshapes rows the store already found, so move it out. You relieve the store's processor without sending extra rows.
- **Give the moved rules one place** — List every program that writes to the tables, and send each one through one [service layer](../patterns/enterprise/service-layer.md). Move the rules that need only a few rows into it, one at a time. If a trigger only checks data, drop it once every instance runs the new code. If it changes data, pause writes, switch every instance, drop the trigger and then resume. The rules now come under the application's tests and review.
- **Precompute costly near-data work on a schedule** — Some work must stay near the data and is still costly per request. Compute it on a schedule into a [materialized view](../patterns/distributed/coordination/materialized-view.md), so the store pays once per refresh, not once per request. The cost: a result can be as old as one refresh interval plus the refresh run. The reader must accept that, and you run and watch the refresh job.

### Bad
<!--meta polarity=bad-->

- **Pull a total out to the application** — You move all work out of the store, and the application computes each order total. Every order line now crosses the network to produce one number. The store still reads every line and now also sends them all. Keep work that shrinks the result in the store.
- **Add application servers while the store is full** — The database runs at 94% while four application servers are almost idle. A fifth server adds no throughput. Every request still needs the one store, so the ceiling stays near 530 requests a second. Move the formatting onto the idle servers instead.
- **Tune lookups when the statements are computing** — The store's processor is busy, so you suspect slow queries. You tune how rows are found. In the order-list case, finding rows costs 6 ms of each 30 ms request. The other 24 ms build display strings, so faster lookups leave most of the load in place.
- **Mistake extraneous fetching for a busy database** — [Extraneous fetching](extraneous-fetching.md) also shows as a busy store. There, the store reads or sends data the caller does not need, and the cost is in the volume. Moving formatting out does not reduce that volume. Compare the rows read: a busy database reads few rows and computes a lot on each.

## Use cases
<!--meta block=usecases-->

- **Database processor near its limit, results small** — The application servers have capacity to spare. Check how many rows the costliest statements read before you buy a bigger store. Few reads point to computing: formatting, string joins, result conversion. Many reads point to a missing index or a large total.
- **Business rules in procedures and triggers** — Your stored procedures and triggers evaluate business rules. Each new rule went there because the data was close. Every request that fires them spends processor time on the one shared store.
- **Before you split the data over several stores** — The store is near its processor limit with write work that a read replica cannot take. Splitting the data is a project. First measure how much processor time goes to reshaping rows. That part can move to a [stateless](../patterns/distributed/routing/stateless-service.md) application tier, which grows by adding instances.
- **Reports running on the operational store** — Analytical reads run against the same store that serves user requests, so both compete for one processor. A read replica or a separate [analytics path](../patterns/architecture/big-data.md) takes those reads off the operational store.

## In production
<!--meta block=wild-->

- **[Etsy, business logic out of PostgreSQL](https://www.slideshare.net/slideshow/02-christopher-bohn-our-expirience-at-etsycom-with-building-big-data-analytic-capabilities/14845009)** — 2012 slides; stored procedures used more processor time than necessary, so their logic moved to the application {#wild-etsy-postgresql-logic}
- **[Microsoft Azure, Busy Database antipattern](https://learn.microsoft.com/en-us/azure/architecture/antipatterns/busy-database/)** — current guide; its sample went from 12 to over 400 requests a second once formatting left the database {#wild-azure-busy-database}
- **[Martin Fowler, Domain Logic and SQL](https://martinfowler.com/articles/dblogic.html)** — 2003; compares business logic in SQL and in the application, and puts ease of change first {#wild-fowler-domain-logic-sql}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Extraneous Fetching](./extraneous-fetching.md) — Both show a busy store: here it computes on few rows, there it reads or sends data nobody uses

**Mitigated by**

- [Service Layer](../patterns/enterprise/service-layer.md) — Holds the business rules in the application, so new rules have a place outside stored procedures
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — Takes the formatting and rules moved off the store, and gains capacity by adding instances
- [Big Data](../patterns/architecture/big-data.md) — Analytical reads on the operational store are what a separate analytics path takes off it.
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — Runs costly near-data work once per scheduled refresh, not once per request
- [Replication](../patterns/distributed/coordination/replication.md) — A read replica takes read-only report queries off the primary, at the price of replica lag

**Threatens**

- [Transaction Script](../patterns/enterprise/transaction-script.md) — A transaction script written as a stored procedure runs its business logic on the shared store

<!-- relationships:end -->
