---
title: Dealing with Contention
description: Keeping concurrent writers correct when they fight over the same data
area: themes-scale
owner: Oleksandr Derechei
tags: [concurrency, state-management]
status: stable
aliases: [concurrency control, write contention, lost update, optimistic locking, pessimistic locking, double booking]
asks: ["How do I choose between a conditional update, a version check, a row lock and a lease?", What are the ways to stop two people from grabbing the same seat at the same moment?, "Two people change the same thing at once and one change disappears, so how do I fix that?", "Under a flash sale, compare-and-swap retries on one stock row explode, so when should we switch to SELECT FOR UPDATE?"]
---

# Dealing with Contention

Keeping concurrent writers correct on the same record, with a ladder of mechanisms you climb as collisions grow or a claim must outlive a transaction.

## The question
<!--meta block=description-->

Two requests read the same row at once, and each writes back its result. One write can silently erase the other: a [lost update](../hazards/race-condition.md). A seat sells twice or a deposit vanishes. A ladder fixes this: one atomic statement, a version check with retry, a lock, and a lease. A fencing token, a rising number the resource checks, guards the lease. Stop at the first rung that fits your collision rate, how long a claim lasts and where work runs.

## Explained
<!--meta block=explain-->

When two requests change the same row at the same moment, code that reads a value, decides, and writes it back can lose one change. No error appears. Climb a ladder and stop at the first rung that fits. First, fold the safety rule into one write the database runs atomically, such as an update that only applies if seats are left. If the rule needs application code, attach a version to the row and let the rare loser retry (optimistic control). If writers collide often, retries pile up faster than they clear, so take a [lock](../patterns/distributed/coordination/pessimistic-locking.md) up front and make writers queue. Last, if a claim must outlast one transaction or guard work outside that database, use a [lease](../patterns/distributed/coordination/lease.md). It records who holds the claim and when another writer can take it. Outside the database, add a [fencing token](../patterns/distributed/coordination/fencing-token.md), a number that rises with each grant. The resource can then refuse a stale holder once it has seen a newer number.

- **Lock overhead.** Locks slow every writer even when none collide.
- **Unsafe retries.** A retry after a timeout can apply the same write twice, so give each operation a key the store remembers.
- **Stalled queue.** A lock held during a slow call stalls every writer queued behind it.

**Example.** A flash sale has 100 units and 100 buyers hitting one stock row at once. With a version check, one writer wins each round and the rest retry. At worst, 100 + 99 + ... + 1 is 5,050 attempts for 100 sales, so 4,950 are discarded work. With a row lock held across read, decide and write, the 100 writers queue, about 5 ms each, so the last waits about 0.5 s. A single update that only applies when stock is above zero is the conditional-write rung. It needs no application lock and no retries, so try it first. The store still locks the row, but if you commit immediately, writers queue for one statement each.

## The tradespace
<!--meta block=tradespace-->

Three questions pick your rung on the ladder. **Does the safety rule fit in one condition on the row you write?** If it does, fold it into one conditional write the store runs atomically. That stays correct at any collision rate. A rule that needs application code forces a version check or a lock. A rule that also reads rows you do not write is past this ladder: use serializable isolation, the strictest level, and retry a refused transaction.

**How often do writers collide?** When collisions are rare, as in most retail checkout or admin edits, attach a version to the row and let the occasional loser retry. When collisions are frequent, as when code picks four seats together on a busy seat map, optimistic control turns into a [retry storm](../hazards/retry-storm.md). Take an explicit lock up front so writers wait in a queue. Watch conflicts per key: if retries per success keep rising on one row, lock it.

**How far does the contention reach?** While the decision fits inside one transaction, the database is your coordinator, however many servers call it. A `WHERE` clause, a version check or a `SELECT ... FOR UPDATE` is enough. A hold for ten minutes of checkout must outlive the transaction, and a row lock ends with it. Work outside that database is also beyond its locks. Both need a lease, a claim with an end time. For the seat, put the holder and an end time in its row, and check both in the write that sells it. Nothing clears an ended hold. The next claim must accept a free seat or a held one past its end time, never a sold one. Work elsewhere needs a distributed lock, a lease in a store any server can read. That lease cannot stop a holder that stalled past its deadline and wakes up believing it owns the record. Have the resource refuse writes carrying an older token than the last it accepted.

An operation that must stay correct across several independent stores at once is a distributed-transaction problem, not contention. The [Ticketmaster](../designs/ticketmaster.md) case study shows the seat hold step by step, and [BookMyShow](../designs/bookmyshow.md) shows a pessimistic lock inside one process. In [Online Auction](../designs/online-auction.md), one process takes each auction's bids in order and writes the hot row, so bidders do not queue on its lock.

```mermaid caption="Which rung serializes these two writers? A rule that also reads rows you do not write needs serializable isolation (not shown)."
flowchart TB
    S["Two writers contend for one record"] -->|"how to serialize?"| Q1{"How far must the claim reach?"}
    Q1 -->|"Work outside this database"| DL["Distributed lock: a lease with a TTL plus a fencing token"]
    Q1 -->|"A row here, past the transaction"| LR["Lease in the row, as for a checkout hold: holder and end time"]
    Q1 -->|"One transaction here"| Q2{"Does the safety rule fit in the row's WHERE clause?"}
    Q2 -->|"Yes"| CW["Conditional write: one atomic statement"]
    Q2 -->|"No, needs app logic"| Q3{"Do writers collide often?"}
    Q3 -->|"Rarely"| OCC["Optimistic control: version check, loser retries"]
    Q3 -->|"Often"| PL["Pessimistic lock: acquire the rows up front"]
```

## The escalation ladder
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Conditional Write](../patterns/distributed/coordination/conditional-write.md) {#tour-conditional-write}

The cheapest rung, and the one to try first. Use it when the safety rule is a predicate on the row you're writing, such as `available_seats > 0` or `status = 'available'`. You need no lock of your own: fold the check into the write's `WHERE` clause and let the store serialize writes to that row. The store checks the loser's condition against the winner's result, so the loser writes nothing. That loss can be silent, so check the affected-row count.

**Runs as:** DynamoDB ConditionExpression, Redis SET ... NX, Cosmos DB, Cassandra lightweight transactions, Bigtable.

### [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) {#tour-optimistic-concurrency-control}

When the decision needs a little application logic but collisions are rare, don't lock. Assume no one else touched the row and check that assumption as you write. Attach a version that changes on every write and condition the update on the version you read still being current. If a concurrent writer moved it first, your update matches zero rows, and you re-read and retry. You pay only when there is a real conflict.

**Runs as:** Elasticsearch, DynamoDB, Cosmos DB, Hibernate (Jakarta Persistence), Bigtable.

### [Pessimistic Locking](../patterns/distributed/coordination/pessimistic-locking.md) {#tour-pessimistic-locking}

When collisions are frequent and the rule needs application code, optimistic control turns into a retry storm. Lock the contended rows up front instead, with `SELECT ... FOR UPDATE`. A competing writer then blocks until you commit. A job queue can skip locked rows instead, so workers on many servers share one table. Every writer pays lock overhead even when it would never have collided. A lock held across slow I/O, such as a payment call, stalls everyone queued behind it. Lock rows in one fixed order and set a lock timeout, or two writers can deadlock or wait without end.

**Runs as:** PostgreSQL, MySQL / InnoDB, Solid Queue.

### [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) {#tour-distributed-lock}

Work outside the database, such as a long job that only one server may run, needs a lease in a store any server can read. It records who holds the lock and lapses when its time to live (TTL) ends. Use it last, when no transaction and no hold in the row can do the job.

**Runs as:** Redis and Valkey, DynamoDB, Apache ZooKeeper, Azure Blob Storage, etcd.

### [Lease](../patterns/distributed/coordination/lease.md) {#tour-lease}

A lease is a grant that ends at a deadline unless the holder renews it. A crashed holder loses its claim at the deadline, with no cleanup job. For a checkout hold, one conditional write puts the holder and end time in the seat row. Its condition must also accept a hold past its end time, or an abandoned seat stays held. A paused holder can still act after expiry, so pair the lease with a check at the resource. For the hold, the write that sells the seat is that check. For a worker's lease, choose the term longer than your worst pause and renew at a third of the term or sooner. A short term recovers fast but renews often. A long one leaves a crashed holder's resource idle.

**Runs as:** etcd, DynamoDB, Kubernetes Lease objects, Azure Blob Storage, Google Chubby.

### [Fencing Token](../patterns/distributed/coordination/fencing-token.md) {#tour-fencing-token}

Each grant of the lock carries a number that rises, and the resource refuses any write with a lower number than one it has seen. Once the new holder has written, a paused holder that wakes is refused, whatever the clocks say. Until then, its stale write still lands. The resource must be able to do the check.

**Runs as:** Google Chubby sequencers, Apache Kafka producer epoch, etcd key revisions, Hadoop Distributed File System (HDFS) Quorum Journal Manager.

### [Idempotency](../patterns/messaging/idempotency.md) {#tour-idempotency}

A retry after a timeout, or a queue redelivery, can repeat a write whose condition still holds, such as taking one unit of stock. A repeated claim on a seat matches zero rows instead, so a claim that succeeded can look lost. A retry after a version conflict is safe for the row, because the losing write changed nothing. A charge made before that write can still repeat. Give each operation a key the store remembers, so a repeat returns the first result. Keep the key at least as long as your longest redelivery, and claim it in one atomic step, such as a unique constraint. Idempotency doesn't resolve contention on its own.

**Runs as:** Stripe API, Powertools for AWS Lambda, Kafka idempotent producer.

<!-- tour:end -->

## How to decide
<!--meta block=decide-->

| If you need… | Lean | Reach for |
| --- | --- | --- |
| The safety rule to fit inside one row's `WHERE` clause (a counter, status, or claim) | Atomic write | [Conditional Write](../patterns/distributed/coordination/conditional-write.md) |
| Read-decide-write correctness where collisions are rare | Optimistic | [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) |
| Read-decide-write correctness when many writers keep hitting the same hot row | Pessimistic | [Pessimistic Locking](../patterns/distributed/coordination/pessimistic-locking.md) |
| A rule that also reads rows you do not write | Retry a refused transaction | Serializable isolation in the database |
| A claim on a row that outlives its transaction, such as a checkout hold | Holder and end time in the row | [Lease](../patterns/distributed/coordination/lease.md), set by a [Conditional Write](../patterns/distributed/coordination/conditional-write.md) |
| Exclusivity over work outside one database, such as a job that only one server may run | A lease in a shared store | [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) |
| A paused or slow holder to be unable to overwrite the new owner | Storage refuses stale writes | [Fencing Token](../patterns/distributed/coordination/fencing-token.md) |
| A claim that a crashed holder cannot keep past its end time | Time-limited grant | [Lease](../patterns/distributed/coordination/lease.md) |
| A retried or duplicated write to take effect once | Safe replay | [Idempotency](../patterns/messaging/idempotency.md) |

## Sibling themes
<!--meta block=siblings-->

- [Consistency & Replication](./consistency-and-replication.md) — This page decides whose write wins on one copy of a record. Replication decides it across many copies, and when they all agree.
- [CAP Theorem](./cap-theorem.md) — When contention spreads across a partitioned network, keeping writers correct turns into the consistency-versus-availability choice.
- [Scalability](./scalability.md) — A hot contended row is where horizontal scaling stops helping.
- [Concurrency](./concurrency.md) — The same fight between writers over one program's memory, where locks and monitors suffice; this page starts when they share a stored record.
- [Scaling Writes](./scaling-writes.md) — Sharding spreads different keys across nodes; it cannot help one hot key that will not split, which is where this ladder starts.
- [Multi-Step Processes](./multi-step-processes.md) — Where correctness must span several independent stores at once, with a saga or two-phase commit.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Prevents**

- [Race Condition](../hazards/race-condition.md) — The ladder, from conditional write to fencing token, is the set of fixes for the lost update two concurrent writers cause.
- [Retry Storm](../hazards/retry-storm.md) — On a hot row, switching from optimistic retries to a lock up front stops retries piling up faster than they clear.

<!-- relationships:end -->
