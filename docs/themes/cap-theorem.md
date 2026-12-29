---
title: CAP Theorem
description: "When the network splits, you choose consistency or availability — never both"
area: themes-data
owner: Oleksandr Derechei
tags: [consistency, availability]
status: stable
aliases: [CAP, Brewer's theorem, pick two of three, CP vs AP, PACELC, Brewer's conjecture]
asks: [How do I decide whether my replicated database should reject requests or return old data when data centres lose contact?, What is the famous result proving that a distributed store cannot be both correct and always responsive during network failure?, "If two copies of my data cannot talk to each other, should they stop answering or risk being wrong?", "During a partition, should the minority side of our quorum refuse writes, or accept them and merge divergent replicas later?"]
favourite: true
---

# CAP Theorem

When the network splits, a distributed data store can keep answering or keep every copy in agreement — but not both. Consistency, availability, partition tolerance (CAP) names that choice.

## The question
<!--meta block=description-->

When the network drops messages between nodes, you have a partition. A node must then answer with what it knows, or refuse until its peers confirm. Three properties compete: Consistency (reads see the newest write), Availability (every request gets an answer) and Partition tolerance (the network can lose messages). Brewer conjectured in 2000 that no system keeps all three, and Gilbert and Lynch proved it in 2002. This is the CAP theorem.

## Explained
<!--meta block=explain-->

The CAP theorem says that when a network split cuts your database copies ([replicas](../patterns/distributed/coordination/replication.md)) off from each other, each copy has two options. It can answer with what it knows, which can be out of date. Or it can refuse to answer until it can confirm with enough of the others, usually to make a majority (a [quorum](../patterns/distributed/coordination/quorum-consensus.md)). Refuse when a wrong answer costs more than an error, as with a ledger or a unique username. This is consistency under partition (CP). In etcd, the minority side refuses writes and, by default, reads. Answer when a stale answer is acceptable, as with a shopping cart or a feed. This is availability under partition (AP). Amazon's Dynamo (2007) kept carts writable through failures, and the cart service merged the diverging copies later. Cassandra can be set to answer from one reachable replica, but of two conflicting writes to a column it keeps only the newer.

- **Refusals.** Cut-off copies return errors. A side with most copies can still confirm, so it keeps answering. With no such side, all refuse.
- **Conflicts.** An answering system accepts conflicting writes. Define a merge rule, such as a conflict-free replicated data type ([CRDT](../patterns/distributed/coordination/crdt.md)), or a fix-up action.
- **Normal-time latency.** Even on a healthy network, keeping copies in step costs round trips, so pick consistency per operation.

**Example.** A bank keeps a balance of 100 in data centres A, B and C. A link failure cuts B off from A and C. As CP, A and C hold a majority and keep serving. B refuses withdrawals, and the balance stays correct. As AP, A and B each accept an 80 withdrawal. When the link returns and both are applied, the balance is 100 - 80 - 80 = -60. You then need a rule, such as an overdraft fee or reversing the second withdrawal. A shopping cart in the same split can merge both item lists. At worst, a removed item comes back.

## The trade-space
<!--meta block=tradespace-->

The framing "pick two of three" misleads. Partitions can happen on any real network, so **P is not optional**. The real decision is what to keep during one: consistency (**CP**) or availability (**AP**).

A **CP** store refuses reads and writes it cannot confirm across a quorum. An **AP** store keeps accepting reads and writes on both sides of the split and reconciles later. Until then, two clients can see different values.

CAP's consistency means linearizability: all clients see one order of operations, and a read returns the newest completed write. It is not the C in atomicity, consistency, isolation, durability (ACID). CAP's availability means that every request to a working node gets an answer. A store that refuses even a few writes during a rare partition is not available in CAP's sense. It earns the **CP** label only if its reads and writes are also linearizable; many stores that refuse are neither CP nor AP. Google Spanner is technically CP, yet its outages are so rare that users can treat it as available (Brewer, 2017).

**PACELC** (Daniel Abadi, 2012) extends the idea to a healthy network. If Partitioned, choose Availability or Consistency; Else, choose Latency or Consistency.

```mermaid caption="Which choice does each network state force? A partition forces CAP's; a healthy network still forces PACELC's, per operation."
flowchart TD
    P{"Network partition?"}
    P -->|"Yes"| C{"Choose during the split"}
    C -->|"Stay consistent (CP)"| CP["Refuse requests without a quorum, return errors"]
    C -->|"Stay available (AP)"| AP["Accept on both sides, reconcile later"]
    P -->|"No"| E{"Choose per operation (PACELC)"}
    E -->|"Low latency (EL)"| EL["Read any replica, accept stale answers"]
    E -->|"Consistency (EC)"| EC["Confirm with a quorum or leader, pay round trips"]
```

## Patterns that implement the choice
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Write-Ahead Log](../patterns/distributed/coordination/write-ahead-log.md) {#tour-write-ahead-log}

A durable, ordered record of each change. A leader ships such a log and followers replay it in order, so they converge. The log alone picks neither side: that depends on whether a write waits for the followers.

**Runs as:** PostgreSQL write-ahead log (WAL), SQLite WAL mode, MySQL InnoDB redo log, RocksDB.

### [Replication](../patterns/distributed/coordination/replication.md) {#tour-replication}

The copies whose agreement CAP is about. Synchronous replication leans consistency-first (CP). Asynchronous replication is faster, but followers can serve stale reads and a leader failover can lose the newest writes. With one leader, a side cut off from it cannot write. To write on both sides (AP), use several leaders or none, and a merge rule.

**Runs as:** PostgreSQL streaming replication, S3, MongoDB replica sets, Ceph, Apache Kafka.

### [Quorum & Consensus](../patterns/distributed/coordination/quorum-consensus.md) {#tour-quorum-consensus}

The setting that moves you between consistency and availability. A write waits for W of N copies and a read asks R. W + R > N makes each read meet the latest acknowledged write; a sloppy quorum gives that up to stay available. Reads that race a write can still disagree, so a consistency-first (CP) store adds a consensus protocol. A majority then agrees on one order of writes, and a side with no majority refuses.

**Runs as:** Apache Cassandra, Spanner, Riak, CockroachDB, etcd.

### [Leader Election](../patterns/distributed/coordination/leader-election.md) {#tour-leader-election}

Sending all writes through one elected leader gives them one order, a consistency-first (CP) move. If the leader is cut off, writes stop until a new one is elected. Storage must then reject the old leader's late writes, or both can write.

**Runs as:** Apache ZooKeeper, DynamoDB, etcd, Azure Blob Storage, Kubernetes.

### [Saga](../patterns/distributed/coordination/saga.md) {#tour-saga}

A trade like the availability-first (AP) one, for a transaction across services. Each step commits on its own, so nothing waits on a [distributed lock](../patterns/distributed/coordination/distributed-lock.md). If a later step fails, compensating steps undo the earlier ones. The price is eventual consistency and no isolation while the saga runs.

**Runs as:** Temporal, AWS Step Functions, Azure Durable Functions, MassTransit, Logic Apps.

### [Gossip Protocol](../patterns/distributed/coordination/gossip-protocol.md) {#tour-gossip-protocol}

Nodes pass state to random peers. Each side of a split keeps accepting updates, and the sides converge after it heals. This availability-first (AP) method suits small shared state, such as which nodes are alive.

**Runs as:** Apache Cassandra, HashiCorp Consul, Redis Cluster.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Lean | Reach for |
| --- | --- | --- |
| A correct ledger, balances, unique constraints | CP | [Consensus](../patterns/distributed/coordination/quorum-consensus.md), not overlapping quorums alone; [Leader Election](../patterns/distributed/coordination/leader-election.md) |
| Reads and writes on both sides of a split, stale answers accepted | AP | [Replication](../patterns/distributed/coordination/replication.md) with several leaders or none, and a merge rule; [Gossip](../patterns/distributed/coordination/gossip-protocol.md) to track members |
| Cross-service "transaction" without a global lock, half-done steps visible | AP-like | [Saga](../patterns/distributed/coordination/saga.md) |
| Speed for some operations, the newest write for others | Latency or consistency, per operation | Tunable [quorums](../patterns/distributed/coordination/quorum-consensus.md) |

## Related areas
<!--meta block=siblings-->

- [Consistency & Replication](./consistency-and-replication.md) — The mechanics — replicas, quorums, and logs — behind the CAP choice.
- [Scalability](./scalability.md) — Adding machines for more load; this page covers what their copies do when cut off.
- [Resilience](./resilience.md) — Surviving slow or failed dependencies; this page covers data copies that lose contact.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Data Platform](./data-platform.md) — Where a data platform accepts writes is a CAP choice.
- [CRDT](../patterns/distributed/coordination/crdt.md) — Merge rule for conflicting writes on the AP side
- [Split-Brain](../hazards/split-brain.md) — With a single leader, a split can leave two that accept writes.

<!-- relationships:end -->
