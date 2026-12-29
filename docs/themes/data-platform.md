---
title: Data Platform
description: Choosing and configuring the stores that hold state when the compute is disposable
area: themes-operating
owner: Oleksandr Derechei
tags: [persistence, availability, durability]
status: stable
aliases: [data tier, stateful tier, storage layer, database platform]
asks: [How do I choose which databases to run and where writes go when my servers can be replaced anytime?, What is the part of a cloud architecture called that keeps durable records while app servers come and go?, Where should my app keep its data so nothing is lost when a computer goes away?, "Should we run single-region writes or multi-region active-active, and how do we pick partition keys and conflict rules?"]
---

# Data Platform

Which stores a system needs, how each is configured, and what they owe an application whose compute can be rebuilt at any moment.

## The question
<!--meta block=description-->

When compute is disposable, state must outlive it and stay available when a machine, or even a region, fails. Four choices are costly to reverse: which stores exist, where writes are accepted, which key partitions the data, and how a write reaches the store. A durable store holds the record; a message queue (broker) holds work in flight.

## Explained
<!--meta block=explain-->

A data platform is the set of stores that must outlive your disposable compute. Once it spans regions, the decision that shapes it is where writes are accepted. If every region accepts writes and copies them later, each write is fast. Two regions can then change one record at once, so you need a rule for which version wins. A common rule, last writer wins by timestamp, discards the older edit without notice. One write region needs no such rule, at the price of a round trip for far users. With either choice, losing a region can lose its newest writes, unless each write waits for a copy in another region. Choose local writes when users span continents and an overwritten edit is cheap or edits can be merged. Choose one write region when an overwritten edit is a bug. There, add a version check ([optimistic concurrency control](../patterns/distributed/coordination/optimistic-concurrency-control.md)) to reject an edit based on an old read. Keep the record in a durable database, not in the [message queue](../patterns/messaging/message-queue.md): a queue usually deletes a message once it is processed.

- **Conflict handling.** With local writes, you must choose a merge rule or lose edits.
- **Partition ceiling.** A key that groups many records in one partition can reach its size or request limit early, so test your largest keys.

**Example.** A profile service runs in America and in Europe, 90 ms apart (round trip). With one write region in America, a European user waits at least 90 ms on every save. With local writes it takes 5 ms. Then a user in Europe changes the phone number at 10:00:00.000, and a support agent in America changes the address 20 ms later. Neither region has seen the other edit. Each save writes the whole record, so last writer wins keeps the agent's copy and silently drops the new phone number. Amazon's Dynamo (2007) instead kept both versions and returned them on a later read, for the app to merge.

## The tradespace
<!--meta block=tradespace-->

The central trade is writing locally against agreeing globally. Local writes are fast and continue when another region fails, but need a conflict rule. One write region needs none, but every other region pays the distance on every write. If that region fails, writes stop until another takes over.

A second trade sits in how strictly reads must agree with writes. Strong guarantees cost latency and throughput. Across regions, the strongest levels also cost availability: a region cut off from the majority must refuse writes. Google's Spanner (2012) sits at the strong end: each read-write commit waits for a majority of replicas (Paxos) and for its clock uncertainty to pass. Weaker levels are cheaper but let a read return data older than the last write.

The third is index, record shape and partition key against cost. Indexing every field serves more queries, and every write pays for indexes nobody queries. Indexing only the fields you filter on cuts write cost, but an unforeseen query can become a scan that slows as the table grows. An index is usually cheap to add or drop later; the shape and the partition key are hard to change. A key that spreads load evenly can scatter related records across partitions; a key that groups them keeps reads local and can make hot partitions.

On the write path, a message queue is a second system to operate, and many brokers keep order only within one partition or message group. The outbox delays each event by the relay's lag. Idempotency needs a store of processed keys, kept as long as a replay can still arrive. A version check makes the losing writer re-read and retry, which is costly on a busy record. A dead letter channel only parks failures, so someone has to inspect and drain it.

```mermaid caption="How does a write reach the record and the consumer exactly once in effect?"
flowchart LR
    App["Application"] -->|"1. record + outbox row, one transaction"| DB[("Database and outbox table")]
    DB -->|"2. relay reads new rows"| Relay["Relay"]
    Relay -->|"3. publish, may resend"| Q[("Message queue")]
    Q -->|"4. deliver at least once"| C["Idempotent consumer"]
    C -->|"5. check key + write, one transaction"| Store[("Consumer store and processed keys")]
    Q -->|"after N failed tries"| DLC[("Dead letter channel")]
    DLC -.->|"inspect, fix, replay"| Q
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Replication](../patterns/distributed/coordination/replication.md) {#tour-replication}

The store has to survive the loss of a machine, a zone or, if you need it, a region. Copies in every region make reads local, though possibly stale. If a region fails, a surviving copy can take over, but writes not yet copied can be lost. Once there are copies, you must decide which of them accept writes.

**Runs as:** PostgreSQL streaming replication, S3, MongoDB replica sets, Ceph, Apache Kafka.

### [Sharding](../patterns/distributed/routing/sharding.md) {#tour-sharding}

Splitting by key lets a store grow past one machine. The key is the hardest partitioning choice to undo: it sets how evenly traffic lands, and which per-partition size or throughput limit you will meet.

**Runs as:** Vitess, Spanner, MongoDB, Citus, Elasticsearch.

### [Message Queue](../patterns/messaging/message-queue.md) {#tour-message-queue}

This is the second store, with a different job. Placed before the database, it absorbs a burst, but the caller gets an answer before the record exists. Placed after the database, as in the figure, it hands work to other components. A queue usually deletes a message once it is processed or its retention ends, so the result must land in a database.

**Runs as:** RabbitMQ, Amazon SQS, Azure Service Bus, Apache Artemis, Azure Queue Storage.

### [Idempotency](../patterns/messaging/idempotency.md) {#tour-idempotency}

Many brokers deliver at least once, so a handler that writes must produce the same result on a replay. The usual guard is a record of processed keys, checked inside the same transaction as the write. A broker that drops a producer's resends, as Kafka can, does not replace this check.

**Runs as:** Stripe API, Powertools for AWS Lambda, Kafka idempotent producer.

### [Outbox](../patterns/distributed/coordination/outbox.md) {#tour-outbox}

The store and the broker usually share no transaction. Publishing before the commit can announce something that gets rolled back, and a crash after the commit can lose the announcement. Writing the message in the same transaction as the data, and relaying it afterwards, closes that gap. The relay can resend, so the consumer must be idempotent.

**Runs as:** Debezium, DynamoDB, Spring Modulith, MassTransit, DotNetCore.CAP.

### [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) {#tour-optimistic-concurrency-control}

When two writers change the same record, a version check rejects the later one, and the application re-reads and retries. The check needs one agreed version. If two regions accept writes and copy them later, both checks can pass, and the conflict appears only at replication.

**Runs as:** Elasticsearch, DynamoDB, Cosmos DB, Hibernate (Jakarta Persistence), Bigtable.

### [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) {#tour-dead-letter-channel}

Some messages fail every time. In an ordered partition or group, retrying one blocks everything behind it; in other queues each retry wastes a worker's time. Move it aside after a bounded number of attempts. A person can then inspect, correct and replay it, but out of order.

**Runs as:** Amazon SQS redrive policy, RabbitMQ dead-letter exchanges, Service Bus, Kafka Connect, Pub/Sub.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Move | Reach for |
| --- | --- | --- |
| Fast saves on every continent, where edits can merge or be overwritten | Writes in every region, plus a conflict rule | [Replication](../patterns/distributed/coordination/replication.md) |
| Data in several regions with no conflicting edits | One write region, copies elsewhere | [Replication](../patterns/distributed/coordination/replication.md) |
| Capacity past what one machine holds | Split by key | [Sharding](../patterns/distributed/routing/sharding.md) |
| To absorb a burst without overwhelming the store | Buffer in flight | [Message Queue](../patterns/messaging/message-queue.md) |
| The event and the state change to be all-or-nothing | One transaction | [Outbox](../patterns/distributed/coordination/outbox.md) |
| A replayed message not to write twice | Guard the write | [Idempotency](../patterns/messaging/idempotency.md) |
| A stale edit rejected, where all writers check one agreed version | Check the version | [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) |
| A message that fails every time out of the way of the rest | Park after N tries | [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) |

## Related areas
<!--meta block=siblings-->

- [Consistency & Replication](./consistency-and-replication.md) — The mechanics underneath the choice made here — how copies actually agree, and what each consistency level costs.
- [Scale Units & Stamps](./scale-units-and-stamps.md) — When the store sits outside the unit, and why its failure then reaches every unit.
- [Scaling Writes](./scaling-writes.md) — What to do when writes exceed one primary; partitioning and buffering are two of the moves.
- [CAP Theorem](./cap-theorem.md) — The formal statement of the trade this theme keeps meeting: during a partition, consistency or availability, never both.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Cloud Native](./cloud-native.md) — The stores here hold the state that its interchangeable instances must not keep.
- [Consistency & Replication](./consistency-and-replication.md) — Which stores exist and where writes land; how copies agree and what each level costs is there.
- [CAP Theorem](./cap-theorem.md) — During a partition, choosing where writes are accepted is the trade CAP states.
- [Scale Units & Stamps](./scale-units-and-stamps.md) — When units keep their state in one shared store, a failure of that store reaches every unit.

<!-- relationships:end -->
