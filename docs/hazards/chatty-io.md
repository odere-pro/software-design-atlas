---
title: Chatty I/O
description: Many small I/O calls where a few larger ones would do
area: hazards
owner: Oleksandr Derechei
tags: [performance, latency, throughput, data-access]
status: stable
aliases: [chatty interface, chatty API, talkative I/O, too many round trips, chatty calls, N+1 calls]
solves: [one screen makes forty tiny calls before it can render, the trace is a long ladder of short identical spans, every call is fast and the whole operation is slow, the API has one endpoint per field so the client calls it six times, "response time grows with the number of items, not their size"]
asks: [How do I cut the number of separate database queries my code makes inside a loop for one page?, What is the performance problem called when code makes loads of little requests instead of asking for everything at once?, Why is my page slow when it asks the server for each thing one at a time?, "Our ORM lazily loads each child row, so network latency multiplied by query count dominates; which antipattern is this?"]
---

# Chatty I/O

One operation is carried out as a long series of small I/O requests: a query per row, a call per field, a write per record. Each request is fast on its own. But every request pays a fixed cost, and that cost times the number of requests makes the operation slow.

## What it is
<!--meta block=description-->

Chatty I/O is an operation that crosses an I/O boundary far more often than it needs to. Examples are forty small queries to render a screen, or six HTTP calls to read one object. A trace shows many calls per operation, few bytes per call, and a long row of short, near-identical spans. The defining trait is that the total time follows the number of calls, while no single call is slow.

## Explained
<!--meta block=explain-->

Every call across a boundary, such as a database, a remote service or a disk, pays a fixed cost. It does not depend on the amount of data. It is one round trip, plus the far side's work per request, such as permission checks and logging. A call that opens its own connection also pays a handshake, and a connection pool removes only that part. So an operation that moves little data can still be slow, because its time follows the number of calls. When a loop makes the calls, that number is the item count. The first cure to try is to ask once for the whole set, which is [batching](../patterns/concurrency/batching.md).

- **Wasted bytes.** A larger call can carry data that the caller does not read.
- **Extra surface.** A batch endpoint or aggregating service is one more thing to version and run.

**Example.** A product page shows 40 items and reads each item's price with its own query. Each query costs a 1.5 ms round trip plus 0.3 ms of work, so 40 x 1.8 ms = 72 ms. One query with a list of 40 keys costs 1.5 ms plus 4 ms of work, 5.5 ms. The page's price reads are about 13 times faster. At 80 items the first design takes 144 ms and the second takes 9.5 ms. The trap is to put every item's 200 KB description into the same query, which moves 8 megabytes that the price list does not need.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does the total follow the call count? Each call in the loop waits one round trip and pays the far side's work per call, on a reused connection. So N calls in series pay that cost N times, and one keyed call pays it once."
sequenceDiagram
    participant App as Application
    participant DB as Database, pooled connection
    Note over App,DB: Chatty: one call per item, each after the last
    loop for each of N items
        App->>DB: query item i
        DB-->>App: one row, after a round trip plus per-call work
    end
    Note over App: total ≈ N × (round trip + per-call work)
    Note over App,DB: Batched: one call for the whole set
    App->>DB: query all N keys
    DB-->>App: N rows, after one round trip
    Note over App: total ≈ 1 round trip + work for N rows
```

- **Remote objects are used like local ones.** In memory, it is natural to fetch an object, then read one field, then another. When the object is on another machine, each of those reads becomes a round trip.
- **The API offers only small calls.** One endpoint per property looks reasonable on its own. A client that needs six properties must then make six calls, because the API has no call that returns all six.
- **A loop crosses the boundary.** With I/O inside a loop, the call count follows the size of the result set, which is small in development and large in production. The database form has its own name: the [N+1 Query](./n-plus-1-query.md).
- **The writer saves one record at a time.** A writer that opens, appends and closes for each record pays the cost of opening the file once per record. Many small appends can also fragment the file on disk, which slows later reads.
- **Each layer adds its own call.** A helper that fetches what it needs is correct on its own. Three of them in one request make three round trips, and no author sees the total.
- **Lazy loading hides the query.** A lazy-loaded association turns a plain field read into a database call. Code review sees the loop, but not the call inside it.

## What it costs
<!--meta block=cost-->

- **The waits add up.** Forty calls of 5&nbsp;ms each, one after another, take 200&nbsp;ms. The far side times each call on its own, so its dashboard looks healthy.
- **Large lists become unusable first.** At 1 to 2 ms a call, ten rows take at most 20 ms, and a thousand rows take 1 to 2 seconds.
- **Other requests wait for the shared pool.** Each call holds a connection and usually a thread for its round trip. An operation with forty calls uses forty round trips of connection time. That can fill a pool that is near its limit, so unrelated requests queue. See [Connection Pool Exhaustion](./connection-pool-exhaustion.md).
- **The far side pays per request too.** It authorizes and logs each request. A caller that splits one question into forty makes it do that work forty times.
- **Metered dependencies bill per call.** When a dependency charges per request or sets a quota per second, extra calls raise the bill. They can also reach the quota, and be refused, while the servers have spare capacity.
- **One slow call is enough to slow the page.** If 1 call in 100 is slow, independently of the others, a page that makes 40 calls is slow about 33% of the time.

## Getting out
<!--meta block=mitigation-->

Move the call out of the loop and ask once for the whole set. For a data store, send one query with a join or an `IN` list in place of one query per row. Keep each list below the store's parameter or payload limit, and split a longer one into chunks. For a remote service, offer an endpoint that returns what a caller needs, so six field reads become one object read. When several layers each fetch for the same request, fetch once at the top and pass the data down. When many places ask for single items, a **[batching](../patterns/concurrency/batching.md)** layer collects their requests, makes one call and hands out the answers.

Writes need the same change. For database saves, track the changed objects with a **[Unit of Work](../patterns/enterprise/unit-of-work.md)** and write them together at the end. Check that the data-access layer sends those statements in batches, because some layers need a setting for it. Without batching, the flush still makes one round trip per object. For a file, buffer the records and write them in large chunks. A crash loses the records still in the buffer, so keep their source until the write succeeds.

Some calls cannot be merged: they go to different services, or to one that offers no batch call. If none needs another's answer, send them at the same time with [Scatter-Gather](../patterns/messaging/scatter-gather.md), so the waits overlap instead of adding up. Limit how many run at once, or one operation can fill the connection pool. HTTP/2 lets calls to one server share a connection. The far side still pays its cost for every call.

When a client on a slow network calls many services, move the calls to where a round trip is short. A **[Backend for Frontend](../patterns/distributed/routing/bff.md)** turns six round trips over a mobile link into one. The six calls behind it remain, so apply the moves above to them too. An [API Gateway](../patterns/distributed/routing/api-gateway.md) with an aggregation route does the same for several clients that need the same answer. The price is one more component to version together with the screens it serves. If every team puts its aggregation there, that component becomes a bottleneck.

Do not put too much into the larger call. If it carries data that nobody reads, you have traded this hazard for [Extraneous Fetching](./extraneous-fetching.md). Return the small, frequently read part in the common call, and leave the rare, bulky part for a second one.

If callers ask for the same data repeatedly and can accept a slightly old copy, a [cache](../patterns/caching/cache-aside.md) can save round trips. A copy in the process's own memory saves the whole trip on a hit. A shared cache on the network still costs one round trip per lookup, so read the set with one multi-key lookup. Either way, you need a rule for when a copy expires.

Make the call count visible, or the hazard returns with the next change. Many dashboards show latency and error rate but not calls per operation, so a new loop looks like a slightly slower page. In a test, count the calls of one operation from its trace. Run it with a list of 30 different items, and fail when the count is higher than the number of calls the operation needs. Where the data-access layer can refuse an unplanned lazy load, as Rails strict loading does, turn that on in tests. Each query must then declare the associations that its caller needs.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Fetch the whole set with one keyed query.** — A product page shows 40 items and reads each price with its own query. That takes 72 ms. Send one query with the list of 40 keys instead. The price reads drop to 5.5 ms, and to 9.5 ms at 80 items, because one round trip serves the whole list.

  ```typescript
  // before: one round trip per item, 40 x 1.8 ms
  for (const id of ids) prices.push(await db.price(id));

  // after: one round trip for the whole set, about 5.5 ms
  // a map by id, because rows can come back in any order
  const priceById = await db.pricesById(ids);
  ```

- **Let a backend for frontend call the services.** — A phone screen needs data from several small services. A service beside them makes those calls on the fast internal network, at the same time where it can. The phone pays one round trip and gets one answer with the fields the screen shows.

- **Write once, not once per object.** — A save path that writes each changed object on its own makes one round trip per object. Track the changes with a [Unit of Work](../patterns/enterprise/unit-of-work.md) and flush them together at the end. Check that the data-access layer batches the statements. A file export works the same way: buffer the lines and write them in large chunks. If the process stops, delete the partial file and run the export again.

- **Assert on calls per operation in tests.** — Count the queries of one request from its trace spans. Run the request with 30 different items. Fail the test when the count is higher than the number of calls the request needs. Average latency hides the fault, because each call is fast and a small fixture keeps the total low.

### Bad
<!--meta polarity=bad-->

- **Batch the prices together with the 200 KB descriptions.** — One query replaces the 40 price queries. It also reads every item's 200 KB description. So it moves 8 megabytes, and the price list needs a few bytes per item. You have traded too many calls for too much data per call. Leave the description for a second call, made when someone opens an item.
- **Rule out the database because every call is fast.** — The database reports each query at under 2 ms. The team calls it healthy and looks elsewhere. The fault is the number of queries, not any one of them. Response time keeps following the item count, and the page gets slower as lists grow.
- **Test with three items and trust the average.** — A test fixture holds three items, so the loop finishes in about 5 ms and passes. Production lists hold 80, and the same page takes 144 ms. A latency check on a small fixture does not show a cost that grows with the list.
- **Add a batch endpoint for a path that fetches one item.** — The path reads one object per request, in one call. A batch endpoint removes no round trip there. You get one more thing to version and run, and no gain.

## Use cases
<!--meta block=usecases-->

- **A page slows as its list grows.** — Response time rises with the number of items while each remote call stays fast. Check calls per operation before you tune the database.
- **A trace shows a long row of short, near-identical spans.** — This points to a call inside a loop. It can also be a client that reads one field per call. Count the spans per request, and look at what differs between them.
- **An object-relational mapper (ORM) loads associations lazily.** — A loop that reads a lazy field runs one query per row. Code review sees only a field read, so count the queries.
- **A client renders one screen from many small services.** — Each service call pays a round trip on the client's network. The total grows with every service the screen needs, unless the calls run at the same time.
- **The connection pool fills under load.** — Each call holds a connection for its round trip. An operation with many calls uses more connection time. It can fill a pool that is near its limit, and unrelated requests queue.
- **A nightly job writes one small record at a time.** — Each write without a buffer pays the fixed cost of one I/O request. The job's runtime then follows the number of records, not the bytes written.

## In production
<!--meta block=wild-->

- **[A Note on Distributed Computing](https://waldo.scholars.harvard.edu/publications/note-distributed-computing)** — 1994; Waldo and others at Sun argued that remote objects differ from local ones, for example in latency. {#wild-waldo-1994}
- **[DataLoader](https://github.com/graphql/dataloader)** — 2015; Facebook's open-source library that batches the loads of one event-loop turn into one call. {#wild-dataloader-2015}
- **[Microsoft, Chatty I/O antipattern](https://learn.microsoft.com/en-us/azure/architecture/antipatterns/chatty-io/)** — updated 2026; in its load test, the fix raised throughput from 410 to 3,970 requests a minute. {#wild-azure-chatty-io}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Connection-Pool Exhaustion](./connection-pool-exhaustion.md) — Each call holds a connection for its round trip, so a chatty operation can fill a pool that is near its limit

**Generalizes**

- [N+1 Query](./n-plus-1-query.md) — The database case of the same defect — a boundary crossing placed inside a loop over rows

**Often confused with**

- [Extraneous Fetching](./extraneous-fetching.md) — The opposite failure, and the usual result of over-correcting this one: too few calls carrying too much

**Mitigated by**

- [Batching](../patterns/concurrency/batching.md) — Accumulate the per-item requests and issue one keyed call, so the count stops tracking the result size
- [Backend-for-Frontend](../patterns/distributed/routing/bff.md) — Make the several calls on a fast internal network and return one client-shaped response
- [Unit of Work](../patterns/enterprise/unit-of-work.md) — Collects the changed objects of one operation, so the data-access layer can write them in batches instead of one round trip per object
- [Cache-Aside](../patterns/caching/cache-aside.md) — Saves repeated reads: a hit in the process's own memory needs no round trip, and a shared cache can return many keys in one
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — A gateway aggregation route fans one client request out to several backends and returns one response
- [Scatter-Gather](../patterns/messaging/scatter-gather.md) — Calls that cannot be merged go out at the same time, so their waits overlap instead of adding up

**Threatens**

- [Repository](../patterns/enterprise/repository.md) — A repository that loads per item or per field makes one query per row
- [Data Mapper](../patterns/enterprise/data-mapper.md) — Lazy loading in the mapper fires a query per association
- [Microservices](../patterns/architecture/microservices.md) — Fine-grained services need many calls to render one screen

<!-- relationships:end -->
