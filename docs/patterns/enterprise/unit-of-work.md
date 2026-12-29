---
title: Unit of Work
description: "Tracks changes, commits them as one transaction"
area: enterprise
owner: Oleksandr Derechei
tags: [transactions, batching, data-access]
status: stable
aliases: [UoW, change tracker, unit of work pattern]
solves: [a crash halfway through left my database half-updated, saving one order fires off forty separate little UPDATE statements, my inserts blow up because the child row gets written before the parent, I need these five changes to either all land or none of them, every setter in my business logic is followed by another save() call]
asks: [How do I collect every modified entity during a request and flush them to the database together at the end?, "What do you call the ORM session object that remembers new, dirty and deleted entities until you commit?", How can my program remember all the edits I made and save them in one go?, "Our repositories each persist separately; how should one business operation batch its inserts, updates and deletes in foreign-key order?"]
---

# Unit of Work

Keeps a running list of every object you create, change, or delete during a business transaction, then flushes them to the store in a single ordered, all-or-nothing commit.

## What it is
<!--meta block=description-->

When each object saves itself the moment it changes, you get many small round trips, no control over write order, and a half-updated store if a failure strikes midway. A unit of work records the objects changed during one business transaction, new, changed or removed, and writes them together in one database transaction at commit.

## Explained
<!--meta block=explain-->

Nothing reaches the database until you say commit. At commit the unit of work opens one database transaction and orders the writes: inserts run parent before child, and deletes run child before parent. It sends them in batches when batching is enabled, then commits or rolls back the whole set. Flush means sending the tracked changes to the database. A unit of work usually runs beside an [identity map](identity-map.md), which keeps one object per row, and flush is where version checks for optimistic locking run. Choose it over letting each object save itself when one action touches several objects that must succeed or fail together. For an action that changes a single row, a direct save is simpler.

- **Holds state.** Give each request its own and dispose of it.
- **Late writes.** Code expecting an immediate save is surprised, so flush before any query that must see the changes.
- **Change tracking errors.** Snapshot comparison can miss or over-report changes, so test the commit against a real database.
- **Failed commit.** Objects keep their unsaved changes after a rollback, so discard the unit of work and reload instead of retrying on it.

**Example.** A transfer changes 2 accounts, adds 1 audit row and 2 ledger lines: 5 writes. Saved one by one, that is 5 round trips, and a crash after the third write leaves money gone from one account with nothing recorded. With a unit of work all 5 go in one transaction, and a crash leaves the database as it was. At an assumed 2 ms a round trip, one by one is 10 ms and one batch is a few ms. The cost shows when code queries the ledger before commit and finds nothing, since the lines are not written yet. Flush before that query.

## How it works
<!--meta block=structure-->

```mermaid caption="When does anything actually reach the database? Not while the use case is mutating objects — steps 1 and 2 only record what changed. Step 3, the commit call, triggers steps 4 and 5, which send the whole set inside one transaction that commits or rolls back together."
flowchart LR
    Svc["Place-order use case"]
    UoW["Unit of Work"]
    Sets["new · dirty · removed"]
    subgraph Tx["One database transaction"]
        Mapper["Data mapper"]
        DB[("orders + order_lines")]
    end
    Svc -->|"1 mutate domain objects"| UoW
    UoW -->|"2 record each change"| Sets
    Svc -->|"3 commit"| UoW
    UoW -->|"4 ordered inserts, updates, deletes"| Mapper
    Mapper -->|"5 flush, batched when enabled"| DB
```

## Variations
<!--meta block=variations-->

- **Caller registration** — The caller explicitly tells the unit of work when something changed — `registerDirty(order)`. Simple and explicit, but easy to forget a call and lose a write.
- **Object registration** — Each object notifies its own unit of work from inside its setters, so callers cannot forget. Couples the domain object to the unit of work.
- **Snapshot / dirty checking** — The unit of work keeps a snapshot taken at load time and, on commit, compares each object to it to find what changed. Hibernate and Entity Framework (EF) Core work this way. The caller sees nothing, and the tracking is hard to implement. Use it when an object-relational mapper (ORM) is in play, since a missed registration cannot lose a write.
- **Session-per-request scope** — One unit of work is opened per web request or message and disposed at its end. The alternative is one scoped to a single use case.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One transactional boundary** — the whole business transaction commits or rolls back atomically.
- **Fewer round trips** — writes are collected and sent together at commit, and can be batched.
- **Controls write order** so inserts and deletes respect foreign-key constraints.
- **Decouples domain logic from persistence timing** — business code just mutates objects.
- **A single place to apply optimistic-locking** and concurrency checks.

### Cons
<!--meta polarity=con-->

- **Adds a stateful coordinator** you must scope correctly and dispose reliably.
- **A long-lived unit of work** accumulates memory and can serve stale objects.
- **Dirty tracking via snapshots or proxies is fiddly** — it can miss or over-report changes.
- **Hides when writes actually happen**, which surprises anyone expecting an immediate save.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A single business transaction touches several** objects or tables and must commit as one.
- **You want to collapse chatty per-object saves** into one batched commit.
- **You already lean on a [Repository](./repository.md) or object-relational mapper (ORM)** and need one place that decides where a transaction starts and ends.

### Avoid when
<!--meta polarity=avoid-->

- **The operation changes a single row** — save it through the repository directly.
- **Writes must be visible immediately and independently**, each durable before the next step, as with append-only event logging or an attempt log that must survive a rollback. Write each event on its own; there is no change set to commit.
- **Each message needs only one plain write**, so there is no change set to collect. When a message changes several objects that must commit as one, a stateless consumer can open and dispose a unit of work per message.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Commit a transfer as one transaction.** — You register its 5 writes, 2 accounts, 1 audit row and 2 ledger lines, with one unit of work and commit once. A crash midway leaves the database as it was, so no account loses money without a record.
- **Open one unit of work per request in the service layer.** — A [service layer](service-layer.md) method opens the unit of work, calls the domain code and commits at the end. The domain code only changes objects, so it never decides when a write happens. You dispose of the unit of work when the request ends, so no tracked state leaks into the next request.
- **Run version checks at flush.** — Each row the action changes carries a version column. At commit the unit of work checks every version inside the same transaction as the writes, as [optimistic concurrency control](../distributed/coordination/optimistic-concurrency-control.md) prescribes. A concurrent edit fails the whole commit, so half an action never lands over someone else’s change.
- **Flush before a query that must see the changes.** — Code adds ledger lines, then queries the ledger for a balance. Flush first, so the query finds the lines in the open transaction; without it the query finds nothing.

### Bad
<!--meta polarity=bad-->

- **One unit of work kept for a whole user session.** — It tracks every object the session loads, so memory grows with each request. It also hands back objects loaded long ago, so later requests read stale data. Scope it to one request and dispose of it at the end.
- **Retrying a failed commit on the same unit of work.** — The commit fails and the transaction rolls back. The objects still hold the changes the database just rejected, so a retry writes from that state, not from what the database now holds. Discard the unit of work, reload the objects and run the action again.
- **Holding an attempt log until commit.** — The log must make each step durable before the next one runs, failures included. A unit of work holds the entries back until commit, so a later failure rolls back the record of what was tried. Write each entry on its own. An audit row for a completed transfer still commits with the transfer.
- **Registering changes by hand across a large codebase.** — You call registerDirty for each changed object yourself. One code path forgets the call, and that change never reaches the database, with no error. Where an ORM is in play, use snapshot dirty checking so no call can be forgotten, and test the commit against a real database, since snapshots can still miss a change.

## Use cases
<!--meta block=usecases-->

- **A business action that spans several tables.** — A transfer with its ledger lines, or a parent row with its children, must commit or fail as one. One unit of work turns the action into one transaction.
- **Per-object saves flooding the database with round trips.** — Each object saving itself costs one round trip per change, the [chatty I/O](../../hazards/chatty-io.md) hazard. Collecting the changes and committing them together, with batching enabled, cuts the trips to a few.
- **Inserts and deletes that must respect foreign keys.** — The unit of work orders inserts parent before child and deletes child before parent. You stop hand-ordering statements to satisfy constraints.
- **A repository layer with no owner for the transaction.** — You already read through a [repository](repository.md) or an ORM. The unit of work gives you one place that decides where a transaction starts and ends.
- **Concurrent edits to the same records.** — Give each row a version column, and the version checks run at flush, inside the same transaction as the writes. A conflicting edit fails the whole action instead of overwriting part of it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal unit of work"
type Entity = { id: string; version: number };

class UnitOfWork {
  private newObjects = new Set<Entity>();
  private dirty = new Set<Entity>();
  private removed = new Set<Entity>();

  registerNew(e: Entity) { this.newObjects.add(e); }
  registerDirty(e: Entity) { if (!this.newObjects.has(e) && !this.removed.has(e)) this.dirty.add(e); }
  registerRemoved(e: Entity) {
    if (this.newObjects.delete(e)) return; // never inserted, so nothing to delete
    this.dirty.delete(e);
    this.removed.add(e);
  }

  // Orders by operation only; real units also sort by foreign-key dependency and batch statements.
  // Add flush(db) to run pending writes before a query. On failure, discard this unit and retry in a new one.
  async commit(db: Db) {
    await db.transaction(async (tx) => {
      for (const e of this.newObjects) await tx.insert(e);
      for (const e of this.dirty)      await tx.update(e);
      for (const e of this.removed)    await tx.delete(e);
    });
    this.clear(); // one atomic transaction, then reset
  }

  private clear() {
    this.newObjects.clear();
    this.dirty.clear();
    this.removed.clear();
  }
}
```

## In the wild
<!--meta block=wild-->

- **Hibernate ORM Session** — since 2001; dirty-checks loaded entities at flush and orders statements by action type, inserts before updates before deletes. {#wild-hibernate-session}
- **EF Core DbContext** — since 2016; its change tracker marks entities Added, Modified or Deleted, and SaveChanges writes them in one transaction. {#wild-ef-core-dbcontext}
- **SQLAlchemy Session** — since 2006; holds pending object changes and, at flush, emits the insert, update and delete statements in dependency order. {#wild-sqlalchemy-session}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Flush timing / mode** — Whether pending changes flush automatically (before queries, at commit) or only on an explicit call, as Hibernate's FlushMode sets. Auto-flush saves you remembering to flush, but hides when writes happen.
- **Write batch size** — How many insert, update and delete statements are sent per round trip on commit (for example hibernate.jdbc.batch_size, or MaxBatchSize in EF Core); larger batches cut round trips. In Hibernate, hibernate.order_inserts groups inserts by entity and hibernate.order_updates sorts updates by primary key, so more statements batch. Raise the size until round trips stop falling, and stop where commit duration or memory rises.
- **Unit-of-work scope** — The lifespan of one unit of work — per request, per message, or per use case; wider scope tracks more objects and holds them longer.
- **Commit isolation level** — The isolation the single commit transaction runs at, trading anomaly protection against contention.

### Signals to watch
<!--meta polarity=signal-->

- **Tracked entity count** — Number of objects the unit of work is tracking; dirty-checking cost and memory grow with it.
- **Statements per commit** — How many statements one flush emits. Thousands of un-batched statements are a round-trip storm. There is no universal threshold: baseline statements per commit in a normal request and alert on a multiple. Read it from ORM statistics or the SQL log.
- **Commit transaction duration** — How long the single commit transaction runs; long commits hold locks and connections.
- **Optimistic-lock conflict rate** — How often a version check fails at flush, forcing the use case to retry.

### Failure modes under load
<!--meta polarity=failure-->

- **Long-lived unit of work bloats** — A unit of work kept open too long tracks ever more entities, so memory grows.
- **Dirty-check cost scales with tracked set** — Snapshot diffing is linear in tracked objects; loading tens of thousands into one context makes each flush slow, so measure flush time as the tracked count grows.
- **Optimistic-lock conflict under concurrency** — Two units of work mutate the same row; the second fails its version check at commit and must be retried.
- **Lost write from a missed registration** — In the caller-registration variant, forgetting a registerDirty leaves a mutation out of the commit, and it silently never persists. Detect it with a reload-and-compare test after commit; snapshot checking removes the risk.

### Readiness checklist
<!--meta polarity=check-->

- Scope the unit of work to one request or use case and dispose it reliably at the end.
- Keep the tracked set bounded — do not load tens of thousands of entities into one unit of work for a bulk job.
- Enable statement batching for bulk writes.
- Handle optimistic-lock conflicts by discarding the unit, reloading in a new one and retrying a small bounded number of times, then surface the conflict.
- Pair it with an identity map so one row maps to exactly one tracked object.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Enterprise Application Patterns](../../themes/enterprise-application-patterns.md) — Record changes during a business transaction and write them out together. {#fluency-enterprise-application-patterns}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Repository](./repository.md) — The repo reads; the unit of work commits the changes
- [Optimistic Concurrency Control](../distributed/coordination/optimistic-concurrency-control.md) — Version checks ride along with the flush, in the same transaction
- [Data Mapper](./data-mapper.md) — It flushes tracked changes through the mappers that own the SQL
- [Identity Map](./identity-map.md) — The identity map is what lets the unit write each changed row once.
- [Service Layer](./service-layer.md) — A service layer decides where one unit of work starts and ends
- [Outbox](../distributed/coordination/outbox.md) — Write the outbox row in the transaction the unit of work commits

**Alternative to**

- [Active Record](./active-record.md) — Changes collected and written together vs. each row saving itself the moment it changes

**Prevents**

- [Chatty I/O](../../hazards/chatty-io.md) — Collects the writes of one business action, so they can go out in batches instead of one round trip per object

<!-- relationships:end -->
