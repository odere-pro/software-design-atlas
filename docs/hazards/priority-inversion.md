---
title: Priority Inversion
description: A high-priority task waits on a lock held by a low-priority one while medium-priority work runs
area: hazards
owner: Oleksandr Derechei
tags: [concurrency, latency]
status: stable
aliases: [priority inheritance problem, Mars Pathfinder bug, unbounded priority inversion, lock priority bug]
solves: [my most urgent task misses its deadline while the CPU is not busy and it is waiting on a lock, a background job holding a lock keeps getting pushed aside and the important task stays blocked behind it, our watchdog reset the system even though every task was making progress, raising a thread's priority did not make it faster because a lower thread holds what it needs]
asks: [How do I stop an unimportant thread from holding up a real-time one that needs the same resource?, What is it called when a middle-ranked task indirectly delays a more important one by starving the resource holder?, Why is my most important job stuck waiting while less important jobs get to run?, Should I enable priority inheritance or ceilings on RTOS semaphores after a real-time thread overran its time limit?]
---

# Priority Inversion

A high-priority task waits for a lock held by a low-priority task. Medium-priority work keeps the low-priority task off the processor, so the lock is not released and the most urgent work waits.

## What it is
<!--meta block=description-->

Priority inversion reverses the priority order you set. A low-priority task holds a lock, and a high-priority task waits for it. A medium-priority task that does not need the lock keeps the holder off the processor. You see a missed deadline with ordinary CPU use and no crash. The defining trait shows in a trace: follow the lock holders, and you reach a task that is ready but not running. In a deadlock, the chain loops with no such task.

## Explained
<!--meta block=explain-->

The scheduler runs the highest-priority task that is ready. A task that waits for a lock is not ready. So when a high task waits for a lock that a low task holds, the scheduler picks a medium task that is ready. The low task then gets no processor time, so it cannot finish and release the lock. The urgent work now waits behind work that ranks below it. The result can be a missed deadline, or a reset by a watchdog, a timer that restarts a system when a task is late. Fix it with priority inheritance, a priority ceiling or less sharing across priorities; the mitigation section gives each move and its price.

**Example.** Mars Pathfinder hit this in 1997; the timings are illustrative. A data task runs at high priority and a weather task at low priority. The weather task takes a lock inside the select function. A medium-priority task wakes and runs for 200 ms. Early in that time, the data task needs the same lock and waits, so it misses its 100 ms deadline. A check at the next bus cycle finds it unfinished and resets the computer. With priority inheritance, the weather task runs at the data task's priority while the data task waits. It finishes in 2 ms and releases the lock. The cost is that the option must be on for every lock shared across priorities.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does the high task wait on the medium one? It waits for the lock, and the holder gets no processor time while the medium task is ready."
sequenceDiagram
    participant L as Low task
    participant K as Shared lock
    participant M as Medium task
    participant H as High task
    L->>K: takes the lock
    H->>K: asks for it and blocks
    M->>L: wakes and takes the processor
    Note over M: runs for a long time
    Note over H: deadline passes
    M-->>L: finishes, processor is free
    L->>K: releases the lock
    K->>H: granted, too late
```

On one core, the first four conditions together cause the inversion. The last two make its result worse. A spare core can run the holder beside the medium task, so more cores make the delay rarer but do not rule it out.

- A lock shared across priority levels, so a low-priority task can hold what a high-priority task needs.
- A scheduler that is strictly priority-based and preemptive, so a ready medium task always runs before a ready low one on the same core.
- Medium-priority work that runs for a long or unbounded time. If it is short, the low task soon finishes and the delay stays small.
- A lock with no priority inheritance and no priority ceiling, so the holder keeps its low priority while a high-priority task waits.
- A real-time deadline or a watchdog, which turns a delay into a failure. Without one, the inversion only costs time.
- A chain of locks, where the holder itself waits for a lock that another low task holds. The delays then add up.

## What it costs
<!--meta block=cost-->

- **Missed deadlines on the work you ranked highest.** The task that matters most waits as long as the middle tasks run, and the lock itself sets no limit on that time.
- **A reset instead of a slowdown.** A watchdog or a deadline check reads a late task as a failed one and restarts the whole system. On the Mars Pathfinder lander in 1997, a deadline check did this.
- **A bug that rarely appears in tests.** All three tasks must overlap, which is most likely under load, so it can pass every test and appear in production.
- **Hard diagnosis.** No error names the lock. You need a trace of lock waits and task switches to see which task held it and why that task did not run.
- **Priorities you cannot trust.** Once a team learns that the order does not always hold, tuning priorities stops being a safe way to control latency.

## Getting out
<!--meta block=mitigation-->

Let the lock holder inherit the priority of the highest task that waits for it. With **priority inheritance**, a waiting high task raises the low task, so the medium task cannot preempt it. The priority drops back after release. On many systems you must turn it on for each [mutex](../patterns/concurrency/mutex.md). Portable Operating System Interface (POSIX) threads use `PTHREAD_PRIO_INHERIT`, which is off by default; Linux has supported it since 2.6.18. VxWorks uses `SEM_INVERSION_SAFE` with `SEM_Q_PRIORITY`. In FreeRTOS, every mutex inherits.

Inheritance has limits. It needs a lock with one owner to raise, so it does not help a [semaphore](../patterns/concurrency/semaphore.md), which records no owner. When the holder waits on a second lock, that lock's holder must be raised too. POSIX requires this; check that your system does it. A task that takes several contended locks can still wait once for each. Inheritance also does not prevent a [Deadlock](./deadlock.md).

A stricter form is a **priority ceiling**. Give each lock the priority of the highest task that ever uses it, and run any holder at that level. POSIX names it `PTHREAD_PRIO_PROTECT`. No medium task can then preempt the holder, even before a high task asks for the lock. The price is that you must know every user of each lock in advance. A POSIX lock call from a task above the ceiling fails with `EINVAL`, so check the return code.

Keep the critical section as short as possible. With inheritance on, the wait depends on how long the holder keeps the lock, so a shorter section makes the wait shorter. Without inheritance, it only makes the inversion rarer.

Or avoid the sharing. Give each piece of data one owning task, as [Thread Confinement](../patterns/concurrency/thread-confinement.md) does, and pass data between priorities as messages. The high-priority task must not wait for a reply from a low-priority owner, because medium work can delay that reply too. A [Priority Queue](../patterns/messaging/priority-queue.md) orders the waiting messages, but a queue with its own lock needs inheritance on that lock. Where you can, use [lock-free structures](../patterns/concurrency/lock-free.md) between the levels; the price is retries.

To find the hazard, log how long high-priority tasks wait on each lock. A long wait can also mean a slow holder or a deadlock. Trace the task switches and check that the holder was ready but not running.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Priority inheritance on the shared lock** — The weather task runs at the data task's priority while the data task waits for its lock. It releases the lock in 2 ms, and the data task meets its 100 ms deadline.
- **A priority ceiling on a lock whose users you know** — Give the lock the highest priority of any task that takes it. Any holder then runs at that priority, so no medium task can preempt it while it holds the lock. Choose this when you know every user of the lock in advance, because the ceiling is only as correct as that list. On POSIX, also check the return code of each lock call.
- **A short critical section, with slow work outside it** — Hold the lock only to copy the shared data. Do the slow work after you release it. Or pass the data through a queue, and do not make the high-priority task wait for a reply. If the queue has a lock of its own, turn on inheritance for that lock.
- **Lock wait time measured for high-priority tasks** — Record how long each high-priority task waits on each lock. A missed deadline then shows up as one long wait. Trace the holder to check that it was ready but not running.

### Bad
<!--meta polarity=bad-->

- **More CPU for a missed deadline** — The urgent task misses its deadline, so you add a faster processor or more cores. The high task was waiting for a lock while a medium task on the same core kept the holder from running. A faster processor shortens the wait but does not change the order. Tasks pinned to one core can still invert. The failure gets rarer, but it can still happen.
- **Inheritance on some locks but not all** — You turn priority inheritance on for the lock that failed in testing and leave it off elsewhere. Every other lock shared across priorities can still form the same inversion. The fix holds only when the option is on for every such lock.
- **A watchdog reset treated as the recovery** — The watchdog resets the computer after the urgent task misses its deadline, and the system comes back. Nothing about the lock or the priorities changed. The next time the medium task wakes while the low task holds the lock, the reset happens again.
- **A priority ceiling set from an incomplete list** — You set the ceiling from the tasks you know, and miss one with a higher priority. On POSIX, that task's lock call returns an error. If the code ignores the error, it changes the shared data without the lock. On a system that does not check the caller, the task waits while the holder runs below it. A medium task between the two can then preempt the holder, and the inversion returns.

## Use cases
<!--meta block=usecases-->

- **Fixed-priority tasks sharing a lock** — Your scheduler always runs the highest ready task. Tasks of different priority take the same [mutex](../patterns/concurrency/mutex.md), with no priority inheritance or ceiling. A medium task that runs long can then keep the holder off the processor while the urgent task waits.
- **A missed deadline with no crash** — A deadline slips while CPU use is ordinary and nothing has failed. Check whether the urgent task was waiting on a lock whose holder was runnable but not running.
- **A monitor or read-write lock across priorities** — A [monitor](../patterns/concurrency/monitor-object.md) lock can invert like a plain lock. So can a [read-write lock](../patterns/concurrency/rw-lock.md), when a low-priority reader or writer makes a high-priority task wait. Inheritance needs one owner to raise, so check how your lock handles several readers.
- **Telling it apart from a deadlock** — Both show a task stuck on a lock. Follow the chain of lock holders. In a [deadlock](deadlock.md) it returns to a task you already passed. Here it ends at a task that is ready and finishes once it gets processor time. A fixed lock order does not fix an inversion.
- **Removing the lock from the urgent path** — The high-priority task cannot afford any wait on a low-priority holder. A [lock-free](../patterns/concurrency/lock-free.md) structure has no holder to preempt. You pay for it in retries.

## In production
<!--meta block=wild-->

- **[Experience with Processes and Monitors in Mesa](https://www.bwlampson.site/23-ProcessesInMesa/WebPage.html)** — Lampson and Redell, 1980; shows the inversion with three processes and proposes a priority ceiling {#wild-mesa-1980}
- **[Priority Inheritance Protocols](https://www.math.unipd.it/~tullio/RTS/2009/SRL-1990.pdf)** — Sha, Rajkumar and Lehoczky, 1990; the paper that defined priority inheritance and the priority ceiling protocol {#wild-sha-1990}
- **[Mars Pathfinder resets](https://www.cs.unc.edu/~anderson/teach/comp790/papers/mars_pathfinder_long_version.html)** — 1997; an inversion on a `select()` mutex kept resetting the lander until engineers turned on priority inheritance {#wild-pathfinder-1997}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Deadlock](./deadlock.md) — Both leave a task waiting on a lock, but here the holder finishes once it gets processor time
- [Priority Queue](../patterns/messaging/priority-queue.md) — Priority is set on messages there and on locking tasks here.
- [Starvation](./starvation.md) — Here an unrelated task outcompetes the lock holder; starvation is the wider case, and inversion is one way into it.

**Mitigated by**

- [Lock-Free](../patterns/concurrency/lock-free.md) — No lock means no holder to preempt, at the price of retries.
- [Thread Confinement](../patterns/concurrency/thread-confinement.md) — Data that one task owns needs no lock, so there is no lock holder to preempt; do not wait for a low-priority owner's reply

**Threatens**

- [Mutex](../patterns/concurrency/mutex.md) — A low-priority holder is preempted by unrelated work while a high-priority task waits
- [Monitor Object](../patterns/concurrency/monitor-object.md) — A monitor lock shared across priorities is where the inversion forms
- [Read-Write Lock](../patterns/concurrency/rw-lock.md) — A low-priority reader or writer can be preempted while a high-priority task waits for it to finish
- [Semaphore](../patterns/concurrency/semaphore.md) — A semaphore records no owner, so priority inheritance has no task to raise

<!-- relationships:end -->
