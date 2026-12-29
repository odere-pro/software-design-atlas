---
title: Consistency & Replication
description: Keeping copies of data in agreement across nodes
area: themes-data
owner: Oleksandr Derechei
tags: [replication, durability]
status: stable
aliases: [data consistency, eventual consistency, read your writes, stale reads, replication lag, strong consistency]
asks: [How do I choose how many database copies must confirm a write before I tell the user it is saved?, "What is the general topic that covers leaders, followers, quorums and what a reader sees after a write?", Why does my new post disappear when I refresh the page and then come back a moment later?, "With three replicas, which W and R quorum settings avoid outdated reads, and what latency and availability do they cost?"]
---

# Consistency & Replication

Keeping copies of data in agreement across nodes is what lets a reader trust a distributed store. This theme covers how writes are ordered, how replicas catch up, and how far behind a copy can be.

## The question
<!--meta block=description-->

Once a system keeps more than one copy of its data, a write on one copy raises a question. When does every other copy find out? Get it wrong and a user reads data older than their own write, or two copies each believe they are right. Replication is the transport that carries a change between nodes. Consistency is the guarantee about what a reader sees after a write. The replication strategy you pick decides which guarantee you can keep.

## Explained
<!--meta block=explain-->

Replication keeps several copies of your data so you survive a lost machine and spread reads. Consistency is the promise about what a reader sees after a write lands on one copy. The main dial is how many copies must confirm a write before you call it done. Wait for a majority, and a read that asks the current main copy (the leader) or a majority sees the write. Confirm at once and copy in the background, and writes are fast, but a lagging copy can return old data. [Quorums](../patterns/distributed/coordination/quorum-consensus.md) are the general form, and a majority wait is one setting. With N copies, W confirm a write and R answer a read. Make W plus R more than N, and count no stand-in node outside those N. Every read then meets a copy with the latest confirmed write, and the newest version wins. For money and uniqueness, choose strong settings and one agreed order of writes. Choose loose settings for feeds.

- **Write latency.** A majority wait adds a round trip and stalls without a majority. Reserve it for data you cannot lose or read stale.
- **Stale reads.** Confirming at once lets a lagging copy return old data: send a writer's own reads to the leader until the copy catches up.
- **Election pause.** One [elected writer](../patterns/distributed/coordination/leader-election.md) gives a clear order, but writes stop until a new one is chosen. Too short a timeout replaces healthy leaders.
- **Conflicts.** Several writers need conflict rules, so decide the merge before launch.

**Example.** A store has N = 3 copies in 3 zones, with a 2 ms round trip between zones. With W = 2 and R = 2, W + R = 4 is more than 3. A read of two copies meets one with the last write and returns the newest version. A write returns after the second confirmation, about 2 ms, and one dead copy stops nothing. If two copies die, reads and writes are refused: the availability you gave up. With W = 1 and R = 1, the total is 2. A read can land on a copy the write has not reached. A user then misses their own post until that copy catches up.

## The trade-space
<!--meta block=tradespace-->

The core dial is **synchronous versus asynchronous replication**. Wait for a majority of replicas to confirm a write before acknowledging it. Every later read that goes to the current leader or a read quorum then sees it. A cut-off leader can answer with old data unless it first checks, for example with a majority, that it still leads. The cost is a network round trip on every write, and refused writes without that majority. Acknowledge the write immediately and ship it to replicas in the background. Writes stay fast, but a lagging replica can return old data, and a write can be lost if its node dies first.

Quorums let you tune this. Require `W` replicas to confirm a write and `R` replicas to answer a read. If `W + R > N` (the total replica count), every read overlaps the most recent confirmed write. This holds only if the reader takes the newest version and the quorum is strict. A sloppy quorum counts any healthy node, not only the `N` that own the key. Amazon's 2007 Dynamo paper used one to stay available, and it breaks the overlap. Lower `W` and `R` give speed and availability with a wider staleness window. Higher ones give fresher reads but cost latency and fault tolerance.

The other axis is **ordering**. With one writer (an elected leader) ordering is simple, but the leader is a bottleneck, and writes stop when it dies until re-election completes. With multiple writers, conflicts are found and settled after the fact, and replicas disagree until then. A [Vector Clock](../patterns/distributed/coordination/vector-clock.md) tells you when two writes were concurrent. A [conflict-free replicated data type (CRDT)](../patterns/distributed/coordination/crdt.md) is a data type with the merge built in. When the single leader dies, [Failover](../patterns/distributed/coordination/failover.md) promotes a standby. Fence the old leader first (cut it off from writes), or two nodes can both accept writes.

```mermaid caption="What does a later read see when the write waits for a quorum, and when it ships after the ack?"
flowchart TB
    W["Write arrives at a node"] -->|"replicate how?"| Q{"Wait for replicas before ack?"}
    Q -->|"yes, quorum confirms"| S["Extra round trip; writes stall without a majority"]
    Q -->|"no, ship async after ack"| A["Low latency, replicas lag briefly"]
    S -->|"later read from current leader or read quorum"| R1["sees the latest write"]
    A -->|"later read from current leader"| R1
    A -->|"later read from any replica"| R2["may return stale data"]
```

## Patterns that implement the mechanics
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Write-Ahead Log](../patterns/distributed/coordination/write-ahead-log.md) {#tour-write-ahead-log}

Every change is appended to a durable, ordered log before it reaches the data files, so a crash is repaired by replay. Replicas replay a log too: PostgreSQL ships this one, MySQL a separate binary log.

**Runs as:** PostgreSQL write-ahead log (WAL), SQLite WAL mode, MySQL InnoDB redo log, RocksDB.

### [Replication](../patterns/distributed/coordination/replication.md) {#tour-replication}

These are the copies themselves, kept on separate nodes. A single failure loses nothing already confirmed on another copy, but asynchronous copying can lose the latest writes, those not yet copied. Synchronous or asynchronous is the dial this theme turns on.

**Runs as:** PostgreSQL streaming replication, S3, MongoDB replica sets, Ceph, Apache Kafka.

### [Quorum & Consensus](../patterns/distributed/coordination/quorum-consensus.md) {#tour-quorum-consensus}

A write counts once W replicas confirm it, and a read once R replicas answer. Make W plus R more than N, and count no answer from a stand-in node outside those N. The newest version read is then at least as new as the latest confirmed write. Overlap does not order concurrent writes, so etcd orders them with a consensus log.

**Runs as:** Apache Cassandra, Spanner, Riak, CockroachDB, etcd.

### [Vector Clock](../patterns/distributed/coordination/vector-clock.md) {#tour-vector-clock}

When replicas take writes on their own, a plain timestamp cannot say whether one write followed another or the two were concurrent. Each replica keeps a counter per replica, and comparing two sets of counters shows an older version or a true conflict. You pay a counter per replica on every value, and a conflict still needs a rule to resolve it.

**Runs as:** Riak, Syncthing, Couchbase Lite.

### [CRDT](../patterns/distributed/coordination/crdt.md) {#tour-crdt}

Instead of detecting conflicts and resolving them, build the merge into the data type. Replicas that took writes alone then converge once they have the same updates, in whatever order those arrived. You give up rules that span replicas, and some types grow memory over time.

**Runs as:** Yjs, Automerge, Redis Active-Active.

### [Leader Election](../patterns/distributed/coordination/leader-election.md) {#tour-leader-election}

Routing every write through one elected node gives replicas a single order to apply. Nodes vote, or race for a lock that expires, kept in a store such as DynamoDB or Azure Blob Storage. A paused leader can still think it leads, so number each term and reject writes from an older one. Writes stop until a lost leader is replaced.

**Runs as:** Apache ZooKeeper, DynamoDB, etcd, Azure Blob Storage, Kubernetes.

### [Failover](../patterns/distributed/coordination/failover.md) {#tour-failover}

Replication keeps a copy, and failover uses it when a node fails. Detect the failure, fence the old primary, promote a standby and redirect clients. Asynchronous copying can lose the latest writes, those not yet copied. Redis Sentinel alone does not fence, so a cut-off primary can keep taking writes that are later discarded.

**Runs as:** Patroni, Redis Sentinel, MongoDB replica sets, Amazon RDS Multi-AZ.

### [Change Data Capture](../patterns/distributed/coordination/change-data-capture.md) {#tour-change-data-capture}

Log-based capture reads the database's own durable log, so it adds no polling load and misses no committed change within log retention. Copies such as a search index follow without extra application writes. Order can hold per key only, and the default Azure Cosmos DB mode leaves out deletes and intermediate versions.

**Runs as:** Debezium, DynamoDB, Cosmos DB, PostgreSQL logical replication, Spanner.

### [Outbox](../patterns/distributed/coordination/outbox.md) {#tour-outbox}

Write the state change and the event that announces it in the same local transaction. A crash then cannot save the change and lose its event, or announce a change that was never saved. Delivery is still at least once, so the receiver must deduplicate.

**Runs as:** Debezium, DynamoDB, Spring Modulith, MassTransit, DotNetCore.CAP.

### [Inbox](../patterns/distributed/coordination/inbox.md) {#tour-inbox}

This closes the same gap on the receiving side. Record the message's id and apply its effects in one local transaction, and only then acknowledge. After a crash before the commit, nothing was applied and the redelivered message runs again. After a crash that follows the commit, its id is found and it is skipped. An Amazon SQS FIFO queue only drops repeated sends within five minutes.

**Runs as:** NServiceBus Outbox, MassTransit, Eventuate Tram.

### [Saga](../patterns/distributed/coordination/saga.md) {#tour-saga}

When one transaction would have to span services that share no database, a saga commits step by step. If a step fails, compensating steps undo the earlier ones. Other readers can see the half-done state.

**Runs as:** Temporal, AWS Step Functions, Azure Durable Functions, MassTransit, Logic Apps.

### [Gossip Protocol](../patterns/distributed/coordination/gossip-protocol.md) {#tour-gossip-protocol}

Nodes trade state with random peers, and news reaches the whole cluster without a leader or a quorum. A view can be a few rounds old. That suits membership and health, not values that need agreement.

**Runs as:** Apache Cassandra, HashiCorp Consul, Redis Cluster.

### [Merkle Tree](../patterns/distributed/coordination/merkle-tree.md) {#tour-merkle-tree}

Copies drift even when every write is sent to all of them. Two replicas compare hashes from the root of a tree down, and only the ranges whose hashes differ are exchanged. This saves network traffic. The hashes cost an update as writes land, or a read of the data when a repair runs, as in Apache Cassandra.

**Runs as:** Amazon Dynamo, Apache Cassandra, Git, Certificate Transparency.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Approach | Reach for |
| --- | --- | --- |
| Every read to see the latest confirmed write | Strict quorum writes, then a read from a quorum or the current leader | [Quorum & Consensus](../patterns/distributed/coordination/quorum-consensus.md), [Replication](../patterns/distributed/coordination/replication.md) |
| A user to see their own write at once, others later | Send the writer's reads to the leader until the copy catches up | [Replication](../patterns/distributed/coordination/replication.md) |
| To tell whether one write followed another or both were concurrent | Track causality | [Vector Clock](../patterns/distributed/coordination/vector-clock.md) |
| Replicas that take writes while cut off to merge without conflicts | Mergeable data types | [CRDT](../patterns/distributed/coordination/crdt.md) |
| A single, unambiguous order for writes | Elect one writer | [Leader Election](../patterns/distributed/coordination/leader-election.md) |
| A dead primary replaced without waking anyone | Automated handover that fences the old primary | [Failover](../patterns/distributed/coordination/failover.md) |
| A search index or cache that keeps drifting from the database | Read the change log | [Change Data Capture](../patterns/distributed/coordination/change-data-capture.md) |
| Confirmed writes to survive a crash or a lost machine | Durable log, plus a synchronous copy on another node | [Replication](../patterns/distributed/coordination/replication.md), [Write-Ahead Log](../patterns/distributed/coordination/write-ahead-log.md) |
| The write and its event to never split apart, and a redelivered message applied once | Atomic local write, then record the id on receipt | [Outbox](../patterns/distributed/coordination/outbox.md), [Inbox](../patterns/distributed/coordination/inbox.md) |
| A multi-service transaction without a global lock | Compensating steps | [Saga](../patterns/distributed/coordination/saga.md) |
| Membership and health state to spread without a coordinator, a few rounds late | Peer-to-peer gossip | [Gossip Protocol](../patterns/distributed/coordination/gossip-protocol.md) |
| Two big copies compared without sending all the data | Hash tree | [Merkle Tree](../patterns/distributed/coordination/merkle-tree.md) |

## Related areas
<!--meta block=siblings-->

- [CAP Theorem](./cap-theorem.md) — What to give up while the network is split: consistency or availability.
- [Scalability](./scalability.md) — How to split data to carry more load. Each shard then needs its own copies.
- [Resilience](./resilience.md) — How to keep serving when calls fail. This page covers the data that must survive.
- [Multi-Step Processes](./multi-step-processes.md) — Where one flow spans services. Saga, outbox and inbox sequence local commits there, and here they keep copies and consumers in step.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Data Platform](./data-platform.md) — The store and write-region choice that sets which agreement mechanics apply.
- [CQRS](../patterns/architecture/cqrs.md) — Read models lag the write side like replicas, so the same stale-read rules apply.

<!-- relationships:end -->
