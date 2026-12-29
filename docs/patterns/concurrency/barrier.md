---
title: Barrier
description: "Every thread waits at a point until all have arrived, then all continue together"
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, throughput]
status: stable
aliases: [cyclic barrier, rendezvous, thread barrier, synchronization barrier, sync point]
solves: ["workers read partial results from a round that has not finished, so every phase mixes old and new data", I need all workers to finish step one before any of them starts step two, my parallel loop gives wrong answers because the next round starts before the last one ends, "threads work in rounds and I restart them every round, which costs too much"]
asks: [How do I make a group of parallel threads pause for each other between the steps of a simulation?, What is the concurrency tool where the last thread to show up opens the gate for the whole group?, How do I make all my helpers stop and wait for the slowest one before the next part begins?, Our iterative solver swaps buffers after each timestep; which primitive synchronises a fixed party of long-lived threads per iteration?]
---

# Barrier

A meeting point for a fixed group of threads: each one waits there until all have arrived, then all continue together.

## What it is
<!--meta block=description-->

A job split across workers often runs in phases, and phase two needs every worker's phase-one result. With no stopping point, a fast worker starts phase two and reads data a slow worker has not written yet, so the output is wrong and nothing reports an error. A barrier holds each arriving thread until a set number have arrived, then releases them all at once. No thread starts the next phase before every thread has finished the last.

## Explained
<!--meta block=explain-->

A barrier is a counter plus a gate for a fixed group of threads. Each thread that reaches it waits, and the last arrival opens the gate so all of them continue together. Choose it over ending and restarting the threads when the same group repeats the phase many times, because the threads and their local state stay alive. Choose a [semaphore](./semaphore.md) instead when you only cap how many threads enter, not when they all move on together.

- **Slowest thread sets the pace.** Every other thread idles until it arrives.
- **A missing thread hangs the rest.** One crash leaves the others parked forever.
- **Fixed party count.** A wrong count hangs the group or releases it early.

**Example.** Eight threads run a simulation with 10 ms of work per step each. One thread gets a heavier slice and needs 40 ms. A barrier holds the other seven for 30 ms every step, so a step takes 40 ms. The group does 110 ms of work in 8 x 40 = 320 ms of thread time, so it is about 34% busy. Spreading the heavy slice's extra 30 ms evenly over all eight threads brings each step to about 14 ms (110 / 8 = 13.75) and the busy share above 90%. The cost is more code to split and merge the slice, and a second barrier if the merge must finish before the next step starts.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a group of threads stay in step? Steps 2 and 3 are the whole pattern: every arrival is counted, all but the last are parked, and the last arrival in step 3 triggers the release in step 4."
flowchart LR
    W["Worker threads"]
    subgraph B["The barrier"]
        C[("Arrived count, out of N")]
        P[("Parked threads")]
    end
    N["Next phase"]
    W -->|"1 finish this phase's work"| C
    C -->|"2 count below N: park the thread"| P
    C -->|"3 count reaches N: last arrival opens the gate"| P
    P -->|"4 release every parked thread together"| W
    W -->|"5 start the next phase"| N
    N -->|"6 reach the barrier again"| C
```

```mermaid caption="Three workers finish at different times. A and B park on arrival, and C, the slowest, opens the gate for all three."
sequenceDiagram
    participant A as Worker A
    participant B as Worker B
    participant C as Worker C
    participant X as Barrier
    A->>X: wait()
    Note over A,X: A parks, 1 of 3
    B->>X: wait()
    Note over B,X: B parks, 2 of 3
    C->>X: wait()
    Note over C,X: C is the third arrival
    X-->>A: released
    X-->>B: released
    X-->>C: released
    Note over A,C: all three start the next phase
```

## Variations
<!--meta block=variations-->

- **Cyclic barrier** — The barrier resets after each release, so the same group reuses it for every phase of a loop. Java names it `CyclicBarrier`, and the reset needs a generation count so a fast thread cannot lap the slow ones.
- **One-shot latch** — Waiters block until a count of events reaches zero. The counting threads do not wait for each other, so a latch is a related primitive, not a form of barrier. Java's `CountDownLatch` opens once only; Go's `sync.WaitGroup` can be reused once its count returns to zero.
- **Barrier action** — One piece of code runs exactly once when the last thread arrives and before anyone is released. It suits merging the phase's partial results.
- **Phaser** — The number of parties can change between phases, so threads may join or leave. Java's `Phaser` lets parties join and leave between phases; C++20's `std::barrier` lets a thread leave with `arrive_and_drop` but not join.
- **Combining-tree barrier** — Arrivals are counted up a tree of small counters instead of one shared counter, which removes the hot spot when hundreds of threads arrive together.
- **Async barrier** — A task awaits the barrier instead of blocking a thread, so a runtime with few threads can hold thousands of waiting tasks. Rust's `tokio::sync::Barrier` and Python's `asyncio.Barrier` work this way.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Phases cannot overlap** — no thread reads a neighbour's result before it is written, so phase-by-phase algorithms need no per-item locks when each phase reads one buffer and writes another. Writes made before the barrier are visible to every thread after it, so plain reads in the next phase are safe.
- **Threads stay alive between phases** — the same workers and their local state run every round, with no spawn and join cost each time.
- **One mechanism for all workers** — the code states the dependency as a single call, which is easier to check than flags and polling.
- **No polling** — a parked thread sleeps until the last arrival, so a blocking barrier costs no CPU while it waits. A spinning barrier trades CPU for faster wake-up, and spinning with more threads than cores stalls; OpenMP exposes the choice as `OMP_WAIT_POLICY` (`ACTIVE` or `PASSIVE`).

### Cons
<!--meta polarity=con-->

- **The slowest thread sets the pace** — every other thread idles until it arrives; split the work into smaller equal chunks so arrivals bunch up.
- **A thread that never arrives hangs the rest** — one crash or early return leaves N-1 threads parked; use a timed wait and a broken-barrier signal.
- **The party count is fixed** — a wrong count, or a thread added later, hangs or releases too early; a phaser-style barrier lets the count change.
- **Every phase ends in a full stop** — each barrier is a synchronization point where nothing runs ahead, so use as few as the algorithm needs.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Your threads work in lock-step rounds** — a simulation step, a solver iteration, a map pass then a reduce pass.
- **Each phase reads what every thread wrote in the last one** — a grid update that reads the neighbours' values from the last step.
- **The same group runs many rounds** — respawning threads each round costs more than parking them.

### Avoid when
<!--meta polarity=avoid-->

- **The work splits once and merges once** — [fork-join](./fork-join.md) waits at the end only, with no repeated stop.
- **Work items are independent** — a [thread pool](./thread-pool.md) with a queue keeps every thread busy and needs no meeting point.
- **Thread speeds differ a lot** — the fast threads spend most of each round idle; give the slow thread less work or drop the barrier.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A grid simulation steps behind one reusable barrier.** — Each thread reads the last step from one grid and writes its own band of a second grid, then waits at a cyclic barrier. The two grids swap there. No thread reads a cell while its owner writes it, so you need no per-cell locks. The same threads and their local state run every step, so you pay no spawn and join cost per round.
- **A barrier action merges the round's partial results once.** — Each thread leaves a partial sum, and the action runs exactly once when the last thread arrives, before anyone is released. Every thread then starts the next round from the same merged total. Java's CyclicBarrier action and C++20's std::barrier completion function work this way. The POSIX (Portable Operating System Interface) barrier releases every waiter first, so the PTHREAD_BARRIER_SERIAL_THREAD waiter merges while the rest wait at a second barrier.
- **A timed wait turns a crashed worker into a reported failure.** — One worker of eight throws and never arrives. The other seven wait with a timeout set above the slowest normal phase, the timeout breaks the barrier, and every waiter sees the break. In Python each waiter raises BrokenBarrierError, so the job fails loudly at the timeout instead of leaving seven threads parked forever.
- **Balanced slices keep arrivals bunched.** — Seven threads do 10 ms per step and one slice needs 40 ms, so every step takes 40 ms and the group is about 34% busy. Spreading the extra 30 ms over all eight threads brings a step to about 14 ms and the busy share above 90%. You pay with code to split and merge the heavy slice, plus a second barrier if that merge must finish first.

### Bad
<!--meta polarity=bad-->

- **A barrier over independent work items.** — A team batches unrelated requests into rounds and parks every thread at the end of each round. No item needs another's result, so the wait buys nothing. The fast threads idle until the slowest item finishes, and throughput drops to the pace of the worst item. A thread pool with a queue keeps every thread busy with no meeting point.
- **A fixed party count that no longer matches the threads.** — The barrier is created for eight parties, and a later change starts a ninth worker or stops one early. With too few arrivals the group hangs at the first phase end. With too many, the barrier releases before every thread has finished, and the next phase reads unwritten data with no error. A phaser-style barrier lets the count change between phases.
- **An untimed wait behind an early return.** — A worker hits an error path and returns without reaching the barrier. The other N-1 threads park forever, and nothing logs a failure because nothing has failed yet. The job looks slow, not broken. Give every wait a timeout and treat a timeout as a broken barrier.
- **A barrier after every small sub-step.** — A developer adds a barrier between each pair of statements to be safe. Each barrier is a full stop where nothing runs ahead, so the slowest thread sets the pace many times per round. Most stops guard no real dependency. Place a barrier only where the next phase reads what another thread wrote.

## Use cases
<!--meta block=usecases-->

- **An iterative solver that converges in rounds.** — Every thread computes its share of the next estimate from the last one. The next iteration must see every thread's new values, and the same group repeats the step until the answer settles.
- **A map pass followed by a reduce pass.** — No reducer may start until every map task has finished, or it merges a partial set of results. One barrier between the two passes states that rule in a single call.
- **A parallel loop region with phases.** — In OpenMP, a #pragma omp barrier holds every thread of the region until all arrive. Many worksharing constructs end with an implicit barrier, so check those before you add your own and pay for a second stop.
- **Workers that join or leave between phases.** — A fixed count breaks once the group size changes. A phaser-style barrier, such as Java's Phaser, lets parties join and leave between phases, so the group shrinks or grows without a hang.
- **Hundreds of threads arriving at once.** — One shared counter becomes a hot spot when every thread updates it at the same moment. A combining-tree barrier counts arrivals up a tree of small counters and removes that contention.
- **Thousands of tasks on a few threads.** — A blocking barrier would tie up one thread per waiter and starve the runtime. An async barrier lets each task await instead of block, so a small thread count holds thousands of waiting tasks.

## Code sketch
<!--meta block=sketch-->

```go summary="Go — a reusable barrier built on a condition variable"
var ErrBroken = errors.New("barrier broken")

type Barrier struct {
	mu      sync.Mutex
	cond    *sync.Cond
	parties int  // N threads that must arrive
	waiting int  // how many have arrived this round
	gen     int  // round number, so a fast thread cannot lap the others
	broken  bool // set by Break; every Wait then fails
}

func (b *Barrier) Wait() error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.broken {
		return ErrBroken
	}
	gen := b.gen
	b.waiting++
	if b.waiting == b.parties { // last arrival opens the gate
		b.waiting = 0
		b.gen++
		b.cond.Broadcast()
		return nil
	}
	for gen == b.gen && !b.broken {
		b.cond.Wait() // re-check: Break also broadcasts, so the round may not be over
	}
	if gen == b.gen {
		return ErrBroken
	}
	return nil
}

// Break fails every waiter at once: call it from a timer for a timeout, or from a worker that crashes.
func (b *Barrier) Break() {
	b.mu.Lock()
	b.broken = true
	b.cond.Broadcast()
	b.mu.Unlock()
}

// NewBarrier sets cond = sync.NewCond(&b.mu). Each worker calls Wait() once per step.
```

## In the wild
<!--meta block=wild-->

- **Java CyclicBarrier** — In `java.util.concurrent` since Java 5, 2004; a timeout or interrupt in `await` breaks the barrier for every waiter. {#wild-java-cyclicbarrier}
- **POSIX pthread_barrier_t** — POSIX.1-2001; `pthread_barrier_init` sets the count, and `pthread_barrier_wait` returns `PTHREAD_BARRIER_SERIAL_THREAD` to one waiter, for a once-per-round merge. {#wild-pthread-barrier}
- **C++20 std::barrier** — C++20, 2020; a reusable barrier whose completion function runs once per phase. `std::latch` is the one-shot form. {#wild-cpp-std-barrier}
- **Python threading.Barrier** — Python 3.2, 2011; `abort` or a timeout breaks it, and waiters then raise `BrokenBarrierError`. {#wild-python-threading-barrier}
- **OpenMP barrier** — OpenMP 1.0, 1997; `#pragma omp barrier` holds every thread of a parallel region until all arrive. {#wild-openmp-barrier}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **party count** — How many threads must arrive. It must equal the number of threads that really call the barrier each round.
- **wait timeout** — How long a thread waits before it treats the barrier as broken. Without one, a missing thread hangs the group. Set it to a multiple of the round duration seen in a normal run. When it fires, break the barrier so every waiter fails together, then stop the round instead of retrying.
- **work chunk size** — How finely each phase is split across threads. Smaller chunks narrow the gap between first and last arrival.
- **barrier action** — Code that runs once per round when the last thread arrives. Keep it short, because every thread waits for it.

### Signals to watch
<!--meta polarity=signal-->

- **arrival spread** — The time between the first and the last arrival each round. A wide spread is idle time you pay for.
- **wait time per thread** — How long each thread parks per round. A thread that never waits is the straggler.
- **round duration** — Time from release to release. It tracks the slowest thread and should be steady.
- **idle share** — Parked time divided by total thread time. A high share means the barrier costs more than it protects.

### Failure modes under load
<!--meta polarity=failure-->

- **straggler** — One slow thread, from a heavy slice, a page fault or a descheduled core, stretches every round for all threads.
- **missing arrival** — A thread that crashed or returned early leaves the others parked. The service looks frozen with no error.
- **wrong party count** — Too high and the group hangs. Too low and the barrier opens before the last thread has finished.
- **barrier inside a lock** — A thread that waits at the barrier while holding a lock another worker needs will deadlock the group.

### Readiness checklist
<!--meta polarity=check-->

- the party count equals the real number of threads on every code path, including error paths
- a thread that fails still breaks or leaves the barrier, so the others do not wait forever
- waits use a timeout and the timeout is handled
- no lock is held while waiting at the barrier
- a test with one deliberately slow thread shows the round time and the idle share you expect

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Hold every thread at a point until all have arrived before any goes on. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Mutex](./mutex.md) — A barrier is built from a counter guarded by a lock plus a way to wait for it
- [MapReduce](../distributed/coordination/mapreduce.md) — Holds every reducer until every map task has finished

**Alternative to**

- [Fork-Join](./fork-join.md) — Keeps the same threads alive across phases and makes each wait for the others at the end of a phase
- [Thread Pool](./thread-pool.md) — Independent items on a queue keep every thread busy with no meeting point; a barrier holds all threads at each phase end

**Often confused with**

- [Semaphore](./semaphore.md) — Barrier makes all move together; semaphore caps how many enter

**Prevents**

- [Race Condition](../../hazards/race-condition.md) — No thread starts a phase before every thread has finished the last, so none reads data another has not yet written

<!-- relationships:end -->
