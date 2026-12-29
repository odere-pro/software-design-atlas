---
title: Leaky Abstraction
description: "The abstraction's promise breaks, and the substrate it hid shows through"
area: hazards
owner: Oleksandr Derechei
tags: [modularity, abstraction, maintainability, code-smell]
status: stable
aliases: [law of leaky abstractions, abstraction leak, leaky abstractions, abstraction leaks, the abstraction leaks, ORM leaky abstraction]
solves: ["the library works right up until it does not, and then I have to learn what it was hiding", two queries that return the same rows perform completely differently and the code looks identical, "the client wrapper hides the network, so a remote call looks local until it hangs with no timeout", debugging this means opening three layers I was told I would never need to understand, "the ORM is fine until a query is slow, and then nobody can explain why"]
asks: [How do I decide which lower-level failures my wrapper should expose to callers instead of pretending they cannot happen?, What is the saying about simple interfaces that can never fully conceal the messy details underneath them?, Why do I need to know how a tool works inside when it was meant to make things easy?, Our remote filesystem mount behaves like local disk until the network stalls; what is this kind of interface failure called?]
---

# Leaky Abstraction

An abstraction promises that what is underneath it does not matter, and then it matters. Callers who built on that promise meet a failure, or a cost, that the interface gave them no way to handle.

## What it is
<!--meta block=description-->

A **leaky abstraction** is a simple interface over a lower layer (its substrate) that it cannot hide completely. The layer below shows through, usually when something fails or runs slowly. The sign: the interface cannot explain a fault, so you read how the layer below works. It differs from a bug, because the abstraction does what it was built to do. But callers needed something that it hid, or came to depend on something that it let through.

## Explained
<!--meta block=explain-->

An abstraction can hide the details of the layer below, but not all of its failures and delays. A reliable data stream over a network hides lost and reordered packets by sending them again. It cannot hide a cut cable. Callers are written against the promise, so code that treats a remote file as a local one often has no timeout and no failure branch. When the network stalls, the fault shows at the top and its cause is layers below. You then have to learn the layer that the abstraction was meant to save you from. Closing every leak makes the interface as complicated as what it hides. So list the leaks, and ask which ones you can afford before you depend on it.

- **Wider interfaces.** Each failure you expose is one more case for callers, so expose only those they can act on.
- **Time to measure.** A signature seldom shows how slow a call is, so you have to measure it.

**Example.** A page lists 500 orders, each from a different customer, with the customer's name. The object mapper loads each customer on first access. On a developer's machine, 20 orders make 21 queries at 2 ms each, or 42 ms, and nobody notices. In production, 500 orders make 501 queries, about 1 s. One query that joins both tables takes around 15 ms. The mapper hid that each name lookup is a query. The team tells the mapper to fetch the customers with the orders on this page. It also raises an alarm when a request for this page runs more than 20 queries.

## How it happens
<!--meta block=causes-->

An abstraction models part of the layer below and leaves the rest out. Everyday use stays inside the part it models, so the gap can stay unseen until production meets a case outside it. Each form below is one such gap: a failure, a cost, a foreign format, or the edge of what the abstraction covers.

Most gaps stay because closing them widens the interface. Foreign names stay because passing them on needs no translation code. Most abstractions settle somewhere between hiding every failure and reporting every failure, and few write down where. Callers then have to guess.

```mermaid caption="What can the caller learn when the layer below fails? At step 4 the interface can return only a generic error or a long wait. At step 5 the caller must study a layer that it was told to ignore."
flowchart LR
    C["Caller, written against the promise"] -->|"1 ordinary call"| A["Abstraction"]
    A -->|"2 delegates"| S["Layer below"]
    S -->|"3 fails or is slow in a way the interface cannot express"| A
    A -->|"4 generic error, or a long wait"| C
    C -->|"5 debugging has to look here"| S
```

- **A failure it cannot prevent.** Reliable delivery over a network sends lost packets again, but it delivers nothing while the connection is down.
- **A cost it does not mention.** A query language such as SQL says which result you want, not how to get it. Two queries with the same result can run at very different speeds.
- **Remote presented as local.** A file on another machine reads like a local file, so the calling code has none of the timeout and failure handling that it needs.
- **Uneven speed presented as even.** Memory looks like one flat row of addresses, but the computer loads it in blocks. Reading a large two-dimensional array by rows or by columns looks the same in code, yet one can be much slower.
- **Foreign names and formats passed on.** A wrapper around another system returns that system's own field names and codes. Callers then depend on them, and a change there reaches every caller.
- **The abstraction stops at its own edge.** A C++ string class lets you join strings with `+`, but `"foo" + "bar"` does not compile. The two literals are character arrays, which the class does not cover.
- **Used beyond the work it models.** An abstraction that fits one workload is applied to another, where the layer below behaves differently. This is a [golden hammer](./golden-hammer.md), and it meets leaks that the first workload did not show.

## What it costs
<!--meta block=cost-->

- **You learn the layer below anyway, often during an incident.** The symptom is in one layer and the cause is in another. A tool that watches one layer seldom shows both.
- **Estimates come out too low.** The work looks like one function call. It turns out to include the handling of its failures and the tuning of its speed.
- **Callers grow defensive code.** Each caller adds the checks and retries that the abstraction was meant to make unnecessary, and no two callers do it the same way.
- **Knowledge concentrates in one person.** The person who last traced a fault through the leak is often the only one who can do it again. The next incident waits for them.

An abstraction can still be worth these costs, when its leaks are known, rare and cheap to handle.

## Getting out
<!--meta block=mitigation-->

Start with a list. Write down what the abstraction does not cover: how it can fail, what its calls cost, and the workload it was built for. Put the list beside the interface, or beside your own wrapper when the library is not yours. Then ask which of these leaks you can afford. Read the list again before you use the abstraction for a new kind of work.

For a failure that callers can act on, change the interface or wrap it. Set a [timeout](../patterns/distributed/resilience/timeout-deadline.md) on each remote call, and report the failure as a specific error, per [fail fast](../principles/fail-fast.md). A result type with a timeout case makes each caller deal with it, where the compiler checks that every case is handled. A raised exception names the failure, but most languages let a caller ignore it, so test that path. After a timeout the remote work can still have happened, so retry only what is safe to repeat. Leave the other failures in the list.

For a cost, give callers a way to control it. An abstraction over a query language can offer eager loading, which fetches related rows in advance, and batching. Let a caller write the raw query when those are not enough. A raw query skips what the abstraction adds, such as access filters. Keep raw queries in one place and apply those rules there.

Measure to find where callers need that control. [Distributed tracing](../patterns/distributed/resilience/distributed-tracing.md) shows the queries of one request, when the database client records each query. A count that climbs with the number of rows points to one lookup per row, which is the [N+1 Query](./n-plus-1-query.md) hazard. If the count stays flat and the request is slow, read the plan of its slowest query. For a slow step inside one process, use a profiler. Then change what it finds, such as the order in which the code reads a large array, and measure again. Test with as much data as production has, because a small set hides the cost.

When you choose between two abstractions, compare their lists first. Drop one whose leaks you cannot afford. If both remain and both do the job, [keep it simple](../principles/kiss.md) and take the one with fewer layers to learn when it fails. For an external system with a foreign model, put an [anti-corruption layer](../patterns/ddd/acl.md) in front. It translates names and shapes in one place, so a change in the external system is repaired once, as long as the mapping is complete. Delays and outages still pass through it, so its calls need the timeout too.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Fetch the customers with the orders** — A page lists 500 orders, each from a different customer. The mapper loads each customer's name on first access. That is 501 queries and about 1 s. Tell the mapper to fetch both in one join, which takes around 15 ms. Raise an alarm when a request for this page runs more than 20 queries. The cost: each list page must declare what it loads.
- **Put the timeout in the interface** — A remote [proxy](../patterns/gof/structural/proxy.md) makes a network call look local, so callers forget the failure branch. Set a [timeout](../patterns/distributed/resilience/timeout-deadline.md) and return a result type with a timeout case. Where the compiler checks every case, each caller must decide what to do. The cost: a wider interface, so expose only the failures that a caller can act on.
- **Write down what the promise does not cover** — A reliable data stream promises order and resending, not a working connection. State that limit beside the interface, so callers write the branch for a dropped connection. The cost: callers learn that part of the layer below while they design, instead of during an incident.
- **Measure cost at the boundary** — A signature seldom shows what a call costs. Record the time and the number of queries of each request with [distributed tracing](../patterns/distributed/resilience/distributed-tracing.md). A query count that grows with the rows points to a hidden lookup per row. Tracing finds the leak but does not prevent it, so follow it with a fix such as eager loading.

### Bad
<!--meta polarity=bad-->

- **Treat a remote file as a local one** — Code reads a remote file through an interface that looks like local disk. It has no timeout and no failure branch, because nothing in the interface suggests them. When the network stalls, the caller can hang. The team then has to learn the remote file system during the incident.
- **Judge the mapper on a developer's machine** — Each order has a different customer. With 20 orders, the mapper runs 21 queries at 2 ms each, or 42 ms. Nobody notices. The same code meets 500 orders in production, runs 501 queries and takes about 1 s. The small test data hid the cost.
- **Close every leak** — You add a setting for each failure and each cost of the layer below. The interface becomes as complicated as that layer, so callers learn both and pay for the extra one. Expose what callers can act on, and write down the rest. Leave a way to reach the layer below.

## Use cases
<!--meta block=usecases-->

- **Reviewing a remote call that looks local** — A [proxy](../patterns/gof/structural/proxy.md) or [repository](../patterns/enterprise/repository.md) can hide a network or a database. Check that each call has a timeout and that its caller handles the failure, because the interface does not remind them.
- **An error whose cause is layers below** — The caller gets a generic error when the layer below fails. Report the real failure as a specific error, per [fail fast](../principles/fail-fast.md), so that the caller can decide what to do.
- **A page slows as data grows** — Development is fast and production is slow. Count the queries of one request. If the count grows with the rows, suspect that the [data mapper](../patterns/enterprise/data-mapper.md) loads a related object for each row. If it stays flat, read the plan of the slowest query.
- **Choosing between two abstractions** — List the leaks of each one. Drop an abstraction whose leaks you cannot afford. If both remain and both do the job, take the one with fewer layers to learn when it fails, per [Keep It Simple (KISS)](../principles/kiss.md).
- **Wrapping an external system with a foreign model** — Without a boundary, its names and shapes spread to every caller. Put an [anti-corruption layer](../patterns/ddd/acl.md) in front, so they are translated in one reviewed place. Its delays and outages still reach you, so set a timeout there.

## In production
<!--meta block=wild-->

- **[Joel Spolsky, The Law of Leaky Abstractions](https://www.joelonsoftware.com/2002/11/11/the-law-of-leaky-abstractions/)** — 2002; the essay that stated the law, with examples from networks, databases and remote files. {#wild-spolsky-2002}
- **[Waldo and others, A Note on Distributed Computing](https://waldo.scholars.harvard.edu/publications/note-distributed-computing)** — 1994; making a remote call look local hides delay and the failure of one side. {#wild-waldo-1994}
- **[Rails 6.1 strict loading](https://guides.rubyonrails.org/6_1_release_notes.html)** — 2020; when enabled, raises an error on lazy loading, so a test that triggers a hidden query fails. {#wild-rails-strict-loading-2020}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Golden Hammer](./golden-hammer.md) — Reaching for one abstraction beyond its range creates a leak

**Mitigated by**

- [Keep It Simple (KISS)](../principles/kiss.md) — When two abstractions both do the job, the one with fewer layers leaves less to learn when it fails
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — Ends the wait on a hidden remote call, so the interface can report a failure that a caller can handle
- [Fail Fast](../principles/fail-fast.md) — Reports what failed in the layer below, where it failed, so the caller does not get only a generic error
- [Anti-Corruption Layer](../patterns/ddd/acl.md) — Translates a foreign model in one reviewed place, so its names and shapes do not spread to every caller
- [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) — When the leak is a hidden cost, the time and number of calls in each layer show where it is; tracing does not prevent it

**Threatens**

- [Repository](../patterns/enterprise/repository.md) — It presents a collection but hides queries, latency and failures
- [Data Mapper](../patterns/enterprise/data-mapper.md) — Object access hides the SQL, so cost and failures show through
- [Proxy](../patterns/gof/structural/proxy.md) — A remote proxy makes a network call look local, with no timeout or failure branch
- [Bridge](../patterns/gof/structural/bridge.md) — When the interface cannot express what a client needs, the client can cast to a concrete implementor and lose the split

<!-- relationships:end -->
