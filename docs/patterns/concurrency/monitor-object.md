---
title: Monitor Object
description: One lock plus wait conditions inside an object, so threads take turns and sleep until its state is ready
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, state-management, encapsulation]
status: stable
aliases: [monitor, monitor pattern, synchronized object, condition variable, wait notify, guarded methods]
solves: [two threads update the same counter and the total comes out wrong, I keep forgetting to grab the lock before touching this object and it corrupts randomly, my thread burns CPU spinning in a loop waiting for the queue to have something in it, the locking code is copy-pasted at every call site and one of them forgets to release, "I need a thread to sleep until the state is actually ready, not just take turns"]
asks: [How do I build a bounded buffer class whose methods lock themselves and wait while it is empty or full?, "What is the concurrency pattern where an object guards itself, so only one thread runs its methods at once?", How can one thread rest until another thread tells it there is something to do?, My synchronized queue class stalls when notify wakes the wrong waiter; do I need separate notFull and notEmpty conditions?]
---

# Monitor Object

Wraps an object's private state behind one lock and a set of condition variables. Only one thread runs its methods at a time. A thread that finds the state not ready blocks on a condition instead of spinning or retrying.

## What it is
<!--meta block=description-->

A bare lock gives exclusion but cannot wait for the right state, so callers poll or scatter signals across the code. A monitor object keeps one lock and its wait conditions inside the object, so threads take turns and sleep until the state is ready. A method that finds the state not ready waits, which frees the lock, until another method signals a change. The cost is one lock for the whole object.

## Explained
<!--meta block=explain-->

A monitor ties one lock and its conditions (each with its own wait set of sleeping threads) to an object. Only one thread at a time runs any of the object's methods, and callers never lock anything themselves. A method that cannot proceed, such as taking from an empty queue, waits on a condition. It releases the lock while it sleeps, and another method wakes it when the state changes. Choose it over locks scattered through calling code when the object's fields must stay consistent with each other, because the rule lives in one place.

- **One lock for all** One lock serializes every method, even those touching separate data; split the object into parts that each have their own monitor.
- **Wrong thread wakes** Different reasons to wait sharing one wait set wake the wrong thread; keep one condition per reason.
- **Nested deadlock** Calling the monitor of another object while holding your own lock can deadlock; call it after you release your lock.
- **Spurious wakeups** A thread can return from wait() unsignalled, so recheck the condition in a loop, never an if.

**Example.** A buffer holds one item. Consumers C1 and C2 wait on it, empty, in the same wait set. Producer P1 puts an item and wakes C1. Before C1 runs, P2 tries to put, finds it full and waits in the same wait set. C1 takes the item and wakes one waiter. If it picks C2, C2 sees an empty buffer and sleeps again, while P2 sleeps with room available. Nobody is left to wake it, so the program stalls with no error. Waking everyone fixes it but runs all threads for every change. One condition for not-full and another for not-empty fixes it at the price of two conditions to maintain.

## How it works
<!--meta block=structure-->

```mermaid caption="How do two threads share one buffer without either caller managing a lock? Both enter through the same guarded methods, so step 2 gives exclusion and steps 3 and 6 give \"wait until ready\" — properties of the object rather than a rule every call site has to remember."
flowchart LR
    T1["Consumer thread"]:::ext
    T2["Producer thread"]:::ext
    subgraph Mon["One object owns the lock, the condition wait set and the data"]
        M["Guarded methods: put(), take()"]
        L[("Lock and condition wait set")]
        S[("Shared state, the buffer")]
    end
    T1 -->|"1 call take()"| M
    M -->|"2 acquire the lock, or queue behind the holder"| L
    M -->|"3 nothing to take: release the lock and sleep"| L
    T2 -->|"4 call put(item)"| M
    M -->|"5 change the buffer under the lock"| S
    M -->|"6 wake a sleeper, then release the lock"| L
    L -->|"7 sleeper reacquires and re-checks the buffer"| M
    M -->|"8 return the item"| T1
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Why must a woken consumer recheck the buffer? The signal only wakes it; by the time it reacquires the lock, the alt branch shows another thread may have taken the item, or the wakeup was spurious, so it waits again."
sequenceDiagram
    autonumber
    participant P as Producer
    participant Buf as Monitor, lock plus state
    participant C as Consumer
    C->>Buf: take(), acquire lock
    Note over Buf: buffer empty, C calls wait(), lock released
    P->>Buf: put(item), acquire lock, notify(), release lock
    Buf-->>C: signal, C wakes and reacquires lock
    alt predicate holds, item present
        C->>Buf: remove item, release lock
    else spurious or stolen wakeup
        C--xBuf: still empty, wait() again
    end
```

## Variations
<!--meta block=variations-->

- **Intrinsic or explicit locks** — Java's `synchronized` makes every object a built-in monitor with one implicit lock. The pair `java.util.concurrent.locks.Lock` and `Condition` makes the lock and conditions explicit and allows several conditions per lock. The idea comes from Hoare and Brinch Hansen's monitors in the 1970s.
- **Signal one or broadcast** — `notify()` wakes exactly one waiting thread. A call to `notifyAll()` wakes them all so each can recheck its own condition. Waking one is cheaper; `notifyAll()` is safer when several conditions share one wait set.
- **Signal-and-wait or signal-and-continue** — The original blocking form hands the monitor straight to the thread it woke. That thread's condition is still true when it resumes. Mainstream runtimes use the nonblocking form: the signaller keeps the lock and carries on. The woken thread must re-acquire the lock, and by then another thread may have taken what it was woken for. That, more than spurious wakeups, is why the wait belongs in a loop. A signal is a hint, never a promise about the state.
- **Multiple condition variables** — One lock can guard several named conditions, such as not full and not empty on a bounded buffer. Producers and consumers then do not wake the wrong kind of waiter.
- **[Read-Write Lock](./rw-lock.md) inside the monitor** — Swaps the one exclusive lock for a shared read side and an exclusive write side. Read-only methods then run at once. Condition waits stay on the write side: Java's read lock refuses `newCondition()`.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Packages the lock with the state it protects**, so callers cannot bypass synchronization as long as the state stays private to the object's guarded methods.
- **Threads block on a precise condition** instead of busy-polling or backing off and retrying.
- **Built into mainstream languages** — Java's `synchronized`/`wait`/`notify`, C#'s `lock`/`Monitor` — with no library needed.
- **Simpler to reason about than raw semaphores**: no separate counting variable to keep in sync with the data.

### Cons
<!--meta polarity=con-->

- **One lock per object serializes every method**, even ones touching disjoint parts of the state.
- **Wrong waiter may wake** — A signal on a wait set shared by several conditions can wake a thread that cannot proceed. The stall is silent.
- **Calling another object's monitor method** while holding your own lock invites the nested monitor problem and [deadlock](../../hazards/deadlock.md).
- **Confined to one process's address space** — does not extend across machines or even separate processes.
- **Every wait must recheck its condition** in a loop, because a signal is only a hint.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Multiple threads share mutable state** that needs both exclusion and "wait until ready" semantics — a bounded queue, connection pool, or work queue.
- **You want the synchronization to live inside** the object, invisible to callers, rather than scattered across every call site.
- **The language gives you a monitor for free**, and the state is naturally owned by one object.

### Avoid when
<!--meta polarity=avoid-->

- **The state is not shared or not mutable** — there is nothing to protect.
- **Access is overwhelmingly reads with rare writes** — give the monitor a [Read-Write Lock](./rw-lock.md) so read-only methods share it.
- **You prefer to avoid shared state and locking altogether** — the [Actor Model](./actor-model.md) or [Channels](./channels.md) replace both with message passing between isolated tasks.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A bounded work queue with two conditions** — Producers wait on not-full and consumers wait on not-empty, both under the queue's one lock. Each put signals not-empty and each take signals not-full, so only the right kind of waiter wakes.
- **A connection pool that blocks instead of polling** — A caller that finds no free connection waits on a condition, and each release signals it. The waiting thread burns no CPU on retries.
- **A warehouse whose stock check and decrement cannot split** — In the [inventory design](../../designs/inventory-management.md), each public Warehouse method runs under the object's own lock. The check for stock and the decrement run as one step, so two orders cannot both see the last unit. That closes the [race condition](../../hazards/race-condition.md) without any caller taking a lock.
- **One monitor per showtime, not one for the whole site** — In the [booking design](../../designs/bookmyshow.md), each showtime is its own synchronized object guarding its seats. Two bookings for the same seat serialize, so a seat is sold once. Bookings for different showtimes take different locks, so one lock never serializes the whole catalog.

### Bad
<!--meta polarity=bad-->

- **Waiting in an if instead of a while** — A consumer checks the queue is empty once, waits, then takes. Woken, it skips the recheck. Another consumer may have taken the item first, or the wakeup was spurious, so it takes from an empty queue.
- **One wait set for producers and consumers** — A one-slot buffer wakes one waiter per change. A consumer wakes another consumer instead of the sleeping producer. The program stalls with no error. Keep one condition per reason to wait, or call notifyAll() and pay for the wasted wakeups.
- **Calling another monitor while holding your own lock** — An order object, under its lock, calls into a stock object that calls back into orders. Two threads entering from opposite ends each hold one lock and wait for the other, which is a [deadlock](../../hazards/deadlock.md). Release your lock before you call out.
- **Wrapping read-heavy state in one exclusive lock** — A lookup table is read by every request and written rarely. Under one exclusive lock, every read queues behind the one before it, so readers wait on each other for no reason. Make the monitor's lock a [read-write lock](rw-lock.md) so its read-only methods run at once.

## Use cases
<!--meta block=usecases-->

- **A rate limiter shared by request threads in one process** — Each request reads the counter, decides, and updates it. Put that whole state transition behind the limiter's own lock, as in the [rate limiter design](../../designs/design-rate-limiter.md). Two requests then never both pass on the last slot. The lock does not reach other processes.
- **An in-memory file tree edited by many threads** — A create and a delete on the same directory must not interleave halfway. Wrap the mutable tree in synchronized methods, as in the [file system design](../../designs/file-system.md), so every path change sees a consistent tree.
- **A logging object that many threads write to** — Concurrent writers would mix their lines in a shared buffer. Give the logger its own lock around the critical section, as in the [logging design](../../designs/logging-service.md). Each entry then lands whole, and callers write no locking code.
- **A count and the list it counts, updated by different threads** — One thread appends to the list while another bumps the count. The two drift apart. Keep both private behind one lock and expose only methods that change them together, so no caller can update one without the other.
- **A Java or C# service where one object owns a shared queue** — Threads must wait until the queue is ready. You want no new dependency. Use the language's own synchronized, wait and notify, or lock and Monitor, so the lock ships with the runtime.

## Code sketch
<!--meta block=sketch-->

```go summary="Go — a bounded buffer as a monitor"

// BoundedBuffer is a monitor: one lock, two conditions, all guarding items. Build both conds with sync.NewCond(&b.mu); a zero value would panic on a nil Cond.
type BoundedBuffer struct {
	mu       sync.Mutex
	notFull  *sync.Cond
	notEmpty *sync.Cond
	items    []int
	capacity int
}

func (b *BoundedBuffer) Put(item int) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for len(b.items) == b.capacity {
		b.notFull.Wait() // releases the lock, parks, reacquires on wake
	}
	b.items = append(b.items, item)
	b.notEmpty.Signal()
}

func (b *BoundedBuffer) Take() (item int) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for len(b.items) == 0 { // a loop, not an if: recheck after every wake
		b.notEmpty.Wait()
	}
	item, b.items = b.items[0], b.items[1:]
	b.notFull.Signal()
	return
}
```

## In the wild
<!--meta block=wild-->

- **Java synchronized / wait / notify** — Language Specification, chapter 17. Every object has a lock and a wait set, so any can be a monitor. {#wild-java-synchronized}
- **C# lock / System.Threading.Monitor** — `lock` on a plain object uses Monitor, whose Wait and Pulse add conditions. The newer `Lock` type has neither. {#wild-csharp-monitor}
- **Python threading.Condition** — Standard library; wraps a lock and offers `wait()` and `wait_for()` (since 3.2) to sleep until a predicate holds. {#wild-python-condition}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Signaling policy** — Wake one waiter or all: notify()/signal() versus notifyAll()/signalAll(). Signal-one is cheaper and safe only when every waiter is interchangeable on the same condition; otherwise signal-all avoids wrong-waiter stalls.
- **Wait timeout** — Object.wait(ms) and Condition.await(time) bound how long a thread blocks on a condition. An indefinite wait becomes one that can time out and recover. Work out the timeout from the caller's deadline minus the expected hold time. On timeout re-test the guard and return an error, never assume the condition holds.

### Signals to watch
<!--meta polarity=signal-->

- **Lock contention** — Time threads spend blocked entering the monitor. High contention turns the guarded section into a serialization bottleneck. Compare p99 time blocked entering the monitor with the critical-section length; contention is high when waiting exceeds holding.
- **Waiting-thread count** — How many threads are parked on the condition. A queue that never drains points at a missed or too-narrow wakeup. Alert when waiters stay above zero while the guard is true for longer than the p99 wait.

### Failure modes under load
<!--meta polarity=failure-->

- **Lost wakeup** — notify() on a wait set shared by several conditions wakes the wrong waiter, or a waiter tests its guard outside the lock. Either leaves a thread parked while work is available. A guard re-tested in a loop under the lock makes signal-before-wait harmless.
- **Spurious wakeup** — Under load, a thread that skips the guard recheck after wait() proceeds on a false state. The symptom is an occasional take from an empty queue.
- **Nested-monitor deadlock** — Two cases look alike. When threads take two monitors in opposite orders, a thread dump shows a cycle of lock holders; a consistent lock order fixes it. When a thread waits on an inner monitor's condition, it frees only the inner lock. If the signaller needs the outer lock, both stall, and the dump shows a waiter that holds the outer lock, not a cycle. Lock order does not help there; release the outer lock before the nested call.

### Readiness checklist
<!--meta polarity=check-->

- In every monitor, re-check the guard in a while loop around wait(), never a single if.
- In a monitor with one wait set, prefer notifyAll unless every waiter is provably interchangeable on one condition.
- Acquire multiple monitors in a globally consistent order, and never wait on one monitor's condition while holding another monitor.
- Keep the monitor's critical section short; it serializes every thread that touches the monitor.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Guard shared state with one lock and wait on conditions. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Producer-Consumer](./producer-consumer.md) — A monitor with not-full and not-empty conditions is the standard in-process bounded buffer
- [Read-Write Lock](./rw-lock.md) — A monitor can guard its state with a read-write lock, so read-only methods run in parallel
- [Command-Query Separation](../../principles/command-query-separation.md) — Its combined, locked methods are the named exceptions command-query separation allows.

**Alternative to**

- [Actor Model](./actor-model.md) — Message-passing vs. shared-state locking
- [Thread Confinement](./thread-confinement.md) — Guard the shared state with a lock, rather than partitioning it away
- [Lock-Free](./lock-free.md) — A mutex is simpler and correct by inspection; go lock-free only when contention proves it necessary
- [Active Object](./active-object.md) — The monitor makes callers run the method under a lock, where an active object runs it for them
- [Channels](./channels.md) — Shared-state locks versus message pipes between goroutines

**Composed of**

- [Mutex](./mutex.md) — Builds a lock and condition waits into the object, so callers never take the lock themselves

**Often confused with**

- [Semaphore](./semaphore.md) — A monitor lets one thread in at a time and adds condition waits; a semaphore lets up to N threads in

**Prevents**

- [Race Condition](../../hazards/race-condition.md) — Serialize the check and the act under one lock so they can't interleave

**Exposed to**

- [Deadlock](../../hazards/deadlock.md) — Can fall into deadlock when nested monitor calls take locks in whatever order the call chain dictates
- [Priority Inversion](../../hazards/priority-inversion.md) — Can fall into priority inversion when a monitor lock shared across priorities is where the inversion forms

**Demonstrated by**

- [File System](../../designs/file-system.md) — a synchronized-method wrapper around the mutable tree is the canonical Monitor Object
- [Logging Service](../../designs/logging-service.md) — an object encapsulating its own lock around its critical section is the monitor object pattern
- [Inventory Management](../../designs/inventory-management.md) — the Warehouse is a textbook monitor — every public method, read or write, runs under the object's own mutex
- [BookMyShow](../../designs/bookmyshow.md) — the per-showtime synchronized object is a textbook monitor guarding its seat state
- [Rate Limiter](../../designs/design-rate-limiter.md) — guarding a shared object's whole state transition behind its own lock is the Monitor Object pattern

<!-- relationships:end -->
