---
title: Proactor
description: "Start the I/O, let the system finish it, and run your handler on the result"
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, asynchrony, throughput]
status: stable
aliases: [asynchronous completion dispatch, IOCP, I/O completion ports, overlapped I/O, asynchronous I/O]
solves: [copying a large file or buffer on my event loop stalls every other connection, readiness notifications still leave the actual read and write for my thread to do, "regular files always report ready, so my event loop cannot wait on disk reads", I want many disk and network operations in flight without one thread waiting on each]
asks: [How do I have the operating system fill my buffer and call me back only when the read is done?, Which event-handling design reacts to finished operations instead of being told that a socket is ready?, Can my program ask the computer to load a file and tell it when everything is loaded?, "Should we move our epoll server to io_uring so completions, not readiness, drive the handlers?"]
---

# Proactor

Start an I/O operation and give the system a buffer and a handler. The system does the work, and a loop calls your handler once the operation has finished.

## What it is
<!--meta block=description-->

A server that copies a large file on its loop thread stops serving everyone else while the copy runs. A proactor starts the operation and returns at once. The operating system performs the read or write into your buffer and posts a completion event. A dispatcher takes events off a queue and calls the handler with the finished result, so the handler never does the I/O itself.

## Explained
<!--meta block=explain-->

A proactor starts an I/O operation and gives the system a buffer to fill. The system does the read or write itself, then queues a completion event. One loop takes the event and calls your handler with the finished result. A [reactor](./reactor.md) works the other way round: it is told a socket is ready and must do the read itself. Choose a proactor over a reactor when the platform has true asynchronous I/O, such as Windows completion ports or Linux io_uring. It also suits file reads, which a readiness check cannot wait on.

- **Buffer lifetime.** A buffer freed before its completion arrives corrupts data.
- **Platform differences.** Each platform's asynchronous API behaves differently.
- **Pinned memory.** A read posted with its own buffer keeps that buffer reserved while the connection idles.

**Example.** A server holds 10,000 idle connections and posts one 4 KB read on each. That pins 10,000 x 4 KB = 40 megabytes (MB) before a byte arrives. A reactor would hold none, and borrow one shared buffer only when a socket turns ready. In return, with a kernel proactor a 64 MB file send costs the loop only the submit and the completion handler. The system does the copy, whereas a reactor that read the file itself would block for it. To save memory on io_uring, use provided buffers: the kernel takes one from a shared pool only when data arrives.

## How it works
<!--meta block=structure-->

```mermaid caption="Who does the I/O? Step 1 hands the work and the buffer to the system. Step 5 is the whole contract: the handler runs after the data is already in the buffer, not when the data is merely ready."
flowchart LR
    I["Initiator: your code"]
    subgraph OS["Asynchronous operation processor (the system)"]
        P["Performs the read or write"]
        CQ[("Completion queue")]
    end
    D["Completion dispatcher: one loop"]
    H["Completion handler"]
    I -->|"1 start read, give a buffer and a handler"| P
    I -.->|"2 return at once, do other work"| I
    P -->|"3 fill the buffer, post a completion"| CQ
    CQ -->|"4 take a finished event"| D
    D -->|"5 call the handler with the result"| H
    H -->|"6 start the next operation"| P
```

```mermaid caption="When does the handler run? It is called after the bytes are in the buffer. Compare a reactor, which is told the socket is readable and must call read itself."
sequenceDiagram
    participant A as Your code
    participant S as System
    participant L as Dispatcher loop
    participant H as Handler
    A->>S: async_read(buffer, handler)
    A->>A: return at once
    S->>S: read bytes into the buffer
    S->>L: completion event, 512 bytes
    L->>H: handler(buffer, 512 bytes)
    H->>S: async_read(buffer, handler)
```

## Variations
<!--meta block=variations-->

- **Kernel proactor** — The operating system itself runs the operation and posts completions: Windows I/O completion ports and Linux `io_uring`. No thread of yours waits during the I/O.
- **Emulated proactor** — A library keeps an event loop on readiness underneath. It does the read when the socket is ready, and then calls your handler with the data. Callers see completions, though a [reactor](./reactor.md) does the work.
- **Reactor versus proactor** — A reactor says "this descriptor is ready, read it yourself". A proactor says "your read has finished, here is the data". The reactor suits readiness-based systems, and the proactor suits platforms with real asynchronous I/O.
- **Pooled completion handlers** — Several threads wait on one completion queue and any of them runs the next handler. It uses many cores, but one connection's handlers can then run on different threads, so guard shared state or give each connection a serial queue.
- **Batched submission** — Many operations go to the system in one call and completions come back in a batch. It cuts system calls when each operation is small.
- **Completion as a future** — The completion fulfils a [future or promise](./future-promise.md), so callers write `await` instead of a handler.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **With a kernel proactor the loop never copies bytes** — the system does the read or write. One large transfer then does not stall other connections. An emulated proactor still copies on the loop.
- **Works for files too** — a readiness check always reports a regular file ready, but a kernel asynchronous read runs in the background. An emulation on hidden threads only moves the blocking off the loop.
- **Handlers get finished results** — code reads as handle-the-data, with no read-until-would-block loop to write.
- **Many operations in flight at once** — the system can order disk and network work itself, which suits high-throughput servers.

### Cons
<!--meta polarity=con-->

- **Buffers must outlive the operation** — freeing or reusing one before its completion corrupts data; tie buffer lifetime to the handler or use a pool.
- **Platform APIs differ** — completion ports, `io_uring` and Portable Operating System Interface (POSIX) asynchronous I/O (AIO) behave differently. Use a library that hides the difference.
- **Pre-posted reads pin memory** — an idle connection holds a buffer when each read brings its own. Size buffers to the usual message, or use provided buffers on `io_uring`.
- **Control flow is split across handlers** — a failure in step three is far from the code that started step one. Use futures and structured logs with an operation id.
- **Cancel is only a request** — the operation may still finish into its buffer, and a completion always arrives. Wait for it before freeing the buffer or closing the handle, and give every operation a deadline.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Your platform has real asynchronous I/O** — Windows completion ports, Linux `io_uring`.
- **You move large buffers or files** — copying on the loop would stall every other connection.
- **You want many requests in flight to the disk or network** and the system should schedule them.

### Avoid when
<!--meta polarity=avoid-->

- **Your platform only offers readiness checks** and you would be building an emulation — a [reactor](./reactor.md) is simpler and does the same job.
- **Memory is tight and connections are many and idle** — a buffer per pre-posted read adds up fast. The exception is a system that picks a buffer only when data arrives.
- **Your runtime already hides the loop** — goroutines or an `async` runtime give you the benefit without writing handlers.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A large file send through a kernel proactor** — Your server posts a send of a 64 MB file. It returns to its loop at once. The system does the copy, so the loop pays only for the submit and the completion handler, and every other connection keeps being served. Keep the buffer alive until that completion arrives.

- **Pooled buffers returned by the completion handler** — Each posted read takes a buffer from a pool. Its completion handler returns the buffer after processing. The buffer then lives exactly as long as its operation, so nothing frees it early and corrupts data. Cap reads in flight as well, so the pool size sets the memory ceiling. A connection beyond the cap has no read posted, so its data waits. For many idle connections, use provided buffers or a reactor.

- **A cancel that waits for its completion** — A read passes its deadline, so you cancel it. Cancel is only a request: the read may still finish into its buffer, and a completion always arrives. Wait for that completion before you free the buffer or close the handle, or a late write lands in freed memory.

  ```typescript
  op.cancel();
  try {
    await op.completion; // the system may still write into buf until here
  } finally { // runs even when the cancelled read rejects
    pool.release(buf);
    handle.close();
  }
  ```

- **Completions exposed as futures** — The completion fulfils a [future](future-promise.md), so callers write await instead of chaining handlers. Control flow then reads top to bottom again. Log every step with an operation id, so a failure in step three traces back to the code that started step one.

### Bad
<!--meta polarity=bad-->

- **Pre-posting a read on 10,000 idle connections** — Each connection holds a 4 KB buffer for its posted read. That pins 40 MB before a byte arrives. On io_uring, use provided buffers: the kernel takes one from a shared pool only when data arrives. An empty pool fails the read, so post it again once a buffer is free. Without such a feature, use a reactor, which holds no buffer until a socket turns ready.
- **Emulating a proactor on a readiness-only platform** — You build a layer that waits for readiness and does the read on the loop. It then calls a handler with the data. The loop still copies every byte, so a large transfer still stalls other connections. You pay for the extra layer and keep the stall. A [reactor](reactor.md) does the same job with less code.
- **Reusing a buffer before its completion arrives** — Your code posts a second read into a buffer. The first read into it is still in flight. The system writes both results into the same memory, and the two messages corrupt each other. Tie each buffer's lifetime to its handler, or draw it from a pool, so a buffer is reused only after its completion has run.
- **Hand-written handlers inside a runtime that hides the loop** — Goroutines or an async runtime already keep threads from waiting on I/O. Writing completion handlers on top splits control flow across callbacks and gives no benefit. Let the runtime do the dispatch and write plain sequential code.

## Use cases
<!--meta block=usecases-->

- **File and media servers moving large files** — Copying a large file on the loop thread stalls every other connection. A kernel proactor lets the system do the copy, so the loop only submits the send and handles its completion.
- **Servers on Windows completion ports or Linux io_uring** — The platform runs the I/O itself and posts completions. No thread of yours then waits during the read or write. Use a library that wraps both behind one interface, because their behaviour differs.
- **Servers that read regular files from disk** — A readiness check reports a regular file as always ready, so it cannot wait on disk reads. A kernel asynchronous read runs in the background and posts its completion when the data is in your buffer. Without one, an emulation on hidden threads only moves the blocking off the loop.
- **High-throughput services with many operations in flight** — You queue many disk and network operations at once and let the system order them. Batch the submissions when each operation is small, so one call carries many operations and system-call cost drops.
- **Servers whose handlers outgrow one core** — One loop thread runs every handler, so handler work tops out at one core. Let several threads from a [thread pool](thread-pool.md) wait on one completion queue and run whichever handler is next. One connection's handlers can then run on different threads, so guard shared state or give each connection a serial queue.

## Code sketch
<!--meta block=sketch-->

```go summary="Go — a toy proactor: goroutines stand in for the operating system"
type completion struct {
	buf     []byte
	n       int
	err     error
	handler func(buf []byte, n int, err error)
}

var completions = make(chan completion, 128) // the completion queue

// asyncRead starts the read and returns at once. The goroutine plays the
// system: it does the I/O into buf, then posts a completion event.
func asyncRead(r io.Reader, buf []byte, h func([]byte, int, error)) {
	go func() {
		n, err := r.Read(buf)
		completions <- completion{buf, n, err, h}
	}()
}

// dispatch is the one loop. It never reads; it only calls handlers
// with results that already exist.
func dispatch() {
	for c := range completions {
		c.handler(c.buf, c.n, c.err)
	}
}

// asyncRead(conn, make([]byte, 4096), func(buf []byte, n int, err error) {
//     if n > 0 { process(buf[:n]) } // buf is ours again; bytes can come with an error
//     if err != nil {
//         if err != io.EOF { log.Print(err) } // io.EOF is the normal end
//         conn.Close()
//     }
// })
//
// Real code adds: a semaphore capping asyncRead calls in flight (a full
// queue blocks the goroutines, it does not drop events), a closed flag for
// finished connections, and a worker pool for heavy handler work.
```

## In the wild
<!--meta block=wild-->

- **Windows I/O completion ports** — In Windows since 1994. The kernel queues one packet per finished overlapped operation, and several threads drain the port. {#wild-windows-iocp}
- **Linux io_uring** — Since Linux 5.1 (2019); submission and completion rings shared with the kernel, which posts one completion entry per finished operation. {#wild-linux-io-uring}
- **Boost.Asio** — Current C++ library built on this pattern; native completions on Windows, epoll emulation on Linux by default, `io_uring` opt-in since Boost 1.78. {#wild-boost-asio}
- **POSIX AIO** — Standard since POSIX.1b (1993). `aio_read` completes by signal or callback. glibc runs the calls on threads, so prefer `io_uring` on Linux. {#wild-posix-aio}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **operations in flight** — How many reads and writes are posted at once. It sets how well the system can order the work, and the pinned memory when each read brings its own buffer.
- **buffer size and pool** — Size to the usual message, and reuse buffers from a pool instead of allocating per operation.
- **completion threads** — How many threads wait on the completion queue, by `GetQueuedCompletionStatus` on Windows. The concurrency value passed to `CreateIoCompletionPort` caps how many run at once.
- **queue depth** — On `io_uring`, the entries you pass to `io_uring_setup(2)` size the submission ring and cap one submit call, not work in flight. The completion ring defaults to twice the entries, so hold your in-flight cap below that size.
- **Boost.Asio backend** — On Linux, Boost.Asio runs sockets on epoll emulation by default. `BOOST_ASIO_HAS_IO_URING` alone uses `io_uring` only for files. Define `BOOST_ASIO_DISABLE_EPOLL` as well to move sockets to `io_uring`.

### Signals to watch
<!--meta polarity=signal-->

- **operations in flight** — Posted but not completed. A count that climbs without bound means completions are not keeping up.
- **completion latency** — Time from start to completion event, as a distribution. The tail shows slow disks or a deep queue.
- **handler time** — How long each completion handler runs. A slow handler delays every completion behind it on that loop.
- **pinned buffer memory** — Posted buffers multiplied by buffer size. It is the standing memory cost of idle connections when each holds its own buffer.

### Failure modes under load
<!--meta polarity=failure-->

- **buffer reused too early** — Code frees or rewrites a buffer before its completion arrives, and the system writes into memory you no longer own.
- **completion queue overflow** — Completions arrive faster than the loop drains them. On `io_uring` the completion ring can overflow when in-flight operations exceed its size, so keep them below it.
- **blocked handler** — A handler that blocks holds up every completion behind it, which looks like a latency spike with no error.
- **cancel races** — A completion can arrive after you cancelled or closed a handle, so handlers must tolerate results for dead connections.

### Readiness checklist
<!--meta polarity=check-->

- every buffer outlives its operation, and ownership is clear in the handler
- the number of operations in flight has a hard cap
- handlers never block and move heavy work to a worker pool
- a completion for a closed or cancelled connection is handled
- errors are reported through the handler result, with an operation id in the log

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Start I/O and get called back with the finished result. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Future / Promise](./future-promise.md) — The completion of an operation can be exposed as a future that resolves with its result
- [Thread Pool](./thread-pool.md) — Completion handlers run on a small pool of threads that take events off the queue

**Alternative to**

- [Reactor](./reactor.md) — The operating system finishes the I/O first, and the handler receives the finished result

**Prevents**

- [Synchronous I/O](../../hazards/synchronous-io.md) — Starts the operation and returns at once, so no thread waits while the I/O runs

<!-- relationships:end -->
