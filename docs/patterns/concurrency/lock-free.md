---
title: Lock-Free
description: Update shared memory with an atomic retry loop instead of a lock
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, throughput, latency]
status: stable
aliases: [non-blocking, non-blocking algorithm, lockless, CAS loop, compare-and-swap loop]
solves: [a hot counter is contended by every thread and the mutex is the bottleneck, my worker threads spend more time waiting for the lock than doing work, one thread being descheduled while holding the lock stalls everything behind it, I need a queue several threads can push to without any of them blocking, "profiling shows almost all the time in lock acquisition, not in the critical section"]
asks: [How do I update a shared pointer or counter from many threads safely without using a mutex?, "What is the technique called where a thread writes only if the value has not changed, and otherwise tries again?", Can many threads change the same number safely without making each other stop and wait?, How do I avoid the ABA problem and reclaim nodes safely in a multi-producer stack built on atomic CAS instructions?]
---

# Lock-Free

Many threads update the same word of memory by reading it, computing a new value, and committing with one atomic instruction that lands only if nobody else wrote first.

## What it is
<!--meta block=description-->

With a lock, if the holder is paused mid-update, every other thread waits behind it. Lock-free code avoids the lock. A thread reads a shared word, computes the new value, and commits with one atomic compare-and-swap instruction that writes only if the word is unchanged. If it lost a race, it re-reads and tries again.

## Explained
<!--meta block=explain-->

Lock-free code changes shared data with an atomic compare-and-swap: you read the current value, compute the new one, and ask the CPU to store it only if the value is still what you read. If another thread got there first, the swap fails and you retry. No thread holds a lock, so a paused or killed thread never blocks the others, and the system as a whole keeps moving. Choose it over a lock-based [monitor object](monitor-object.md) for a counter, flag or pointer on a hot path that cannot afford a thread sleeping while it holds a lock. Each commit is one atomic swap of one word. A queue append takes two such swaps, and any thread must be able to finish a half-done append. A stack or queue also has to free removed nodes safely, so take a tested library's version rather than writing your own.

- **ABA problem** A value that goes from A to B and back to A passes the check wrongly; attach a counter that only goes up.
- **Memory reclamation** You cannot free a node another thread may read. Use hazard pointers (readers announce nodes), epochs or garbage collection.
- **Contention** Under heavy contention retries can lose to a mutex, so measure at your real thread count.
- **Memory ordering** Ordering bugs appear on only some CPUs; use the language atomics with explicit ordering.

**Example.** Eight threads add to one shared counter in a tight loop. With a mutex, the OS pauses the thread that holds the lock for 10 ms, and the other seven wait the full 10 ms doing nothing. With compare-and-swap, a paused thread holds nothing, so the other seven keep counting. The cost shows in the worst case: if all eight read the same value and swap at once, one wins and seven fail and redo the work, and the cache line bounces between cores. If that repeats every round, most attempts fail. For a plain counter, fetch-and-add does the job with no failures, and so does one counter per thread added up at the end.

## How it works
<!--meta block=structure-->

```mermaid caption="How do many threads update one word without any of them holding a lock? Steps 2 and 3 run with nothing held, and step 4 is the only moment that can change the word — one instruction that either applies whole or does nothing at all."
flowchart LR
    Read["Read the shared word"]
    Compute["Compute the new value from it"]
    subgraph Atomic["One atomic instruction"]
        CAS{"Word still holds what you read?"}
        Word[("Shared word")]
    end
    Done["Committed — your value is visible"]
    Word -->|"1 load current value"| Read
    Read -->|"2 old value in hand"| Compute
    Compute -->|"3 offer old and new"| CAS
    CAS -->|"4 compare, write if unchanged"| Word
    Word -->|"5 applied"| Done
    CAS -->|"6 changed: nothing written"| Read
```

```mermaid caption="What happens to the loser of a race? B's swap is rejected because the word no longer holds what B read, so B recomputes from 8 and commits 9 — no update is lost, and neither thread ever waits for the other."
sequenceDiagram
    participant A as Thread A
    participant W as Shared word, starts at 7
    participant B as Thread B
    A->>W: read 7
    B->>W: read 7
    A->>W: swap 7 for 8
    W-->>A: applied, word is 8
    B->>W: swap 7 for 8
    W-->>B: rejected, word is 8
    B->>W: read 8
    B->>W: swap 8 for 9
    W-->>B: applied, word is 9
```

## Variations
<!--meta block=variations-->

- **Compare-and-swap retry loop** — The general shape: load the current value, compute a replacement from it, swap it in only if the load is still current, and start over on rejection. It closes the read-modify-write [race condition](../../hazards/race-condition.md) without a lock, and most lock-free structures are built from it.
- **Atomic counters and fetch-and-add** — When the new value depends on the old one by a fixed amount, the hardware does the whole read-modify-write as one operation, and your code has no loop to retry. It is one instruction on x86 and on ARMv8.1 or later; older ARM processors run a hidden retry loop that still cannot fail from your side. An atomic increment cannot fail, so contention costs you waiting for the cache line, never recomputation. Reach for it before the general loop whenever the update is plain arithmetic, a bit set, or a bit clear.
- **Lock-free queues and stacks** — The same swap applied to a link pointer builds whole containers: the Treiber stack points a new node at the current head and swaps the head to it. The Michael–Scott queue does the same at both ends with a two-step append, each step one swap of one word. Any thread can finish that append on the owner's behalf, and that helping step is what keeps the structure moving when a producer stalls mid-insert.
- **Wait-free, lock-free, obstruction-free** — Three progress guarantees, strongest first. Wait-free means every thread completes in a bounded number of its own steps, so no thread can be starved. Lock-free means some thread always completes, which permits an unlucky thread to retry forever while others make progress. Obstruction-free means only that a thread completes if it eventually runs without interference. Most published algorithms, and most of what a library gives you, are lock-free rather than wait-free — check which one you were sold before you promise a latency bound.
- **Publish by pointer swap** — Build the new version off to one side where no thread can see it, then swap one pointer to show it all at once — [Copy-on-Write](./copy-on-write.md) published atomically. Readers need no lock, only an acquire load of the pointer, because they only ever see a complete version, old or new, and writers serialize on that single swap. Knowing when the old version is safe to free is the memory reclamation problem.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **No thread can stall another by being descheduled** — the system keeps advancing even when the scheduler stops a thread mid-operation.
- **Nothing is acquired**, so there is no acquisition order to get wrong and no [deadlock](../../hazards/deadlock.md) to design against.
- **On a lightly contended word**, one atomic instruction replaces an acquire-and-release pair that costs more than the update it guards.
- **Usable where blocking is forbidden** — an audio callback or a signal handler cannot wait on a mutex, but it can complete an atomic operation.

### Cons
<!--meta polarity=con-->

- **The ABA problem**: a word that changes to something else and back reads as untouched, so the swap succeeds on a value whose meaning has moved. Tag the pointer with a counter that only increments, or protect it with a hazard pointer.
- **Memory reclamation is the hard part**. You cannot free a node while another thread may still be reading it, so a lock-free container needs epoch-based reclamation, hazard pointers, or a garbage collector that solves it for you.
- **Under heavy write contention** the retry loop can be slower than a mutex: every attempt drags the cache line to another core, and losers burn CPU retrying instead of parking.
- **Lock-free is a progress guarantee**, not a speed guarantee. It promises the system as a whole advances; it promises nothing about any individual thread's latency, and nothing about being faster than a lock.
- **Correctness depends on memory ordering**. Compiler and CPU both reorder around ordinary loads and stores, so each operation needs the right acquire, release or sequentially-consistent annotation — and the bugs appear only on some hardware, under some load.
- **The atomicity covers one word** — two adjacent ones where the hardware offers a double-width swap, and no more. An invariant spanning independent locations still needs a lock, or a whole new version published behind a single pointer.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A small piece of shared state** — a counter, a flag, a queue head — is touched by many threads, and profiling puts the time in lock acquisition rather than in the critical section.
- **No participant may block**: an audio or control loop, a signal handler, an interrupt path, or any code that must not call into the scheduler. A deadline holds only with a wait-free operation or a bounded retry; a plain lock-free loop gives no latency bound.
- **One slow thread** must not be able to freeze the rest — a pipeline stage that stalls should cost its own work, not everybody's.
- **A tested library already offers the structure** you need — a concurrent queue, an atomic counter, an atomic reference. Using one is the normal way to adopt this pattern.

### Avoid when
<!--meta polarity=avoid-->

- **Lock-free is the wrong default most of the time**. A [Monitor Object](./monitor-object.md) is correct by inspection, reviewable by anyone on the team, and frequently faster — take it unless you can name the reason it fails you.
- **The update spans more than one location** and no tested library structure covers it, or the critical section calls anything that waits. Neither fits in a single atomic instruction. Allocate a node before the swap, as the Treiber stack does, never inside the retried step.
- **Contention is heavy and nearly every operation writes**: the losers spin and the cache line ping-pongs between cores, where a lock would have parked them cheaply.
- **You would be writing the algorithm yourself** for anything past a counter or a flag, without a memory model in your head and a stress test on real hardware. Take the library's version.
- **The state can be partitioned instead** — [Thread Confinement](./thread-confinement.md) removes the sharing rather than making it cheaper, and unshared state needs no atomics at all.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Fetch-and-add for a shared counter** — Eight threads add to one counter in a tight loop. Use fetch-and-add, not a compare-and-swap loop: the hardware does the whole read-modify-write as one operation that cannot fail from your side, so nothing is recomputed. A thread the OS pauses for 10 ms holds nothing, so the other seven keep counting.

  ```go
  var hits atomic.Int64

  func record() {
  	hits.Add(1) // cannot fail: no retry loop in your code
  }
  ```

- **Publish a new version behind one pointer** — Build the new version of a shared structure off to one side, then compare-and-swap one pointer against the version you copied. On failure, rebuild from the new one, or two writers lose an update. Readers need only an acquire load, so they always see a complete version. Run it in a garbage-collected language, or add epoch-based reclamation, because the old version stays readable until the last reader leaves.

- **A library queue between producers and consumers** — Take a tested lock-free queue, such as Java's ConcurrentLinkedQueue, instead of writing one. Producers and consumers advance the head and tail with atomic swaps, so no operation blocks another. Any thread can finish a stalled producer's two-step append, so one slow producer does not freeze the queue. The garbage collector frees the nodes, which removes the reclamation problem.

- **An atomic hand-off into an audio callback** — An audio callback cannot wait on a mutex, but it can complete an atomic operation. Store a parameter that fits one word with an atomic store; publish a larger set as a new version behind one pointer, read with one acquire load. Both finish in a fixed number of steps. A compare-and-swap retry loop gives no latency bound, so keep it out of the callback.

### Bad
<!--meta polarity=bad-->

- **A hand-written stack that frees popped nodes at once** — In a language with no garbage collector, a pop that frees the node at once breaks a reader that still holds it. The allocator can also reuse the address, so a stale head passes the compare-and-swap: the ABA problem. Tag the pointer with a counter that only goes up, and use hazard pointers or epoch-based reclamation. Better, take the library's stack.
- **Two swaps for a change that spans two words** — Moving an amount between two balances with two separate compare-and-swaps leaves a gap between them. Another thread reads in that gap and sees the amount in neither balance, or in both. The atomicity covers one word only. Guard the pair with a [monitor object](monitor-object.md), or publish both balances as one new version behind a single pointer.
- **Every thread writing one hot word** — Under heavy write contention, all threads swap the same word on every operation. One wins and the rest fail and redo their work, while the cache line bounces between cores. The retry loop can then run slower than a [mutex](mutex.md), which would have parked the losers cheaply. Measure at your real thread count, or give each thread its own counter and add them up at the end.
- **A lock-free rewrite for contention nobody measured** — Replacing a working monitor object with a hand-built lock-free structure, with no profile showing lock time, buys risk and no speed. Memory ordering bugs appear only on some CPUs, under some load, and few reviewers can check the code. Keep the lock until profiling puts the time in lock acquisition.

## Use cases
<!--meta block=usecases-->

- **Lock acquisition dominates the profile** — Many threads touch a counter, a flag or a queue head, and profiling puts the time in taking the lock, not in the work it guards. On a lightly contended word, one atomic instruction replaces the acquire-and-release pair. If nearly every operation writes, measure first, because the retry loop can lose to the lock.
- **A path that must never block** — A signal handler, an interrupt path or a control loop cannot call into the scheduler. An atomic operation completes there where a mutex wait is forbidden. Use a wait-free operation or a bounded retry when a deadline rides on it, because a plain lock-free loop gives no latency bound.
- **A stalled stage must not stall the pipeline** — One slow pipeline stage, descheduled or paused mid-operation, should cost its own work, not everybody's. With no lock held, a paused thread blocks no one. The system keeps advancing, but no single thread's latency is bounded.
- **A high-priority task must not wait on a low one** — A low-priority thread that holds a lock can be preempted while a high-priority task waits on it. Taking no lock removes that [priority inversion](../../hazards/priority-inversion.md).
- **Fast event hand-off between threads** — Threads pass events through a [ring buffer](ring-buffer.md), and a lock per event would cost more than the hand-off. Producers claim slots by advancing a shared sequence counter with compare-and-swap. Pad the counters so two never share a cache line, because false sharing can cost more than the claim itself once the claim is cheap.
- **Read-mostly state that changes rarely** — A structure read on every request and rebuilt now and then fits a single pointer swap. Readers take no lock and always see a whole version. Free the old version only through a garbage collector or epoch-based reclamation, because a reader may still hold it.

## Code sketch
<!--meta block=sketch-->

```go summary="Go — a retry loop over one word of shared memory"
// One word of shared memory. Nothing else is shared.
var slot atomic.Int64

// Read, compute, commit-if-unchanged. Nothing is held between the steps, so a
// goroutine descheduled here blocks nobody: it just loses the next swap.
func applyAtomically(update func(seen int64) int64) int64 {
	for {
		seen := slot.Load()
		next := update(seen)
		// CompareAndSwap writes next only if the slot still holds seen.
		if slot.CompareAndSwap(seen, next) {
			return next
		}
		// Someone committed first, so next was computed from a value that
		// no longer exists. Discard it and read the new one.
	}
}

// The loop is the general shape. For plain arithmetic skip it: Add cannot
// fail from the caller's side, and is one instruction on x86 and ARMv8.1+.
func increment() { slot.Add(1) }
```

## In the wild
<!--meta block=wild-->

- **java.util.concurrent.atomic** — Java 5, 2004; `compareAndSet(expect, update)` is the swap, `getAndIncrement()` the fetch-and-add, `AtomicStampedReference` the ABA stamp. {#wild-jdk-atomic}
- **Java ConcurrentLinkedQueue** — Java 5, 2004; the Michael–Scott non-blocking queue, its nodes freed by the garbage collector. {#wild-jdk-concurrent-linked-queue}
- **C++ std::atomic** — C++11; `compare_exchange_weak` and `compare_exchange_strong` take an explicit memory order, and C++26 adds hazard pointers and read-copy-update for reclamation. {#wild-cpp-std-atomic}
- **Boost.Lockfree** — C++ library, current; a queue and a stack for many producers and consumers, lock-free where the CPU has the atomic instructions they need. {#wild-boost-lockfree}
- **Rust crossbeam-epoch** — 0.9 line current; epoch-based reclamation that frees a removed node only once no pinned thread can still read it. {#wild-crossbeam-epoch}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **memory ordering per operation** — Each atomic read, write and swap carries the ordering it needs — relaxed, acquire/release, or sequentially consistent (`std::memory_order` in C++, the access mode of a `VarHandle` in Java). Weaker orderings let the compiler and CPU reorder more and cost less; they are also where the bugs live, so weaken one only when you can say what it still guarantees.
- **backoff between failed attempts** — Whether a losing thread retries immediately, issues a spin-wait hint first (`Thread.onSpinWait()`), or backs off for a growing interval. Immediate retry is fastest when contention is light and is exactly what collapses throughput when it is not.
- **padding and alignment of the contended word** — Two counters that land on one cache line are contended as if they were one variable, whatever the code says. Padding each to its own line trades memory for the coherence traffic it removes.
- **the reclamation scheme** — Which way you free removed nodes. It decides more about the implementation than the swap does, so choose it before you write the algorithm.

### Signals to watch
<!--meta polarity=signal-->

- **retries per successful operation** — Count failed swaps against completed ones. Near zero means the optimistic bet is paying; a rising ratio means threads are now spending their time recomputing values they will throw away.
- **throughput against thread count** — Plot completed operations as you add threads. A curve that flattens and then falls is the contention signature, and it is the measurement that decides between this and a lock.
- **cache misses on the contended line** — CPU performance counters attribute coherence traffic to the hot address. Misses climbing while the retry count stays flat points at false sharing rather than at real contention.
- **retired-but-not-yet-freed nodes** — In a hazard-pointer or epoch scheme, the depth of the pending-reclamation list. It should oscillate around a bound; a monotonic climb means some thread is not letting the epoch advance.

### Failure modes under load
<!--meta polarity=failure-->

- **retry collapse under write contention** — Every attempt pulls the cache line to a different core, so more threads produce more failed swaps rather than more work. Throughput falls as you add threads, and the profile shows the CPUs fully busy while completed operations sink well below the single-thread rate.
- **false sharing** — An unrelated variable sharing the cache line makes an uncontended word behave like a contended one. It looks like inexplicable contention on a value only one thread writes.
- **reclamation stall** — In an epoch scheme, one thread parked inside a read section pins the epoch, so nothing retired after it can be freed; a held hazard pointer pins only the node it names. Memory grows steadily under load and the process is killed for its footprint, not for anything the algorithm did wrong.
- **starvation of one thread** — Lock-free guarantees that some thread completes, not that yours does. Under sustained load a slow or unlucky thread can lose every race, which an aggregate throughput number hides completely — watch the tail latency, not the mean.

### Readiness checklist
<!--meta polarity=check-->

- Benchmark against a plain mutex at the real thread count before adopting; the lock wins often enough that skipping this step is how the slower option gets shipped.
- Choose the reclamation scheme before writing the algorithm, and know which thread is allowed to free a node.
- Prove the ABA case impossible, or carry a monotonic tag or a hazard pointer that makes it so.
- State the ordering on every atomic operation and justify any that is weaker than sequentially consistent where it is written.
- Bound the retry loop with a backoff, so contention degrades throughput smoothly instead of collapsing it.
- In C++, check `is_lock_free()` for every atomic width you use on the target CPU; false means the library fell back to a hidden lock.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Update shared memory with an atomic retry loop instead of a lock. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Copy-on-Write](./copy-on-write.md) — The pointer swap that publishes a new copy is a single atomic compare-and-swap
- [Ring Buffer](./ring-buffer.md) — Lock-free queues often use a ring as their storage

**Alternative to**

- [Monitor Object](./monitor-object.md) — One lock across the critical section, or no lock and a retry loop
- [Mutex](./mutex.md) — Updates shared data with atomic operations and no lock, so no caller waits for a lock holder
- [Thread Confinement](./thread-confinement.md) — Makes the shared word cheap to update; confinement removes the sharing so no atomics are needed
- [Read-Write Lock](./rw-lock.md) — Readers take no lock at all, so none waits

**Often confused with**

- [Conditional Write](../distributed/coordination/conditional-write.md) — Same compare-and-swap idea at a different scope: a word in memory, not a row in a store
- [Optimistic Concurrency Control](../distributed/coordination/optimistic-concurrency-control.md) — The same read-verify-retry shape, but within one process and over a single word

**Prevents**

- [Deadlock](../../hazards/deadlock.md) — No locks are held, so no cycle of waiters can form
- [Priority Inversion](../../hazards/priority-inversion.md) — Takes no lock, so no low-priority holder can be preempted while a high-priority task waits.
- [Race Condition](../../hazards/race-condition.md) — Removes the race window on shared memory without a lock

**Exposed to**

- [Premature Optimization](../../hazards/premature-optimization.md) — Can fall into premature optimization when complex lock-free structures are built for a contention nobody measured

<!-- relationships:end -->
