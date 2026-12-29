---
title: Deadlock
description: "Two holders each wait for a lock the other holds, forever"
area: hazards
owner: Oleksandr Derechei
tags: [concurrency, resource-management]
status: stable
aliases: [circular wait, deadly embrace, deadlock detected, lock-ordering deadlock]
solves: [two transactions each wait on the other and neither ever finishes, "the process is stuck with no error, no progress and no timeout", threads park forever and everything behind them piles up, the job hangs indefinitely and only a restart clears it]
asks: [How do I stop money transfers in opposite directions between two accounts from freezing each other for good?, "What is it called when tasks form a circle, each keeping what the next one needs before it can continue?", Why does my program freeze when two parts of it each hold something that the other one needs?, Threads acquire two mutexes in different orders and the pool hangs; should I enforce lock ordering or use tryLock?]
---

# Deadlock

Tasks wait for each other in a circle, usually because each holds a lock that the next one needs. This circular wait never ends on its own, so their work stops.

## What it is
<!--meta block=description-->

A deadlock is a circle of waits: usually, each thread or transaction holds a lock and waits for a lock held by another. None can move until something outside the circle breaks it. With in-process locks, requests hang with no error, and later requests queue behind them. A database that detects the circle fails one transaction with a deadlock error. The circle is the defining trait: behind a slow lock holder, the wait ends when the holder finishes.

## Explained
<!--meta block=explain-->

A lock lets one task at a time change a piece of data. A deadlock forms when each of two tasks holds one lock and waits for the one the other holds. You build one by taking many small locks, so that more work can run in parallel. Operations that need two of them then take them in whatever order their input arrives. To prevent it, make every operation take its locks in the same fixed order. Where you cannot fix the order, a task that cannot get a lock in time must release every lock it holds and try again.

- **Retry duty.** A database ends one transaction in the cycle; lock timeouts end waits. Release every lock, then retry with a cap and random delay.
- **Ordering discipline.** Fixed lock order only holds if every code path follows it, so enforce it in one helper.

**Example.** A bank service runs transfers on a pool of 8 threads, locking the source account and then the destination. Transfer 17 to 42 locks 17 and waits for 42. At the same moment, 42 to 17 locks 42 and waits for 17. With no timeout, both threads are stuck for good, and every request that touches either account waits behind them. Six such requests fill the other 6 threads, and the service answers nothing. If both transfers lock the lower account number first, both ask for 17 before 42. One then waits until the other finishes.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why can neither swap finish? Each holds one seat lock and waits for the seat lock that the other holds."
flowchart LR
    TA["Thread A (Alice's swap)"] -->|"waits for"| L2["Lock on seat 12B"]
    L2 -->|"held by"| TB["Thread B (Bob's swap)"]
    TB -->|"waits for"| L1["Lock on seat 7A"]
    L1 -->|"held by"| TA
```

A deadlock needs four conditions at once. Coffman, Elphick and Shoshani named them in 1971. Mutual exclusion means that only one task can hold a lock. Hold and wait means that a task keeps its locks while it waits for another. No preemption means that nothing can take a lock back from its holder. Circular wait means that each holder waits for the next. Break any one and no deadlock can form. The first three usually come with the locks you were given, so the **circular wait** is the one you most often break. Three recurring setups create it:

- **Inconsistent lock order under fine-grained locking.** You give many small things their own lock, such as one per seat or one per account row. An operation that needs two of them takes them in the order its input gives. Alice's swap locks 7A, then asks for 12B, while Bob's swap locks 12B, then asks for 7A. Two transfers in opposite directions between the same two accounts build the same cycle from row locks.
- **A non-reentrant lock taken again by the thread that already holds it.** A method takes a lock and calls another method that takes the same lock. A non-reentrant lock then blocks the caller on a lock it holds itself. This happens when a larger operation is built from smaller locked steps. A transfer that calls a locked withdraw and a locked deposit on one object is an example.
- **A circle of waits with no lock in it.** Two actors each wait for the other's reply, or each stage in a loop waits for space in the next stage's full buffer. Each one holds what the next one needs.

The more locks an operation must hold together, the easier it is to build a cycle by accident.

## What it costs
<!--meta block=cost-->

- **Work that never finishes.** The tasks in the cycle keep their locks. With no timeout and no deadlock detector, every later request for those locks waits too. The thread pool can then fill, and the service answers nothing.
- **A restart to recover.** In most languages, nothing breaks a cycle of in-process locks for you. Without an acquisition timeout, the threads wait until you restart the process.
- **Failed transactions to retry.** PostgreSQL and MySQL InnoDB detect the cycle by default, abort a victim transaction with a deadlock error, and let the others proceed. You pay with a retry, not a freeze.
- **Locks that outlive a timeout.** By default, a lock-wait timeout in InnoDB rolls back only the waiting statement. The transaction stays open and keeps its locks until you roll it back.

## Getting out
<!--meta block=mitigation-->

To prevent deadlock, use **a consistent global lock order**. Sort the locks an operation needs by a fixed key, such as the lower ID first, and take them in that order. The two seat swaps then ask for the same first lock, so one waits and both finish. The textbook case is Dijkstra's dining philosophers: five people each take the left fork, then wait for the right one. Number the forks and take the lower number first, and no circle of waits can form.

**Keep critical sections small**, and do no slow I/O, such as a network or payment call, while you hold a lock. A short hold makes a cycle rarer, but does not rule it out. Where you do not need the extra concurrency, use **one coarser reentrant lock**, which its holder can take again from nested steps. Operations that need only that lock cannot form a lock cycle. If your lock is not reentrant, move the shared steps into inner helpers that take no lock.

Sometimes you cannot sort the locks, because they have no natural key, or you learn which locks you need only while the operation runs. Use **try-lock**: if a lock is not free, undo any partial change, release every lock you hold, then retry. Cap the retries and add a random delay. Without them, two tasks can collide again and again and make no progress, which is a livelock.

Add a **lock-acquisition [timeout](../patterns/distributed/resilience/timeout-deadline.md)** as a backstop for code that breaks the order. A task that times out must also undo its partial changes and release every lock it holds, or the others stay blocked. Set the timeout above the longest normal lock wait in your metrics and below the caller's deadline.

**Treat a database's deadlock abort as retryable**: rerun the whole transaction [with a cap and randomized backoff](../patterns/distributed/resilience/retry-backoff.md). After a lock-wait timeout, roll the transaction back before you retry. [Optimistic concurrency control](../patterns/distributed/coordination/optimistic-concurrency-control.md) takes no locks while a transaction reads and computes. A conflict then fails a version check instead of waiting. The final writes still lock rows for a short time, so sort them too.

To diagnose a hang with idle CPU, dump all thread stacks. Look for a cycle: threads that each wait for a lock another one holds. For a Java Virtual Machine (JVM), `jstack` reports it as "Found one Java-level deadlock". Go stops with `all goroutines are asleep - deadlock!`, but only when every goroutine is blocked. Linux lockdep reports two kernel locks taken in inverse order, even before a hang. In InnoDB, `SHOW ENGINE INNODB STATUS` shows the latest deadlock.

The strongest move is to **share no locks**. Give each piece of state one owner ([thread confinement](../patterns/concurrency/thread-confinement.md)), pass messages ([actor model](../patterns/concurrency/actor-model.md)), or update it [lock-free](../patterns/concurrency/lock-free.md). No lock-order cycle can then form. Owners and actors can still wait in a circle for replies or for space in full queues. Put a timeout on each of those waits.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Lock the lower account number first** — Transfers 17 to 42 and 42 to 17 both ask for 17 before 42. One waits and no cycle forms. Put the order in one helper, because a code path that skips it brings the cycle back. The helper rejects a same-account pair and releases the first lock if the second one fails.

  ```typescript
  async function withBoth<T>(a: Account, b: Account, work: () => Promise<T>) {
    if (a.id === b.id) throw new Error("same account");
    const [first, second] = a.id < b.id ? [a, b] : [b, a];
    await first.lock.acquire();
    try {
      await second.lock.acquire();
      try { return await work(); }
      finally { second.lock.release(); }
    } finally { first.lock.release(); }
  }
  ```

- **Keep a lock timeout as the backstop** — Add a lock-acquisition timeout, such as 2 s, on top of the fixed order. A task that times out undoes its partial changes and releases every lock. It then retries with a cap and a random delay. A path that breaks the order then costs a delay, not a frozen pool. Set the timeout above the longest normal lock wait, or it fails slow but healthy work too.

- **Retry the transaction the database aborts** — A database breaks a deadlock by aborting one transaction as the victim. Catch that error and rerun the whole transaction with capped retries and randomized backoff, so the user usually sees a short delay. Without the cap and the random delay, the same transactions can collide again and again.

- **Give each piece of state one owner** — Move shared state behind an [actor](../patterns/concurrency/actor-model.md) and pass messages instead of sharing locks. No lock means no lock-order cycle. Two actors that wait on each other's replies can still stall, so put a timeout on every request that waits for a reply.

### Bad
<!--meta polarity=bad-->

- **Finer locks taken in input order** — You split one coarse lock into a lock per account to win back concurrency. Each transfer then grabs its two locks in whatever order its input arrives. Opposite transfers each hold one lock and wait for the other. On a pool of 8 threads with no lock timeout, 4 such pairs freeze the whole service.
- **Lock order kept by convention only** — The team agrees to lock the lower ID first, but nothing enforces it. One new code path takes the locks the other way round, and the cycle returns under load. Route every two-lock operation through one helper, so that no path chooses its own order.
- **Two readers that upgrade a read lock** — Two tasks each hold a [read-write lock](../patterns/concurrency/rw-lock.md) for reading. Each then asks to upgrade to write. Each upgrade waits for the other reader to leave, so both wait forever. Release the read hold and take the write lock fresh, then recheck the data.

## Use cases
<!--meta block=usecases-->

- **A service that hangs at idle CPU** — Nothing throws. Requests on a few keys stall first, then the stall spreads until the thread pool answers nothing. Dump all thread stacks and look for threads that each wait on a lock another one holds. [Connection pool exhaustion](connection-pool-exhaustion.md) freezes the same way but needs only slow holders, not a cycle.
- **Reviewing a change that splits a coarse lock** — Finer locks, such as one per seat or one per folder, bring the risk. List every operation that takes two of them. Each one needs the shared lock order, or two of them running at once can freeze.
- **Transactions that update two rows** — With [pessimistic locking](../patterns/distributed/coordination/pessimistic-locking.md), row locks taken in inconsistent order across transactions form a wait cycle. Sort the row ids before locking, and retry the victim the database aborts.
- **Nested calls between locked objects** — A [monitor object](../patterns/concurrency/monitor-object.md) that calls another monitor takes locks in whatever order the call chain dictates. Map those chains. Two callers that enter from opposite ends each hold one lock and wait for the other.
- **A cycle of stages with bounded buffers** — Stages that use [backpressure](../patterns/concurrency/backpressure.md) or blocking [channels](../patterns/concurrency/channels.md) can form a loop. When every buffer in the loop is full, each stage waits on the next and none moves. Break the loop, or time out the send and drop or reject that item.

## In production
<!--meta block=wild-->

- **[Linux lockdep](https://kernel.org/doc/Documentation/locking/lockdep-design.txt)** — 2006; the kernel runtime validator records lock order and reports an inverse order, even before a hang {#wild-lockdep-2006}
- **[System Deadlocks](https://doi.org/10.1145/356586.356588)** — Coffman, Elphick and Shoshani, Computing Surveys, 1971; the paper that named the four conditions every deadlock needs {#wild-coffman-1971}
- **[PostgreSQL deadlock detector](https://www.postgresql.org/docs/current/explicit-locking.html)** — current; after `deadlock_timeout`, 1 s by default, it checks for a cycle and aborts one transaction with an error {#wild-postgresql-deadlock-detector}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Concurrency](../themes/concurrency.md) — The theme where it appears as the price of guarding shared state with more than one lock.

**Often confused with**

- [Starvation](./starvation.md) — Tasks in a deadlock never progress; under starvation the system runs normally while one victim is always overtaken
- [Priority Inversion](./priority-inversion.md) — A deadlock never ends by itself; priority inversion ends once the lock holder runs
- [Connection-Pool Exhaustion](./connection-pool-exhaustion.md) — Both freeze a request path at idle CPU; deadlock needs a lock cycle, pool exhaustion needs only slow holders
- [Race Condition](./race-condition.md) — In a race, tasks change shared data without coordination; in a deadlock, they wait for each other and change nothing

**Mitigated by**

- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — A lock-acquisition timeout ends the endless wait, once the task also releases the locks it holds
- [Minimize Coordination](../principles/minimize-coordination.md) — Work that shares no locks cannot form a lock-order cycle
- [Lock-Free](../patterns/concurrency/lock-free.md) — Remove the locks entirely and the hold-and-wait precondition disappears
- [Actor Model](../patterns/concurrency/actor-model.md) — One owner per piece of state means no lock-order cycle; circular waits for replies can still stall actors, so time out each one
- [Thread Confinement](../patterns/concurrency/thread-confinement.md) — Confinement removes lock-order cycles, but owners blocked on each other's queues can still deadlock
- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — No locks held while a transaction reads and computes, so long waits cannot cycle; sort the final writes
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Rerun the deadlock victim with capped, jittered retries so contenders do not collide again

**Threatens**

- [Mutex](../patterns/concurrency/mutex.md) — Two tasks taking two mutexes in different orders wait on each other forever
- [Pessimistic Locking](../patterns/distributed/coordination/pessimistic-locking.md) — Row locks taken in inconsistent order across transactions form a wait cycle
- [Monitor Object](../patterns/concurrency/monitor-object.md) — Nested monitor calls take locks in whatever order the call chain dictates
- [Two-Phase Commit](../patterns/distributed/coordination/two-phase-commit.md) — Two transactions that lock rows on different stores in opposite orders form a cycle that no single store sees
- [Backpressure](../patterns/concurrency/backpressure.md) — A cycle of stages with full bounded buffers deadlocks when each waits on the other's slow-down signal
- [Read-Write Lock](../patterns/concurrency/rw-lock.md) — Two readers that each try to upgrade a read hold wait on each other forever
- [Inventory Management](../designs/inventory-management.md) — the inventory transfer avoids it with sorted-id lock order and Locked helpers that take no lock
- [BookMyShow](../designs/bookmyshow.md) — A seat-booking design where finer-grained per-seat locks bring the risk.
- [File System](../designs/file-system.md) — Moving between two folders under per-folder locks is a worked case.
- [Channels](../patterns/concurrency/channels.md) — Waiting cycles appear with channels when sends and receives block each other
- [Active Object](../patterns/concurrency/active-object.md) — Active object deadlocks when a request on the scheduler thread waits on its own object's future

<!-- relationships:end -->
