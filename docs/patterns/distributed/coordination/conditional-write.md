---
title: Conditional Write
description: Make a write happen only if the store still matches a predicate
area: distributed-coordination
owner: Oleksandr Derechei
tags: [concurrency, data-access]
status: stable
aliases: [compare-and-set, CAS, conditional update, set-if-absent, check-and-set, guarded update, atomic update]
solves: [two requests read the same row and one silently overwrites the other's change, "I need to decrement stock only if it's still above zero, in one atomic step", "another request slips in between my check and my write, so the check no longer holds", two workers grabbed the same queued job because both saw it as unclaimed, my code booked the ticket even though the seat update quietly changed nothing]
asks: [How do I stop two buyers getting the last seat using only a WHERE clause on the UPDATE?, What do you call an update that the database applies only when the current value is what you expect?, How do I save a change only if nobody else has changed it first?, Can I avoid SELECT FOR UPDATE by checking the affected-row count when claiming inventory under concurrency?]
---

# Conditional Write

A write that carries its own precondition. The store checks a predicate against the row and applies the change in one atomic step. A request working from stale state changes zero rows instead of clobbering someone else's update.

## What it is
<!--meta block=description-->

Reading a value, deciding in your code, then writing leaves a gap where another request can change what you read, so two buyers both get the last seat. A conditional write sends the store the change and the condition together, and the store checks and writes in one step. A late request matches no row and changes nothing, with no application-held lock and no coordinator.

## Explained
<!--meta block=explain-->

Put the rule for allowing a change inside the write statement itself. For example, `UPDATE seats SET taken = true WHERE id = 7 AND taken = false` changes the seat only if it is still free, and reports how many rows it changed. Choose it over a [lock](pessimistic-locking.md) when the whole safety rule fits in one condition on the row you write. You hold no lock across your read-decide-write cycle, make no second round trip and need no coordination service.

- **Silent loss** A losing write changes zero rows without an error; always check the affected-row count before anything that follows.
- **Guard the real row** Guard the row actually contended, not a stand-in such as a bare counter, or two winners can land on one item.
- **Logic limit** When your code must decide between read and write, no condition carries it; use a lock or a [version-checked retry](optimistic-concurrency-control.md).

**Example.** One seat is left. Buyers A and B press pay at the same moment. With read-then-write, both read `taken = false`, both write `true` and both are charged 80, so you take 160 for one seat. With the conditional write, the database runs A first and updates 1 row. It then runs B's statement against the new state and updates 0 rows. Your code charges only when the count is 1, so B sees sold out. Skip that check and the payment call still runs: B is charged 80 for nothing.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a writer stop another request slipping in between the check and the change? Steps 2 and 3 run inside one statement, so there is no gap to slip into, and step 4 is the whole result the caller gets."
flowchart LR
    App["Booking Service"]
    subgraph Stmt["One atomic statement"]
        Guard["Evaluate predicate<br/>taken = false"]
        Seats[("Seats table")]
    end
    Tickets[("Tickets table")]
    App -->|"1 UPDATE seats WHERE taken = false"| Guard
    Guard -->|"2 read current row"| Seats
    Guard -->|"3 apply taken = true"| Seats
    Guard -->|"4 return rows changed = 1"| App
    App -->|"5 insert ticket, only if step 4 applied"| Tickets
```

```mermaid caption="Both writers carry the same predicate; the store applies them one at a time, so the second sees the condition already false and changes nothing."
sequenceDiagram
    autonumber
    participant A as Writer A
    participant B as Writer B
    participant DB as Store (row 42: taken=false)
    A->>DB: UPDATE SET taken=true WHERE id=42 AND taken=false
    B->>DB: UPDATE SET taken=true WHERE id=42 AND taken=false
    Note over DB: same row — applied one at a time
    alt A serialized first
        DB-->>A: 1 row changed — A wins
        DB--xB: 0 rows changed — predicate now false, B rejected
    else B serialized first
        DB-->>B: 1 row changed — B wins
        DB--xA: 0 rows changed — predicate now false, A rejected
    end
```

## Variations
<!--meta block=variations-->

- **Status / claim guard** — The predicate names a specific row's state — `WHERE seat_number='A15' AND status='available'`. Guarding the actual contended thing, not a proxy for it, is the safe form: it flips exactly the row it checked.
- **Counter floor** — The predicate is a threshold on an aggregate: `WHERE available_seats > 0`. The decrement never oversells, but it proves a unit exists, not which. Guard the real row when identity matters.
- **Set-if-absent** — The condition is "the key does not exist yet" — Redis `SET key val NX`, SQL `INSERT ... ON CONFLICT DO NOTHING`, Cassandra `IF NOT EXISTS`, DynamoDB `attribute_not_exists(id)`. This is conditional create, and it is exactly how a lease or lock is acquired: whoever writes the row first owns it.
- **[Version compare](./optimistic-concurrency-control.md)** — The condition is that a version or revision still equals what you last read — `WHERE version = 42`. Generalising the guard to a monotonic token rather than a business value is what turns a single conditional write into optimistic concurrency control across a whole read-modify-write cycle.
- **Guarded multi-write** — Use it when one statement is not enough, as when you decrement a counter and insert a ticket row. A zero-row update is not an error, so a bare `INSERT` after an `UPDATE` that matched zero rows still creates a "ticket with no seat". Make the second write depend on the first's affected-row count. Use a `WITH ... RETURNING` common table expression (CTE) feeding `INSERT ... SELECT`, or check the count inside a transaction.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One atomic statement** — no application lock is held across a read-decide-write cycle, no second round-trip, no coordination service to run. The store still takes a brief row lock for the statement.
- **Closes the read-then-write race on the guarded row**: the check and the write are one operation, so they cannot interleave. Other rows, a value that changes and changes back (ABA) and write skew need other guards.
- **Rides the single-row serialization the store already gives**, so it scales with the store across many rows; one hot row is capped (see the retry-storm failure mode below).
- **The same idea travels across engines** — SQL `WHERE`, DynamoDB `ConditionExpression`, Redis `NX`, Cassandra `IF`, HTTP `If-Match`.

### Cons
<!--meta polarity=con-->

- **A losing write matches zero rows**, which is not an error — forget to check the affected-row count and the failure is silent.
- **Guarding a proxy such** as a bare counter can still let two writers collide on the same specific item; the predicate must protect the real contended thing.
- **An equality predicate is blind** to the ABA problem — a value that leaves and returns looks unchanged. Guard a version that only ever increments.
- **Loss behaviour depends on isolation level**: silent zero-rows at common defaults, but at stricter levels some engines raise a serialization error the app must catch and retry. Behaviour differs by engine, so check yours.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Safety rule is a row predicate** — the rule fits the row you write: a status flag, a claim, a counter floor. Try this first, and escalate to locking or a version loop only if it proves insufficient.
- **You want to decrement**, claim, or flip a single row atomically without holding a lock across the operation.
- **You are acquiring a lease with set-if-absent**, or writing a version-checked update — both are conditional writes underneath.
### Avoid when
<!--meta polarity=avoid-->

- **Deciding what to write needs application logic** between the read and the write — reach for [pessimistic locking](./pessimistic-locking.md) or optimistic concurrency control.
- **The invariant spans several rows** with no single row to guard (write skew) — use serializable isolation that detects it, as PostgreSQL `SERIALIZABLE` does, or `SELECT ... FOR UPDATE` on every row the rule reads. Snapshot and repeatable-read isolation still let it through.
- **The guarded value can round-trip** A→B→A and an equality check would wave the stale write through.
- **There is no contention at all** — a single-writer resource needs no guard, and the extra predicate only obscures intent.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Last seat claimed on the seat row itself** — Two buyers press pay for the last seat at once. Guard the update on the seat's own flag, and charge only when the store reports 1 row changed. The store runs one statement first; the second finds taken = true and changes 0 rows. You charge one buyer 80 instead of two, and the other sees sold out.

  ```typescript
  const res = await db.query(
    "UPDATE seats SET taken = true WHERE id = $1 AND taken = false",
    [seatId],
  );
  if (res.rowCount !== 1) return { status: "sold-out" };
  await payments.charge(buyerId, 80);
  ```

- **Nightly job leased with set-if-absent** — A nightly job must run on one worker only. Each worker writes the lease key only if it is absent, with an expiry, as Redis SET key value NX with EX or PX does. The first writer owns the run, and the others get nil and skip it. The expiry frees a crashed owner's lease. Set it longer than the job runs, or fence late writes with a [token](fencing-token.md).

- **Document save guarded by a version, not a value** — You and a colleague open the same document at version 42. Each save runs WHERE version = 42 and bumps the version. Your save lands first; the colleague's matches 0 rows instead of overwriting your change. A version only ever increments, so a value that changed and changed back cannot slip through. Add read-then-retry and you have [optimistic concurrency control](optimistic-concurrency-control.md).

- **Duplicate payment request stopped by a keyed insert** — A client retry sends the same payment request to a checkout service twice. Insert the [request key](../../messaging/idempotency.md) with INSERT ... ON CONFLICT DO NOTHING before doing the work. The first copy adds 1 row and proceeds. The second adds 0 rows and returns the stored result, or tells the client to retry if the first is still running. Either way you charge once.

### Bad
<!--meta polarity=bad-->

- **Payment runs without checking the row count** — The seat update is a conditional write, but the code calls the payment service without reading the affected-row count. The losing buyer's update changes 0 rows and raises no error. The payment still runs, so that buyer pays 80 for a seat they do not have. Check that the count is 1 before any step that follows.
- **Counter guarded instead of the seat** — A separate read picks seat A15, then the write decrements WHERE available_seats > 0. With several seats free, two buyers both pass the floor and both land on A15. The counter proves a seat exists, not which one. Guard the seat row itself: WHERE seat_number = 'A15' AND status = 'available'.
- **Equality check on a value that came back** — You guard a write with WHERE price = 10, the price you read. Before your write, another writer sets it to 12 and then back to 10. Your predicate matches, so a write built on stale reasoning goes through. An equality check cannot see a value that left and returned. Guard a version column that only ever increments.
- **A rule that spans two rows** — The rule says at least one of two operators stays on duty. Each sign-off guards only its own row: WHERE id = me AND on_duty = true. Both sign off at once, both updates match 1 row, and nobody is on duty. No per-row predicate can hold this rule. Run both at PostgreSQL SERIALIZABLE and retry the one that fails, or lock both rows with SELECT ... FOR UPDATE. Repeatable read lets both through.

## Use cases
<!--meta block=usecases-->

- **Selling the last unit** — You sell seats, tickets or stock where two buyers can reach the last one together. A guarded flip of the item's status lets exactly one buyer win, with no lock held while you decide.
- **Workers claiming rows from a shared table** — Several workers poll the same table for pending rows. Each flips a row from pending to claimed with a guarded update. The worker whose update changes 1 row owns it, so no row is processed twice. Give the claim an expiry, or a crashed worker's row stays claimed.
- **Creating a short code that must be unique** — You generate codes or keys that must never repeat. A conditional insert is the last line of defence: a collision fails in the store instead of overwriting the first owner. The [Bitly design](../../../designs/bitly.md) relies on exactly this.
- **Saving over a resource others can edit** — Clients read a resource, change it and send it back. Send the version or ETag you read with the write, as HTTP conditional requests do with If-Match. A stale write gets 412 Precondition Failed and leaves the resource untouched.
- **Fencing out a replaced owner** — A worker that lost its lease can wake up and write late. Keep the current owner's [fencing token](fencing-token.md) on the row, and add a WHERE clause on it to every write in the same statement. A stale owner's write matches 0 rows, so a split-brain cannot double-write.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — claim a seat, and guard a multi-write on the affected count"
// The store decides, atomically: flip the seat only if it is still free.
async function claimSeat(db: Db, seatId: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE seats SET taken = true
     WHERE id = $1 AND taken = false`,
    [seatId],
  );
  // 0 rows changed means someone else got there first — a no-op, not an error.
  return rowCount === 1;
}

// A counter guard is not enough on its own: a following INSERT must depend on
// whether the UPDATE actually applied, or you create a ticket with no seat.
async function sellTicket(db: Db, concertId: string, userId: string) {
  return db.transaction(async (tx) => {
    const { rowCount } = await tx.query(
      `UPDATE concerts SET available = available - 1
       WHERE id = $1 AND available > 0`,
      [concertId],
    );
    if (rowCount === 0) return { sold: false }; // sold out — write nothing else
    await tx.query(
      `INSERT INTO tickets (concert_id, user_id) VALUES ($1, $2)`,
      [concertId, userId],
    );
    return { sold: true };
  });
}

```

## In the wild
<!--meta block=wild-->

- **DynamoDB ConditionExpression** — Conditional writes since the 2012 launch; a `PutItem`, `UpdateItem` or `DeleteItem` applies only while its `ConditionExpression` holds. {#wild-dynamodb-condition}
- **Redis SET ... NX** — Since 2.6.12; writes the key only if absent, the acquire step of a Redis lock; the Valkey fork keeps it. {#wild-redis-set-nx}
- **Cassandra lightweight transactions** — Since 2.0; `IF NOT EXISTS` or `IF col = value` runs a Paxos round, so the conditional write is linearizable. {#wild-cassandra-lwt}
- **Amazon S3 conditional writes** — 2024; a `PutObject` carrying `If-None-Match` or `If-Match` gets 412 Precondition Failed when the object no longer matches. {#wild-s3-conditional-writes}
- **etcd transactions** — v3 API since 2016; a Txn compares a key's `mod_revision` before writing, which Kubernetes uses to reject a stale `resourceVersion` with 409 Conflict. {#wild-etcd-txn}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **what the predicate is checked against** — The guard can compare a business value (status = 'available'), a monotonic version or revision token, or mere absence (set-if-absent). This is the pattern's primary dial: equality on a mutable business value is blind to a value that leaves and comes back, while a version that only ever increments is not.
- **isolation level of the surrounding transaction** — At read committed and similar levels a losing write is a silent zero-row result. At serializable, some of the same conflicts raise a serialization failure instead (SQLSTATE 40001 in PostgreSQL), and the caller must catch and retry. Choose the level deliberately: it decides which of the two loss shapes your code handles.
- **retry policy on a rejected write** — Whether a losing write is retried at all, how many attempts it gets, and the backoff and jitter between them. A claim another request already won is usually final; a version conflict inside a read-modify-write cycle usually deserves a bounded retry. Immediate unbounded retry is how contention turns into a storm.
- **row-lock and statement timeouts** — A conditional write holds the store's row lock while the statement runs. Other writers to that row queue behind it. `lock_timeout` and `statement_timeout` (PostgreSQL) or `innodb_lock_wait_timeout` (MySQL) bound the wait. The caller then fails fast and frees its connection.
- **serial consistency for replicated conditional writes** — Some stores run a consensus round for a conditional write instead of a single-leader write. There, a consistency setting decides how far the round travels. Cassandra's `SERIAL CONSISTENCY` selects `SERIAL` (across datacentres) or `LOCAL_SERIAL` (the local one). The choice trades cross-datacentre linearizability for latency.

### Signals to watch
<!--meta polarity=signal-->

- **guard rejection rate** — The share of conditional writes that changed zero rows or returned the store's precondition failure (ConditionalCheckFailedException, HTTP 412, an \[applied\] of false). This is the contention level measured directly; a step change means a row got hot or the predicate got wrong.
- **attempts per successful write** — For version-guarded read-modify-write loops, how many tries a success needed. A mean drifting above one, with a long tail, says contention is now being paid in latency rather than avoided.
- **retry exhaustions and oldest in-flight attempt** — Requests that gave up after their retry budget, and the age of the longest-running retry loop. Both are starvation indicators: the slowest writers keep losing to faster ones and never converge.
- **p99 latency of the guarded statement** — Measured including time queued on the row lock. It climbing while CPU sits idle is the fingerprint of serialization on one row, not of a saturated store.
- **conflict concentration by key** — The share of rejections landing on the top few rows. The same overall rejection rate spread across many rows scales fine; concentrated on one row it does not.

### Failure modes under load
<!--meta polarity=failure-->

- **hot-row serialization** — Every writer to one row queues behind it inside the store, so that row's ceiling is one critical section at a time however many app instances you add. It looks like a single endpoint's p99 climbing across an otherwise idle fleet.
- **retry storm at high contention** — Losers re-read and re-attempt at once, which adds load, which makes more of them lose. Without capped backoff and jitter, goodput can fall as offered concurrency rises.
- **silent zero-row loss** — A losing write is a no-op, not an error. An unchecked affected-row count lets the caller report success and any follow-on write land anyway — the ticket with no seat. It surfaces as data drift, never as an error rate, and load only widens the window.
- **counter-floor collision** — A predicate on an aggregate (available > 0) proves a unit exists, not which one. With several free, two writers both pass the guard and can be handed the same specific item; the duplicates only appear once concurrency is high enough for both to be in flight.
- **serialization failures at strict isolation** — Under serializable, conflicts that were silent at looser levels come back as errors instead, and that error rate scales with contention. Unhandled, they reach users as failed requests rather than as a retried write.

### Readiness checklist
<!--meta polarity=check-->

- Inspect the affected-row count (or the store's applied / precondition-failed result) on every guarded write and map zero rows to an explicit outcome — never let it fall through as success.
- Guard the actual contended row rather than a proxy aggregate whenever which item the caller gets matters.
- Where a business value can change and change back, guard a monotonic version or revision instead.
- Decide per call site whether losing is retryable; where it is, cap the attempts, back off with jitter, and return a definite outcome when the budget runs out.
- Know the isolation level you run at and handle both loss shapes it can produce: a silent zero-row result and a serialization failure.
- Load-test the single hottest row at target concurrency — that row, not the fleet, sets the throughput ceiling.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Dealing with Contention](../../../themes/dealing-with-contention.md) — Fold the check into the write so the store guards it atomically {#fluency-dealing-with-contention}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Minimize Coordination](../../../principles/minimize-coordination.md) — Cheap conflict detection instead of locking first
- [Idempotency](../../messaging/idempotency.md) — A keyed conditional insert is how an idempotent handler wins the race against its own duplicate
- [Leader Election](./leader-election.md) — Leader term is the predicate the store checks
- [Fencing Token](./fencing-token.md) — A conditional write is how a resource compares a fencing token without a race.
- [Retry with Backoff](../resilience/retry-backoff.md) — Retry a lost version-guarded write with capped backoff and jitter.
- [Lease](./lease.md) — Set-if-absent with an expiry is how a lease is granted.
- [Event-Carried State Transfer](../../messaging/event-carried-state-transfer.md) — Pairs with local copies for the few reads that need the latest value

**Alternative to**

- [Sweeper](./sweeper.md) — a guarded write that checks expiry at read time removes the need for a background sweep — until an expiry has to notify someone
- [Pessimistic Locking](./pessimistic-locking.md) — Fold check and write into one statement with no application lock held; lock up front once the decision needs app code or the row is hot.

**Generalizes**

- [Optimistic Concurrency Control](./optimistic-concurrency-control.md) — Optimistic concurrency control (OCC) is a conditional write on a version column, wrapped in read-then-retry

**Enables**

- [Distributed Lock](./distributed-lock.md) — SET key NX is a conditional write; a lease lock is one plus a time to live (TTL)

**Often confused with**

- [Lock-Free](../../concurrency/lock-free.md) — The store-level form, where the compare is a predicate the database serialises

**Prevents**

- [Race Condition](../../../hazards/race-condition.md) — Check and write are one atomic store operation — no gap for another writer
- [Stale Cache](../../../hazards/stale-cache.md) — Refuse a cache set whose version is older than the one already stored

**Exposed to**

- [Clock Skew](../../../hazards/clock-skew.md) — Can fall into clock skew when picking the winner by timestamp (last-write-wins) silently drops the newer update

**Demonstrated by**

- [Bitly](../../../designs/bitly.md) — Bitly relies on a conditional insert as the last line of defence for code uniqueness
- [Yelp](../../../designs/yelp.md) — the store, not the application, arbitrates the duplicate — the insert fails deterministically instead of racing
- [Online Chess](../../../designs/online-chess.md) — fencing a replaced owner with a guarded UPDATE is a conditional write used as a correctness fence against split-brain double-writes
- [Online Auction](../../../designs/online-auction.md) — the single-row compare-and-set that guards the contended high bid is a conditional write in its purest form
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — a redemption that sets spent_at only where NULL and unexpired, so two uploads cannot both win, which a read-then-write cannot

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Each cloud database exposes a check-and-write primitive you can use directly.

<!-- relationships:end -->
