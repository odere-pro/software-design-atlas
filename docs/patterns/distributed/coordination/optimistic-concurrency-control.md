---
title: Optimistic Concurrency Control
description: "Detect write conflicts with a version check and retry, instead of locking"
area: distributed-coordination
owner: Oleksandr Derechei
tags: [concurrency, throughput]
status: stable
aliases: [OCC, optimistic locking, optimistic lock, row versioning, version column, check-and-set]
solves: [locking every read kills throughput but real conflicts are rare, two users edit the same record and the last save silently wipes the first's change, I don't want to hold a database lock across a user's think-time, the record changes while my code is halfway through working out the new value, my API accepts a save from a client that was working off an old copy]
asks: [How do I reject a form submission if someone else changed the row after the user opened it?, "What is the approach where nobody blocks anybody, and a save fails if the data moved on since the read?", Two people can edit the same page at once; how do I warn the second one before saving?, "Our UPDATE with WHERE version = 12 affected zero rows; how should the application reload, merge and retry with backoff?"]
---

# Optimistic Concurrency Control

A concurrency strategy that bets conflicts are rare: work without a lock, commit only if the version is unchanged, and reload and retry if another writer won.

## What it is
<!--meta block=description-->

Two people editing the same row can silently overwrite each other, and locking the row while one of them thinks freezes it for everyone. Optimistic concurrency control holds no lock. You read the row with its version, do your work, and write only if the version is unchanged. If you lost the race, you reload and retry. It suits rare collisions.

## Explained
<!--meta block=explain-->

Optimistic concurrency control holds no lock and writes back only if nobody else changed the row since you read it. The save is a [conditional write](conditional-write.md) on the version you read. If someone else wrote first, zero rows change, you know you lost, and you reload and try again. Choose it over [locking the row](pessimistic-locking.md) when two writers rarely hit the same row and the gap between read and write is long, such as an open edit form. Nothing is held while you think, so no reader queues behind a writer.

- **You own the retry loop.** The work must replay on changed data. Redo it from fresh state rather than patching the old result.
- **Retry storms.** On one hot row with many writers, losers redo work and can cost more than a lock. Cap retries and back off.
- **Fooled by ABA.** An equality check misses a value that changes and changes back. Use a version that only ever increases.

**Example.** Alice and Bob both open document 7 at version 12 and each spends 2 minutes editing. A lock would have frozen the document for 2 minutes. Alice saves first with `WHERE version = 12`, the update changes 1 row, and the version becomes 13. Bob saves with version 12, changes 0 rows, and sees a conflict, so his editor reloads version 13 and asks him to merge. Now 10 writers hit one counter row at once and every loser retries immediately with no backoff. One wins per round, so the attempts are 10 + 9 + ... + 1 = 55, where a lock would make 10. That is 5.5 times the work, a worst case.

## How it works
<!--meta block=structure-->

```mermaid caption="How do two writers share one row without either holding a lock? Both read the same version and neither waits; the conditional update lets the first one through and tells the second its copy is stale."
flowchart LR
    A["Writer A"]
    B["Writer B"]
    subgraph CAS["One atomic check-and-set"]
        Row[("Row: data + version")]
    end
    A -->|"1 read data, version 42"| Row
    B -->|"2 read data, version 42"| Row
    A -->|"3 update where version = 42, set 43"| Row
    Row -->|"4 one row changed, A committed"| A
    B -->|"5 update where version = 42"| Row
    Row -->|"6 zero rows changed, B reloads and replays"| B
```

```mermaid caption="How does the loser find out, and how does it recover? A's commit moved the version to 43, so B's write matches zero rows; B reloads version 43, redoes its work and wins on the retry."
sequenceDiagram
    autonumber
    participant A as Client A
    participant B as Client B
    participant DB as Store (row: version=42)
    A->>DB: SELECT (reads version 42)
    B->>DB: SELECT (reads version 42)
    Note over A,B: both hold version 42, no lock
    A->>DB: UPDATE SET version=43 WHERE version=42
    DB-->>A: 1 row changed, A commits
    B->>DB: UPDATE SET version=43 WHERE version=42
    DB--xB: 0 rows changed, version is now 43
    B->>DB: reload (reads version 43)
    B->>DB: UPDATE SET version=44 WHERE version=43
    DB-->>B: 1 row changed, retry wins
```

## Variations
<!--meta block=variations-->

- **Dedicated version column** — A `version` integer bumped by one on every write, regardless of whether any business field changed. The safest form, because the value never returns to an earlier one.
- **Business value as version** — Reuse a column that already changes — a seat count, the current high bid — as the concurrency token, avoiding an extra column. Sound only if that value moves in one direction. Otherwise a value that changes and changes back slips past the equality check (the ABA problem).
- **Full-row / whole-record compare** — With no version column, put every field of the row into the `WHERE` clause. The write applies only if the entire row still matches. The check is heavier, and it catches any change that leaves a field different. It misses a row that changes and returns to the same values. Use it when you cannot add a version.
- **Store-native row version** — Let the engine supply the token: PostgreSQL's `xmin` system column (the row version its multi-version concurrency control leaves). Others are an Elasticsearch document's `_seq_no`/`_primary_term`, an etcd key's mod-revision, or an HTTP `ETag`. The commit conditions on the value the store handed you at read time.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **No lock is held across think-time**, so readers never block on a writer and connections are not pinned waiting.
- **The version check is cheap on the common path** — when conflicts are rare the whole cost is one extra column in a `WHERE` clause.
- **No lock manager to run and no deadlocks**: there is no lock to acquire in the wrong order.
- **Works where a shared lock cannot reach** — across stateless app servers, or over HTTP with an `ETag`, where there is no connection to hold a lock on.

### Cons
<!--meta polarity=con-->

- **Thrashes under high contention**: many writers on one hot row means most of them lose, retry, and lose again — a [retry storm](../../../hazards/retry-storm.md) that does more work than a lock would.
- **The loser's work is discarded and redone**; without bounded retries and backoff, contention can starve slow writers and waste capacity.
- **An equality version check** is blind to the ABA problem unless the token strictly increments on every write.
- **The caller owns the reload-and-retry loop**; skip it and a conflict becomes a silent lost update instead of a caught one.
- **Retries assume the work can simply replay** — awkward when the read-modify-write had visible side effects between the read and the failed commit.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Conflicts are the exception and reads dominate writes** — such as admin edits or work spread across distinct records.
- **A read-modify-write cycle needs application** logic between the read and the write, so a single conditional write is not enough.
- **You must not hold** a database lock across a user's think-time or an external call.
- **The coordination must span stateless** servers or a stateless protocol where no shared lock exists — a version attribute or an `ETag` travels with the data.

### Avoid when
<!--meta polarity=avoid-->

- **Contention on a single row is high** — retries pile up and [pessimistic locking](./pessimistic-locking.md), which serializes cleanly, is cheaper overall.
- **The redone work is expensive** or has side effects that cannot simply be replayed on retry.
- **The invariant spans multiple rows** with no single row to version (write skew) — that needs a stricter isolation level, not a per-row check.
- **There is no monotonic token** available and the value you would compare on can round-trip — the equality check would miss the change.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Edit form that carries its version** — An admin opens a customer record at version 12 and edits for several minutes. The form keeps the version in a hidden field, and the save runs UPDATE ... SET version = 13 WHERE id = ? AND version = 12. Zero rows changed means someone saved first, so you show the conflict and reload. No lock sits on the row while the admin thinks, so no reader queues behind the edit.

- **Bounded retry that redoes the work** — A background writer reads the row, recomputes from that fresh copy and writes with the version check. On a lost race it backs off and starts over from a new read, never patching the stale result. Cap the attempts, so a burst of contention ends in a clear conflict error instead of an endless loop. [Jitter the backoff](../resilience/retry-backoff.md) so losers do not retry in lockstep.

  ```typescript
  async function save(id: number, edit: (d: Doc) => Doc) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = await db.get(id);            // fresh read, e.g. version 12
      const next = edit(doc);                  // redo the work on this copy
      const changed = await db.exec(
        "UPDATE docs SET body = ?, version = version + 1 WHERE id = ? AND version = ?",
        [next.body, id, doc.version]);
      if (changed === 1) return { ...next, version: doc.version + 1 }; // won: store is one ahead
      await sleep(Math.random() * 50 * 2 ** attempt); // lost: jittered backoff, then reload
    }
    throw new ConflictError(id);               // contention ends in a clear error
  }
  ```

- **ETag across stateless servers** — Your API runs on stateless servers, with no connection to hold a lock on. Serve each resource with an ETag and require If-Match on PUT and PATCH. A client holding a stale ETag gets 412 Precondition Failed and refetches. The token travels with the data, so any server can run the check.

- **A version that only rises** — A review count makes a poor token, because it can drop from 100 to 99 and climb back to 100. Add a version integer that rises by one on every write instead. The equality check then catches the round-trip that the review count would hide.

### Bad
<!--meta polarity=bad-->

- **Hot counter row with instant retries** — Ten writers update one counter row at once, and every loser retries immediately. One wins per round, so in the worst case the row sees 10 + 9 + ... + 1 = 55 attempts where a lock would make 10, 5.5 times the work. Backoff spreads the retries out, but each loser still redoes its work. On a row this hot, use [pessimistic locking](pessimistic-locking.md), because it serializes the writers cleanly.
- **Ignoring the zero-row result** — A save issues the versioned UPDATE but never checks how many rows changed. When another writer got there first, zero rows change and the code still reports success. The user's edit vanishes, and the conflict you built the check to catch becomes a silent lost update. Check the affected-row count on every write and send zero to reload or conflict.
- **Side effects before the commit** — A checkout reads the order, charges the card, then writes with the version check. If the write loses, the retry replays the whole cycle and charges the card again. Optimistic retries assume the work can simply replay. Move the side effect after the winning commit, or lock up front when the work cannot repeat.
- **Per-row check on a rule across rows** — A rule says a team keeps at least one person on call. Two people each read the roster and take themselves off, each in their own row. Each write passes its own version check, because neither touched the other's row, and the rule breaks anyway. This write skew needs a stricter isolation level, not a per-row version.

## Use cases
<!--meta block=usecases-->

- **Auction bids** — True collisions on one lot are rare, so a bid writes with a conditional check instead of a lock. The rare loser reloads the new high bid and decides again. See [online auction](../../../designs/online-auction.md).
- **The last guard against double-booking** — Earlier layers hold seats, but the final write checks a version. One concurrent booking commits and the rest fail, so two buyers never hold one ticket. See [Ticketmaster](../../../designs/ticketmaster.md).
- **A long verification flow** — A multi-step identity check moves through states over a long time. Guard each state change with a version check, so the loser of a race writes nothing and needs no rollback. See [persona identification](../../../designs/persona-identification.md).
- **Reviews that update a shared rating** — Concurrent reviews for one business each recompute its rating. A version check on the business row makes the second writer reload and recompute, so no review's effect on the rating is lost.
- **Saving a long unit of work** — A [unit of work](../../enterprise/unit-of-work.md) collects changes over a request and writes them at the end. Check each row's version at that flush, because entities loaded early are the ones most likely to be stale.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — read a version, work, commit-if-unchanged, retry on conflict"
// Read the row + its version, mutate off-line, then write conditioned on the
// version. Zero rows changed means someone committed first: reload and retry.
async function updateWithOcc(
  db: Db,
  id: string,
  mutate: (row: Row) => Row,
  maxAttempts = 5,
): Promise<Row> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const row = await db.one(`SELECT * FROM docs WHERE id = $1`, [id]);
    const next = mutate(row); // think-time — no lock is held here

    const { rowCount } = await db.query(
      `UPDATE docs SET body = $1, version = version + 1
       WHERE id = $2 AND version = $3`,
      [next.body, id, row.version],
    );
    // Won: hand back the version the store now holds, so a later save checks against it.
    if (rowCount === 1) return { ...next, version: row.version + 1 };

    // Lost the race. Wait a random time up to the exponential delay (jitter), so losers do not return in lockstep, then reload and retry.
    if (attempt < maxAttempts - 1) await sleep(Math.random() * 2 ** attempt * 10);
  }
  throw new Error(`OCC gave up after ${maxAttempts} conflicting attempts`);
}

```

## In the wild
<!--meta block=wild-->

- **Elasticsearch** — `if_seq_no` and `if_primary_term` since 6.7 (2019); a write against a changed document fails with 409 Conflict. {#wild-elasticsearch-occ}
- **Amazon DynamoDB** — AWS-documented version-number recipe; an `UpdateItem` condition on the version fails a stale write with `ConditionalCheckFailedException`. {#wild-dynamodb-version}
- **Hibernate (Jakarta Persistence)** — `@Version` since JPA 1.0 (2006); a stale flush matches zero rows and throws `OptimisticLockException`. {#wild-hibernate-version}
- **Kubernetes** — every object carries `resourceVersion`; a `PUT` with a stale one gets 409 Conflict, and the client rereads and retries. {#wild-kubernetes-resourceversion}
- **HTTP ETag + If-Match** — RFC 9110 (2022); a `PUT` or `PATCH` whose `If-Match` ETag is stale gets 412 Precondition Failed. {#wild-http-etag-ifmatch}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Retry budget** — The cap on attempts, or a wall-clock deadline, after which a conflict is surfaced as an error instead of retried. Too low turns ordinary contention into user-visible failures; too high lets one hot key soak up capacity redoing work it will lose again.
- **Backoff and jitter between attempts** — The delay curve a loser waits before reloading and re-writing — fixed interval, capped exponential, or randomized. Randomization is the part that matters: without it every loser wakes at the same instant and collides again in lockstep.
- **The precondition — what the write is checked against** — One of the four forms in Variations. Only a token that strictly increases on every write is safe against a value that leaves and returns. `xmin` is a transaction id, not a counter. An ETag is often a content hash. Treat both as equality tokens, and mind `xmin` wraparound.
- **Versioning granularity** — Whether one token covers a whole record or a narrower part of it. A coarse token rejects edits that never actually overlapped, inflating the conflict rate; a fine one cuts conflicts but stops protecting any invariant that spans the fields it no longer covers.
- **Where the retry loop lives** — Retry server-side and hide the conflict from the caller, or return a conflict status (409, or 412 on a failed If-Match) and let the client reload and resubmit. Client-side is the only honest choice when the merge needs a human decision rather than a blind replay.

### Signals to watch
<!--meta polarity=signal-->

- **Conflict rate** — Share of conditional writes that fail the precondition — zero rows affected, an HTTP 412 or 409, a ConditionalCheckFailedException. The headline number: the optimistic bet is only paying while this stays low.
- **Attempts per successful write** — The distribution, not the mean. A mean near one with a fat tail is the normal shape and says a few keys are contended while the rest are quiet; a rising body means contention has spread.
- **Give-up rate** — Writes that exhausted the retry budget and returned an error. Each one is work done twice or more and then thrown away, with a caller told to try again.
- **Read-to-commit window** — Elapsed time between reading the version and issuing the conditional write. Conflict probability scales with this window, so a slowdown anywhere inside it — an external call, a slow render, a user's think-time — raises the conflict rate with no increase in traffic.
- **Conflicts per key** — Whether failed preconditions are spread across the keyspace or concentrated on a handful of rows. Concentration is the signature of a hot row that needs a different strategy, and the aggregate rate hides it.

### Failure modes under load
<!--meta polarity=failure-->

- **Retry storm on a hot key** — Concurrency on one row outruns the rate at which winners commit, so most writers lose and re-read, and those retries are themselves load. Conflict rate on that key climbs toward (n-1)/n for n concurrent writers, latency and CPU rise, and useful throughput on the key falls while the rest of the keyspace looks healthy.
- **Lockstep retries** — Losers that back off by the same fixed amount return at the same instant and collide again. Throughput oscillates in waves instead of degrading smoothly, and adding capacity does not help because the collisions are synchronized, not saturated.
- **Starvation of the slow writer** — The longer a caller holds a version before committing, the likelier it is to lose. Under load the writers with long think-time or heavy work never win while quick writers sail through — a fairness failure that an aggregate success rate hides completely.
- **Side effects replayed on retry** — A message sent, an external call made or an event published between the read and the failed commit happens again on every attempt. A rising conflict rate turns what was a rare duplicate into a routine one.
- **ABA slip on a non-monotonic token** — When the token is a business value that can return to a previous value, a higher write rate makes the round trip likelier. The equality check reads unchanged while a write did land, so the update is lost silently — no error, no retry, nothing in the conflict rate.

### Readiness checklist
<!--meta polarity=check-->

- Bound the retry loop with a maximum attempt count or a deadline, and define exactly what the caller sees when it is exhausted.
- Randomize the backoff between attempts so losers do not all return at the same moment and collide again.
- Check the outcome of every conditional write — the affected-row count, or the precondition-failed status — and never let a zero-row update pass as success.
- Use a token that strictly increases on every write, so a value that changes and changes back cannot pass the equality check. Comparing the whole prior record does not give this protection.
- Keep side effects out of the retried section, or make them idempotent, so a replayed attempt cannot duplicate them.
- Load-test the hottest key at your expected concurrency. Decide in advance what it falls back to, a lock or a queue, if the conflict rate does not hold.
- Alert on give-up rate and on conflicts concentrating in a few keys; both say the optimistic bet has stopped paying there.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Dealing with Contention](../../../themes/dealing-with-contention.md) — Bet no one else wrote, verify the bet at write time, retry the rare loser {#fluency-dealing-with-contention}
- [Data Platform](../../../themes/data-platform.md) — Detect the conflict the store would have discarded {#fluency-data-platform}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Unit of Work](../../enterprise/unit-of-work.md) — The flush is the natural place to check versions before writing
- [Minimize Coordination](../../../principles/minimize-coordination.md) — Checking at commit replaces a lock held for the whole transaction
- [Identity Map](../../enterprise/identity-map.md) — The map makes stale reads likely inside a long unit, so version checks guard the save.
- [Idempotency](../../messaging/idempotency.md) — Makes side effects safe to replay on retry
- [Outbox](./outbox.md) — Publish side effects after the winning commit
- [Fencing Token](./fencing-token.md) — A version check guards writers by what they read, and a fencing token guards them by the lock they held.
- [Retry with Backoff](../resilience/retry-backoff.md) — A loser's wait between reload and rewrite is capped, jittered backoff, so a hot row does not collapse into lockstep retries.
- [Event Sourcing](../../architecture/event-sourcing.md) — Event streams use it as the append check
- [Sweeper](./sweeper.md) — A sweeper's reclaim uses this check on the row it read, sparing workers that renewed

**Alternative to**

- [Pessimistic Locking](./pessimistic-locking.md) — Detect-and-retry when collisions are rare; lock up front when they're frequent
- [Distributed Lock](./distributed-lock.md) — Checks a version at write time instead of holding anything, so a stalled client cannot block the others
- [Vector Clock](./vector-clock.md) — A single version number needs one place to check it, where a vector clock works across replicas with no leader.

**Specializes**

- [Conditional Write](./conditional-write.md) — Optimistic concurrency is the read-version / conditional-write / retry loop built on this primitive

**Often confused with**

- [Lock-Free](../../concurrency/lock-free.md) — The transactional form of the same optimism, across a whole read-modify-write cycle

**Prevents**

- [Race Condition](../../../hazards/race-condition.md) — A stale version fails the write, so a lost update is caught and retried
- [Clock Skew](../../../hazards/clock-skew.md) — Guards against the skew that breaks last-write-wins timestamps.
- [Deadlock](../../../hazards/deadlock.md) — Holds no locks until the final write, so long lock-wait cycles cannot form

**Exposed to**

- [Retry Storm](../../../hazards/retry-storm.md) — Many losers retrying one hot row pile on load

**Demonstrated by**

- [Yelp](../../../designs/yelp.md) — concurrent reviews for one business would clobber each other's rating without a check-and-retry on the version
- [Gopuff](../../../designs/gopuff.md) — commit-time serialization-failure detection by the database is optimistic concurrency control with no explicit locking
- [Google Docs](../../../designs/google-docs.md) — edits proceed optimistically without waiting for a lock or confirmation and are merged after the fact instead of blocking
- [Online Chess](../../../designs/online-chess.md) — one atomic script claims two players only if both still wait, and a matcher that loses tries the next candidate instead of retrying the same one
- [Online Auction](../../../designs/online-auction.md) — auction bidding fits optimistic concurrency control (OCC) once one judge per auction makes true collisions rare, so a conditional write beats holding a lock
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — the guard doubles as the ordering key, so a lost update and a stale delivery are stopped by one constraint

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Version tags and condition checks in managed stores implement the compare step for you.

<!-- relationships:end -->
