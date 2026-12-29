---
title: Mutex
description: "One thread at a time holds the lock, so shared data is never seen half-changed"
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, state-management, isolation]
status: stable
aliases: [mutual exclusion lock, lock, critical section lock, sync.Mutex, pthread mutex]
solves: [two threads update the same counter and some updates silently disappear, a shared value comes out different on every run of the same program, one thread reads a record while another is half-way through changing it, I need only one thread inside this block of code at a time]
asks: [How do I stop two threads from running the same few lines of code simultaneously?, "What is the thing called that a thread must hold before touching shared memory, making all others wait?", How do I make parts of my program take turns when they change the same number?, Should I guard a multi-step update to an in-process map with a blocking primitive or with atomic instructions?]
---

# Mutex

A lock that lets one thread at a time into a guarded section, so shared data is never seen half-changed. It costs waiting, and a deadlock when two locks are taken in opposite order.

## What it is
<!--meta block=description-->

Two threads that each read a counter, add one and write it back can both read 7 and both write 8, so one increment vanishes and nothing reports an error. A mutex closes that read-then-write window: a thread locks it before it touches the shared data and unlocks it after, and any thread that asks in between waits. Only one thread is inside the guarded section, so a change of several steps looks like one step to everyone else.

## Explained
<!--meta block=explain-->

Unlock makes every write made inside the section visible to the next thread that locks. Choose it over a [read-write lock](./rw-lock.md) (readers share, one writer alone) when writes are common or the section is a few instructions. Choose it over [lock-free](./lock-free.md) code (updates with atomic CPU steps, no lock) when you want logic a reviewer can check by reading it.

- **Waiting.** One slow holder stalls every other thread.
- **Deadlock.** Two locks taken in opposite order stop both threads.
- **Forgotten unlock.** A skipped unlock hangs every later caller.
- **No reentry.** In Go, locking twice from one goroutine hangs it. Split the work into a locked outer call and an unlocked helper.

**Example.** Eight threads each run a request that holds one lock for 2 ms. The lock lets one request in at a time, so the section serves at most 1 / 0.002 = 500 requests a second, however many cores you add. A request that does a 50 ms network call inside the lock holds it for about 52 ms, so the section serves about 19 a second. Wake-up time makes it slower, and the other seven threads sit idle. Moving the call outside the lock, and holding it only for the 2 ms update, restores 500 a second.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one lock keep two threads apart? Steps 2 and 3 are the whole pattern: the first thread to find the lock free takes it, and the second parks. Step 6 wakes it to try again, and a new arrival can still win, because a plain mutex is not fair."
flowchart LR
    T["Threads"]
    subgraph Guard["One owner at a time"]
        M["Mutex"]
        L[("Lock state: free or held")]
        Q[("Wait queue")]
    end
    D[("Shared data")]
    T -->|"1 lock()"| M
    M -->|"2 free: mark held, let the thread in"| L
    M -->|"3 held: park the thread"| Q
    T -->|"4 read and change the data"| D
    T -->|"5 unlock()"| M
    M -->|"6 wake one waiter to retry lock()"| Q
```

```mermaid caption="Thread B asks for the lock while A holds it. B parks until A unlocks, so B never sees the data half-changed."
sequenceDiagram
    participant A as Thread A
    participant M as Mutex
    participant B as Thread B
    A->>M: lock()
    M-->>A: granted
    B->>M: lock()
    Note over B,M: B parks, the lock is held
    A->>A: read, change, write the data
    A->>M: unlock()
    M-->>B: B wakes and retries, lock granted
    B->>B: read, change, write the data
    B->>M: unlock()
```

## Variations
<!--meta block=variations-->

- **Spinlock** — A waiting thread loops on the lock flag instead of sleeping. It wins when the hold is shorter than a context switch, and it burns a whole core when the hold is long.
- **Reentrant mutex** — The thread that holds the lock may lock it again, and the lock counts the depth.
- **Try-lock and timed lock** — Ask for the lock and give up at once or after a deadline.
- **Striped locks** — Many mutexes each guard one slice of the data, chosen by key hash. Two threads that touch different slices no longer wait for each other.
- **[Read-Write Lock](./rw-lock.md) split** — Readers share the lock and a writer takes it alone. It pays off when reads far outnumber writes and each read is long.
- **[Monitor Object](./monitor-object.md)** — The mutex and its data live inside one object, with condition variables for waiting on a state. Every public method takes the lock for you.
- **Adaptive mutex** — A waiting thread spins briefly in case the holder is about to release, then sleeps. It avoids a context switch for short holds and a burned core for long ones.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Correct by reading it** — you can check the guarded section line by line, with no memory-ordering rules to reason about.
- **Every multi-step change becomes one step** — no other thread sees a half-updated invariant inside the section.
- **Waiting is cheap for the CPU** — a blocked thread sleeps and is woken on unlock, with no polling; each wake-up costs a context switch, so very short holds can favour a spinlock.
- **Built into most languages** — a standard library type with known behaviour, tooling and profilers.

### Cons
<!--meta polarity=con-->

- **One slow holder stalls everyone** — a hold of 2 ms caps the section at 500 entries a second, so keep it short and do slow work outside.
- **Two locks can deadlock** — threads that take two locks in opposite order wait for each other forever; take locks in one fixed order.
- **A skipped unlock hangs every later caller** — an early return or panic leaves the lock held, so unlock in a defer or finally block.
- **It does not scale with cores** — more threads on one hot lock mean more waiting, so split the data across several locks or confine it to one thread.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several threads change the same value** and the change takes more than one step.
- **The guarded section is short** — a map update, a counter, a swap of two fields.
- **You want code a reviewer can verify** by reading it, not by proving a memory model.

### Avoid when
<!--meta polarity=avoid-->

- **Reads outnumber writes by a wide margin** and each read is long — a [read-write lock](./rw-lock.md) lets the readers run together.
- **Each thread can own its data** — [thread confinement](./thread-confinement.md) needs no lock at all.
- **You hold the lock across slow I/O or a network call** — every other thread waits for that call; copy the data out and release first.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Lock a shared counter, then unlock it in a defer** — Two threads that each read 7 and write 8 lose an increment with no error. Lock before the read and defer the unlock on the next line.

  ```go
  type Counter struct {
  	mu sync.Mutex
  	n  int
  }

  func (c *Counter) Inc() {
  	c.mu.Lock()
  	defer c.mu.Unlock()
  	c.n++
  }
  ```

- **Copy the data out, release, then make the network call** — A request that holds the lock for a 2 ms update lets the section serve 500 requests a second. Hold it only for that update and copy what the 50 ms call needs. You keep the 500 a second, and you accept that the data may change before you use the copy.

- **Take two locks in one fixed order everywhere** — Code that moves a value between two guarded records needs both locks. Pick one order, such as by record id, and use it in every path. Two threads can then never hold one lock each and wait for the other, so that [deadlock](../../hazards/deadlock.md) cycle cannot form.

- **Split one hot lock into striped locks by key hash** — One lock over a large map makes every thread wait, however many cores you add. Give each slice of the keys its own mutex. Threads on different slices stop waiting for each other, but threads on one hot key still queue, and a call across slices takes their locks in one fixed order.

### Bad
<!--meta polarity=bad-->

- **Holding the lock across a 50 ms network call** — Eight threads share one lock. The hold grows from 2 ms to about 52 ms, so the section serves about 19 requests a second instead of 500, and seven threads sit idle while one waits on the network. Release the lock before any slow I/O.
- **Locking the same mutex twice from one goroutine** — A locked method that calls another locked method on the same object hangs, because a Go mutex is not reentrant. The goroutine waits for itself forever. Split the work into a locked outer call and an unlocked helper.
- **Unlocking at the end of the function by hand** — An early return or a panic skips the unlock and leaves the lock held. Every later caller then hangs, and the stuck one is far from the bug. Unlock in a defer or finally block right after the lock.
- **One mutex around a cache that is read far more than written** — Long reads queue one at a time behind a lock that only writes need. Readers that could run together wait instead, and latency grows with load. A [read-write lock](rw-lock.md) lets the readers share and gives the writer sole access.

## Use cases
<!--meta block=usecases-->

- **An in-memory map that many request handlers update** — An insert that checks, then writes, takes more than one step. Guard it with a mutex so no handler sees or overwrites a half-done update, which prevents a [race condition](../../hazards/race-condition.md).
- **Two fields that must always change together** — A swap or a balance move updates two values that hold an invariant between them. Inside the lock the change looks like one step, so no other thread reads the pair half-updated.
- **The arrival count of a barrier** — Each thread that reaches a [barrier](barrier.md) adds one to a shared count under the mutex, so no arrival is lost and the last thread knows it is last.
- **Writers of a copy-on-write structure** — In [copy-on-write](copy-on-write.md), readers never take the lock. Writers take the mutex around clone-and-publish, so two writers cannot each publish a copy that drops the other's change.
- **A request path that must not hang on a stuck holder** — Use a try-lock or a timed lock, so a stuck holder becomes a fast error instead of a hang.

## Code sketch
<!--meta block=sketch-->

```go summary="Go — a counter guarded by a sync.Mutex"

type Counter struct {
	mu sync.Mutex // guards n and nothing else
	n  int
}

func (c *Counter) Inc() {
	c.mu.Lock()
	defer c.mu.Unlock() // runs on every exit path, panics included
	c.n++               // read, add, write: no other goroutine sees it half-done
}

func (c *Counter) Value() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.n
}

// Two goroutines calling c.Inc() a million times each: Value() is always
// 2000000. Without mu the total is often lower; go test -race reports the
// unguarded version.
```

## In the wild
<!--meta block=wild-->

- **Go sync.Mutex** — Standard library; `Lock` and `Unlock`, plus `TryLock` since Go 1.18. Not reentrant or tied to the locking goroutine; pair `Lock` with `defer Unlock`. {#wild-go-sync-mutex}
- **POSIX pthread_mutex_t** — Portable Operating System Interface (POSIX) threads since 1995; `pthread_mutex_lock`, `pthread_mutex_trylock`, `pthread_mutex_unlock`. The type attribute makes it recursive or error-checking. {#wild-pthread-mutex}
- **C++ std::mutex** — C++11; `std::lock_guard` unlocks at scope exit, and `std::scoped_lock` (C++17) takes several mutexes without deadlock. {#wild-cpp-std-mutex}
- **Java ReentrantLock** — Java 5 (2004), `java.util.concurrent.locks`; reentrant, with `tryLock`, timed waits and an optional fair mode. `synchronized` is the built-in form. {#wild-java-reentrantlock}
- **Rust std::sync::Mutex** — Rust 1.0 (2015); the data lives inside the mutex, so only the lock guard reaches it. A panicking holder poisons the lock. {#wild-rust-mutex}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **critical section size** — The work done while the lock is held. It sets the throughput ceiling: at most 1 / hold time entries a second on that lock.
- **lock granularity** — One lock for all the data, or striped locks each guarding a slice. Finer locks cut waiting and raise the chance of taking two in the wrong order.
- **try-lock or timed lock** — Whether a caller waits forever or gives up after a deadline. A deadline turns a stuck holder into a visible error; set it above the p99 of lock wait time, which under load is several hold times, and count every timeout.
- **mutex profile fraction** — In Go, `runtime.SetMutexProfileFraction` turns on sampling of lock contention for the profiler.

### Signals to watch
<!--meta polarity=signal-->

- **lock wait time** — How long threads wait to acquire it, as a distribution. The tail is what users feel.
- **lock hold time** — How long the holder keeps it. A rising hold time usually means slow work crept into the section.
- **threads waiting** — How many threads are parked on the lock right now. A queue that does not drain means the lock is the bottleneck.
- **CPU idle while throughput is flat** — Many cores idle and requests slow means threads are queued on a lock, not short of compute.

### Failure modes under load
<!--meta polarity=failure-->

- **lock convoy** — Threads line up behind one hot lock and each wakes only to wait again. Where each wake-up costs more than the work it does, throughput falls below what one thread alone achieves.
- **deadlock** — Two threads each hold one lock and wait for the other. They stop with no error; if every thread is caught CPU drops to zero, otherwise only those requests hang. A thread dump shows who waits on what.
- **lock held across I/O** — A slow disk or network call inside the section stalls every other thread for its whole length.
- **holder dies without unlocking** — A skipped unlock leaves the lock held, and every later caller hangs. It reads as a freeze, not a crash.
- **priority inversion** — A low-priority holder is preempted while a high-priority thread waits for its lock. It shows as a slow high-priority path with an idle lock holder; priority inheritance (`PTHREAD_PRIO_INHERIT` in pthreads) lifts the holder.

### Readiness checklist
<!--meta polarity=check-->

- every lock is released on every exit path, with a defer, finally or scope guard
- no network or disk call runs while a lock is held
- all code takes multiple locks in one documented order
- each lock has a comment naming the data it guards
- a stress test with the race detector or thread sanitizer passes with many more threads than cores

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Guard shared data with a lock so one thread at a time changes it. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Barrier](./barrier.md) — A lock guards the arrival count of a barrier
- [Copy-on-Write](./copy-on-write.md) — Copy-on-write readers never take the mutex; only writers do, around clone-and-publish
- [Double-Checked Locking](./double-checked-locking.md) — Double-checked locking skips this lock on reads once the value exists

**Alternative to**

- [Active Object](./active-object.md) — Locks the data directly, which is cheaper per call but makes every caller wait
- [Channels](./channels.md) — Guards a shared value in place, which is simpler when many tasks update one value
- [Lock-Free](./lock-free.md) — Simple to reason about, at the price of making every caller wait while another holds it
- [Thread Confinement](./thread-confinement.md) — Shares one value among threads and guards it with a lock
- [Immutability](../functional/immutability.md) — Immutable values need no lock to read
- [Ring Buffer](./ring-buffer.md) — A lock-free ring buffer drops the lock when one producer feeds one consumer

**Has variant**

- [Read-Write Lock](./rw-lock.md) — The plain exclusive lock, which admits one thread at a time whether it reads or writes

**Part of**

- [Monitor Object](./monitor-object.md) — The lock that a monitor holds around each method call

**Often confused with**

- [Semaphore](./semaphore.md) — Has an owner: the thread that locked it must unlock it, and it admits one thread

**Prevents**

- [Race Condition](../../hazards/race-condition.md) — Lets one thread at a time change the shared data

**Exposed to**

- [Deadlock](../../hazards/deadlock.md) — Can fall into deadlock when two tasks taking two mutexes in different orders wait on each other forever
- [Priority Inversion](../../hazards/priority-inversion.md) — Can fall into priority inversion when a low-priority holder is preempted by unrelated work while a high-priority task waits

<!-- relationships:end -->
