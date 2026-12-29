---
title: Thread Pool
description: Reuses a fixed set of worker threads
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, resource-management, throughput]
status: stable
aliases: [worker pool, executor, threadpool, ExecutorService, thread pool executor]
solves: [spawning a thread per request works fine until traffic doubles and the box falls over, my process has thousands of threads and spends more time switching than working, memory blows up under load because every in-flight request carries its own stack, I need a hard ceiling on how much work runs at once instead of one per arrival, creating and tearing down a thread costs more than the tiny job I run on it]
asks: [How do I run many short background tasks without starting a new thread for each one?, What is it called when a few long-lived threads keep taking tasks from a shared queue?, How can a few helpers inside my program share a long list of small jobs?, "How many threads should an eight-core service keep for mostly I/O-bound tasks, and how should its task queue be bounded?"]
---

# Thread Pool

Reuses a fixed set of worker threads to run a stream of tasks. You pay thread start-up and teardown once, not on every request. The number of running threads stays bounded however much work arrives.

## What it is
<!--meta block=description-->

Starting a thread for every request costs a stack and scheduler time, and under load it means thousands of threads thrashing. A thread pool keeps a fixed set of workers alive in front of a task queue. Each worker takes a task, runs it to the end and loops back for another.

## Explained
<!--meta block=explain-->

Choose a thread pool over a new thread per task when tasks are short and many. Workers start once and run tasks one after another, so you skip thread creation for each task. Pool size caps how many tasks run at once. A burst of requests waits in the queue instead of becoming a burst of threads. The cost is a sizing decision and a queue you must bound.

- **Sizing** For CPU-bound work use about one thread per core; for waiting work use cores x (1 + wait / work), measured on your tasks.
- **Blocked workers** One blocking task holds a worker for its whole wait and starves the queue; give blocking work its own pool.
- **Hidden overload** An unbounded queue hides overload as memory growth; bound it and decide what a full queue does with a new task.
- **Leftover state** An uncaught exception can kill a worker, and thread-local data can reach the next task; catch errors and clear thread-locals inside each task.

**Example.** An 8-core machine runs tasks that spend 90 ms waiting on the network and 10 ms on the CPU. A pool of 8 threads finishes 8 / 0.1 s = 80 tasks a second. If 200 arrive each second, the queue grows by 120 a second and, unbounded, exhausts memory. The size rule gives 8 x (1 + 90 / 10) = 80 threads. Now CPU time sets the cap: 8 cores / 0.01 s = 800 tasks a second, so the 200 no longer queue. Check that the downstream can take 80 calls at once. With 8 threads and a queue bound of 1,000, rejection starts after about 8 s, so callers see "busy" instead of silent growth.

## How it works
<!--meta block=structure-->

```mermaid caption="What stops a burst of requests from becoming a burst of threads? Step 1 puts the task in the queue instead of on a new thread, and step 6 sends the same worker back for the next one — so the number of live threads stays whatever the pool was sized to."
flowchart LR
    C["Caller"]
    subgraph Pool["The pool — a fixed crew behind one queue"]
        Q[("Task queue, bounded")]
        W1["Worker 1"]
        W2["Workers 2..N"]
    end
    H["Handle the caller keeps"]
    C -->|"1 submit a task"| Q
    C -->|"2 carry on holding a handle"| H
    Q -->|"3 a free worker takes the next task"| W1
    Q -->|"4 other free workers take the tasks behind it"| W2
    W1 -->|"5 result completes the handle"| H
    W1 -.->|"6 worker loops back for more"| Q
```

## Variations
<!--meta block=variations-->

- **Fixed-size pool** — At most N threads, reused for the life of the process. This is the simplest and most predictable default. Java's `Executors` fixed-pool factory starts its threads as tasks arrive, not up front.
- **Cached / elastic pool** — Grows as demand rises and retires idle threads after a timeout. It gives up a hard ceiling on threads for lower latency under bursty, uneven load. The cap is optional: Java's cached executor sets none, so a burst can become a thread explosion unless you bound it.
- **Work-stealing pool** — Each worker owns a deque and steals from a busy neighbor's when its own is empty. Threads then do not contend on one queue. `ForkJoinPool`-style runtimes use this to scale many small, uneven tasks.
- **[Bulkhead](../distributed/resilience/bulkhead.md) pools** — One dedicated pool per tenant, endpoint, or workload type instead of a single shared pool. A caller that saturates its own pool then cannot starve every other caller's threads too.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **A thread pool amortizes thread creation cost** — threads are built once and reused across many tasks.
- **Bounds live concurrency to a known number** — live threads are capped, protecting the scheduler and stack memory. Queue memory is protected only if the queue is bounded too.
- **The queue absorbs bursts** instead of turning every spike into more live threads.
- **One number** — pool size — is a single, tunable knob for real parallelism in a fixed-size pool.

### Cons
<!--meta polarity=con-->

- **Sizing is hard**: too few threads underuses the hardware, too many causes context-switch thrashing.
- **One long-running or blocking task** can occupy a worker indefinitely and starve every other queued task.
- **An [unbounded queue](../../hazards/unbounded-queue.md) hides [backpressure](./backpressure.md)** — tasks pile up in memory instead of the caller ever seeing "busy."
- **Tasks share threads**, so leftover thread-local state can leak into the next task. An uncaught exception can kill the worker or stay unseen in a future.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Many short, similar units of work** — requests, jobs, callbacks arrive as a stream to run concurrently.
- **Creating a thread per task** would be measurably expensive relative to the task itself.
- **You need a hard, known ceiling** on how many threads can be running at once.

### Avoid when
<!--meta polarity=avoid-->

- **Tasks block indefinitely** or run for a very long time — they occupy a worker and starve the rest of the queue.
- **The runtime already gives you a cheaper** concurrency unit — an event loop, a coroutine, a lightweight actor, or Java 21 virtual threads. For input-wait work on the Java runtime, start one virtual thread per task instead of pooling, and cap downstream calls with a [semaphore](./semaphore.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Size a waiting-heavy pool from measured wait and work** — An 8-core service runs many tasks. Each waits 90 ms on a network call and spends 10 ms on the CPU. You set 8 x (1 + 90 / 10) = 80 threads, which lifts the ceiling from 80 to 800 tasks a second. Then you check that the downstream can take 80 calls at once, because the pool now sends that many.

- **Bound the queue and decide what a full queue does** — 8 workers finish 80 tasks a second, and the queue bound is 1,000. A load of 200 tasks a second then starts rejecting after about 8 s. Callers see "busy" and back off, instead of the process growing until memory runs out. This is [backpressure](backpressure.md) at the pool's front door.

  ```go
  jobs := make(chan Task, 1000) // bounded queue
  for i := 0; i < 8; i++ {
  	go func() {
  		for t := range jobs { t.Run() }
  	}()
  }
  func submit(t Task) error {
  	select {
  	case jobs <- t:
  		return nil
  	default:
  		return ErrBusy // full queue: the caller sees busy
  	}
  }
  ```

- **Give blocking work its own pool** — Move calls that block for a long wait onto a separate pool from the request handlers. A slow dependency then fills only its own workers, and short requests keep running. One pool per dependency is how a [bulkhead](../distributed/resilience/bulkhead.md) is built in practice.

- **Leave each worker clean for the next task** — Catch every error inside the task and clear thread-local data before the task returns. The next task on that worker then starts with no leftover state. One failing task also does not kill a worker the pool still counts on.

### Bad
<!--meta polarity=bad-->

- **A fixed pool in front of an unbounded queue** — 8 workers finish 80 tasks a second, and 200 arrive. The queue grows by 120 a second. Nothing rejects, so callers never see "busy" and the heap fills until the process dies. Java's Executors.newFixedThreadPool hides exactly this [unbounded queue](../../hazards/unbounded-queue.md); construct ThreadPoolExecutor with a bounded queue and a RejectedExecutionHandler instead.
- **Blocking calls on the shared pool** — Each blocking task holds a worker for its whole wait. A few slow calls then take every worker, and the queued short tasks [starve](../../hazards/starvation.md). Node.js shows this starvation with libuv's default of 4 threads: when 4 slow calls hold them all, the next file read or dns.lookup waits. Give blocking work its own pool, or raise UV_THREADPOOL_SIZE at startup.
- **A cached pool with no cap** — An elastic pool grows with demand, and Java's cached executor sets no ceiling. A burst then becomes a thread explosion, which costs stack memory and context-switch thrashing at the moment load peaks. Set a maximum, or use a fixed pool with a bounded queue when you need a hard ceiling.
- **A large generic pool for pure CPU work** — CPU-bound tasks gain nothing from more threads than cores. A pool sized for waiting work makes them take turns on the same cores, and context switches eat the time. Size CPU-bound work at about one thread per core.

## Use cases
<!--meta block=usecases-->

- **A server handling a stream of short requests** — Many similar requests arrive at once and each runs briefly. A pool reuses workers instead of starting a thread per request, and the queue absorbs bursts.
- **A job runner draining background work** — A pool of consumers takes jobs from a shared queue, as in [producer-consumer](producer-consumer.md). Pool size sets how many jobs run at once, so you tune throughput with one number.
- **An event loop that must never block** — Hand file, dns.lookup and CPU-heavy crypto calls to a worker pool. The loop then keeps serving events, as a [reactor](reactor.md) does. Node.js sends this work to libuv's pool, 4 threads by default and sized once at startup by UV_THREADPOOL_SIZE.
- **A service calling several downstream dependencies** — Give each dependency its own pool. A dependency that slows down then exhausts only its pool, and calls to the others keep their workers.
- **Many small, uneven tasks that split into subtasks** — A work-stealing pool gives each worker its own deque. Idle workers take tasks from busy ones. Workers stop contending on one shared queue, which [fork-join](fork-join.md) runtimes rely on.
- **A process that must cap its live threads** — A fixed pool holds live threads at a known number. The cap protects the scheduler and stack memory. Bound the queue too, or the cap only moves the pile-up from threads to heap.

## Code sketch
<!--meta block=sketch-->

```go summary="Go — a fixed pool of workers in front of a bounded queue"

// Pool keeps size workers alive in front of a bounded queue. The workers are
// goroutines, not threads: they are cheap to start, so this pool caps
// concurrent work rather than saving thread creation.
// To shut down, first stop every caller of Submit, then close(queue) and
// wg.Wait(). A Submit after close(queue) panics.
type Pool struct {
	queue chan func()
	wg    sync.WaitGroup
}

func NewPool(size, queueLen int) *Pool {
	p := &Pool{queue: make(chan func(), queueLen)}
	for i := 0; i < size; i++ { // workers are built once, up front
		p.wg.Add(1)
		go func() {
			defer p.wg.Done()
			for task := range p.queue { // run a task, loop back for the next
				run(task)
			}
		}()
	}
	return p
}

// run catches a panicking task, so one failure cannot crash the process.
func run(task func()) {
	defer func() {
		if r := recover(); r != nil {
			log.Println("task panicked:", r)
		}
	}()
	task()
}

// Submit queues a task, or says "busy" instead of letting the queue grow.
func (p *Pool) Submit(task func()) error {
	select {
	case p.queue <- task:
		return nil
	default:
		return errors.New("queue full")
	}
}
```

## In the wild
<!--meta block=wild-->

- **java.util.concurrent.ExecutorService** — Java 5, 2004; `ThreadPoolExecutor` builds fixed and cached pools, `ForkJoinPool` the work-stealing one; Java 21 adds `newVirtualThreadPerTaskExecutor` for input-wait work. {#wild-java-executorservice}
- **C# ThreadPool** — current; backs `Task.Run`, can add workers too slowly when tasks block. Async calls are the fix; `ThreadPool.SetMinThreads` is a temporary workaround. {#wild-dotnet-threadpool}
- **libuv** — current, under Node.js; 4 threads by default, set by `UV_THREADPOOL_SIZE`, run fs, `dns.lookup` and crypto such as `pbkdf2` off the event loop. {#wild-libuv}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **pool size** — the real parallelism dial (corePoolSize and maximumPoolSize in Java). Use near core count for CPU-bound work. For input-bound work use cores x (1 + wait / compute), with both times measured under real load.
- **queue bound** — an unbounded queue converts overload into silent memory growth and latency. A bounded one converts it into visible backpressure the caller must handle
- **rejection policy** — what happens when the queue is full: throw, block the submitter, run on the caller's thread, or drop. Each choice puts the cost of overload on a different party. Check your library's default: Java's `ThreadPoolExecutor` throws `RejectedExecutionException`
- **idle keep-alive** — how long an elastic pool retains an idle worker before retiring it. Too short and every burst pays for thread creation again; too long and the pool never shrinks
- **core and max with a bounded queue** — threads above core start only after the queue is full. Raising maximumPoolSize alone changes nothing while the queue has room, so tune core, max and queue bound together

### Signals to watch
<!--meta polarity=signal-->

- **queue depth** — a burst that drains is fine; sustained growth means arrival rate exceeds service rate and latency is compounding
- **time-in-queue** — the wait a task suffers before it even starts — under saturation it dwarfs execution time, and callers feel the sum
- **active workers against pool size** — pinned at max for minutes is saturation. With idle CPU the workers are blocked; with busy CPU they are working. Near zero with a deep queue points to workers that died or never started
- **rejection count** — every rejection is load the pool refused; a count that is always zero may just mean the queue is unbounded

### Failure modes under load
<!--meta polarity=failure-->

- **pool-induced deadlock** — a task submits sub-tasks to the same pool and blocks waiting for them; once every worker is waiting, nothing can ever run
- **blocked-worker starvation** — a few tasks stuck on slow I/O occupy all workers — throughput collapses to zero while the CPU sits idle
- **unbounded-queue creep** — the pool looks healthy while the queue grows for hours; the symptom finally surfaces as memory exhaustion or timeouts far downstream
- **cross-task contamination** — one task leaves thread-local data on its worker, and the next task reads it. The thread-local reset check covers this fault; a catch-all handler does not

### Readiness checklist
<!--meta polarity=check-->

- bound the queue and pick the rejection policy deliberately — the default is a decision either way
- never block inside a task on work submitted to the same pool; give nested work its own pool or a work-stealing design
- name every pool so it is identifiable in thread dumps and metrics
- wrap tasks with a catch-all handler so one failure cannot silently kill a worker
- reset or avoid thread-local state between tasks — workers are shared, their memory is not private

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Run tasks on a fixed set of workers instead of one thread per task. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Bulkhead](../distributed/resilience/bulkhead.md) — Separate pools are a common bulkhead
- [Producer-Consumer](./producer-consumer.md) — A pool of consumers drains the queue
- [Future / Promise](./future-promise.md) — Submitting work returns a future
- [Semaphore](./semaphore.md) — The pool's size limit is a counting semaphore over its workers
- [Reactor](./reactor.md) — A pool absorbs handler work so the event loop never blocks
- [Fork-Join](./fork-join.md) — A fork-join pool is a thread pool tuned for many small tasks that wait for each other
- [Proactor](./proactor.md) — A pool of workers can drain a proactor's completion queue
- [Backpressure](./backpressure.md) — A bounded queue in front of the pool rejects or parks submitters instead of growing
- [Splitter](../messaging/splitter.md) — A split is a common source of the many small tasks a pool drains.
- [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) — The pool's bounded queue levels bursts for its workers
- [Competing Consumers](../messaging/competing-consumers.md) — Pool workers compete for tasks on one shared queue
- [Channels](./channels.md) — Pool workers can take jobs from a channel

**Alternative to**

- [Barrier](./barrier.md) — Use a barrier instead when the same threads must all finish one phase before any starts the next
- [Actor Model](./actor-model.md) — Use actors when the runtime gives a cheaper unit than an OS thread

**Variant of**

- [Object Pool](../gof/extra/object-pool.md) — A thread pool is an object pool of workers

**Prevents**

- [Resource Leak](../../hazards/resource-leak.md) — Bounded, reused workers with lifecycle management instead of leak-prone ad-hoc threads

**Exposed to**

- [Busy Front End](../../hazards/busy-front-end.md) — Can fall into busy front end when background jobs sharing the request pool or the same cores starve request handling
- [Connection-Pool Exhaustion](../../hazards/connection-pool-exhaustion.md) — Can fall into connection pool exhaustion when a bounded pool with an unbounded wait hangs requests silently
- [Noisy Neighbour](../../hazards/noisy-neighbour.md) — Can fall into noisy neighbour when one shared pool lets a slow or heavy task class take every worker
- [Synchronous I/O](../../hazards/synchronous-io.md) — Can fall into synchronous io when a fixed pool of worker threads runs out when each one parks on a blocking call
- [Unbounded Queue](../../hazards/unbounded-queue.md) — Can fall into unbounded queue when a work queue with no limit turns overload into slow answers until the heap is exhausted
- [Starvation](../../hazards/starvation.md) — Can fall into starvation when long or blocking tasks hold every worker

<!-- relationships:end -->
