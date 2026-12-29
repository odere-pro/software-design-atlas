---
title: Pessimistic Locking
description: Lock the row up front so no other writer can change it until you're done
area: distributed-coordination
owner: Oleksandr Derechei
tags: [concurrency, isolation, resource-management]
status: stable
aliases: [SELECT FOR UPDATE, row locking, pessimistic lock, pessimistic concurrency control, row-level lock, SELECT FOR UPDATE SKIP LOCKED]
solves: [the same row is updated so often that retrying failed saves keeps failing again, I need other transactions to wait while one finishes changing this record, two transfers hit the same account and the balance ends up wrong, two people pick the same block of seats at once and both bookings go through, two workers claim the same job from the queue and run it twice]
asks: ["How do I reserve a database record while my code decides what to write, so nobody else edits it?", What is the approach called where you assume a conflict will happen and claim the record before you read it?, How do I make other people wait until I finish changing something in the database?, Optimistic version checks keep retrying under contention; should I hold an exclusive lock from read to commit in Postgres?]
---

# Pessimistic Locking

Lock the rows as you read them, so other transactions that write or lock them wait. A collision is prevented, not detected afterwards.

## What it is
<!--meta block=description-->

Between reading a row and writing it back, a second transaction can slip in, and one update silently overwrites the other. Pessimistic locking locks the rows you are about to change, in SQL with `SELECT FOR UPDATE`. Other writers wait until you commit. No writer that takes the lock loses an update, and no ordinary collision needs a retry loop. You still retry after a deadlock, lock timeout or serialization failure, and every transaction pays for the lock.

## Explained
<!--meta block=explain-->

The lock is held from the locking read to the commit. Waiters queue behind it, then, at `READ COMMITTED`, read the value you wrote. A [conditional write](conditional-write.md) is one `UPDATE` with a guard condition, and a [version check](optimistic-concurrency-control.md) retries if the row changed. Choose a lock over both when many writers fight over the same rows. Use it too when the decision in the middle is real code that one `WHERE` condition cannot express, such as finding four seats together. You buy a clear winner and no overwritten update on every path that takes the lock. Ordinary collisions need no retry loop, but a deadlock, lock timeout or serialization failure still needs a retry.

- **Queues behind the holder.** Every transaction pays for the lock. Keep it short and never call a payment service while holding it.
- **Deadlocks.** Opposite lock order aborts one transaction. Lock rows in one fixed order and retry the aborted side.
- **One transaction only.** A row lock cannot span services or a human pause.

**Example.** A seat-map transaction locks row 12 for 20 ms (illustrative), so that row can serve 1,000 divided by 20, about 50 bookings a second. A developer adds an 800 ms payment call inside the transaction. The lock now lasts 820 ms and the same row serves about 1.2 bookings a second, so the queue behind it grows. Move the payment call after the commit and each lock lasts 20 ms again. Separately, one transaction can lock seat A then B while another locks B then A. The database detects the wait cycle and aborts one, so you lock seats in ascending order.

## How it works
<!--meta block=structure-->

```mermaid caption="What stops two transactions deciding on the same row at once? Txn A holds the row from its locking read to COMMIT, so Txn B waits and then, at READ COMMITTED, reads the value A wrote rather than the one A saw."
flowchart LR
    A["Txn A"]
    B["Txn B"]
    subgraph Held["Exclusive lock — held until COMMIT"]
        LM["Lock manager"]
        Seat[("Seats row A15")]
    end
    A -->|"1 SELECT … FOR UPDATE"| LM
    LM -->|"2 grant lock, return row"| A
    B -->|"3 SELECT … FOR UPDATE, same row"| LM
    LM -->|"4 queue B behind A"| B
    A -->|"5 decide, UPDATE, COMMIT"| Seat
    Seat -->|"6 release lock"| LM
    LM -->|"7 grant to B, post-commit row"| B
```

~~~mermaid caption="What happens to the waiter when the holder commits, and when it does not commit in time? After the commit, Txn B reads A's committed value at READ COMMITTED and decides again. After a timeout, Txn B gets an error and rolls back."
sequenceDiagram
    autonumber
    participant A as Txn A
    participant Row as Row (seat A15)
    participant B as Txn B
    A->>Row: BEGIN, then SELECT FOR UPDATE
    Row-->>A: row locked
    B->>Row: SELECT FOR UPDATE (same row)
    Note over B,Row: blocks, waits for the lock
    alt A commits in time
        A->>Row: UPDATE, then COMMIT
        Row-->>B: lock released, returns post-commit value
        B->>Row: re-decide, then UPDATE and COMMIT
    else lock wait timeout
        Row--xB: lock timeout error, Txn B rolls back
    end
~~~

## Variations
<!--meta block=variations-->

- **Exclusive and shared locks** — `FOR UPDATE` takes an exclusive lock, so no other transaction can lock or write the row. A shared lock, `FOR SHARE` (MySQL's `LOCK IN SHARE MODE`), lets others also read for share, but writers still block. Use a shared lock when a row must only stay stable while you read related data. Use an exclusive lock when you intend to write the row.
- **Claim-and-skip for work queues** — `SELECT … FOR UPDATE SKIP LOCKED` steps over rows another transaction has already locked instead of waiting. N workers then each lock a different row, which is the standard way to claim jobs from a database-backed queue. Mark the job claimed in the same transaction, because the lock ends at commit.
- **Wait, fail fast, or time out** — By default the lock request waits, for a time that depends on the engine. PostgreSQL blocks indefinitely unless you set a lock timeout. MySQL/InnoDB caps the wait for you. Configure the bound; do not inherit it. `NOWAIT` fails immediately if the row is already locked, letting the caller back off rather than queue. Picking one is a policy choice: wait in the queue, or reject the request at once.
- **Advisory locks on an arbitrary key** — The lock does not have to be attached to data. PostgreSQL and MySQL both let a caller lock a key that the application chooses, an integer in PostgreSQL and a string in MySQL. They serialise everyone who asks for that key. The PostgreSQL manual gives emulating pessimistic locking as an example use. A session-scoped advisory lock lasts until release or until the connection ends. A critical section over several transactions can then stay in your database, with no distributed lock. The engine enforces the lock, not the convention. A caller that writes the row without asking for the key succeeds, and never learns that another caller held it.
- **Lock granularity and scope** — Row-level is the default and the finest. A broad `SELECT`, or a missing index that forces a scan, can lock far more rows than you intended. Some engines, such as SQL Server, also escalate many row locks to one table lock. Lock the narrowest set that makes the decision safe, and no more.
- **Isolation level decides what the waiter sees** — after a `FOR UPDATE` wait ends, `READ COMMITTED` re-reads the row the first transaction wrote. In PostgreSQL, `REPEATABLE READ` and `SERIALIZABLE` abort the waiting transaction if the row changed. The caller gets a serialization failure and must retry.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Prevents lost updates outright** for every writer that takes the lock, with no retry loop; a path that writes without it still overwrites the update. Exactly one transaction holds the exclusive lock at a time, and the others wait.
- **Handles arbitrary read-decide-write logic** that no single conditional `WHERE` clause could express.
- **Predictable under high contention** — writers wait in a queue where optimistic retries would keep failing. Throughput on a hot row still stops at one transaction per hold time.
- **Uses the database's own** locking and [deadlock](../../../hazards/deadlock.md) detection, so there is no new infrastructure to run.

### Cons
<!--meta polarity=con-->

- **The lock is held for the whole transaction**, so a slow one stalls everyone queued behind it. An external API call inside the transaction does this.
- **Reduced concurrency**: contending writers are serialized, and every transaction pays the lock cost even when it would never have collided.
- **Deadlock risk when transactions acquire** locks in inconsistent order; the database aborts one side and the app must catch and retry it.
- **Lock-wait timeouts surface as errors** the caller must handle, and a forgotten `COMMIT` on a held connection can block others indefinitely.
- **Does not span connections, services, or time** — a row lock from `FOR UPDATE` ends with its transaction. Only a session-scoped advisory lock outlasts it, and that still stops at one database, so it is not a distributed lock.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Collisions on the same rows are frequent**, so optimistic retries would keep failing and retrying.
- **The decision between reading** and writing is real application logic, not a predicate the database can check inside the `UPDATE`.
- **Only one writer at a time** may change a record, and every writer takes the lock. Examples are balances, inventory and seat selection.
- **The whole operation fits inside a single**, short database transaction.

### Avoid when
<!--meta polarity=avoid-->

- **Contention is low** — optimistic concurrency or a plain conditional write is cheaper and never blocks.
- **The safety rule is one predicate** — one conditional `UPDATE` with that `WHERE` clause already closes the gap.
- **The critical section must span** a human wait or several services — use a distributed lock or a saga instead. Several transactions in one database can use a session-scoped advisory lock.
- **The transaction would hold** the lock across slow I/O such as a payment gateway or third-party call.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Seat search inside one short transaction** — Lock the candidate seat rows with \`SELECT ... FOR UPDATE\`, then run the code that finds four seats together. Write the booking and commit. No single \`WHERE\` condition can express that search, so a conditional write cannot replace it. A second buyer waits for your commit, then sees the seats taken, so exactly one booking wins.

  ```typescript
  await db.tx(async (tx) => {
    const seats = await tx.query(
      "SELECT id, taken FROM seats WHERE row_no = $1 ORDER BY id FOR UPDATE",
      [12],
    );
    const block = findFourTogether(seats); // real code, not a predicate
    if (!block) throw new SoldOut();
    await tx.query("UPDATE seats SET taken = true WHERE id = ANY($1)", [block]);
  }); // commit releases every row lock
  ```

- **Payment after the commit** — Lock the seats only to write a hold that expires, then commit. At an illustrative 20 ms, one row serves about 50 such transactions a second. Call the payment service after that. If payment succeeds, a second short transaction checks the hold and confirms the sale. If the hold has expired by then, refund the payment. If payment fails, the hold expires and frees the seats. If payment never answers, look up its status first.

- **One fixed lock order** — Lock seats in ascending id order in every transaction. Two buyers who want seats A and B then queue on A, and neither holds B while waiting for A. Without the order, one locks A then B and the other B then A, and the database aborts one of them. Keep a retry for the aborted side anyway, because another code path can still break the order.

- **Workers claim jobs without waiting** — Each worker runs \`SELECT ... FOR UPDATE SKIP LOCKED\` on a job table and takes the first unlocked row that has no live claim. It marks that row claimed, with the time, before it commits, because the lock ends at commit. Other workers skip the locked row, so none waits. If a worker crashes, its claim times out and another worker runs the job again. Each job must therefore be safe to run twice.

### Bad
<!--meta polarity=bad-->

- **A payment call inside the transaction** — A developer adds an 800 ms payment call while the seat row is locked. The lock now lasts 820 ms, and the row drops from about 50 bookings a second to about 1.2. Every buyer behind it waits, and the queue grows until lock-wait timeouts surface as errors. Commit a hold on the seat first, then make the call.
- **Locking a rule that fits one predicate** — A stock decrement needs only one rule, "quantity is above zero". The code reads the row \`FOR UPDATE\`, checks the rule, then writes. Every order holds the lock across that extra round trip. One conditional \`UPDATE\` with that \`WHERE\` clause closes the same gap in a single statement and holds the row only for the write.
- **Holding the lock across a human pause** — A checkout opens a transaction, locks the cart rows, and waits for the shopper to confirm. Either the transaction times out and protects nothing, or the held connection blocks every writer of those rows until the shopper returns. Use a distributed lock or a saga for work that waits on a person.
- **One read path that skips the lock** — The transfer path locks the balance row \`FOR UPDATE\`. A nightly job reads the balance with a plain \`SELECT\`, computes a value and writes it back. Its \`UPDATE\` waits for the transfer's commit, then overwrites it with the stale figure. Make every read-decide-write path take \`FOR UPDATE\`.

## Use cases
<!--meta block=usecases-->

- **Account balances under heavy write traffic** — Many transfers hit the same account rows at once, so optimistic retries would keep failing. Lock the balance row, check the funds in code, write, and commit. Each transfer queues once and never loses an update.
- **Seat selection in a booking system** — Buyers race for the same seats, and the choice needs code such as finding seats together. Lock the seat rows up front so exactly one buyer wins each seat, and keep the transaction short.
- **Inventory reservation with real business logic** — An order reserves stock across several rows under rules no single \`WHERE\` clause covers. Lock the rows in one fixed order so concurrent orders queue instead of deadlocking.
- **A job queue kept in a database table** — Several pollers pull work from one table. Claim each job with \`FOR UPDATE SKIP LOCKED\`, and mark the row claimed before you commit. No two workers then claim the same row. A job whose worker crashed is claimed again after a time limit, so make each job safe to run twice.
- **Reading related data while a parent row stays put** — Child rows must match their parent row, which you only read. Take a shared lock on the parent with \`FOR SHARE\`, so other readers proceed while writers wait.
- **A multi-step critical section in one database** — The work spans several transactions but never leaves one database. Take a session-scoped advisory lock on an application-chosen key, and release it when the work ends, because it otherwise lasts until the connection closes. It serializes only callers that ask for that key.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — SELECT … FOR UPDATE inside a transaction"
// Claim one specific seat safely: lock the row, verify, then sell it.
// One seat keeps the sketch short. For a check this simple, one conditional
// UPDATE is enough; take the lock when the check is real code.
// db is one connection that no other call uses until this one returns.
async function reserveSeat(db: Client, seatId: string, userId: string) {
  await db.query("BEGIN");
  try {
    // FOR UPDATE locks this row until COMMIT. A concurrent reserveSeat
    // for the same seat blocks on this line until we finish.
    const { rows } = await db.query(
      `SELECT status FROM seats WHERE id = $1 FOR UPDATE`,
      [seatId],
    );
    if (rows[0]?.status !== "available") {
      await db.query("ROLLBACK");        // already sold, or no such seat
      return { ok: false, reason: "unavailable" };
    }
    await db.query(
      `UPDATE seats SET status = 'sold', sold_to = $2 WHERE id = $1`,
      [seatId, userId],
    );
    await db.query("COMMIT");            // lock released, decision durable
    return { ok: true };
  } catch (err) {
    await db.query("ROLLBACK");          // release the lock on any failure
    throw err;
  }
}

```

## In the wild
<!--meta block=wild-->

- **PostgreSQL** — `SKIP LOCKED` since 9.5 (2016); `SELECT … FOR UPDATE` holds the returned rows locked until the transaction ends. {#wild-postgresql}
- **MySQL / InnoDB** — `FOR SHARE`, `NOWAIT` and `SKIP LOCKED` since 8.0 (2018); InnoDB keeps a locking read's row locks until commit or rollback. {#wild-mysql-innodb}
- **Solid Queue** — default job backend for new Rails 8 apps, 2024; workers claim jobs with `FOR UPDATE SKIP LOCKED`. {#wild-solid-queue}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Lock wait timeout** — How long a blocked statement queues before it gives up and errors — PostgreSQL \`lock_timeout\`, MySQL/InnoDB \`innodb_lock_wait_timeout\`. Set too long, waiters pile up holding connections; too short, ordinary queuing surfaces as spurious failures the caller must retry. By default InnoDB rolls back only the statement that timed out, so earlier locks stay held. Issue \`ROLLBACK\` before you retry, or start the server with \`innodb_rollback_on_timeout\` on.
- **Wait policy per statement** — Whether a locking read queues (the default), fails immediately with \`NOWAIT\`, or steps over locked rows with \`SKIP LOCKED\`. Decide this for each query; it is not a server setting.
- **Lock mode and scope** — \`FOR UPDATE\` (exclusive) versus \`FOR SHARE\`, and how many rows the \`WHERE\` clause plus its index actually lock. The query plan decides the scope, not the intent. In InnoDB, a locking statement with no usable index locks every row it examines, not just the ones it returns.
- **Transaction boundary timeouts** — Caps on how long a transaction holds its locks. In PostgreSQL 17 and later, \`transaction_timeout\` caps the whole transaction. \`statement_timeout\` covers one statement, and \`idle_in_transaction_session_timeout\` covers one idle gap. A transaction of many short statements passes both.
- **Deadlock detection and retry policy** — PostgreSQL \`deadlock_timeout\` sets how long a waiter blocks before deadlock detection runs. InnoDB's \`innodb_deadlock_detect\` can turn detection off, so waits end at the lock timeout instead. The application also sets its attempt count, backoff and jitter (a random extra delay) after an abort.

### Signals to watch
<!--meta polarity=signal-->

- **Lock wait time** — How long transactions spend blocked before acquiring. PostgreSQL shows it as sessions with \`wait_event_type = 'Lock'\` in \`pg_stat_activity\` and ungranted rows in \`pg_locks\`. A rising figure is the first sign the contended rows have become the bottleneck.
- **Deadlock rate** — Deadlocks detected per interval — PostgreSQL keeps a per-database counter in \`pg_stat_database.deadlocks\`. Steady state should sit near zero; any sustained trend means two code paths take the same rows in different orders.
- **Abort rate by error code** — The share of transactions that end in a lock-wait timeout or deadlock, not a commit. MySQL reports errors 1205 and 1213. PostgreSQL reports SQLSTATE 40P01 for a deadlock, and 55P03 from \`NOWAIT\` or an expired \`lock_timeout\`. Track it as a share of attempts, because the raw count moves with traffic and hides the trend.
- **Lock hold time (p95/p99)** — How long a locking transaction runs from acquisition to commit. On a single contended row this is the throughput ceiling, roughly one transaction per hold time. Watch the tail, where a few slow transactions set the queue length for everyone.
- **Connection pool wait time** — A blocked transaction keeps its connection while it waits. Contention on a few rows then shows up as pool saturation for unrelated traffic.

### Failure modes under load
<!--meta polarity=failure-->

- **Convoy on a hot row** — Transactions that lock the same row run one at a time. Throughput on that row stops at one per hold time, no matter how many workers you add. Extra concurrency past that point only lengthens the queue and the latency tail.
- **Lock held across slow I/O** — A payment call or third-party request inside the transaction stretches hold time from milliseconds to seconds. The queue behind it then grows faster than it drains, and waiters start failing on lock-wait timeouts far from the transaction that caused it.
- **Deadlock storm from inconsistent ordering** — Two paths take the same pair of rows in opposite order. They deadlock rarely at low volume and often at high volume. The engine aborts one side, the application retries, and the retries add load exactly when the system is already saturated.
- **Lock scope wider than intended** — In InnoDB, a locking read that cannot use an index locks every row it scans. At \`REPEATABLE READ\`, InnoDB's gap locks additionally block inserts into the scanned range, so unrelated writes stall on a lock nobody meant to take.
- **Idle in transaction** — A worker opens a transaction and then stalls, on a hung call or a forgotten \`COMMIT\`. It holds its locks until something ends the session. In PostgreSQL a long-lived transaction also holds back cleanup of dead rows.

### Readiness checklist
<!--meta polarity=check-->

- Keep the transaction short and free of external network calls — nothing that can hang belongs between the lock and the \`COMMIT\`.
- Always set an explicit lock wait timeout so no caller blocks indefinitely. Pair it with a cap on the whole transaction, or with statement and idle-in-transaction timeouts where the engine has no such cap.
- Acquire multiple locks in one deterministic order everywhere in the codebase — sorting by primary key before locking is the practical cure for deadlocks.
- Treat deadlock and lock-timeout errors as expected outcomes. Catch them, roll back, and retry with capped jittered backoff. After the last attempt, fail with a clear error.
- Read the query plan of every locking \`SELECT\` and confirm an index narrows it to the rows you meant to lock.
- Choose the wait policy for each query: wait by default, \`NOWAIT\` to reject a request at once, \`SKIP LOCKED\` for workers that claim one row each.
- Load-test at the contention you actually expect, and size the connection pool knowing that blocked transactions occupy connections while they wait.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Dealing with Contention](../../../themes/dealing-with-contention.md) — Lock the contended rows up front when collisions are frequent {#fluency-dealing-with-contention}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Alternative to**

- [Minimize Coordination](../../../principles/minimize-coordination.md) — The coordinated option that this principle narrows
- [Optimistic Concurrency Control](./optimistic-concurrency-control.md) — Lock up front when collisions are frequent; go optimistic when they're rare
- [Distributed Lock](./distributed-lock.md) — A database row lock is simpler, but it holds only for the length of one transaction on one store
- [Saga](./saga.md) — Spans services and human pauses where a row lock cannot
- [Two-Phase Commit](./two-phase-commit.md) — When the data spans databases, two-phase commit extends the same lock-until-commit idea across the network.
- [Lease](./lease.md) — Row locks live inside one transaction, where a lease reaches across servers and survives a crashed holder.
- [Conditional Write](./conditional-write.md) — Locking holds the row while your code decides; a conditional write skips the lock when the rule fits one predicate.
- [Fencing Token](./fencing-token.md) — Where the lock spans servers and the holder can pause, a fencing token refuses the stale write that a row lock cannot see.

**Prevents**

- [Race Condition](../../../hazards/race-condition.md) — Other writers and locking reads wait for the holder, so check-then-act is safe when every path takes the lock

**Exposed to**

- [Deadlock](../../../hazards/deadlock.md) — Can fall into deadlock when row locks taken in inconsistent order across transactions form a wait cycle

**Demonstrated by**

- [Inventory Management](../../../designs/inventory-management.md) — it assumes conflict and takes the locks before reading, using consistent lock ordering to avoid deadlock
- [BookMyShow](../../../designs/bookmyshow.md) — the seat race is resolved by locking the resource before acting on it, one winner guaranteed
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — a claim where contention is expected, contrasted on the same page with the optimistic guard used where it is rare

<!-- relationships:end -->
