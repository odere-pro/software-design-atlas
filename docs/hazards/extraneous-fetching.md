---
title: Extraneous Fetching
description: Reading far more data than the operation actually uses
area: hazards
owner: Oleksandr Derechei
tags: [performance, data-access, read-optimization, latency, throughput]
status: stable
aliases: [over-fetching, select star, overfetching, "select *", unbounded query, fetching too much data]
solves: [the query pulls back megabytes and the response is a few bytes, we read every row to compute one total, the screen shows twenty rows and the query returns all of them, the code fetches the whole record then keeps two fields, memory spikes on a request that returns almost nothing]
asks: [How do I cut down the columns and rows my list endpoint loads from the database but never returns?, What is the performance mistake where an app loads lots of records and throws most of them away?, Why is my page slow when it asks the database for everything but only shows a little?, "Our service filters and sums in application memory after an unpaginated read; should projection, predicates and limits move into SQL?"]
---

# Extraneous Fetching

An operation pulls back far more data than it will use. It reads every column when it needs two, every row when it will show twenty, or the whole table when it wants one total. It then discards the rest in memory. The work is done twice over: once to move the data, once to throw it away.

## What it is
<!--meta block=description-->

Extraneous fetching is reading more data than the operation uses. It reads every column when two are needed, every row when the screen shows twenty, or raw rows the application filters or totals. You recognise it when a request reads hundreds of kilobytes to return a few dozen bytes. Another sign is a query fast in testing that slows as the table grows. The defining trait is the gap between bytes read and bytes returned, not slowness in one query.

## Explained
<!--meta block=explain-->

Extraneous fetching is reading data the operation never uses. It comes in three shapes. Too many columns: a query selects everything and the code keeps two fields. Too many rows: a read has no limit and the screen shows twenty. Work in the wrong place: the application pulls rows to filter or total them itself. The cost is bytes read, moved and thrown away on every request, and it grows with the data. You find it by comparing bytes read from the store with bytes returned to the caller. Name the columns you need, put the filter and the total in the query, and give every list read a page size. Precompute a read that is assembled over and over as a [materialized view](../patterns/distributed/coordination/materialized-view.md), and accept its staleness. Stop before moving formatting into the store, which creates a [busy database](busy-database.md) (a store so loaded with work that it becomes the bottleneck).

- **Paging.** Deep pages need a key to continue from, so give clients a cursor rather than an offset.
- **Narrow queries.** A new column on the screen needs a new query; keep the projection in one reviewed place.

**Example.** An order screen shows a customer's last 20 orders, two fields each. The query selects every column with no limit. The customer has 5,000 orders of 2 KB each, so the database sends 10 megabytes (MB). At 100 MB/s that is 100 ms before the application throws away 4,980 rows. Selecting only the id and total, newest first, with a limit of 20 returns 20 x 40 bytes = 800 bytes, over 12,000 times less. An index on customer and order date lets the database stop after 20 rows. Without that index it still reads all 5,000 to sort them.

## How it happens
<!--meta block=causes-->

```mermaid caption="Where do the bytes go? In the order-screen case the store reads and sends 10 MB, the application keeps 800 bytes, and only a projection, a filter and a page size in the query, with an index that matches, close the gap where it starts."
flowchart LR
    Q["Query<br/>every column, no limit"] -->|"asks for 5,000 rows"| S[("Store<br/>5,000 orders × 2 KB")]
    S -->|"reads and sends 10 MB"| A["Application<br/>deserializes all of it"]
    A -->|"drops 4,980 rows and most columns"| D["Discarded in memory"]
    A -->|"returns 800 bytes"| C["Caller<br/>20 orders, 2 fields"]
    F["Projection, filter, page size"] -.->|"cut the read inside the query"| Q
```

- **Over-correcting for chattiness.** A team that has just fixed too many small calls learns that fewer calls are better. It then reaches the other extreme: one call that fetches everything the operation might need.
- **Selecting everything by default.** Asking for all columns is shorter to write and survives schema changes. It costs nothing visible until a wide row gains a large text or binary column that every read carries.
- **No limit on a growing set.** A read written against a hundred rows gets no pagination. Two years later the same code meets a hundred thousand rows, and nothing in it says so.
- **Aggregating in the application.** Summing, counting or grouping in code means every underlying record crosses the wire so that a single number can come out the other end.
- **A predicate the query layer cannot translate.** When part of a filter has no equivalent in the target query language, some abstractions silently evaluate it client-side. Entity Framework Core did this with only a warning until 3.0 (2019), which throws instead.
- **A shared read shaped by its most demanding caller.** One consumer needs the full object, so the single fetch used by all of them returns it. Every other caller pays for a payload it immediately narrows.
- **Eager relations by default.** The mapper joins related objects on every load, so a join fan-out multiplies rows the caller never reads.

## What it costs
<!--meta block=cost-->

- **Latency rises with payload, not with usefulness.** The bytes have to be read, serialized, transferred and deserialized before the code can discard them. Each step is paid in full on data nobody reads.
- **Memory spikes on the caller.** A result set sized by the table rather than by the screen has to fit somewhere first. An operation that returns a few kilobytes can hold megabytes while it runs.
- **The store loses its own optimizations.** A narrow projection can often be answered from an index alone. Asking for every column usually forces a lookup back into the base rows, a slower path.
- **Contention grows with the unneeded read.** Longer scans hold their resources longer and evict more useful pages from the store's buffer cache. They can also fill the network link between tiers, so unrelated queries slow down too.
- **The failure mode is a cliff, not a slope.** An unbounded read slows gradually while the data is small, then fails outright with a timeout or an exhausted heap. It happens at a data volume nobody chose and no deploy announced.

## Getting out
<!--meta block=mitigation-->

Select only what the operation reads. Name the columns, and put the filter in the query rather than in the loop that follows it. Let the store compute the aggregate it is built to compute. Load related objects only for an operation that needs them, not on every load. Join a single related object in that operation's query. Fetch a collection of children in one second query for all the parents that the list returns. A join repeats each parent, so a row limit on it counts joined rows, not parents. Do not leave a list to lazy loading: it can run one more query for each row, which is the [N+1 Query](./n-plus-1-query.md) hazard. When you merge small calls to cure chattiness, merge only the data the operation reads. Bound every list read that is unbounded today with [Pagination](../patterns/distributed/routing/pagination.md). A page size fixes the bytes sent for one page. The store also reads only that page when an index matches the filter and the sort. Deep offset pages still cost more, so continue by cursor. Where the caller's shape differs from the record's shape, name that shape. A **[data transfer object (DTO)](../patterns/enterprise/dto.md)** makes the narrow projection, and any related object it needs, an explicit, reviewable contract. Without it, the projection is a habit that erodes on the next edit. Fill the DTO from a narrow query: one copied from a full entity narrows the response, not the read.

When one read serves several callers with different appetites, stop making them share. A [Backend-for-Frontend](../patterns/distributed/routing/bff.md) returns only the fields its client shows, but that alone leaves the read from the store as wide as before. Narrow the query behind it to the same fields. A Command Query Responsibility Segregation ([CQRS](../patterns/architecture/cqrs.md)) read model shaped per screen drops the unused columns from the read itself. Neither bounds the rows, so keep the page size. Use [Vertical Partitioning](../patterns/distributed/routing/vertical-partitioning.md) to split the object into the small part almost everyone wants and the bulky part few do. Serve the second only on request. Where a demanding read shape is assembled from the same sources over and over, precompute it as a **[Materialized View](../patterns/distributed/coordination/materialized-view.md)**. The expensive assembly then happens on a schedule, not on the request path. The cost is staleness, so bound it to what the reader can tolerate. The refresh job is now part of the system you operate.

Push work toward the store, and know when to stop pushing. Filtering and aggregation belong there, because the engine is built for them. Formatting, string manipulation and business rules do not. Moving them in to save a few bytes trades this hazard for [Busy Database](./busy-database.md). That is a shared resource, usually far harder to scale out than the tier you took the work from. The dividing line is whether the operation reduces data or merely transforms it.

Instrument the ratio, because neither half alarms alone. Compare bytes fetched with bytes returned per operation, and investigate a large gap. To collect both, trace each request with a tool such as OpenTelemetry. Its database span can hold the executed statement and the number of rows returned. Its HTTP span can hold the size of the response body as sent. Compression makes that size smaller, so allow for it when you compare. The row count and the body size are opt-in, so check that your instrumentation records them. Multiply the rows by an average row size, measured on a sample of the real result, to estimate the bytes fetched. That count misses rows that the store reads and does not return, so look for them in the query plan. On the span, check the executed statement, not the code that produced it. A query builder can silently evaluate a predicate in memory, so the code reads as correct but runs as a scan.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Name the columns and cap the rows** — An order screen shows a customer's last 20 orders, two fields each. Select only the id and total, newest first, with a limit of 20. With an index on customer and order date, it reads 20 rows instead of 5,000 and returns 800 bytes instead of 10 MB. The cost: each new order updates the index, and a new column needs a new query, so keep the projection in one [DTO](../patterns/enterprise/dto.md).
- **Put the filter and the total in the query** — A report pulls raw rows into the application to filter and total them. Move the filter and the total into the query, and the store returns one result row instead of all the raw rows. Stop at formatting: pushing that into the store too creates a [busy database](busy-database.md).
- **Give every list read a page size and a cursor** — A list endpoint reads everything that has accumulated. Its cost grows with the table. Give it a page size, and return a cursor so deep pages continue from a key rather than an offset. With an index that matches the filter and the sort, the read stays the same size as the data grows. See [pagination](../patterns/distributed/routing/pagination.md).
- **Precompute a read assembled over and over** — A dashboard rebuilds the same shape from many rows on every request. Store it as a [materialized view](../patterns/distributed/coordination/materialized-view.md), and the request reads an answer. The cost: the view lags the source and needs a refresh job you operate, so bound the lag to what the reader tolerates.

### Bad
<!--meta polarity=bad-->

- **A generic repository that returns whole entities** — Every caller gets the full row through one [repository](../patterns/enterprise/repository.md) method, even the caller that needs two fields. Testing passes because the table is small. In production the call slows as the table fills, then fails outright with a timeout or an exhausted heap.
- **Curing chattiness by enlarging every call** — A service makes many small round trips, so the team widens every call to fetch everything at once. The round trips drop, but each call now carries fields and rows nobody uses. The [chatty I/O](chatty-io.md) problem is traded for waste, not removed.
- **Moving formatting into the database** — A team builds display strings inside the query so the application has less to do. The store now transforms data rather than reducing it, which creates a [busy database](busy-database.md). That shared resource is usually harder to scale out than the tier the work came from.
- **Hunting only for the slowest query** — A team profiles the single slowest query and calls the system clean when it looks fine. The waste hides in many ordinary reads that each fetch more than they return. Compare bytes read from the store with bytes returned to the caller, or the gap stays invisible.

## Use cases
<!--meta block=usecases-->

- **A query fast in testing slows in production** — Check whether the table grew and the query selects every column or has no limit. If bytes read far exceed bytes returned, the cost grows with the data; if not, look for another cause.
- **A request reads megabytes to return a few hundred bytes** — Measure bytes read from the store against bytes returned to the caller. A wide gap, like 10 MB read for 800 bytes returned, marks the read to narrow first.
- **Application code filters or totals rows it pulled** — Every row crosses the network only to be discarded or summed. Move the filter and the total into the query, then check the emitted statement. A predicate the query layer cannot translate can still run in memory.
- **A mapper loads full objects by default** — A [data mapper](../patterns/enterprise/data-mapper.md), an [active record](../patterns/enterprise/active-record.md) or a repository fills every field by default. Add narrow read methods for the screens that need two fields.
- **Small hot columns share a row with bulky ones** — Most reads need the small fields but pay for the bulk. [Vertical partitioning](../patterns/distributed/routing/vertical-partitioning.md) keeps them apart so those reads skip it.
- **Many screens read one shared model in different shapes** — Each screen fetches the full model and keeps its slice. A separate read model shaped per screen, as in [CQRS](../patterns/architecture/cqrs.md), stops full-row reads. Give each list read a page size too, because a shape alone does not bound rows.

## In production
<!--meta block=wild-->

- **[Bill Karwin, SQL Antipatterns, Implicit Columns](https://www.oreilly.com/library/view/sql-antipatterns/9781680500073/f_0117.html)** — 2010; names `SELECT *` an antipattern and tells you to list the columns you need {#wild-karwin-implicit-columns}
- **[Microsoft Azure, Extraneous Fetching antipattern](https://learn.microsoft.com/en-us/azure/architecture/antipatterns/extraneous-fetching/)** — updated 2026; compares bytes from the store with bytes returned to the client {#wild-azure-extraneous-fetching}
- **[Entity Framework Core 3.0](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-3.x/breaking-changes)** — 2019; a filter it cannot translate to SQL throws instead of silently running in memory {#wild-ef-core-3-client-eval}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Chatty I/O](./chatty-io.md) — The opposite failure: fixing it by enlarging every call is how chattiness gets traded for waste
- [Busy Database](./busy-database.md) — Both show as a database-heavy operation, and their fixes push in opposite directions
- [N+1 Query](./n-plus-1-query.md) — Fetching too much per query, not too many queries

**Mitigated by**

- [DTO](../patterns/enterprise/dto.md) — Name the narrow shape the caller needs, so the projection is a reviewable contract instead of a habit
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — Precompute the demanding read shape so the request reads an answer rather than assembling one
- [Vertical Partitioning](../patterns/distributed/routing/vertical-partitioning.md) — Keep the small hot columns apart from the bulky ones so most reads skip the bulk
- [Pagination](../patterns/distributed/routing/pagination.md) — A page size is what keeps a read from loading everything that has accumulated
- [CQRS](../patterns/architecture/cqrs.md) — A read model shaped per screen drops unused columns; rows still need a page size
- [Backend-for-Frontend](../patterns/distributed/routing/bff.md) — A per-client backend can ask for only the fields its client shows, if the query behind it narrows too

**Threatens**

- [Repository](../patterns/enterprise/repository.md) — A generic repository returns whole entities when callers need two fields
- [Data Mapper](../patterns/enterprise/data-mapper.md) — The mapper loads full rows and objects by default
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — Fixed response shapes ship fields and rows the client never shows
- [Active Record](../patterns/enterprise/active-record.md) — Wraps a whole row, so a load fetches every column by default

<!-- relationships:end -->
