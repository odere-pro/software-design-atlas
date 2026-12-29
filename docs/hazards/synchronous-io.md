---
title: Synchronous I/O
description: "A thread sits blocked while I/O completes, doing no work"
area: hazards
owner: Oleksandr Derechei
tags: [performance, asynchrony, throughput, resource-management]
status: stable
aliases: [blocking I/O, blocking calls]
solves: [requests queue while the CPU idles and every thread sits waiting on a disk read or a network call, every worker thread is parked on the same call in the thread dump, adding more threads is the only thing that helps and it stops helping, a slow dependency turns into timeouts on unrelated endpoints, the server reports it is out of capacity on a machine that is not busy]
asks: [How do I serve thousands of simultaneous slow database calls without needing an operating system thread for each one?, What is the problem called when a server is full but not busy because its workers only wait for replies?, Why is my server slow when the computer is hardly working and is just waiting for answers?, Our 200-thread pool saturates at five percent CPU on slow queries; should we adopt virtual threads or an event loop?]
---

# Synchronous I/O

A thread issues an I/O call and then waits, holding its stack and its memory but consuming no processor, until the answer arrives. The number of requests in flight is capped by how many threads the process can afford, not by how much work it can do.

## What it is
<!--meta block=description-->

Synchronous I/O blocks the calling thread until a read, a remote call or a queue take completes. The thread can serve no one else meanwhile. You see a system that is full but not busy: CPU stays low while requests queue. A thread dump shows nearly every worker parked in the same read or remote call. The defining trait is that the waiting, not the work, uses up the threads.

## Explained
<!--meta block=explain-->

A blocking call is fine when waits are microseconds and callers few. When waits reach milliseconds and callers reach thousands, the threads run out long before the processor does. The system is then full but not busy. A bigger pool of operating-system threads only moves the ceiling, since each thread costs memory and scheduling. So free the thread during the wait. Where the runtime has lightweight threads (Java virtual threads, Go goroutines), keep the blocking code. Elsewhere, use non-blocking calls. They usually run on a [reactor](../patterns/concurrency/reactor.md): a few event threads that wait on many sources and handle each event when it is ready. A reactor can hold tens of thousands of open connections. There, run a library that can only block on its own bounded pool, a [bulkhead](../patterns/distributed/resilience/bulkhead.md), so that it cannot stall the event threads. A [future](../patterns/concurrency/future-promise.md) is a placeholder for a result that is not ready yet.

- **Clarity.** Non-blocking code runs its next step in a callback. Stack traces often lose the request's path, so carry a correlation id.
- **Moved bottleneck.** Unblocked threads send more concurrent calls downstream, so cap in-flight calls and set a deadline on each.

**Example.** A service has 200 request threads, and each request blocks 200 ms on a database call. It finishes 200 / 0.2 = 1,000 requests a second. Traffic reaches 1,200 a second, which needs 240 threads. Requests queue while the processor sits near 5%, because the 200 ms is almost all waiting. If the database slows to 1 s, capacity falls to 200 a second. With non-blocking calls or lightweight threads, the 240 calls in flight no longer hold 240 operating-system threads. The service keeps up if the database and its connection pool can take 240 calls at once. Cap the calls in flight at what the database can serve, and set a deadline on each.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does the pool empty while the machine is idle? Each worker is held for the whole round trip, at steps 2 and 3. Later arrivals wait for a thread, not for the processor, and time out at step 6."
flowchart TB
    A["Arriving requests"] -->|"1 · take a worker"| B["Worker thread pool<br/>fixed size"]
    B -->|"2 · issue the call and block"| C["Remote store or service"]
    C -->|"3 · answer, tens of ms later"| B
    B -->|"4 · worker freed"| D["Response"]
    A -->|"5 · no worker left"| E["Request queue grows"]
    E -->|"6 · wait exceeds the limit"| F["Timeouts, while the processor idles"]
```

- **Blocking is the obvious way to write a call.** Call, get an answer, use the answer: the code reads top to bottom and matches how the operation is described. The non-blocking version needs more code. Nothing in the source shows what the blocking version costs under load.
- **The result is genuinely needed next.** Where the following line depends on the value, waiting feels mandatory, and nothing inside the function shows that the thread need not wait.
- **The library offers nothing else.** A dependency exposing only blocking calls forces its callers to block, whatever the surrounding code intended.
- **A blocking call hides inside an asynchronous one.** A method whose signature promises not to block can still perform synchronous I/O inside. It then holds the thread that called it, and its callers do not know.
- **Small waits are assumed to stay small.** A call that was a local read when it was written keeps its blocking shape after the data moves behind a network. The wait can then grow from microseconds to milliseconds.

## What it costs
<!--meta block=cost-->

- **Concurrency is capped by threads, not by work.** The number of requests in flight cannot exceed the number of workers. A wait of tens of milliseconds then sets a ceiling on throughput. Spare processor cannot raise it; more threads, shorter waits or calls that free the thread can.
- **The machine idles while the queue grows.** Utilization stays low and requests still time out. The system looks under-loaded while it fails.
- **Each blocked worker holds memory it is not using.** Its stack stays allocated for the whole wait. A bigger pool therefore costs more memory, and more processor time for switching between threads.
- **It couples your availability to theirs.** A dependency that slows down exhausts your workers, so its latency becomes your outage. A blocked worker can also hold a pooled connection, which drains that pool too ([Connection-Pool Exhaustion](./connection-pool-exhaustion.md)). This is one way a slow service becomes a [Cascading Failure](./cascading-failure.md).
- **Latency jumps at the limit.** While a worker is free, latency is the dependency's latency. Once arrivals outrun what the pool can finish, the backlog grows every second, so the wait climbs until callers time out.
- **No deadline, no recovery.** A slow dependency returns its workers late. A dependency that never answers, such as a hung server, can hold each worker until the process restarts.

## Getting out
<!--meta block=mitigation-->

Separate the request's wait from the thread's wait. The request must wait for its answer, but the thread need not. Releasing the thread is the first move; a cap on calls in flight and a deadline on each complete it. Start with the call that most workers are parked in.

On a runtime with lightweight threads, keep the blocking code. Java 21 virtual threads and Go goroutines free the operating-system thread during a network wait. A call into native code still holds the operating-system thread, and so does a file read on Linux. Give such calls their own bounded pool if they can be slow. Before Java 24, blocking inside a `synchronized` block held the thread too.

On other runtimes, use the non-blocking version of the call. The operation is registered and the worker goes back to the pool. The next step runs when the answer arrives, so one worker can carry many requests in flight. A **[Future / Promise](../patterns/concurrency/future-promise.md)** names that pending answer.

Such calls usually run on a **[Reactor](../patterns/concurrency/reactor.md)**. Never run blocking work on its event threads: it stalls every request that the thread carries, not only its own. Search for hidden blocking calls in tests. BlockHound reports them on the Java virtual machine, and Node.js has the flag `--trace-sync-io`.

Wrapping a blocking call in an asynchronous signature does not remove the block; it moves it to another thread. On a bounded pool of its own, that contains a library you cannot change. It is a form of [Bulkhead](../patterns/distributed/resilience/bulkhead.md): the blocking work can fill its own pool without taking the workers that answer requests. The request thread must not block on the result, or one call holds two threads. Set the library's own timeout, such as its socket timeout, so that a hung call frees its pool thread. A reactor on Linux cannot wait for file reads. Give those that can be slow such a pool too, or use completion-based I/O, a [Proactor](../patterns/concurrency/proactor.md).

Not every blocking call needs a change: a short, uncontended call can cost more to hand off than to wait for, so measure first. Measure again when the data moves behind a network. To confirm the hazard, take a thread dump and look for workers parked in one read or remote call. Watch pool queue depth and pool-wait time while CPU stays low. Workers that wait for a lock or a pooled connection point to another hazard.

The bottleneck moves when you free the threads. In the same change, add a [Semaphore](../patterns/concurrency/semaphore.md) that caps concurrent calls, and a [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) on each one. On an event thread, never block while you wait for a permit: queue the call or refuse it. Size the cap with Little's Law: calls in flight = arrival rate x latency, as in the worked example. Set the cap a little above that figure, but never above what the dependency can serve. Size a bulkhead pool the same way. Bound the queue in front of either one, and reject on overflow.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Move millisecond waits off the request threads** — 200 threads that each block 200 ms on the database finish 1,000 requests a second. Traffic reaches 1,200 a second, and the runtime has no lightweight threads. The team switches to non-blocking calls on 4 event threads. The 240 calls in flight become 240 small records. The cost: the database now receives all 1,200 a second. Cap the calls in flight at what it can serve, and set a deadline on each.
- **Fence a blocking library into its own bounded pool** — Some client libraries offer no non-blocking call. In a service with event threads, run them on a separate pool with a bounded queue that rejects on overflow. A slow call then parks a pool thread, never the event thread. Set the library's own timeout, so that a hung call frees its pool thread. The cost: callers get refused once the pool and its queue fill.
- **Let the request wait, not the thread** — Make a non-blocking call that returns a future, the name for the pending answer. The thread goes back to the pool. The request still waits its 200 ms while the thread serves others. A future wrapped around a blocking call only moves the block. The cost: the next step runs in a callback, so carry a correlation id.
- **Keep blocking calls where waits are microseconds** — A short call from a few callers ties up too few threads to matter. Blocking code also stays simpler to debug. Measure the wait before you rewrite. Measure again if the call moves behind a network, where microseconds can become milliseconds.

### Bad
<!--meta polarity=bad-->

- **Grow the pool to match the traffic** — Traffic reaches 1,200 a second at 200 ms per call. The team raises the pool from 200 to 240 threads. That leaves no spare thread, each waiting thread holds a stack, and the ceiling only moves. If the database slows to 1 s, 240 threads serve 240 requests a second.
- **One blocking call inside an async path** — A handler on the event thread calls a library that blocks on a remote read. Every other request on that thread waits behind it. A handful of event threads stalled this way stop the service, because a few threads were serving everyone.
- **Unblock the threads and forget the dependency** — Non-blocking calls free the threads, so the service sends every request downstream with no limit. At 200 ms the database sees 240 concurrent calls instead of 200. If it slows to 1 s, 1,200 pile up at once. Cap in-flight calls and set a deadline on each.
- **A scheduler thread that blocks on one call** — An active object runs queued method requests on one scheduler thread. When one request blocks on a remote call, every queued request behind it waits too. One slow dependency then stalls callers that never touch it.

## Use cases
<!--meta block=usecases-->

- **Full but not busy** — Requests queue while the processor stays low. Take a thread dump. Nearly every worker parked in the same read or remote call points to waiting, not work, as the thing that used up your threads.
- **Sizing an in-flight cap or a bulkhead pool** — Multiply arrival rate by wait time. At 1,200 requests a second and 200 ms each, 240 calls are in flight. Set the cap a little above 240, but never above what the dependency can serve. At 1 s the sum gives 1,200: queue or refuse that demand, and keep the cap.
- **A slow dependency taking down its callers** — Workers blocked on a slow dependency stop serving everyone else, so its latency becomes the caller's outage. That outage then spreads upstream to whoever calls the caller.
- **Adopting a non-blocking framework with old client libraries** — Audit each library for calls that block. One blocking call on an event thread stalls every request on it, so move each such library onto its own bounded pool.
- **Reviewing a fan-out call** — A gather step that blocks one thread per branch holds each thread until its reply returns. Multiply branches by concurrent requests to see how many threads the step can hold.

## In production
<!--meta block=wild-->

- **[Dan Kegel, The C10K problem](https://www.kegel.com/c10k.html)** — 1999; set the goal of ten thousand clients per server and compared thread-per-client with non-blocking designs {#wild-c10k-1999}
- **[Cloudflare NGINX workers](https://blog.cloudflare.com/how-we-scaled-nginx-and-saved-the-world-54-years-every-day/)** — 2018; blocking file opens stalled the event loop until they moved to a thread pool {#wild-cloudflare-2018}
- **[Virtual Threads, OpenJDK proposal 444](https://openjdk.org/jeps/444)** — Java 21, 2023; a virtual thread that waits on the network frees its operating-system thread {#wild-jep444-2023}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Cascading Failure](./cascading-failure.md) — Exhausted workers turn a slow dependency's latency into the caller's outage, which then spreads upstream
- [Connection-Pool Exhaustion](./connection-pool-exhaustion.md) — Blocked workers hold connections, so the pool empties too

**Mitigated by**

- [Reactor](../patterns/concurrency/reactor.md) — A few threads wait on many I/O sources at once, so concurrency stops being capped by thread count
- [Future / Promise](../patterns/concurrency/future-promise.md) — Over a non-blocking call, it names the pending answer, so the request can wait while its thread serves others
- [Proactor](../patterns/concurrency/proactor.md) — Starting I/O without waiting for it keeps the loop thread free to serve other work
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Blocking calls get their own bounded pool, so they cannot use up the request workers

**Threatens**

- [Thread Pool](../patterns/concurrency/thread-pool.md) — A fixed pool of worker threads runs out when each one parks on a blocking call
- [Active Object](../patterns/concurrency/active-object.md) — A scheduler thread that blocks on one call stalls every queued method request
- [Scatter-Gather](../patterns/messaging/scatter-gather.md) — The gather step ties up a thread per outstanding branch while it waits for replies
- [Fork-Join](../patterns/concurrency/fork-join.md) — Fork-join workers parked on blocking calls leave cores idle while queued pieces wait

<!-- relationships:end -->
