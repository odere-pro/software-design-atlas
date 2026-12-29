---
title: Dual-Write Inconsistency
description: "Two systems updated by two calls, and one of them does not land"
area: hazards
owner: Oleksandr Derechei
tags: [consistency, durability, error-handling]
status: stable
aliases: [dual write, dual-write problem, dual writes, lost message after commit]
solves: [a record exists in the database but never showed up in the search index, "we save to the database and publish an event, and sometimes only one of them lands", the cache and the store disagree and nobody can say when they diverged, a downstream count no longer matches the source though both calls returned success, "each order is written to two databases by two calls, and over time the two drift apart"]
asks: [How do I keep a message broker in step with my SQL commit when the process can crash in between?, What is the name for the bug where saving in two places separately leaves them with different data?, "I save the same thing in two places, and sometimes one place misses it; what is going wrong?", "We commit the order row, then produce to the broker with no shared transaction; what if the pod dies midway?"]
---

# Dual-Write Inconsistency

One change written to two systems by two separate calls, with no transaction spanning them.

## What it is
<!--meta block=description-->

A **dual write** applies one change to two systems through two independent calls. The pair can be a database and a message broker, a cache or a search index. Nothing joins the calls, so a failure, crash or race between them leaves the two holding different versions. You see drift, not failure: a record missing from the search index, a cached price that stays wrong. Both calls usually succeed and nothing alerts.

## Explained
<!--meta block=explain-->

A dual write is one change sent to two systems by two separate calls. One example is saving a row and then publishing a message to a broker. If the row commits and the process dies before the publish, nobody hears of it. If the publish succeeds and the row rolls back, others act on something that never happened. Both calls usually succeed, so the damage shows up as drift and not as an error. A retry around the second call recovers a publish that returned an error, but the same message can now arrive twice. Make it one write: commit the message in an [outbox](../patterns/distributed/coordination/outbox.md) table with the row, or read the store's [change log](../patterns/distributed/coordination/change-data-capture.md). For a system you do not own, store your intent first and run a reconciliation job that compares both sides.

- **Duplicate deliveries.** The relay, the job that publishes outbox rows, can send one twice, so give each message an ID and have receivers skip repeats.
- **More moving parts.** You run one extra table and a relay.

**Example.** An orders service saves an order, then publishes an event for shipping. It handles 100,000 orders a day, and one in 10,000 fails between the two steps. That is 10 orders a day paid for and never shipped, 300 in a month, with no error in any dashboard. With an outbox, the order row and the event row commit in one transaction, so a crash loses neither. A relay publishes the event, possibly twice, and shipping skips a message ID it has seen.

## How it happens
<!--meta block=causes-->

Saving the order and telling the warehouse are two separate calls to two separate systems, and no undo reaches across both. The code works when run by hand and misbehaves only when something interrupts or races it.

No transaction spans the two calls, so the second is committed independently of the first. Any ordinary failure can fall in the gap. Broker unavailability and process death can leave a durable change nobody was told about. A timeout leaves the outcome unknown: the broker may or may not hold the message, so a retry risks a duplicate. Concurrency adds a second route to this damage. Two writers can serialize one way in the database and the other way at the destination.

It is the cheapest correct-looking design, so experienced teams still ship it. Two sequential calls are the shortest path to a working feature. They pass review and integration tests, and fail only under partial failures and races that tests do not generate.

```mermaid caption="Where does the change get lost? The second write can fail on its own, and nothing then rolls back the first."
flowchart TB
    A["One request changes one thing"] -->|"insert or update"| B["Write 1: commit the row"]
    B -->|"then a separate call"| C["Write 2: publish the event"]
    C -->|"both succeed"| OK["The two systems agree"]
    C -->|"crash before the send"| L["Row committed, event never sent"]
    C -->|"timeout"| U["Outcome unknown: a retry may send it twice"]
    L -->|"no record says it was owed"| D["Downstream never learns — drift, and no error anywhere"]
```

- A crash in the gap: the process dies after the commit and before the publish. No record survives to say the message was ever owed.
- A timeout that is not a failure: the publish times out and gets retried, but the broker had already accepted the original. One side sees the change once and the other twice.
- Concurrent writers: two updates to the same entity commit in one order and arrive at the second system in the other. The destination settles on the value the source has already replaced.
- Publish before commit: the message goes out inside the transaction, then the commit fails, so consumers act on an event for state that never existed.
- A cache refill race: a reader loads the old row before the commit but caches it after the invalidation. Even a successful invalidation then leaves a stale entry.
- Order lost in transit: updates for one entity are spread across partitions or delivered by parallel workers. Per-entity order can then be lost even when every message arrives.

## What it costs
<!--meta block=cost-->

- **The divergence is permanent until something else overwrites it.** A missed index update, or a stale cache entry with no expiry, does not heal on its own. At one lost message in a million, the number of wrong records keeps growing.
- **Downstream acts on a false event, or fails to act at all.** A published-but-rolled-back event ships an order that does not exist; a committed-but-unpublished one leaves a paid order that never ships.
- **Nothing alerts.** Calls succeed almost always, so error rates and latency stay normal. The drift shows only in a compare of the two sides or a customer complaint.
- **Every incident needs a record-by-record investigation.** Establishing what happened means comparing the two systems and working out which half succeeded. That is work per affected row, not per bug.
- **The obvious remedy adds a second fault.** Without idempotency on the consumer, retrying the second call adds duplicate updates. An update lost to a crash stays lost.
- **It compounds with every pair you add.** A database with a broker, a cache and an index is three dual writes. Each has its own drift and its own reconciliation job to build and run forever.

The cost is lost trust, not downtime, so a fix is hard to fund. Nobody can say how much of the data is wrong, so the reconciliation job becomes a permanent cost. The answer to "can we rely on this feed?" becomes "mostly". Analytics built on the downstream copy inherit the drift silently, and a customer complaint or a quarterly reconciliation is often how it is found. The repair costs more than the outbox would have, because it includes backfilling everything missing since the first day.

## Getting out
<!--meta block=mitigation-->

Make it one write. Whatever changes the state and whatever announces the change must commit together. Write the message into an [outbox](../patterns/distributed/coordination/outbox.md) table in the same transaction as the row it describes, and let a relay deliver it afterwards. Delivery becomes a retryable background job instead of a step that can be lost. If you cannot add a table, use [change data capture](../patterns/distributed/coordination/change-data-capture.md) to read the store's change log. The event then comes from a committed fact, not from a second write. If the reader falls so far behind that the log is deleted, reload the second system from a full snapshot. Where you control both systems and both support it, two-phase commit is another option, but rarely the right one. It buys atomicity by making your availability the product of both participants'. A coordinator failure holds locks until the coordinator recovers.

Then design for at-least-once, because a relay that crashes after a publish sends that message again. Give each message a stable identifier. Have consumers save it in the same transaction as their own change, or make applying an update twice the same as applying it once. That is [idempotency](../patterns/messaging/idempotency.md). Keep the saved identifiers for longer than the latest repeat can arrive. For a cache, invalidate rather than [write through](../patterns/caching/write-through.md), and set a short time-to-live (TTL) as the backstop. Two write-throughs can arrive in the wrong order and leave a [stale entry](./stale-cache.md). Two invalidations cannot, but a slow refill still can, until the TTL expires it. A search index does not refill on a miss, so feed its indexer from the outbox or the change log. Let the reconciliation compare catch what is still missed. Key messages by entity so that updates to one record stay in order; global ordering is almost never the guarantee you need. Have the relay publish each entity's outbox rows in commit order. Some messages carry the whole row. If that row can change more than once, add a row version, so a consumer drops any update older than the version it holds.

Where you do not control the second system (a payment provider, a partner API), you cannot make the two writes one. Make the pair recoverable instead. Persist the intent before you call, and retry with an idempotency key only while the provider still keeps that key. Run a reconciliation sweep that compares both sides before it repairs the drift. That sweep is a permanent component, not a migration script. Measure the drift in every case: relay lag, undelivered rows, a periodic checksum comparison between source and destination. Alarm on the age of the oldest undelivered row, set to a few multiples of normal relay lag. Run the sweep over recent changes, but skip those younger than a normal delivery takes, because they are still on their way. Choose the interval so that the skipped time plus one interval stays within the drift you can tolerate. Run a full compare less often. Delete or archive published outbox rows after a retention window.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Commit the event with the row.** — Your orders service writes the order row and an event row to an outbox table in one transaction. A relay publishes the event afterwards. A crash between the steps now loses neither, because both rows commit or neither does.

  ```typescript
  await db.transaction(async (tx) => {
    await tx.insert("orders", order);
    await tx.insert("outbox", {
      id: crypto.randomUUID(), orderId: order.id, type: "OrderPlaced", body: order,
    });
  });
  // a relay reads unsent outbox rows and publishes them
  ```

- **Make the receiver skip repeats.** — The relay can publish the same event twice. Give each message its own ID. Have shipping save it in the same transaction as the shipment row, and skip an ID it already holds. A duplicate then costs one lookup instead of a second shipment.

- **Build the event from the change log.** — Your service writes only the row, and a reader turns the store's change log into events. The service never makes a second call, so no gap exists for a crash to land in.

- **Reconcile a system you do not own.** — A partner system cannot join your transaction. Store your intent first, then call with an idempotency key. Retry only while the partner still keeps that key. A reconciliation job compares both sides and repairs the difference. Drift then lasts until the sweep reaches the record, not forever.

### Bad
<!--meta polarity=bad-->

- **Save the row, then publish.** — A crash between the save and the publish leaves an order paid for and never shipped. No dashboard shows an error: the save succeeded, and nothing records that a publish was owed.
- **Publish first, then save.** — The event goes out and the row then rolls back. Other services act on an order that never happened. Swapping the order of the two calls moves the gap; it does not close it.
- **Wrap the second call in a retry.** — A retry can recover a publish that returned an error. It cannot recover one lost to a crash, because no record says the message was owed. It also opens a branch: a publish that timed out but succeeded now arrives twice. Without receivers that skip repeats, you trade missing events for duplicate ones.
- **Update the database, then the cache.** — The second call fails, and the cached price is wrong. It stays wrong until a TTL expires it or the next write replaces it. Both systems report healthy, so nothing alerts. You find it through a customer complaint or a compare.

## Use cases
<!--meta block=usecases-->

- **A handler saves a row and publishes a message.** — If the process crashes between the two calls, only one side changes. Check for this in any code review of an event-driven flow.
- **An app writes the database and then a cache.** — A failed second call leaves a stale entry. Readers get the old value until the next write replaces it, or until a TTL expires it if you set one. Without a TTL, the entry stays wrong.
- **A search index follows the database.** — A record saved but never indexed stays missing from search. Both writes report success on the common path, so the gap shows only in a comparison of the two sides or a user complaint.
- **You split a single store into several.** — One transaction used to cover the change. After the split, the same change needs two calls, and the gap between them arrives with the split.
- **The second system cannot join your transaction.** — A partner system accepts calls but no shared commit. Nothing rolls back a half-finished change.

## In production
<!--meta block=wild-->

- **Martin Kleppmann, "Using logs to build a solid data infrastructure"** — 2015; showed how races and partial failures in dual writes leave stores inconsistent {#wild-kleppmann-2015}
- **Chris Richardson, Microservices Patterns** — 2018; named the transactional outbox and transaction log tailing as the fixes for publishing beside a local write {#wild-richardson-outbox}
- **Debezium outbox event router** — 2019; a shipped fix that streams outbox rows to Kafka through change data capture {#wild-debezium-outbox-2019}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Monolithic Persistence](./monolithic-persistence.md) — A split away from a single store is where this hazard arrives.
- [Stale Cache](./stale-cache.md) — A failed cache update leaves the stale entry
- [Race Condition](./race-condition.md) — Concurrent writers can land in opposite order

**Mitigated by**

- [Outbox](../patterns/distributed/coordination/outbox.md) — State and event commit together; a relay delivers afterwards
- [Change Data Capture](../patterns/distributed/coordination/change-data-capture.md) — Build the event from the commit log, never write twice
- [Event Sourcing](../patterns/architecture/event-sourcing.md) — One append is both state and event, so the two cannot disagree
- [Idempotency](../patterns/messaging/idempotency.md) — At-least-once relays duplicate; idempotent consumers make repeats harmless
- [Saga](../patterns/distributed/coordination/saga.md) — Compensating steps repair a sequence no transaction could cover
- [Minimize Coordination](../principles/minimize-coordination.md) — Commit the change and its event in one local transaction, then publish from that record
- [Inbox](../patterns/distributed/coordination/inbox.md) — Consumers that record what they processed make redelivery harmless
- [Sweeper](../patterns/distributed/coordination/sweeper.md) — A reconciliation sweep is the permanent repair loop when the second system cannot join the transaction
- [Compensating Transaction](../patterns/distributed/resilience/compensating-transaction.md) — Where two systems cannot commit together, a recorded undo repairs the half that landed
- [Two-Phase Commit](../patterns/distributed/coordination/two-phase-commit.md) — Two-phase commit is one cure for two stores drifting apart, at the cost of blocking.

**Threatens**

- [Cache-Aside](../patterns/caching/cache-aside.md) — The app updates the store and then the cache with separate calls, so a failed second call leaves a stale entry
- [Write-Through](../patterns/caching/write-through.md) — The cache and store are written by two calls with no shared transaction
- [Event-Driven Architecture](../patterns/architecture/eda.md) — An event-driven flow publishes the event and writes the state separately, so one can land without the other
- [Robinhood](../designs/robinhood.md) — an order store and an exchange are written by separate calls with no shared transaction
- [CQRS](../patterns/architecture/cqrs.md) — Read models fed by a separate publish step hit it
- [Domain Event](../patterns/ddd/domain-event.md) — Raising a domain event beside a commit invites it

<!-- relationships:end -->
