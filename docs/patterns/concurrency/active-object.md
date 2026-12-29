---
title: Active Object
description: "A call becomes a queued request that the object's own thread runs, and the caller gets a future back"
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, asynchrony, isolation]
status: stable
aliases: [method request queue, async method proxy, active object pattern, future-returning proxy]
solves: [every caller waits while one slow method runs on a shared object, I need all changes to the state of an object to happen on one thread without locks, a method call should return at once and give me the result later, many threads call one device or file handle and the calls must run in order]
asks: [How do I give one object a private worker thread so callers never block when they invoke its methods?, What is it called when a proxy turns method invocations into messages that the object's own scheduler executes serially?, How can I ask a busy part of my program for something and pick up the answer later?, Our logger holds a mutex during slow disk writes; how can invocations be enqueued in-process without full actors?]
---

# Active Object

An object that owns a thread and a queue. Callers invoke its methods, the calls queue as requests, and the object's thread runs them one at a time. Each caller gets a future back.

## What it is
<!--meta block=description-->

A caller that invokes a slow method on a shared object blocks until the method finishes. The object also needs a lock, so that two callers do not corrupt its state. An active object decouples the call from the run. The call becomes a queued request, and a private thread runs requests one at a time. The caller gets a future (a handle to a result that is not ready yet) at once.

## Explained
<!--meta block=explain-->

An active object gives an object its own thread of control. A caller invokes a method, and the proxy wraps the call as a request, queues it and returns a [future](./future-promise.md) at once. A scheduler thread inside the object runs the requests one at a time against private state. That state needs no lock, and a call does not wait for a slow method while the queue has room. Choose an active object over a [mutex](./mutex.md) when callers must not block on the object. Choose it over the [actor model](./actor-model.md) when callers share one process and you need no addresses, supervision or distribution.

- **Queue hop.** Every call pays an enqueue and a thread switch, microseconds instead of nanoseconds. Keep tiny hot methods out of it.
- **Head-of-line blocking.** One slow request delays every request behind it. Run slow I/O on another thread or pool.
- **Hidden overload.** An unbounded queue grows while latency climbs. Bound it and choose what a full queue does.

**Example.** A logger object writes to disk in 5 ms, so its thread serves at most 200 writes a second. Callers call it 500 times a second in total. Each call costs the caller roughly 1 microsecond on a typical machine, because it only enqueues. The queue grows by 300 requests a second. With a bound of 1,000 it fills in about 3 seconds, and callers then block or get a rejection. The cost is that you now own an overload policy, which a plain lock would have hidden behind slow callers.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a call reach the object's thread without blocking the caller? Steps 1 to 3 finish at once while the queue has room, and the scheduler in steps 4 to 6 is the only code that touches the state."
flowchart LR
    C["Caller threads"]
    subgraph AO["Active object"]
        P["Proxy"]
        Q[("Request queue")]
        S["Scheduler thread"]
        ST[("Private state")]
    end
    F["Future"]
    C -->|"1 call method()"| P
    P -->|"2 enqueue request"| Q
    P -->|"3 return future"| C
    S -->|"4 dequeue next request"| Q
    S -->|"5 run it on the state"| ST
    S -->|"6 set result"| F
    C -->|"7 get result later"| F
```

```mermaid caption="What happens when two callers invoke the object at once? Both return immediately, and the scheduler runs their requests in arrival order, so the state is never touched by two threads."
sequenceDiagram
    participant A as Caller A
    participant P as Proxy
    participant S as Scheduler
    participant B as Caller B
    A->>P: write("x")
    P-->>A: future A
    B->>P: write("y")
    P-->>B: future B
    S->>S: run request A
    S-->>A: future A resolved
    S->>S: run request B
    S-->>B: future B resolved
```

## Variations
<!--meta block=variations-->

- **Method request object** — Each call is packaged as a command object that holds its arguments and a slot for its future. The scheduler can then reorder, merge or drop requests before it runs them.
- **Priority scheduler** — The queue is ordered by priority or deadline instead of arrival. Urgent calls run first, and a low-priority request can starve unless you age it.
- **Guarded requests** — A request carries a guard, and the scheduler skips it until the guard is true, for example a buffer-not-full check. It replaces the condition variables of a [monitor object](./monitor-object.md).
- **One thread, many objects** — Several active objects share one scheduler thread or a small pool. Ten thousand objects then do not cost ten thousand threads. With a pool, pin each object to one worker or give it a strand (a per-object serial queue). Otherwise two workers can run its requests at once, and the state needs a lock again.
- **Fire and forget** — The proxy returns nothing and the caller never waits. It suits logging and notifications, and failures then need a separate channel.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Callers do not wait for the method to run** — a call costs one enqueue until the bounded queue is full.
- **No lock around the state** — one thread touches it, so the body of every method reads as single-threaded code.
- **Callers see a plain method API** — the proxy hides the queue and the thread, so callers keep ordinary typed calls and futures.
- **Order is explicit** — requests run in queue order, which gives a clear place to add priorities or batching.

### Cons
<!--meta polarity=con-->

- **One slow request delays all the ones behind it** — this is [head-of-line blocking](../../hazards/head-of-line-blocking.md). Put slow I/O on another thread or pool.
- **An unbounded queue hides overload** — memory grows while latency climbs, so bound the queue and decide what a full queue does.
- **Each call pays a queue hop and a thread switch** — a call that was 50 ns becomes microseconds.
- **Stack traces stop at the proxy** — the failure surfaces on the future, so log the request origin when you enqueue.
- **A request that waits on a future from its own object deadlocks** — the scheduler thread waits for itself. Chain with callbacks or return the future instead.
- **A crashed scheduler strands queued futures** — catch exceptions in the loop and resolve each future with the error. Decide whether pending requests drain or are cancelled on close.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Many callers share one stateful object** and a slow method must not block them.
- **The object wraps a resource that wants one writer**, such as a file, a device or a connection.
- **Callers need a result later**, and a future fits better than a callback.
- **You want method bodies with no lock** and can pay one queue hop per call.

### Avoid when
<!--meta polarity=avoid-->

- **A method is a few instructions long** — a [mutex](./mutex.md) costs far less than a queue hop and a thread switch.
- **Callers need the answer before they continue** — a synchronous call through a queue only adds latency.
- **Each caller can own its data** — [thread confinement](./thread-confinement.md) needs no queue at all.
- **You need addressable, supervised, distributed workers** — the [actor model](./actor-model.md) gives you addresses and failure handling.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A shared logger with a bounded queue** — Each caller only enqueues, so no handler waits on the disk. At 500 calls a second against 200 writes a second, a 1,000 bound fills in about 3 seconds. Decide up front whether a full queue blocks or rejects.

- **A connection object shared by many request handlers** — Each call returns a [future](future-promise.md) at once. Requests chain one after another, so the connection runs one query at a time and each body needs no lock. In a single-threaded runtime the gain is ordering, not a free thread: the query must be async, or it stalls every caller. On close, drain or cancel what is still queued.

  ```typescript
  class ConnectionProxy {
    private tail: Promise<unknown> = Promise.resolve(); // the request queue
    private pending = 0;
    constructor(private conn: Connection, private limit = 1000) {}

    query(sql: string): Promise<Row[]> {
      if (this.pending >= this.limit) return Promise.reject(new Error("queue full"));
      this.pending++;
      const run = this.tail // starts only after the previous query settles
        .then(() => this.conn.query(sql)) // async, so the event loop stays free
        .finally(() => this.pending--);
      this.tail = run.catch(() => {}); // a failure rejects only this future
      return run;
    }
  }
  ```

- **A bounded buffer with guarded requests** — Each put request carries a buffer-not-full guard, and the scheduler skips it until the guard is true. Callers return at once with a future, instead of waiting inside a [monitor object](monitor-object.md)'s lock for space.

### Bad
<!--meta polarity=bad-->

- **A counter increment behind a queue** — The method is a few instructions long. The queue hop and thread switch turn a 50 ns call into microseconds. Guard a tiny method with a [mutex](mutex.md) instead, which costs far less.
- **A caller that waits on the future right away** — The caller enqueues, then blocks on the result before it does anything else. The call is synchronous in effect, and the queue only adds latency. Call the object directly under a lock, or give the caller work to do before it reads the future.
- **A request that waits on its own object** — A running method calls a second method of the same object and waits on its future. The second request sits in the queue behind the first, so the scheduler thread waits for itself and deadlocks. Chain the second call with a callback, or return its future to the caller.
- **An unbounded queue in front of a slow method** — Callers enqueue faster than the thread drains, and nothing pushes back. Memory and latency climb unseen until the process runs out of memory. Bound the queue and choose what a full queue does, as the [unbounded queue](../../hazards/unbounded-queue.md) hazard describes.

## Use cases
<!--meta block=usecases-->

- **An order service that shares one label printer** — Each order handler enqueues a label and moves on while the queue has room. A slow print does not stall the handler. One thread drives the printer, so two labels never mix. Labels still in the queue are lost if the process crashes.
- **Order emails that no caller waits for** — The proxy returns no future, so a failed send reaches nobody by default. Send each failure to a separate channel, such as an error log with an alert.
- **Urgent calls that must run before earlier ones** — Order the queue by priority or deadline instead of arrival. Age low-priority requests, or they starve while urgent ones keep arriving.
- **Requests worth merging before they run** — Package each call as a request object. The scheduler can then merge, reorder or drop requests before it runs them.
- **A game server with one object for each player** — Let thousands of active objects share one scheduler thread or a small pool. With a pool, pin each object to one thread, so its state needs no lock. A slow request then delays every object on that thread.
- **Slow I/O behind an object with fast methods** — Hand the slow I/O to another thread or pool. Keep the scheduler thread for the state.

## Code sketch
<!--meta block=sketch-->

```go summary="Go — a counter stands in for an object with slow methods; its goroutine owns the state and returns futures"
var errFull = errors.New("queue full")

type req struct {
	delta int
	reply chan int // the future: resolved once, read once
}
type Counter struct{ in chan req }

func NewCounter() *Counter {
	c := &Counter{in: make(chan req, 64)} // bounded queue
	go func() {
		n := 0 // private state: one goroutine owns it, so no lock
		for r := range c.in {
			n += r.delta // stands in for slow work; a real counter needs only a mutex
			r.reply <- n
		}
	}()
	return c
}

// Add returns at once; the caller reads the future when it needs the value.
func (c *Counter) Add(d int) (<-chan int, error) {
	r := req{delta: d, reply: make(chan int, 1)}
	select {
	case c.in <- r:
		return r.reply, nil
	default:
		return nil, errFull // bounded: a full queue rejects; a plain send would block
	}
}

// Close stops the goroutine after queued requests drain; Add after Close panics.
func (c *Counter) Close() { close(c.in) }

func main() {
	c := NewCounter()
	defer c.Close()
	f1, _ := c.Add(1) // both enqueue without waiting
	f2, _ := c.Add(10)
	fmt.Println(<-f1, <-f2) // 1 11
}
```

## In the wild
<!--meta block=wild-->

- **ACE (Adaptive Communication Environment)** — The C++ origin implementation from Douglas Schmidt, still released (8.x); `ACE_Activation_Queue` and `ACE_Method_Request` implement the pattern. {#wild-ace}
- **Swift actors** — Since Swift 5.5 (2021). Each actor runs one piece of code at a time, but other calls can interleave where a method awaits. {#wild-swift-actors}
- **Chromium SequenceBound** — Current in Chromium base; binds an object to one sequence, and `AsyncCall()` posts each method call there, returning results through `Then()`. {#wild-chromium-sequencebound}
- **Qt queued connections** — Current in Qt 6. A `QObject` moved to a worker thread runs queued slots in its event loop, one at a time. {#wild-qt-queued-connections}

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Hand method calls to one owning thread through a queue and get futures back. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Future / Promise](./future-promise.md) — Each call returns a future (a handle to a result that is not ready yet) that the scheduler thread resolves
- [Channels](./channels.md) — A bounded channel can serve as the request queue and a one-slot channel as the future

**Alternative to**

- [Actor Model](./actor-model.md) — Both give state one owning thread; this one exposes ordinary typed method calls and futures
- [Mutex](./mutex.md) — Moves the shared state behind a queue and one thread, so callers never block on a lock
- [Monitor Object](./monitor-object.md) — Adds a queue and a thread, so callers return at once instead of waiting inside the lock
- [Thread Confinement](./thread-confinement.md) — Confines state to one thread and lets callers reach it through a queued request

**Requires**

- [Command](../gof/behavioral/command.md) — Queues method calls as command objects

**Exposed to**

- [Synchronous I/O](../../hazards/synchronous-io.md) — Can fall into synchronous io when a scheduler thread that blocks on one call stalls every queued method request
- [Head-of-Line Blocking](../../hazards/head-of-line-blocking.md) — One slow request on the single scheduler thread holds every queued request behind it
- [Unbounded Queue](../../hazards/unbounded-queue.md) — An unbounded request queue turns overload into growing memory and latency
- [Deadlock](../../hazards/deadlock.md) — A request that waits on its own object's future deadlocks: the scheduler thread waits for itself

<!-- relationships:end -->
