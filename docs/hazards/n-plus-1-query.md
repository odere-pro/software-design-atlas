---
title: N+1 Query
description: One query per row instead of one batched query — 1 + N round-trips
area: hazards
owner: Oleksandr Derechei
tags: [performance, data-access, latency, throughput]
status: stable
aliases: [N+1 problem, N+1 selects, n plus one query, "1+N queries", lazy loading problem, N+1 query problem]
solves: [the endpoint issues one query per row inside a loop, a list of 100 items fires 101 database queries, the page got slower as the result set grew even though each query is fast, query count scales with the rows returned instead of staying constant]
asks: [How do I stop my ORM from hitting the database again for every parent object when reading its related records?, What is the name for fetching a list first and then going back to the database separately for each item?, Why is my page fast with five things on it but very slow with five hundred?, A trace shows one SELECT repeated with different ids per request; should we use eager joins or a batching dataloader?]
---

# N+1 Query

A request loads a list of N parent rows, then issues one more query for each row to fetch its related child. One joined or batched query becomes 1 + N database round trips. The page is fast with the few rows of a development database and slow with the long lists of production.

## What it is
<!--meta block=description-->

An **N+1 query** is a request that loads a list with one query, then runs one more query per row to fetch related data. So N items cost 1 + N queries. You recognise it when page time grows with row count, and a query log shows the same statement repeating with different ids. In development it stays hidden, because five rows are fast. The defining trait is one query per row where one query can serve them all.

## Explained
<!--meta block=explain-->

An object-relational mapper (ORM) with lazy loading fetches related rows only when you touch them. So reading event.venue inside a loop looks like a field access, not a trip to the database. Each row then adds one query, so N rows cost 1 + N. Five rows in development mean six quick queries; hundreds of rows in production make page time grow with the row count. The cure is to replace the N child queries with one. An eager load fetches parents and children together, in one joined query or with a second keyed query. A batching loader collects single requests from many places and runs one query for them. Pick an eager load when one place owns the read, and batching when many places ask.

- **Long key lists.** A keyed query can exceed the database's parameter limit, so you must split a very long list into chunks.
- **Strict loading.** You must declare every association that a caller reads, or the read raises an error.

**Example.** An endpoint returns 100 events, each at a different venue. Each small query costs 2 ms, so the lazy version runs 1 + 100 = 101 queries, 202 ms. With 5 test rows it ran 6 queries, 12 ms, and nobody noticed. At 50 requests a second, production sends 5,050 queries a second. A batched version runs one query for the events and one for the 100 venues by key. If the second takes 4 ms because it returns more rows, the total is 6 ms.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does the query count grow with the rows? Each parent runs its own child query inside the loop, so 100 rows cost 1 + 100 = 101 queries instead of one or two."
flowchart TB
    A["1 query — fetch N parent rows"] -->|"SELECT * FROM events"| B{"for each of the N rows"}
    B -->|"read the related row"| C["+1 query — fetch that row's child"]
    C -->|"SELECT venue WHERE id = ? · once per row"| D["1 + N queries total"]
```

- **A lazy-loading ORM.** A relation loads on first access, such as `order.customer` or `event.venue`. When that access is inside a loop over the parents, each pass runs its own query. The code shows only a field access.
- **A resolver or handler that fetches per item.** A GraphQL resolver or a web API handler loads a related entity once per list element. With no batching between the calls, 100 events cause 100 separate venue lookups.
- **A serializer or view that walks nested objects.** It reads an association that the query did not load, once for every parent, while it builds the response.
- **No test counts the queries.** A test with five rows is fast and passes, so nothing stops the loop before production.

## What it costs
<!--meta block=cost-->

- **Latency grows with N.** The child queries usually run one after another, and each is a round trip. For cheap indexed reads the round trip is most of the time.
- **The database runs N near-identical lookups.** A prepared statement can save the repeated parsing, and often the planning. The database still executes each lookup and answers it separately.
- **The longest lists are the slowest.** At 2 ms a query, 1,000 rows take about 2 seconds, so the customers with the most data wait longest.
- **It lowers throughput.** A request that keeps its connection for all N queries holds it for longer. The pool can then fill, and other requests wait. Running the N queries at the same time shortens the wait but needs more connections at once.

## Getting out
<!--meta block=mitigation-->

Replace the N child queries with one. When one place owns the read, eager-load the relation there. For a relation to one row, use a join, such as Django `select_related` or Entity Framework (EF) Core `Include`. Parents and children then come back in one round trip. For a relation to many rows, a join repeats each parent once per child. Send the children in a second query instead, with Django `prefetch_related`, Rails `preload` or EF Core `AsSplitQuery`. A write between the two queries can make their results disagree. If that matters, run both in one snapshot transaction.

When many places ask for single items, **[batch](../patterns/concurrency/batching.md)** the child fetch into one query keyed by the ids you hold. For venues that is `WHERE id IN (…)`, and for line items `WHERE order_id IN (…)`. The DataLoader library collects the keys, and you write the query. Return one result per key, in key order. Create a new loader for each request, because it caches what it loads. The loader merges the requests made during one turn of the event loop into one call. A resolver can keep asking for one venue at a time, and the database receives one query. The loader cannot merge a loop that waits for each load before it asks for the next, so request the items together. Split a very long key list into chunks that stay below the database's parameter limit.

When the joined result is read far more often than it changes, you can store it as a **[materialized view](../patterns/distributed/coordination/materialized-view.md)**. The page then reads the finished rows in one query. They are as old as the last refresh, so use it only where readers accept that.

These moves fix today's loop, not the next one. Some data-access layers can raise an error on an unplanned lazy load, such as Rails strict loading or SQLAlchemy `raiseload`. The default mode in Rails raises on any lazily loaded association. A narrower mode raises only where the access leads to N+1. Turn on the default mode in tests, and a test that reads an undeclared association fails. In production, Rails can log the violation instead of raising. The cost: each query must declare every association that its caller wants.

Strict loading does not see a loop that runs its own query for each row. To find that one, count queries per request and group the query log by normalized statement, which is the text without its values. In a test, give each row a different related row, because an ORM can reuse one it has already loaded. Run the request with two list sizes, and fail when the query count grows.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Fetch all the venues of an events list in one query.** — An endpoint returns 100 events, each at a different venue. The lazy version runs 101 queries of 2 ms, 202 ms. Collect the venue keys first and fetch them in one query. The request then runs 2 queries and takes about 6 ms. A [batching](../patterns/concurrency/batching.md) loader collects the keys for you when many places ask during one turn of the event loop.

  ```typescript
  const events = await db.query(
    "SELECT * FROM events ORDER BY starts_at LIMIT 100");
  const ids = [...new Set(events.map(e => e.venueId))];
  const venues = await db.query(
    "SELECT * FROM venues WHERE id = ANY($1)", [ids]);
  const byId = new Map(venues.map(v => [v.id, v]));
  return events.map(e => ({ ...e, venue: byId.get(e.venueId) }));
  ```

- **Join when one place owns the read.** — One query path loads each event with its one venue. A join fetches both in one round trip. Each event has one venue, so no event row repeats. Keep the join in that one place, and the query count stays at one whatever the row count.

- **Turn on strict loading in tests.** — An unplanned lazy load now raises an error. Declare each association that a caller needs in the query that fetches it. A test that reads an undeclared association fails, so you find the loop in a test run, not in a production query log.

- **Store a joined result that is read far more than it changes.** — A page reads the same joined list on every request. The data changes rarely, and readers accept a list from the last refresh. Store it as a [materialized view](../patterns/distributed/coordination/materialized-view.md), so the page reads the finished rows in one query. You pay for each refresh.

### Bad
<!--meta polarity=bad-->

- **Trusting a fast page on five test rows.** — With 5 rows the lazy endpoint runs 6 queries in 12 ms, and nobody notices. Production lists 100 events, so each request runs 101 queries. At 50 requests a second that is 5,050 queries a second against the database. A timing with five rows does not show the cost. A query count at two list sizes does, when each row has a different related row.
- **Joining several lists to one parent.** — You replace the per-row queries with one join from orders to their line items and their payments. An order with 10 items and 10 payments returns 100 rows. Fetch each list in its own keyed query, and that order returns 1 + 10 + 10 = 21 rows.
- **Sending every key in one unbounded list.** — A batched query expands 70,000 ids into one list with a placeholder per id. That exceeds the parameter limit, which is 65,535 in PostgreSQL. The whole query then fails instead of slowing down. Split the keys into chunks, so each query stays under the limit.
- **Calling a backend once per item in a gateway.** — An [API gateway](../patterns/distributed/routing/api-gateway.md) builds a list response by calling a backend service for each item. The same 1 + N calls now cross the network between services, so each one adds a round trip. Ask the backend for all items in one keyed request.

## Use cases
<!--meta block=usecases-->

- **A list page slows down as the list grows.** — Page time rises with row count while each single query stays fast. Count the queries per request, since the loop adds one per row. Then add a test that fails when the count grows with the list. In its data, each row needs a different related row.
- **A query log repeats one statement with different ids.** — The same query runs once per row, and only the id changes. Group the log by normalized statement to find it, then replace those statements with one keyed query.
- **Code reads a lazy related field inside a loop.** — A [data mapper](../patterns/enterprise/data-mapper.md) makes reading each event's venue look like a field access. Each read inside the loop is a trip to the database. Eager-load the relation in the query that fetches the list.
- **Many resolvers ask for related rows in one request.** — No single place owns the read. So no one query can declare what all of them need. Put a [batching](../patterns/concurrency/batching.md) loader in front of the fetch, so the requests of one event-loop turn become one query.
- **A repository fetches one entity per call.** — A [repository](../patterns/enterprise/repository.md) method loads by one id. A caller that loops over a list then runs one query per item. Add a method that loads by a list of ids.
- **Several kinds of small calls show up at once.** — Queries per row can occur beside HTTP calls per field and file writes per record. Treat them as one [chatty I/O](chatty-io.md) problem, and batch the calls at each boundary.

## In production
<!--meta block=wild-->

- **[Senior, Batch Lazy Loader](https://www.hillside.net/plop/2007/papers/ACMVersions/senior.pdf)** — 2007; a pattern paper on one query per lazy object, a cost it says Fowler calls ripple loading. {#wild-senior-batch-lazy-loader-2007}
- **[DataLoader, Facebook](https://github.com/graphql/dataloader)** — open-sourced 2015; a common GraphQL fix that merges single loads into one batched call. {#wild-dataloader-2015}
- **[Rails strict loading](https://rubyonrails.org/2020/12/9/Rails-6-1-0-release)** — since Rails 6.1, 2020; the release notes present it as a way to stop N+1 queries. {#wild-rails-strict-loading}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Enterprise Application Patterns](../themes/enterprise-application-patterns.md) — The data mapper and repository stages whose loading causes it

**Specializes**

- [Chatty I/O](./chatty-io.md) — The database form of a wider hazard, which also covers one HTTP call per field and one file write per record

**Often confused with**

- [Extraneous Fetching](./extraneous-fetching.md) — Too many queries, not too much data per query

**Mitigated by**

- [Batching](../patterns/concurrency/batching.md) — Coalesce the per-item fetches into one batched, keyed query — the DataLoader move
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — Stores the joined result, so a page that accepts data as old as the last refresh reads it in one query

**Threatens**

- [Data Mapper](../patterns/enterprise/data-mapper.md) — Lazy loading hides the per-row query behind field access
- [Repository](../patterns/enterprise/repository.md) — Per-entity fetches inside a loop multiply queries
- [Lazy Initialization](../patterns/gof/extra/lazy-initialization.md) — Loading related data on first touch fires one query per row
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — Composing a response by calling a backend per item repeats the pattern across services
- [Active Record](../patterns/enterprise/active-record.md) — Lazy association access in a loop fires one query per row

<!-- relationships:end -->
