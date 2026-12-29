---
title: Reactor
description: One loop dispatches events to their handlers
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, asynchrony]
status: stable
aliases: [event loop, event-driven I/O, non-blocking I/O, C10K problem, epoll loop]
solves: [my server falls over at a few thousand connections even though they are mostly idle, almost all my threads are parked waiting on a socket and doing nothing, every open connection costs a megabyte of stack and memory is what runs out first, the machine burns its CPU on context switches rather than on my actual work, I want to watch a pile of sockets and timers in one place without a thread for each]
asks: [How do I handle ten thousand open sockets with a single thread using readiness notifications?, What is the design where one thread waits for whichever connection is ready and calls a short callback for it?, How can one small program talk to thousands of people at once without slowing down?, "A blocking database query inside a kqueue callback freezes every client, so should I offload it to a worker pool?"]
---

# Reactor

A single event loop watches every open socket, timer and signal at once. The instant one is ready, the loop calls the handler that registered for it, so no thread sits parked per connection.

## What it is
<!--meta block=description-->

Giving every connection its own thread means thousands of threads, most of them idle. Each thread costs memory, and each wake-up costs a context switch. A reactor is one event loop that asks the operating system which of many registered sources, such as sockets and timers, are ready. It calls the matching handler for each one in turn. One thread serves tens of thousands of connections, but a handler that blocks stalls all of them.

## Explained
<!--meta block=explain-->

A reactor is one loop that waits on many connections at once and calls a short handler for each ready one. The operating system reports which are ready, through select, poll, epoll or kqueue. One thread serves thousands of connections, because a connection that is idle costs a table entry, not a sleeping thread. Choose it over one thread per connection when you hold many connections that are mostly quiet, such as chat, proxies and push servers.

- **Slow handlers.** One slow handler freezes every connection on the loop; keep handlers short and send heavy work to a worker pool.
- **One core per loop.** Run one loop per core and spread connections across them.
- **Callback code.** Callbacks are harder to follow than straight-line code; use async and await where your language has them.
- **Non-blocking calls only.** Every call in the path must be non-blocking, so pick non-blocking libraries from the start.

**Example.** A chat server holds 10,000 connections. With one thread each and a 1 megabyte stack, that is about 10 gigabytes of reserved stack address space, plus scheduler cost. A reactor serves them with one thread. Each message takes a 0.05 ms handler, so one loop handles at most about 20,000 messages a second, before read and write call costs. Now one handler runs a 200 ms blocking database query. For those 200 ms, all 10,000 connections get nothing, and you see a pause with no error. Handing that query to a worker pool and replying when it finishes keeps the loop moving. The cost is code split into two parts, the request and the reply, that you must now connect.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one thread serve thousands of connections? Step 2 waits once for all of them instead of once per thread, so the loop spends CPU only on ready sources. Step 7 is the whole contract: a handler that does not return quickly holds up every other connection."
flowchart LR
    Cl["Sockets, timers, signals"]:::ext
    DM["Demultiplexer, epoll/kqueue"]
    Reg[("Registration table, source to handler")]
    subgraph Loop["One thread: wait once, dispatch each, repeat"]
        EL["Event loop"]
        H["Handlers"]
    end
    Cl -->|"1 data arrives, a timer fires"| DM
    EL -->|"2 block here until anything is ready"| DM
    DM -->|"3 wake with the list of ready sources"| EL
    Reg -->|"4 look up who registered for each one"| EL
    EL -->|"5 call each handler in turn"| H
    H -->|"6 read or write, then return"| Cl
    H -->|"7 control back, block again"| EL
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Single-threaded reactor** — One loop runs both the demultiplexing (waiting on the OS for ready sources) and every handler. Simplest, no locking for loop-owned state, but a slow handler stalls all other connections. Doug Schmidt formalized the pattern in the Adaptive Communication Environment framework in the mid-1990s.
- **[Worker-pool](./thread-pool.md) reactor** — The loop only demultiplexes and dispatches, and the handler work runs on a bounded thread or task pool. One slow handler then no longer blocks the intake of new events. Handlers now run off the loop, so shared state needs locks or per-connection serialization, and replies must be ordered per connection.
- **Multi-reactor (thread-per-core)** — Run N independent loops, usually one per core. Each loop owns its own slice of connections and shares little, such as the listening socket. nginx workers and modern thread-per-core servers have this shape. Pinning a loop to its core is optional; nginx does it only when `worker_cpu_affinity` is set.
- **Reactor versus Proactor** — Reactor notifies "this descriptor is ready, go read it yourself"; Proactor notifies "your read already completed, here is the data". The OS or an async layer performs the I/O, as in Windows I/O completion ports.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **No thread-per-connection overhead** — one loop scales to tens of thousands of idle sockets, within the file-descriptor limit and while handlers stay short.
- **No locking inside the loop**: handlers on the same thread never race each other, while state stays confined to that loop. Sharing across loops or pool workers needs locks or message passing.
- **Low, predictable memory footprint per connection** compared to a parked thread and stack.
- **One handler runs at a time** — each handler returns before the next one starts, so you can follow one event at a time. The operating system decides the order of ready sources.

### Cons
<!--meta polarity=con-->

- **A single [blocking](../../hazards/synchronous-io.md) or CPU-heavy handler** stalls every other event on that loop.
- **One loop uses one core** — real parallelism needs multiple reactor instances.
- **Callback-driven control flow** is harder to step through than straight-line, blocking code.
- **Every handler must be written non-blocking**, which pushes async style through the whole call chain.
- **Partial reads and writes** leave a per-connection state machine to maintain, with buffered output and fairness across connections.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You are serving many concurrent, mostly-idle I/O connections** — sockets, pipes, timers.
- **Thread-per-connection overhead** (memory, context switches) is the actual bottleneck.
- **Work is I/O-bound** and can be expressed as short, non-blocking handlers.

### Avoid when
<!--meta polarity=avoid-->

- **The workload is CPU-bound** — a single loop runs the computations one after another, and every other event waits.
- **Your runtime already parks blocked tasks cheaply** — goroutines, virtual threads and coroutines give up their OS thread while they wait. The runtime runs a reactor underneath. A hand-written loop on top adds complexity for no gain.
- **You depend on libraries that only offer** blocking calls and cannot be made async or offloaded to a pool.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A chat server holding 10,000 mostly quiet connections** — One loop serves all of them. An idle connection costs a table entry instead of a thread with a 1 megabyte stack. When a message needs a 200 ms database query, the handler hands it to a [thread pool](thread-pool.md) and replies when the result returns. The loop keeps dispatching for the other 9,999 connections. You pay with code split into a request half and a reply half.
- **One loop per core, each owning its own connections** — Run N loops and spread connections across them. nginx does this with worker_processes (often auto). Each loop owns a slice of connections and shares little beyond the listening socket.
- **Loop-owned session state with no locks** — Keep every connection's session data on the loop that serves it, so only that loop's handlers touch it. This is [thread confinement](thread-confinement.md). The rule holds only while the state stays on that loop; hand it to a pool worker and you need locks or message passing again.
- **Pausing reads while output backs up** — A slow client cannot keep up with what the server writes, so its output buffer grows. Stop watching that socket for readability, and watch it for writability until its handler drains the buffer. Then resume reads. This applies [backpressure](backpressure.md) per connection. The cost is a per-connection state machine that tracks partial writes and buffered output.

### Bad
<!--meta polarity=bad-->

- **A blocking database call inside a handler** — One handler runs a 200 ms blocking query on the loop. For those 200 ms, all 10,000 connections get nothing, and you see a pause with no error. Send blocking work to a worker pool, or pick non-blocking libraries from the start.
- **A CPU-bound job on the event loop** — A nightly report or an image resize runs inside a handler. The single loop runs nothing else during that job, so every other event waits until the job finishes. Run CPU-heavy work on a pool or on separate cores instead.
- **An explicit loop on a runtime with cheap threads** — Your runtime parks a blocked goroutine, virtual thread or coroutine without holding an OS thread. It runs a reactor underneath. Writing your own event loop on top adds callbacks and per-connection state machines for no gain. Write straight-line code and let the runtime schedule it.
- **Pool workers that touch loop state without locks** — You move handler work to a worker pool so slow handlers stop blocking the loop. The workers now touch connection state with no lock, so two of them corrupt one connection's data and replies leave out of order. Have each worker pass its result back to the loop, which alone updates state and queues replies in request order.

## Use cases
<!--meta block=usecases-->

- **A chat server** — You hold thousands of connections, and most of them sit idle between messages. One loop serves them all, because a quiet connection costs a table entry instead of a parked thread.
- **A proxy forwarding bytes between sockets** — Each handler reads from one socket and writes to another, which is short, I/O-bound work. A loop per core moves the traffic without a thread per client.
- **A push server with long-lived connections** — Clients stay connected for hours and receive an occasional notification. Each idle client costs a table entry, and its timeout is a timer on the same loop. No thread is held while the client is idle.
- **A server where thread memory is the bottleneck** — The stacks of per-connection threads fill the memory before the work fills the CPU. Replacing the threads with one loop removes that cost, as long as handlers stay short and non-blocking.
- **A command server that must run commands one at a time** — One loop runs each command in turn, as in Redis. Every command is then atomic without locks. The cost is that one slow command, such as a listing of every key, stalls the whole server.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal single-threaded reactor"
type Handler = (fd: number) => void; // an async handler must catch its own errors

declare function demultiplex(fds: number[]): number[]; // epoll/kqueue: blocks until ready
declare function close(fd: number): void; // does nothing if fd is already closed

class Reactor {
  private handlers = new Map<number, Handler>();

  register(fd: number, handler: Handler): void {
    this.handlers.set(fd, handler);
  }

  unregister(fd: number): void {
    this.handlers.delete(fd);
  }

  // The loop: block until the OS says something is ready,
  // then dispatch each ready fd to its handler. A handler
  // must never block — that stalls every other connection.
  // Real epoll/kqueue keeps the registered set in the kernel (register would call epoll_ctl); rebuilding the key list each pass is for illustration only.
  // A handler reads up to a fixed number of bytes, then returns, so a fast
  // sender cannot hold the loop. Level-triggered polling reports the fd again
  // if data is left. Edge-triggered polling does not: read until the call would
  // block (EAGAIN), or queue the fd yourself when the limit is reached.
  // Heavy work goes to a worker pool. The worker puts its result on a queue,
  // then writes to a wake-up fd (an eventfd or a pipe) registered on the loop.
  // Without that write, a blocked demultiplex does not see the result.
  run(): void {
    while (true) {
      const ready = demultiplex([...this.handlers.keys()]);
      for (const fd of ready) {
        try {
          this.handlers.get(fd)?.(fd);
        } catch (error) {
          // One failed connection must not stop the loop. The handlers of the
          // listening socket and the wake-up fd must catch their own errors,
          // or this branch closes those too.
          console.error(error);
          this.unregister(fd);
          close(fd);
        }
      }
    }
  }
}
```

## In the wild
<!--meta block=wild-->

- **nginx** — Since 2004; each worker process runs its own epoll (Linux) or kqueue (BSD) event loop, so idle keep-alive connections cost almost nothing. {#wild-nginx}
- **Node.js / libuv** — Node.js since 2009, on libuv since 2011. One JavaScript thread runs the event loop, dispatching socket, timer and I/O-completion events to callbacks. {#wild-nodejs-libuv}
- **Redis** — Single-threaded command loop since 2009, so each command is atomic; Redis 6 (2020) `io-threads` can take over socket I/O and request parsing. {#wild-redis}
- **Netty** — Java networking library, 4.x; a boss `EventLoopGroup` accepts connections and a worker group runs one selector loop per thread over them. {#wild-netty}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Loop / worker count** — Event loops per process, usually one per core (nginx worker_processes auto). A single loop uses only one core no matter how many connections it holds.
- **Max connections per loop** — nginx worker_connections and the OS file-descriptor limit cap how many sockets one loop can multiplex.
- **Offload pool size** — CPU-heavy work moves off the loop to a pool or process, such as Node `worker_threads`. The libuv setting `UV_THREADPOOL_SIZE` (default 4) sizes only the pool behind Node fs, dns.lookup, crypto and zlib calls.
- **Demultiplexer wait timeout** — The epoll or kqueue wait timeout bounds how long the loop sleeps before it wakes to service timers.

### Signals to watch
<!--meta polarity=signal-->

- **Event-loop lag** — How late scheduled callbacks fire, measurable with Node perf_hooks monitorEventLoopDelay. Rising lag means the loop is saturated or blocked.
- **Connections per worker** — Active sockets each loop is multiplexing.
- **Handler execution time** — Time one callback runs before it returns to the event loop. The reactor serves no other event until then.

### Failure modes under load
<!--meta polarity=failure-->

- **Blocked event loop** — One synchronous, blocking, or CPU-heavy callback freezes every connection on that loop until it returns.
- **Single-core ceiling** — A lone loop cannot use more than one core, so throughput caps there unless work is sharded across loops or processes.
- **Event backlog** — If handlers cannot keep pace with arrivals, the ready-event queue and socket buffers grow, adding latency to everything.

### Readiness checklist
<!--meta polarity=check-->

- Never block the loop; offload blocking I/O and CPU-heavy work to a thread pool or separate process.
- Run one loop per core to use all cores.
- Bound accepted connections per loop within the file-descriptor limit.
- Monitor event-loop lag as the primary saturation signal.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Streaming](../../themes/streaming.md) — Event-loop dispatch for non-blocking streams {#fluency-streaming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Future / Promise](./future-promise.md) — Non-blocking calls complete via callbacks/futures
- [Thread Pool](./thread-pool.md) — The loop only dispatches; slow handlers run on a bounded worker pool
- [Thread Confinement](./thread-confinement.md) — One loop owns the state it touches, so no handler needs a lock
- [Backpressure](./backpressure.md) — Stop watching a socket for readability until its handler drains the output buffer

**Alternative to**

- [Proactor](./proactor.md) — A reactor is told a channel is ready, and the handler then does the read or write itself

**Prevents**

- [Synchronous I/O](../../hazards/synchronous-io.md) — The structural answer to threads parked one per outstanding call

<!-- relationships:end -->
