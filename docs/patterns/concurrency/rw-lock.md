---
title: Read-Write Lock
description: "Many readers, or one writer — never both"
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, state-management, read-optimization, throughput]
status: stable
aliases: [RWLock, shared-exclusive lock, readers-writer lock, RWMutex, shared_mutex, reader-writer lock, multiple readers single writer]
solves: [my config is read by every request and they all queue up behind one lock, threads that only look at the data are blocking each other for no reason, profiling says my cache lookups spend most of their time waiting to acquire a mutex, adding more cores does nothing for a workload that is almost entirely reads, the data changes once an hour but I pay full serialization on every single read]
asks: [How do I let many threads look something up at the same time but still update it safely?, Which kind of lock allows several lookups together but gives an updater exclusive access?, "Can lots of people look at the same list at once, and only wait when somebody is changing it?", Long scans of an in-memory map contend on a mutex; can we share acquisition among them without starving updates?]
---

# Read-Write Lock

Lets any number of threads read shared data at once. A thread that needs to write makes every reader and every other writer wait, so reads scale and writes stay exclusive.

## What it is
<!--meta block=description-->

A plain mutex lets one thread in at a time, so threads that only read, and cannot conflict, still wait for each other. A read-write lock has two modes. Any number of readers hold it together, but a writer waits for every reader to leave and then holds it alone. It tracks readers and writers separately, so fairness and upgrades become design decisions.

## Explained
<!--meta block=explain-->

Readers do not exclude each other, so a read-heavy structure serves many threads in parallel, while a writer still sees nothing half-changed. A writer waits until the last reader leaves, and the lock must count readers to know when that is. It beats a plain mutex only when reads far outnumber writes and each read is long; the costs below show where it loses.

- **Slower acquire** Tracking readers costs more than a mutex; for a few-instruction critical section or half reads and half writes, a plain mutex wins.
- **Starved writers** Under reader preference, constant readers can keep a writer waiting forever; use a fair lock where new readers queue once a writer waits.
- **No in-place upgrade** Upgrading a read hold deadlocks; release the read, take the write lock, and recheck the data.

**Example.** A cache scan takes 2 ms and 8 threads scan at once. A mutex makes them take turns, so the last one finishes at 16 ms. With 8 free cores, a read-write lock lets all 8 run together and finish in about 2 ms. A writer arrives once a second and holds the lock for 5 ms. If the lock prefers readers and scans overlap with no gap, the writer waits forever. A fair lock makes new readers wait once the writer is queued, so the writer waits at most 2 ms for scans already running. The cost is that those readers pause for the writer's 5 ms.

## How it works
<!--meta block=structure-->

```mermaid caption="Who is allowed inside at the same time? Steps 1 to 4 let readers share, because looking cannot break an invariant. Steps 5 to 7 make the writer wait until no reader is left, so only threads that conflict take turns."
flowchart LR
    R1["Reader thread"]:::ext
    R2["Reader thread"]:::ext
    W["Writer thread"]:::ext
    subgraph Lk["One lock, two modes"]
        G["Acquisition logic"]
        C[("Reader count and writer flag")]
    end
    D[("Shared data: cache, config, routing table")]
    R1 -->|"1 ask in read mode"| G
    G -->|"2 no writer holds it, so count the reader in"| C
    R2 -->|"3 ask in read mode too, admitted alongside"| G
    R1 -->|"4 both read at once, neither waits"| D
    W -->|"5 ask in write mode"| G
    G -->|"6 wait for the count to reach zero, then raise the flag"| C
    W -->|"7 change the data with nobody else inside"| D
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="While a writer waits, does a new reader get in? A writer-preference or fair lock queues Reader 3 behind the writer. A reader-preference lock admits it, and a steady stream of such readers keeps the writer out for good."
sequenceDiagram
    autonumber
    participant R1 as Reader 1
    participant R2 as Reader 2
    participant L as RWLock
    participant W as Writer
    participant R3 as Reader 3
    R1->>L: acquireRead
    L-->>R1: granted, readers 1
    R2->>L: acquireRead
    L-->>R2: granted, readers 2
    W->>L: acquireWrite
    Note over W: blocked while readers active
    R3->>L: acquireRead
    alt writer-preference or fair
        Note over L,R3: Reader 3 queues behind the writer
        R1->>L: releaseRead
        R2->>L: releaseRead
        L-->>W: granted, exclusive
        W->>L: releaseWrite
        L-->>R3: granted, readers 1
    else reader-preference
        L-->>R3: granted, readers 3
        Note over W: still waiting: the count never reaches zero while readers keep arriving
    end
```

## Variations
<!--meta block=variations-->

- **Reader-preference versus writer-preference** — Decide who wins when both roles are waiting. Naive reader-preference lets a steady stream of readers starve a writer indefinitely; writer-preference flips the risk onto readers instead.
- **Fair / ticket-queued** — Queue read and write requests in arrival order so neither role starves the other, at the cost of extra bookkeeping and slightly lower peak read throughput.
- **Upgradeable read lock** — Lets a thread that holds a read lock promote to a write lock without releasing it, closing the gap in which another writer could change the data between release and re-acquire.
- **Recursive (reentrant) read-write lock** — Lets the same thread re-acquire a mode it already holds, which you need when locked code calls other locked code. It doubles the accounting and can [deadlock](../../hazards/deadlock.md) if the reentry rules are not precise.
- **Optimistic read (sequence lock)** — Readers take no lock: they read a version counter, copy the data, and retry if a writer changed the counter meanwhile. Java's `StampedLock.tryOptimisticRead` and the Linux kernel `seqlock` work this way. It suits short reads of small, pointer-free data.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Concurrent readers run in parallel** instead of queuing behind one another, when each read holds the lock long enough to outweigh the acquire cost.
- **Writes stay fully exclusive**, so invariants hold exactly as they would under a plain mutex.
- **Natural drop-in for read-heavy data** — data that is read far more often than it is written, such as caches, config, routing tables.
- **Separates read and write contention**, making which one is the bottleneck visible and tunable.

### Cons
<!--meta polarity=con-->

- **More overhead per acquisition than a plain mutex** — tracking a reader count and a wait queue costs cycles a simple lock does not pay.
- **Naive implementations starve writers under constant read traffic**, or starve readers under writer-preference.
- **Reentrancy varies by implementation** — Go's RWMutex forbids a recursive read hold and Java's ReentrantReadWriteLock allows one; code moved between them can deadlock.
- **On workloads where reads and writes** are roughly balanced, the bookkeeping outweighs any parallelism gained.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Reads vastly outnumber writes** on the same shared structure.
- **Read operations hold the lock long enough** that serializing them under a plain mutex would bottleneck throughput.
- **Readers need only a consistent view of the data**, and no read has to be ordered against one particular write.

### Avoid when
<!--meta polarity=avoid-->

- **Reads and writes arrive at roughly similar rates** — the extra bookkeeping is not repaid, use a plain mutex.
- **Critical sections are so short** that lock overhead itself dominates, not contention.
- **Writes are frequent** enough that readers rarely overlap anyway, so there is little concurrency left to win back.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A shared cache scanned by eight threads at once** — Eight 2 ms scans run together and finish in about 2 ms, where a mutex makes the last one finish at 16 ms. A fair lock keeps the rare writer from waiting forever.

- **Release, relock and recheck on a cache miss** — A miss found under a read hold needs the write lock to fill the entry. Release the read hold, take the write lock, and look again, because another writer may have filled the entry in the gap. You pay one extra lookup and avoid the deadlock an in-place upgrade causes.

  ```go
  mu.RLock()
  v, ok := cache[k]
  mu.RUnlock()
  if ok {
  	return v
  }
  mu.Lock()
  defer mu.Unlock()
  if v, ok := cache[k]; ok { // filled in the gap
  	return v
  }
  v = load(k)
  cache[k] = v
  return v
  ```

- **A routing table read on every request and changed rarely** — Every request reads the table, so readers share the lock and never queue behind each other. A rare update takes the write lock alone, so no request routes on a half-changed table.

### Bad
<!--meta polarity=bad-->

- **Guarding a counter with a read-write lock** — The critical section is a few instructions long. Tracking a reader count and a wait queue then costs more than the work it protects. Readers barely overlap, so there is no parallelism to win back. Use a plain mutex.
- **Reads and writes arriving at about the same rate** — Each write drains every reader and holds the lock alone, so readers rarely overlap. You pay the extra bookkeeping on every acquire and get almost no concurrent reads for it. A plain mutex is cheaper here.
- **Upgrading a read hold in place** — A thread takes the write lock while still holding its read hold. The writer waits for every reader to leave, and one of them is itself, so it blocks forever.
- **A reader-preference lock under back-to-back scans** — Scans overlap with no gap, and the lock always admits a new reader. The writer never finds the lock empty, so it waits forever and the data goes stale. Use a fair lock, where new readers queue once a writer waits.

## Use cases
<!--meta block=usecases-->

- **An in-memory cache many threads scan** — Scans hold the lock for milliseconds and refreshes are rare. Readers run in parallel instead of queuing, and a refresh still sees no reader mid-scan.
- **Configuration read on every call** — Each call reads several settings together under one hold, and a change lands rarely. The writer swaps the settings in one exclusive hold, so no call sees half the change.
- **A file-system tree walked by many lookups** — Path lookups traverse the tree far more often than a create or rename changes it. Lookups share the lock, and a rename holds it alone so no lookup sees a half-moved entry.
- **A free-slot table searched by many threads** — Every thread scans the table for a free slot, which is a read. To claim one, release the read hold, take the write lock and check the slot is still free, so two threads never take the same slot.
- **A monitor whose methods mostly read** — Most calls only read the monitor state, and a few change it. With a read-write lock in place of the mutex, read-only methods run together and changing methods still run alone.

## Code sketch
<!--meta block=sketch-->

```go summary="Go — a cache behind a read-write lock"

// Read far more often than written, so a RWMutex.
type Cache struct {
	mu   sync.RWMutex
	data map[string]int
}

// Get takes the shared mode: any number of readers hold it at once.
// Never call it while holding RLock: a queued writer blocks the second RLock.
func (c *Cache) Get(key string) (int, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	v, ok := c.data[key]
	return v, ok
}

// A read hold cannot upgrade in place: Lock under RLock waits on itself.
// Release, take the write lock (exclusive: it waits for every reader to
// leave), and recheck what another writer may have set.
func (c *Cache) GetOrLoad(key string, load func() int) int {
	if v, ok := c.Get(key); ok {
		return v
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, ok := c.data[key]; !ok { // the recheck
		c.data[key] = load() // runs under the write lock and blocks every reader: keep it fast
	}
	return c.data[key]
}
```

## In the wild
<!--meta block=wild-->

- **Go sync.RWMutex** — Go 1.0, 2012; RLock and Lock over runtime semaphores, and a waiting writer holds back new readers. {#wild-go-sync-rwmutex}
- **java.util.concurrent.locks.ReentrantReadWriteLock** — Java 5, 2004; readLock() and writeLock() expose the two halves, reentrant, with an optional fair mode. {#wild-java-reentrant-rwlock}
- **POSIX pthread_rwlock** — Portable Operating System Interface (POSIX) 2001 standard, version POSIX.1-2001; pthread_rwlock_rdlock, wrlock and unlock, the C reader-writer lock on Linux and macOS. {#wild-pthread-rwlock}
- **C++17 std::shared_mutex** — C++17; readers lock it through std::shared_lock, the writer through std::unique_lock. {#wild-cpp-shared-mutex}
- **Rust std::sync::RwLock** — Rust 1.0, 2015; read() and write() return guards, and the operating system lock decides who waits. {#wild-rust-rwlock}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Fairness / preference policy** — Reader-preference, writer-preference, or fair first in, first out (FIFO) ordering. ReentrantReadWriteLock takes a fair boolean; glibc pthread_rwlock defaults to reader preference and switches to PTHREAD_RWLOCK_PREFER_WRITER_NONRECURSIVE_NP via pthread_rwlockattr_setkind_np.
- **Acquire timeout** — A tryLock with a timeout bounds how long a thread waits for the lock instead of blocking indefinitely.
- **Reentrancy** — Whether a thread may re-acquire a lock it already holds. ReentrantReadWriteLock allows it and supports downgrade (hold write, take read, release write) but not upgrade.

### Signals to watch
<!--meta polarity=signal-->

- **Read/write ratio** — The fraction of acquisitions that are writes; count read and write acquisitions per interval. A read-write lock only pays off when reads dominate and critical sections are non-trivial; the break-even depends on hold time, so benchmark both locks under the real mix.
- **Writer wait time** — How long writers block behind active readers. Growing values point to starvation, long read holds or queued writers; compare with lock hold time.
- **Lock hold time** — How long critical sections hold the lock and how long threads sit queued behind it.

### Failure modes under load
<!--meta polarity=failure-->

- **Writer starvation** — Under reader preference, a steady stream of overlapping readers can keep a writer waiting indefinitely.
- **Upgrade deadlock** — Asking for the write lock while holding a read hold blocks forever on Go and Java locks, because the writer waits for its own read hold. An upgradeable lock admits one upgrader at a time, since two would each wait for the other.
- **Worse than a mutex** — When writes are frequent or critical sections are tiny, the extra bookkeeping of a read-write lock costs more than a plain mutex.

### Readiness checklist
<!--meta polarity=check-->

- Measure the read/write ratio first; a plain mutex often wins unless reads clearly dominate.
- Choose the fairness or preference policy deliberately to bound writer (or reader) starvation.
- Never upgrade a read lock to a write lock; release and re-acquire, or use a lock that supports it.
- Keep critical sections short; the write lock serializes every thread.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Allow many simultaneous readers or one writer, never both. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Monitor Object](./monitor-object.md) — A monitor can guard its state with a read-write lock instead of a mutex, so read-only methods run together

**Alternative to**

- [Copy-on-Write](./copy-on-write.md) — A copy-on-write structure removes the read lock altogether, at the cost of copying on write
- [Lock-Free](./lock-free.md) — Lock-free updates shared data with atomic retries, so no reader or writer ever blocks
- [Thread Confinement](./thread-confinement.md) — Confinement gives the data to one thread, so no lock is needed at all

**Variant of**

- [Mutex](./mutex.md) — Lets many readers hold the lock together and gives a writer exclusive access

**Prevents**

- [Race Condition](../../hazards/race-condition.md) — An exclusive write lock stops a writer racing concurrent readers or writers

**Exposed to**

- [Starvation](../../hazards/starvation.md) — Can fall into starvation when a stream of readers can keep a writer out indefinitely
- [Priority Inversion](../../hazards/priority-inversion.md) — Can fall into priority inversion when a low-priority reader or writer is preempted while a high-priority task waits for it
- [Deadlock](../../hazards/deadlock.md) — Can fall into deadlock when two readers both try to upgrade to the write lock, or a reader re-acquires while a writer waits

**Demonstrated by**

- [File System](../../designs/file-system.md) — read-heavy tree traversal is exactly where separating shared reads from exclusive writes earns its keep

<!-- relationships:end -->
