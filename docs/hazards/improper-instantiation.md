---
title: Improper Instantiation
description: "Rebuilding a shareable, expensive client on every request"
area: hazards
owner: Oleksandr Derechei
tags: [performance, lifecycle, resource-management, throughput]
status: stable
aliases: [new client per request, socket exhaustion, ephemeral port exhaustion, HttpClient per request, client created in handler]
solves: [we run out of sockets under load on a server that is not busy, a new HTTP client is created for every request, the profiler says most of the time goes into constructors, errors about too many open files appear only in production, throughput plateaus and latency multiplies once concurrency rises]
asks: [How do I stop paying for a fresh TLS handshake each time my code calls another API?, What is the mistake called where code creates and throws away a connection-holding object that was meant to be shared?, "Is it bad to make a new connection object every time someone visits, instead of making one and keeping it?", Thousands of connections sit in TIME_WAIT while CPU is low; should our HTTP clients be singletons with pooled connections?]
---

# Improper Instantiation

An object built to be created once and shared, such as a client for a remote service, is instead created and discarded on every request. The setup cost is paid over and over, and the resources it quietly holds are consumed faster than the system can release them.

## What it is
<!--meta block=description-->

Improper instantiation is creating a new copy, on every request, of an object built to be created once and shared. It is usually a client for HTTP, a database, a queue or a cache. Two signs point to it. Every call opens a new connection, and under load calls fail with port exhaustion while the CPU looks idle. Its defining trait is the lifetime: the object is designed to outlive the request, but the code discards it with the request.

## Explained
<!--meta block=explain-->

Client objects for HTTP, databases, queues and caches look small, but each one holds a pool of open connections and their negotiated sessions. Create one per request, and every request pays to build that state again. It also leaves a used port behind, because the operating system keeps the port of a closed connection reserved for a time. Under steady load, these ports can run out faster than the system frees them. Calls then fail with exhaustion errors while nothing looks busy. Exhaustion needs a sustained rate of calls, so a short functional test does not show it. The repeated handshake shows at any load, in a trace of a few calls. Where the remote service limits connections, set a cap on the pool inside the shared client.

- **Shared settings.** Every caller shares one object, so set its configuration once at startup.
- **Concurrency safety.** A shared object must be safe for concurrent use; check that its documentation says so.

**Example.** A service calls a payment API at 500 requests a second and builds a new HTTP client for each call. Each new connection adds an 80 ms handshake, and its port stays reserved for about 60 s after close. Linux has about 28,000 such ports by default for one remote address and port, so they are used up in 56 s. Calls then fail until the first ports come free at 60 s, and the cycle repeats: about one call in 15 fails. One client created at startup keeps a pool of at most 50 connections. If a call takes 50 ms, about 25 connections are in use at once, so 50 is enough.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why do calls fail while the CPU is idle? A closed connection keeps its port for about 60 s. At 500 new clients a second that needs 30,000 ports, and Linux has about 28,000 by default for one remote address and port. One shared client keeps at most 50 connections open."
flowchart LR
    R["500 requests a second"] -->|"new client per request"| N["New connection and handshake"]
    N -->|"client closed"| T["Port held about 60 s after close"]
    T -->|"30,000 needed, about 28,000 exist"| X["Ports run out: some calls fail, CPU idle"]
    R -->|"one shared client"| P["Pool of at most 50 connections"]
    P -->|"reused on every call"| F["Socket count stays at 50 or below"]
```

- **A good habit is applied to the wrong object.** Closing a file handle as soon as you finish is right. A shared client is designed to stay open, so closing it after each request throws away its connections.
- **Cleanup syntax invites disposal.** A construct that closes the object at the end of the block, such as `using` in C#, looks careful. The object then lives for one request, and nobody decided that.
- **The source does not show the cost of construction.** Creating the object is one line. It looks the same when it fills a small structure and when it leads to a new connection and session.
- **Sharing is avoided because of thread safety.** One instance per request is safe from other requests. People then skip the check whether the type supports concurrent use, which its documentation often answers.
- **The container's default lifetime is kept.** In a framework that wires dependencies, the registration decides the lifetime. Some containers, such as Google Guice, build a new instance each time unless you say otherwise. A client registered with no lifetime is then built again and again.
- **Tests usually miss it.** Exhaustion needs a sustained rate of calls, and a functional test makes too few. It then appears first in production, at a traffic level that nobody tested.
- **Client built inside the handler.** A client created in the body of the handler, not in startup code, is built again on every call. This is common in serverless functions.

## What it costs
<!--meta block=cost-->

- **Setup is paid per request instead of once.** The connection, the session and the configuration are set up again on every call. For a short call, the setup can take longer than the work itself.
- **Ports and sockets run out.** The port of a closed connection stays reserved for a time, so one connection per request can use them all. New calls then fail on a machine that is not busy.
- **Throughput stops rising while response time climbs.** This happens when building the object is heavy work that keeps a CPU core or a thread busy. Once all of them are busy with setup, more load only adds waiting. A handshake alone adds a fixed cost, such as 80 ms, to each call.
- **Garbage collection works harder.** In managed runtimes such as the Java virtual machine, short-lived clients and their buffers fill the heap.
- **The remote service pays too.** Each new connection costs it a handshake and often an authentication. A caller that reconnects per request can use more of its capacity for setup than for the requests.

## Getting out
<!--meta block=mitigation-->

Match the lifetime to the object's design, and read its documentation to find it. Create a client that is meant to be shared once at startup, and use it for the life of the process. That is the **[Singleton](../patterns/gof/creational/singleton.md)** lifetime, whether or not you use that pattern. Do not put the client in a block that closes it. In a serverless function, create it outside the handler, so that later calls on the same running instance reuse it. Each running instance still has its own connections, so count all of them against the remote limit.

A shared client stays for the life of the process, but its connections must not. It can keep the old address after a DNS change, because some clients look the name up only when they open a connection. Limit how long a connection lives. In .NET (the Microsoft platform for C#), set `PooledConnectionLifetime` on `SocketsHttpHandler`, which has no limit by default. Some objects need another lifetime. Clients from the .NET `IHttpClientFactory` are short-lived by design, because the factory reuses the handlers that hold the connections. Where an object is expensive and two callers cannot use it at once, keep a bounded set alive and lend them out. An **[Object Pool](../patterns/gof/extra/object-pool.md)** spreads the construction cost across many uses, and its size caps how many exist in the process.

Write the lifetime down as a decision. **[Dependency Injection](../patterns/gof/extra/dependency-injection.md)** puts it in one registration that a reviewer can read: singleton, pooled or per-request. State it there, and do not rely on the default of the container. The opposite mistake is also dangerous. An object meant for one request, registered as a singleton, can carry one user's data into the next user's request.

Share an object only if its documentation says that it is safe for concurrent use. Set its configuration at startup and do not change it afterwards. Settings that are changed per call on a shared instance cause a [Race Condition](./race-condition.md). Where the settings differ, create one client for each group of settings, not one per request. The client is shared, but a single database connection is not: borrow one from the client's pool and return it when the query is done. Make the pool large enough for the peak number of concurrent calls. The pools of all processes together must stay under the remote limit; if both do not fit, the limit wins and callers wait.

Verify the fix by counting connections, not by reading the code. Run a load test with a sustained rate of calls, and count the machine's connections to the remote address, with the `TIME-WAIT` state included. On Linux, `ss -tan` lists them. A count per process can miss these, because the process has already closed them. With a shared client, the count stays near the cap of the pool or below it. If the pool has no cap, the count follows the number of concurrent calls. A count far above that, which grows with the request rate, means that connections are still not reused. Without a load test, trace a few calls in a row: a new handshake on each one means that the fault is still there. If the pool has a cap, requests now queue for it, so watch for [Connection Pool Exhaustion](./connection-pool-exhaustion.md) next.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Build one client at startup** — A service calls a payment API 500 times a second. Create one HTTP client when the process starts and keep it. A pool of 50 connections is enough when a call takes 50 ms, because about 25 are in use at once. The 80 ms handshake is paid once per connection, not once per call. The cost: callers share one configuration, and they wait when all 50 connections are busy.

  ```typescript
  // built once, when the module loads
  const payments = createHttpClient({ maxConnections: 50 });

  export async function charge(order: Order) {
    // every request reuses the same client and its open connections
    return payments.post("/charges", order);
  }
  ```

- **Share a capped pool** — A database accepts a limited number of connections. Keep a bounded set open and lend them out through an [object pool](../patterns/gof/extra/object-pool.md), instead of opening one per request. Make the pool large enough for peak concurrent calls. The pools of all processes together must stay under the database's limit. The cost: when every connection is lent out, the next caller waits.

- **Declare the lifetime in the container** — Register the client once as a shared instance through [dependency injection](../patterns/gof/extra/dependency-injection.md). A reviewer can then read the lifetime in one line. A handler that asks for the client gets the shared one. The cost: the shared object must be safe for concurrent use, so check that its documentation says so.

### Bad
<!--meta polarity=bad-->

- **A new client for every request** — A service calls one API at 500 requests a second, with a new HTTP client per call. Each closed connection keeps its port for about 60 s. Linux has about 28,000 ports by default for one remote address and port, so they are gone in 56 s. Calls then fail in bursts, about one in 15, while the CPU looks idle. You look for a load problem that is not there.
- **Trusting a test with one caller** — A test sends a few requests one at a time and passes. It makes too few calls to use up the ports, so the defect reaches production. Run a load test with a sustained rate of calls, and count the machine's connections to the remote address. A count at or below the cap of the pool is healthy. One far above it, which grows with the request rate, means connections are still not reused.
- **Sharing a client that is not safe to share** — You make the client a single shared [singleton](../patterns/gof/creational/singleton.md) and do not read its documentation. If the client is not safe for concurrent use, parallel callers overwrite each other's state and get wrong results. The ports no longer run out, but now some answers are wrong. Check the documented lifetime and thread safety before you share.
- **Changing settings on the shared client per call** — One handler changes the timeout on the shared client to suit its own call. If the library allows the change, every other caller now runs with that timeout, because they all hold the same object. Set the configuration once at startup. Build one separate client, also at startup, for the callers that need different settings.

## Use cases
<!--meta block=usecases-->

- **Calls fail under load while the CPU is idle** — Errors name socket or port exhaustion, yet nothing looks busy. Look first for a client built per request, then for connections that the code opens and never closes. More machines add ports but leave the fault in place.
- **Every request pays a connection handshake** — Per-call latency carries a fixed setup cost at any load. A client built per call is a likely cause, and sharing one leaves that cost only on the first call of each connection. If the handshakes stay, check that both sides keep connections open.
- **A service calls an outside HTTP API on each request** — A typical case is a checkout service that calls a payment API per order. Create the client once at startup and reuse it. The number of open connections then follows concurrent calls, up to the cap of the pool.
- **A database or cache caps its connections** — The remote side refuses connections past a limit. Share a capped [object pool](../patterns/gof/extra/object-pool.md) and size it for peak concurrent calls. Add up the pools of every process, and keep that total under the limit, even if callers then wait.
- **A review finds a client constructor inside a handler** — The constructor sits where it runs once per request. First check that the documentation says the client is safe for concurrent use. Then move it into a [dependency injection](../patterns/gof/extra/dependency-injection.md) registration with a shared lifetime. State that lifetime, and do not rely on the default of the container.

## In production
<!--meta block=wild-->

- **[Simon Timms on `HttpClient`](https://www.aspnetmonsters.com/2016/08/2016-08-27-httpclientwrong/)** — 2016; a production server averaged about 4,000 sockets and services failed; one shared client brought that under 400. {#wild-timms-2016}
- **[Azure Architecture Center, Improper Instantiation antipattern](https://learn.microsoft.com/en-us/azure/architecture/antipatterns/improper-instantiation/)** — current; names the hazard, with an `HttpClient` built per request as its first example. {#wild-azure-antipattern-2017}
- **[IHttpClientFactory and PooledConnectionLifetime, .NET Core 2.1](https://learn.microsoft.com/en-us/dotnet/fundamentals/networking/http/httpclient-guidelines)** — 2018; the factory reuses connection handlers, and the setting replaces old connections, so DNS changes take effect. {#wild-dotnet-core-21-2018}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Connection-Pool Exhaustion](./connection-pool-exhaustion.md) — Once the client is shared, its bounded pool becomes the next bottleneck
- [Race Condition](./race-condition.md) — Per-call settings on a shared client race between requests

**Mitigated by**

- [Singleton](../patterns/gof/creational/singleton.md) — A client designed to be shared is built once at startup and used for the life of the process
- [Object Pool](../patterns/gof/extra/object-pool.md) — Where the object cannot be shared, keep a bounded set alive and lend them out
- [Dependency Injection](../patterns/gof/extra/dependency-injection.md) — One registration with a shared lifetime gives every handler that asks for the client the same one

<!-- relationships:end -->
