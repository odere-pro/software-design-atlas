---
title: Race Condition
description: Unsynchronized concurrent access whose result depends on timing
area: hazards
owner: Oleksandr Derechei
tags: [concurrency, isolation, state-management]
status: stable
aliases: [data race, TOCTOU, lost update, check-then-act, read-modify-write, double booking, concurrency bug]
solves: [two requests update the same record at once and one change silently disappears, two people booked the same seat, a counter that should read 1000 reads 847, the tests pass every time and production produces impossible results, "flaky, intermittent failures that only show up under real concurrency"]
asks: [How do I stop two buyers from both getting the last item when they click at the same moment?, What is the bug called where the outcome changes depending on which thread happens to get there first?, Why does my program give a wrong number only when many people use it at once?, "Two transactions read the same balance and both write back; why is there no error, and what fixes it?"]
---

# Race Condition

Unsynchronized concurrent access to shared state, where the outcome depends on timing. The code passes its tests, then gives impossible results when two actors overlap under real load.

## What it is
<!--meta block=description-->

A race condition is two or more actors (threads, requests, processes) using the same shared state without coordination. The outcome depends on who arrives first. It rarely crashes. It passes tests, then returns impossible results in production, such as a seat sold twice or a counter reading 847 instead of 1,000. The test is one question: can another actor change this between my read and my action, with nothing to block or reject it? If yes, you have a race.

## Explained
<!--meta block=explain-->

A race condition is a bug where two actors, such as threads or requests, use the same shared data at the same time. The result depends on who gets there first. It rarely crashes. It returns wrong data, usually with no error: two buyers get the same seat, or one of two increments vanishes. It takes two forms. In check-then-act, another writer changes the condition between your check and your action. In read-modify-write, two actors read the same value and one write erases the other. At high volume, even a gap of microseconds can be hit many times a day. A green test suite proves only that the bad order did not happen in that run. A fix makes the read and the write one step, rejects a write based on an old read, or removes the sharing. Start with a [conditional write](../patterns/distributed/coordination/conditional-write.md) when one statement can hold the check.

- **Rejected writes.** The loser must read again and decide again, or report a refusal; design the caller for that.
- **Lock scope.** One lock admits one critical section at a time. Keep it to the check and the write, with no external call inside.

**Example.** A shop has 1 shirt left. Two buyers load the page, each request reads stock = 1, both pass the check, and both write stock = 0. Two orders are confirmed for one shirt, and nothing logs an error. If 10,000 requests a second each have a 2 ms gap between read and write, about 20 are inside that gap at any moment. Here the fix is one statement, `UPDATE items SET stock = stock - 1 WHERE id = 7 AND stock >= 1`. The second buyer's update matches 0 rows and gets a sold-out message.

## How it happens
<!--meta block=causes-->

```mermaid caption="Where does A's deposit go? Both requests read $100 before either writes. B's later write replaces A's $150, and no step raises an error."
sequenceDiagram
    autonumber
    participant A as Request A (deposit $50)
    participant DB as Balance row (starts at $100)
    participant B as Request B (deposit $500)
    A->>DB: read balance = 100
    B->>DB: read balance = 100
    A->>DB: write 100 + 50 = 150
    B->>DB: write 100 + 500 = 600
    Note over A,B: $650 expected, $600 stored — A's deposit is gone
```

Races take two shapes:

- **Check-then-act — time-of-check to time-of-use (TOCTOU).** You test a condition, then act on the assumption that it still holds. Another writer changes it in the gap between the two. Two buyers both read "seat 7A is available" and both book it, so the second write overwrites the first. With a limit of 100, a [rate limiter](../patterns/distributed/resilience/rate-limiter.md) reads "99 requests" on two threads at once and admits request 101. A connection pool sees one connection free and hands it to two callers. The action is correct only while the check stays true, and nothing kept it true.
- **Read-modify-write — the lost update.** Two threads read the same value and each computes a new one from it. Both write back, and one update is lost with no error. `count++` is really three steps: read, add, write. If two threads both read 5, both store 6, and one increment vanishes.

Both need only two ingredients: state shared between concurrent actors, and a read and a write that do not happen as one step. A wider gap gives another writer more time to get in. A slow validation, an external API call or a long decision in application code widens it.

A data race is a narrower fault, in memory that threads share. Two threads access one memory location without synchronization, and at least one of them writes. The reader can then see an old value or a half-built object. A lock or an atomic variable prevents that, as [Double-Checked Locking](../patterns/concurrency/double-checked-locking.md) shows. Run-time race detectors, such as Go's, report only data races, and only in code that the test runs. Two database requests can race with no data race, so a clean report does not prove that you have no race condition.

## What it costs
<!--meta block=cost-->

The cost of a race is silently wrong data that everyone downstream trusts, not a stack trace. Stock is oversold, so you cancel orders and pay refunds. Counters drift low, so decisions rest on wrong numbers. A balance no longer matches the money that moved, and somebody must find and correct the difference.

A race in a permission check, or in a claim on a scarce resource, can also be a security hole. An attacker who can reach the resource triggers the race on purpose and retries until one attempt succeeds. So the rarity of the bug does not protect you. The attacker can gain extra privileges or deny the service to others, so the harm is more than wrong data.

There is usually no error, so nothing alerts you and nothing rolls back. The invariant (the rule that the code must keep, such as one owner per seat) is broken, and the system carries on. A customer, an auditor or a reconciliation job finds the damage later. By then, often no record shows the order of the steps, so you cannot replay it.

## Getting out
<!--meta block=mitigation-->

Most fixes do one of three things. They make the read and the write one step, reject a write based on an old read, or remove the sharing. A race usually raises no error, so look for it. Run a reconciliation query that checks the invariant, and alert when it fails. In a test, pause one request between its read and its write while a second one runs. The test passes when the second one waits, or when one of the two is refused.

**Serialize the check and the write** under one lock. A second writer then waits, and the check stays true until the first has written. Every path that changes the data must take the same lock and hold it until its write is done. A lock inside one process does not stop other instances. For those, use a row lock in the store ([pessimistic locking](../patterns/distributed/coordination/pessimistic-locking.md)) or a lease, as in [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md). A lease can expire while a slow holder still works. So send a [fencing token](../patterns/distributed/coordination/fencing-token.md), a number that rises with each lease, with every write. The store must reject a token older than the newest it has seen. A new holder must record its token there before it reads, so that no late write lands after its read.

A reader/writer lock lets reads run in parallel when writes are rare, but do the check under the write lock. A check under the read lock can be out of date when the write starts. When one operation needs two locks, take them in one fixed order everywhere, or you can cause a [deadlock](./deadlock.md). For one in-memory counter, use an atomic increment or a [lock-free](../patterns/concurrency/lock-free.md) compare-and-swap loop, which writes only if the value has not changed.

**Make the write conditional at the store**, so no application lock is needed. A [conditional write](../patterns/distributed/coordination/conditional-write.md) checks the condition in its `WHERE` clause as it updates the row. It protects only the row that it updates. When the rule reads other rows, first lock one row that every such writer also locks. For a longer gap, such as an edit form, put a version on the row. With [optimistic concurrency control](../patterns/distributed/coordination/optimistic-concurrency-control.md), a write based on an old version fails, as long as every writer checks and raises the version.

Always read the result of a conditional write. If it changed 0 rows, or the store returned a serialization error, your write did not happen. Read again and decide again, or refuse. Cap the attempts, add a random delay between them, and return a conflict to the caller at the cap.

**Remove the sharing.** Give each piece of state one owner: one thread, or one worker for each partition of the data. The owner must finish one update before it starts the next. On an event loop, a handler that awaits a network call between its read and its write lets another update in. When a partition moves to a new worker, stop the old one first, or fence its writes. This move protects only updates that stay inside one owner.

When one statement can hold the check, use a conditional write. When it cannot, use a version check if conflicts are rare, or a lock if many writers hit the same row. One owner can replace that lock when you can route all updates for a key, such as an account, to one worker. For data inside one process, start with one lock, and move to finer locks only when you measure threads waiting for it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Last shirt sold with one conditional write** — The shop has 1 shirt left and two buyers check out together. Each request runs one [conditional write](../patterns/distributed/coordination/conditional-write.md) that takes 1 from stock only while stock is at least 1. The store applies the check and the write as one step, so the second update matches 0 rows. That buyer gets a sold-out message instead of a second confirmed order.

  ```typescript
  const res = await db.query(
    "UPDATE items SET stock = stock - 1 WHERE id = $1 AND stock >= 1",
    [itemId],
  )
  if (res.rowCount === 0) return { status: "sold-out" }
  return { status: "confirmed" }
  ```

- **A version number on an edited record** — Two editors open the same record at version 4. The first saves, and the row moves to version 5. The second save writes only where the version is still 4, so it fails instead of erasing the first edit. With [optimistic concurrency control](../patterns/distributed/coordination/optimistic-concurrency-control.md), show the second editor the conflict and version 5 to merge or redo. Do not resend the old form with version 5, because that erases the first edit.

- **One lock across the check and the add** — Two threads create the same file name in one folder. The [file system](../designs/file-system.md) design holds the tree's one write lock across the name check and the add. The second thread then finds the name taken and gets an error. A plain [mutex](../patterns/concurrency/mutex.md) also works, but then reads wait for each other too. Keep the lock to those two steps, because every other call on the tree, reads too, waits for it.

- **One owner per entity** — Route every update for one account to one worker. Only that worker reads and writes the account's state, and it finishes one update before the next. With [thread confinement](../patterns/concurrency/thread-confinement.md) nothing is shared while the account has one owner, so there is no lock to forget. The cost is waiting: updates to one busy account run one at a time and queue behind each other.

### Bad
<!--meta polarity=bad-->

- **Trusting a green test suite** — Your checkout tests pass on every run, so you ship stock code that reads, checks and then writes. A test proves only that the bad order did not happen in that run. At 10,000 requests a second with a 2 ms gap, about 20 are inside the gap at any moment. When two of them want the last shirt, production sells it twice. Test with one request paused in the gap.
- **A lock on one code path only** — The checkout path takes a lock before it reads and writes stock. A refund path updates stock without it. A refund and a sale of the same item can still interleave, and one write erases the other. A lock protects you only against the paths that take it. List every writer of the shared value before you call the race fixed.
- **An external call inside the lock** — You hold the stock lock while the request calls a payment service. Every other buyer of that item now waits, so one slow payment stops its sales. Reserve the unit under the lock with an expiry time, release the lock, then call the payment service. Return the unit if the payment fails or the time runs out. Confirm with a conditional write that needs a live reservation; otherwise refund.
- **Ignoring a rejected write** — A conditional write matches 0 rows because another buyer took the last unit. The code never reads the row count and reports a confirmed order anyway. The database refused the write, so the customer holds an order that the shop cannot fill. When the write reports no change, return a refusal, or read again and decide again.

## Use cases
<!--meta block=usecases-->

- **Selling the last unit** — Two buyers can reach the last seat or the last shirt at once. Ask whether another request can change the count between your read and your write. If it can, put the check into the write with a [conditional write](../patterns/distributed/coordination/conditional-write.md), or both buyers can get a confirmed order.
- **Shared counters and totals** — Two actors read the same value, add to it and write it back. One write erases the other, so increments vanish with no error. For one counter, use an atomic increment or compare-and-swap. Otherwise hold one lock across all three steps.
- **Lazy first-time setup** — Two first callers find the value missing and both build it. Hold one lock across the check and the build of a [lazy initialization](../patterns/gof/extra/lazy-initialization.md). If you check outside the lock first, as [double-checked locking](../patterns/concurrency/double-checked-locking.md) does, make the field volatile in Java or atomic in C++. Otherwise a caller can receive a partly built object.
- **Refilling a cache after a write** — A slow read can put an old value back in the [cache](../patterns/caching/cache-aside.md) just after a write cleared it. Readers then get the old value until it expires. Set a short expiry to limit that time. To prevent it, let the cache refuse a late refill, as [Stale Cache](./stale-cache.md) shows.
- **Limits shared across gateways** — Two gateways read the same last token and both admit the request, so more requests pass than the limit allows. In the [distributed rate limiter](../designs/distributed-rate-limiter.md), one script on the store reads and spends the token in one step.
- **Locks that expire** — A [distributed lock](../patterns/distributed/coordination/distributed-lock.md) expires while a slow holder still works, and a second caller takes it. Two holders now write the same data. Do not rely on the lease alone. The new holder first records its fencing token in the store, then reads. The store then rejects a write with an older token.

## In production
<!--meta block=wild-->

- **[Therac-25 overdoses, Tyler, Texas](https://web.mit.edu/6.033/2004/wwwdocs/papers/Therac_2.html)** — 1986; a race between concurrent tasks missed fast operator edits, and two patients died (Leveson and Turner, 1993) {#wild-therac-25}
- **[Northeast blackout alarm failure](https://www.theregister.com/2004/04/08/blackout_bug_report/)** — 2003; a race in the control-room software at FirstEnergy stopped the alarms {#wild-northeast-blackout-2003}
- **[Linux copy-on-write (COW) flaw, Dirty COW, CVE-2016-5195](https://nvd.nist.gov/vuln/detail/CVE-2016-5195)** — 2016; a kernel race let a local user write to read-only memory and gain root {#wild-dirty-cow-2016}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Dual-Write Inconsistency](./dual-write-inconsistency.md) — Two writers that each update two systems can land in opposite orders, so the systems disagree
- [Improper Instantiation](./improper-instantiation.md) — Mutable settings on a shared client are one source of races
- [Concurrency](../themes/concurrency.md) — The theme that walks the moves which close it, from a lock to one owner.

**Often confused with**

- [Deadlock](./deadlock.md) — A race gives a wrong result because nothing coordinates the tasks; in a deadlock the tasks wait for each other and never finish
- [Starvation](./starvation.md) — A policy that always favours one class is starvation, not a race

**Mitigated by**

- [Conditional Write](../patterns/distributed/coordination/conditional-write.md) — Fold the check into the write so the store applies them as one indivisible step
- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — Attach a version, let a stale write fail, then read again and redo the decision
- [Pessimistic Locking](../patterns/distributed/coordination/pessimistic-locking.md) — Lock the row up front so only the holder can run the check-then-write
- [Monitor Object](../patterns/concurrency/monitor-object.md) — Hold one lock across the check and the write so nothing interleaves
- [Read-Write Lock](../patterns/concurrency/rw-lock.md) — Exclude everyone during a write; let reads run in parallel the rest of the time
- [Thread Confinement](../patterns/concurrency/thread-confinement.md) — Give one owner the state so there's no sharing to race over at all
- [Copy-on-Write](../patterns/concurrency/copy-on-write.md) — Publish a finished copy rather than mutating in place, so no reader can catch a partial write
- [Immutability](../patterns/functional/immutability.md) — Shared state that is never written after creation needs no lock to read safely
- [Mutex](../patterns/concurrency/mutex.md) — Guarding the shared data with a lock stops two threads interleaving their reads and writes
- [Barrier](../patterns/concurrency/barrier.md) — A barrier orders the phases of a parallel job, so a fast thread cannot read a slow thread's unfinished result
- [Sequential Convoy](../patterns/messaging/sequential-convoy.md) — One consumer at a time handles an entity's messages, so two updates to it do not overlap while its lock holds
- [Dealing with Contention](../themes/dealing-with-contention.md) — The contention ladder walks the fixes in order of cost: atomic write, version check, row lock, fenced lease.
- [Lock-Free](../patterns/concurrency/lock-free.md) — An atomic compare-and-swap loop updates one value with no lock and no lost write
- [Fencing Token](../patterns/distributed/coordination/fencing-token.md) — The store rejects a write whose token is older than the newest it has seen, so a late holder cannot overwrite newer work

**Threatens**

- [Double-Checked Locking](../patterns/concurrency/double-checked-locking.md) — Without a memory barrier, a read outside the lock can return an object that is not fully built
- [Singleton](../patterns/gof/creational/singleton.md) — Lazy initialisation can create two instances when threads check at once
- [Cache-Aside](../patterns/caching/cache-aside.md) — A read that reloaded an old value can re-cache it just after a write's invalidation
- [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) — A lock whose expiry races with a slow holder admits two holders
- [Monostate](../patterns/gof/extra/monostate.md) — Two threads that update a monostate's shared static fields without a lock can interleave their writes
- [Lazy Initialization](../patterns/gof/extra/lazy-initialization.md) — Two first callers both run the factory, so the value is built twice
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — Rate Limiter's check-then-count is a check-then-act race when its counter is shared
- [Inventory Management](../designs/inventory-management.md) — the inventory transfer shows the check-then-act race and its lock fix
- [Distributed Rate Limiter](../designs/distributed-rate-limiter.md) — Two gateways reading the same last token both admit; a shard-side script closes the window.
- [Parking Lot](../designs/parking-lot.md) — A check-then-act on a shared set: two entrances claim one parking bay.
- [Elevator](../designs/elevator.md) — An elevator controller handling concurrent hall calls can double-assign an idle car or corrupt a car's stop set mid-tick.
- [Rate Limiter](../designs/design-rate-limiter.md) — The Rate Limiter design shows this race in a token bucket and fixes it with a per-bucket lock.
- [File System](../designs/file-system.md) — The file system's create path is a worked case: both threads find the name free and both add it.

<!-- relationships:end -->
