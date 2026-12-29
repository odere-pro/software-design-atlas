---
title: Quorum & Consensus
description: A majority of nodes must agree before a write counts
area: distributed-coordination
owner: Oleksandr Derechei
tags: [replication, availability, durability]
status: stable
aliases: [majority vote, read quorum and write quorum, tunable consistency, R + W > N, Paxos, Raft consensus]
solves: [a read hit a stale replica and gave me an old value, waiting for every copy to acknowledge means one slow machine stalls all my writes, two nodes disagree about the current value and I have no way to decide which is right, a node came back after a network split still serving data from before the split, I need writes to survive a machine dying without taking the whole cluster down]
asks: [How do I choose how many replicas must confirm each read and write so reads stay fresh?, What is the rule called where more than half of the servers have to say yes before data is saved?, How many copies need to say yes before I can trust that my data is saved?, "With a replication factor of three, which read and write acknowledgement counts guarantee overlap with the latest commit?"]
---

# Quorum & Consensus

A majority of nodes must acknowledge a write before it counts as durable. No single replica, however fast or however wrong, decides the outcome alone.

## What it is
<!--meta block=description-->

No single replica can be trusted alone, and waiting for all of them stalls the system when one is slow. A quorum is the minimum number of replicas that must agree. A write and a read each reach enough copies that the two overlap on at least one; the overlap rule is under Explained. Consensus protocols such as Raft add a leader and a log for ordering.

## Explained
<!--meta block=explain-->

A quorum makes a read or write count only after enough copies of the data agree. With N copies, a write waits for W acknowledgements and a read asks R copies. When W + R is greater than N, every read overlaps every write on at least one copy. A read then cannot miss the latest committed write. Choose it over trusting one copy or waiting for all copies when data must survive machine loss and one slow machine must not stop you. W and R become dials between fresh reads and fast writes.

- **Slowest copy sets latency.** Each operation waits on the slowest copy in its set. Pick W and R to fit your latency budget.
- **Lost majority stops writes.** A partition leaving no side a majority halts writes. Spread copies across independent racks or zones.
- **Silent stale reads.** W + R of N or less can return stale data without error. Alert on the setting.
- **No ordering.** Overlap does not order concurrent writes. Add version numbers or a consensus protocol.

**Example.** A key has N = 3 copies on A, B and C. With W = 2 and R = 2, 2 + 2 is greater than 3. A write is acknowledged by A at 5 ms and B at 40 ms, so it commits at 40 ms. C is down and misses it. A later read asks B and C, gets version 5 from B and version 4 from C, and returns version 5. With W = 1 the same write commits at 5 ms. A read with R = 1 can then get version 4 from C, since 1 + 1 is not above 3. W = 2 costs 35 ms more than W = 1, varying per write.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a write survive replica C being down without a later read missing it? Step 4 commits on two acks from A and B and never waits for C, and step 8 is safe because any two replicas share at least one that took the write: B holds v5 and C, back up and stale, holds v4."
flowchart LR
    Writer["Client write"]:::ext
    Coord["Coordinator"]
    subgraph Ring["N = 3 replicas, W = 2, R = 2, W + R > N"]
        A[("Replica A")]
        B[("Replica B")]
        C[("Replica C — down during the write")]
    end
    Reader["Client read"]:::ext
    Writer -->|"1 write v5"| Coord
    Coord -->|"2 replicate v5"| A
    Coord -->|"2 replicate v5"| B
    Coord -->|"2 replicate v5, no ack"| C
    A -->|"3 ack"| Coord
    B -->|"3 ack"| Coord
    Coord -->|"4 committed on W = 2"| Writer
    Reader -->|"5 read, asks R = 2"| Coord
    Coord -->|"6 read"| B
    Coord -->|"6 read"| C
    B -->|"7 v5"| Coord
    C -->|"7 v4"| Coord
    Coord -->|"8 return v5, the highest version"| Reader
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What does the client do when fewer than W replicas answer? It treats the result as unknown and retries with the same version; with two acks it commits, and a later read of B and C returns v5."
sequenceDiagram
    autonumber
    participant Cl as Client
    participant A as Node A
    participant B as Node B
    participant C as Node C
    Cl->>A: write v5
    Cl->>B: write v5
    Cl->>C: write v5
    C--xCl: down, no ack
    alt quorum reached (W=2)
        A-->>Cl: ack
        B-->>Cl: ack
        Note over Cl: 2 of 3 acked, commit without waiting on C
        Note over C: C comes back up still holding v4
        Cl->>B: read (R = 2)
        Cl->>C: read (R = 2)
        B-->>Cl: v5
        C-->>Cl: v4
        Note over Cl: return v5, the highest version
    else quorum not reached
        Note over Cl: fewer than W acks, result unknown, retry
    end
```

## Variations
<!--meta block=variations-->

- **Read/write quorum tuning (W + R > N)** — Pick W and R so they sum past N, for example N=3, W=2, R=2. Every read then touches at least one replica that saw the latest write. Holds for strict quorums only; sloppy quorums and concurrent writes break it.
- **Strict or sloppy quorum** — A strict quorum only counts the N designated replicas. A sloppy quorum accepts acks from any reachable node and hands the write off later (hinted handoff), trading strict consistency for availability during a partition.
- **Majority or weighted quorum** — Classic majority gives every replica one vote. A weighted quorum assigns more votes to reliable or well-connected nodes, so the outcome does not hinge on a single flaky one.
- **Flexible / asymmetric quorums** — Decouple the quorum that elects a leader from the quorum that replicates entries, as long as the two still intersect. Shrink the replication quorum to cut write latency. The election quorum must then grow, so electing a leader needs more live nodes.
- **Leader-based consensus (Multi-Paxos, Raft)** — Layer a stable leader and an ordered log on top of the same majority arithmetic. Replicas then agree on what happened and in what order, so quorum becomes full consensus.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Tolerates minority failures without stopping** — with majority quorums, up to floor((N-1)/2) nodes can be down or partitioned; larger W or R tolerates fewer.
- **No single node** is a single point of truth; a stale or failed replica loses to the higher version the quorum returns. A corrupt or lying replica can still win; tolerating f such replicas needs Byzantine quorums (3f + 1 nodes).
- **Consistency and availability are tunable** via W and R, not baked in as an all-or-nothing choice.
- **Correctness rests on simple**, well-understood intersection math, not on trusting any one participant.

### Cons
<!--meta polarity=con-->

- **Majority requires reaching most of the cluster** — a bad enough partition can leave every side short of quorum.
- **Adds write latency**: the request is not done until W replicas answer, not one.
- **Overlap alone gives no ordering** — concurrent conflicting writes still need versioning or a real consensus protocol.
- **Changing cluster membership mid-flight is delicate**; quorum math assumes a known, stable N.
- **W + R > N alone is not linearizable**: a write that reached fewer than W replicas and reported failure can still surface later. Reads racing a write can disagree. Pair quorum with a consensus log for linearizable reads.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Data is replicated across multiple** nodes and no single copy can be trusted alone.
- **You need to survive node** failure or a network partition without halting every write.
- **You can afford the latency** of waiting on more than one acknowledgment per operation.

### Avoid when
<!--meta polarity=avoid-->

- **A single authoritative source of truth already exists** — there is nothing for a quorum to arbitrate.
- **You need strict**, linearizable ordering and have not paired quorum with a real consensus protocol.
- **The added round trips** of touching multiple nodes per write blow your latency budget.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Three copies, W = 2 and R = 2, one per zone.** — You place each key in three zones. Each write needs two acknowledgements and each read needs two answers. One zone can fail and writes still commit. Every read overlaps the latest committed write, so the reader keeps the higher version. Failed or concurrent writes still need versions or a consensus log.
- **A per-query consistency dial in Apache Cassandra.** — Checkout reads and writes use the majority level (QUORUM). With replication_factor 3, 2 + 2 exceeds 3. A reporting scan runs at the one-replica level (ONE) and stays fast because it tolerates stale rows. LOCAL_QUORUM skips the cross-region round trip, so a read in another datacenter can miss the write.
- **Five etcd members holding Kubernetes cluster state.** — Raft commits each write only after three of the five members persist it. Two members can fail and the cluster keeps committing writes. Two sides of a partition cannot both reach three, so only the side with a majority commits. A sixth member would add no tolerance.
- **Version numbers paired with the quorum.** — Two clients write the same key at once, and each write reaches two of three copies. Overlap alone cannot say which write wins. Attach a vector clock so the reader sees the conflict, or route writes through a consensus log so every copy applies one order.

### Bad
<!--meta polarity=bad-->

- **W = 1 and R = 1 on three copies to cut latency.** — Copy C is down. A write commits at 5 ms on copy A. C restarts, a later read lands on it and returns version 4 with no error, because 1 + 1 does not exceed 3. You saved 35 ms per write and got silent stale reads. Alert when W + R is 3 or less.
- **Four members split two and two across two racks.** — A network cut between the racks leaves two members on each side. Neither side has a majority of four. Every write halts until the link heals. The fourth member adds no failure tolerance over three, since both survive only one loss. Run an odd count across independent racks or zones.
- **Growing from three copies to five without retuning W and R.** — Two copies join, and W and R stay at 2. Now 2 + 2 is not greater than 5, so a read can ask two copies that both missed the latest write. Quorum math assumes a known, stable N. Recompute W and R as part of every membership change.
- **Treating W + R > N as linearizable.** — A write reaches one of three copies, falls short of W = 2 and reports failure. A later read that asks that copy surfaces the failed write anyway. Two readers racing a write can also disagree. Pair the quorum with a consensus log when readers must see one agreed order.

## Use cases
<!--meta block=usecases-->

- **Picking one leader from a group of workers.** — Exactly one worker must run the nightly job. A majority vote settles on one leader per term, and a partition yields at most one majority. Pass the term as a fencing token so storage rejects a deposed leader's writes.
- **Holding a lease on a shared resource.** — A service locks a shared resource for a while. Each grant takes a higher number from the consensus log, such as the etcd revision, as its fencing token. Storage that has seen a newer token rejects a write from a holder whose lease has lapsed.
- **Recording a coordinator decision in two-phase commit.** — A coordinator can crash after participants prepare. You store its commit decision in a consensus group, so another node reads it and prepared participants stop blocking.
- **One data set serving fresh and stale-tolerant readers.** — A checkout service needs the latest value while a reporting job accepts older rows. Per-operation W and R let each caller pick its point between fresh reads and fast writes on the same replicas.
- **Writes that must keep flowing during a partition.** — A cart service must accept writes when its designated replicas are unreachable. A sloppy quorum takes acknowledgements from any reachable node and hands the write off later. You give up the overlap guarantee for that window.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal quorum write and read"
// Resolve with the first `need` answers; reject once too few calls are left to reach that number.
// ReplicaClient rejects a call that passes its time limit, so a replica that hangs counts as failed.
function firstN<T>(calls: Promise<T>[], need: number): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const answers: T[] = [];
    let failed = 0;
    const unreachable = () => reject(new Error("quorum unreachable"));
    if (need > calls.length) unreachable();
    for (const call of calls) {
      call.then(
        (answer) => { if (answers.push(answer) >= need) resolve(answers.slice(0, need)); },
        () => { if (++failed > calls.length - need) unreachable(); },
      );
    }
  });
}

// Write: resolve once W replicas acknowledge, without waiting for the rest
// A rejected write may still sit on some replicas: callers must treat failure as unknown and retry idempotently.
async function quorumWrite(replicas: ReplicaClient[], value: Versioned, w: number): Promise<void> {
  await firstN(replicas.map((rep) => rep.write(value)), w);
}

// Read: ask every replica, keep the highest version of the first R answers. W + R > N guarantees
// at least one of them took the latest committed write.
async function quorumRead(replicas: ReplicaClient[], key: string, r: number): Promise<Versioned> {
  const answers = await firstN(replicas.map((rep) => rep.read(key)), r);
  return answers.reduce((a, b) => (b.version > a.version ? b : a));
}

// N=3, W=2, R=2: 2 + 2 > 3
await quorumWrite(replicas, { key: "x", val: 42, version: 5 }, 2);
const latest = await quorumRead(replicas, "x", 2);
```

## In the wild
<!--meta block=wild-->

- **Apache Cassandra** — Dynamo-style since 2008; per-query consistency levels `ONE`, `QUORUM` and `ALL` set W and R against a keyspace `replication_factor`. {#wild-cassandra}
- **Riak** — community-maintained since Basho closed in 2017; Dynamo-style `n_val`, `r` and `w` per bucket, with sloppy quorum and hinted handoff. {#wild-riak-kv}
- **etcd** — graduated project of the Cloud Native Computing Foundation since 2020; holds Kubernetes cluster state and commits each write on a Raft majority. {#wild-etcd}
- **Apache Kafka KRaft** — the only mode since Kafka 4.0 (2025); a Raft quorum of controllers commits cluster metadata, replacing ZooKeeper. {#wild-kafka-kraft}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Replication factor N** — How many replicas hold each key. Larger N tolerates more failures but makes every quorum wider and slower.
- **Write / read quorum sizes (W, R)** — Per-operation consistency levels. Lowering W speeds up writes, but R must rise to keep W + R > N, which slows reads. If R does not rise, reads can be stale. Set them for the guarantee you need, not the strongest available.
- **Election timeout and heartbeat interval** — In leader-based consensus (Raft), set the election timeout well above the heartbeat interval and the network round-trip time (RTT). Otherwise followers time out and start needless elections. Randomize it per follower so split votes stay rare. Keep broadcast time well below election timeout, and election timeout well below mean time between failures.
- **Strict or sloppy quorum (hinted handoff)** — Whether writes may be accepted by any reachable node and handed off later. Sloppy quorum keeps writing during a partition at the cost of temporary inconsistency and a hint backlog to drain afterward.

### Signals to watch
<!--meta polarity=signal-->

- **Write / read latency p99** — An operation is not done until W (or R) replicas answer. Tail latency tracks the slowest replica in the quorum, not the average node.
- **Unreachable / lagging replica count** — How many members are down, partitioned, or behind. Once this reaches floor((N-1)/2) the cluster is one failure away from losing quorum.
- **Leader elections per interval** — In consensus systems, frequent leader changes mean the cluster spends time on elections instead of commits. The cause is often a too-short election timeout or a flaky node.
- **Replication / hint backlog** — How far replicas trail the committed point, or how many hinted writes are queued for handoff. A growing backlog is unflushed inconsistency waiting to surface.

### Failure modes under load
<!--meta polarity=failure-->

- **Split with no majority** — A partition splits the cluster so that no side holds a majority. Writes stall on every side until the partition heals.
- **Election storm** — An election timeout barely above RTT lets transient slowness unseat the leader repeatedly; the cluster flaps between leaders and commit throughput collapses.
- **Stale reads from W + R <= N** — The two quorums no longer always overlap. A read can ask only replicas that missed the latest write and return old data with no error.
- **Hint backlog overrun** — A long partition under sloppy quorum queues hinted writes that cannot be handed back yet. The backlog loads the coordinator and delays convergence when the partition ends.

### Readiness checklist
<!--meta polarity=check-->

- W + R > N holds for each operation that needs the latest write, and each weaker level is a documented choice
- N is odd, so a clean two-way split always leaves one side with a majority. A split into three or more parts can still leave none
- Election timeout is set well above heartbeat interval and worst-case network RTT
- Membership changes are applied one node at a time, never by editing N mid-flight
- Leader-change rate and unreachable-replica count are monitored with alerts

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [CAP Theorem](../../../themes/cap-theorem.md) — Tune the consistency/availability dial with read/write quorums {#fluency-cap-theorem}
- [Consistency & Replication](../../../themes/consistency-and-replication.md) — Agree on writes across a majority {#fluency-consistency-and-replication}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Write-Ahead Log](./write-ahead-log.md) — Replicate the log, commit on a quorum
- [Distributed Lock](./distributed-lock.md) — Holding a lease correctly under failure is one thing a consensus store is used for
- [Make Everything Redundant](../../../principles/redundancy.md) — A quorum is the tie-break that redundancy cannot do without
- [Vector Clock](./vector-clock.md) — Quorum reads can return divergent versions, and vector clocks tell the reader which to keep.
- [Merkle Tree](./merkle-tree.md) — Quorum writes can miss a replica and a Merkle repair closes the gap later.
- [Two-Phase Commit](./two-phase-commit.md) — Consensus can store a two-phase-commit coordinator's decision so its failure no longer blocks prepared participants.
- [Lease](./lease.md) — A consensus-backed store such as etcd grants leases on top of its log; where clocks cannot be bounded, a fencing token that rises on each grant decides instead.
- [Fencing Token](./fencing-token.md) — The term a consensus group gives each leader serves as a fencing token when storage rejects a lower one.
- [Heartbeat](./heartbeat.md) — Election timeout is tuned against the heartbeat interval

**Alternative to**

- [Gossip Protocol](./gossip-protocol.md) — Use consensus when a single agreed value or linearizable read matters
- [CRDT](./crdt.md) — Use agreement when a rule spans replicas; use a conflict-free replicated data type (CRDT) when replicas must keep writing alone.
- [Failover](./failover.md) — When one standby must be promoted and the old primary can be fenced, failover does it without a vote.

**Enables**

- [Leader Election](./leader-election.md) — A majority vote is the building block that lets a group settle on one leader

**Requires**

- [Replication](./replication.md) — Quorums make replicated writes agree

**Prevents**

- [Split-Brain](../../../hazards/split-brain.md) — A partition yields at most one majority, so two leaders cannot both commit

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Spanner, CockroachDB and YugabyteDB commit every write through a majority of replicas, so the region layout you choose sets the commit latency.
- [Relational databases](../../../comparisons/relational-databases.md) — Any CockroachDB node accepts a write and forwards it to the replica in charge of that data. A Raft majority then commits it, so each commit pays for the network.

<!-- relationships:end -->
