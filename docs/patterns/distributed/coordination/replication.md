---
title: Replication
description: Keeps copies of data on multiple nodes for durability and reads
area: distributed-data
owner: Oleksandr Derechei
tags: [replication, availability, durability]
status: stable
aliases: [primary-replica, leader-follower, read replica, master-slave, hot standby, database mirroring]
solves: [one disk died and the only copy of the data went with it, my single database server cannot keep up with the read traffic anymore, users on the other side of the world wait hundreds of milliseconds because there is only one copy, when the database host goes down the whole product is offline until someone restores a backup, restoring from last night backup would lose an entire day of work]
asks: [How do I keep a second live database in sync so it can take over when the main one dies?, What is it called when one node accepts writes and ships its log to others holding the same data?, How do I keep the same data on several computers so nothing is lost if one breaks?, "Should commits wait for a synchronous standby, or do we accept losing the last few writes at failover?"]
---

# Replication

Keeps copies of the same data on multiple machines, so losing one node never means losing the data. Reads can be served from whichever copy is closest or least busy.

## What it is
<!--meta block=description-->

A single copy of data on one machine is lost, or unreachable, when that machine fails. One machine also caps how many reads it can serve. Replication keeps copies on several machines and keeps them current, usually by one leader shipping an ordered log to followers. It buys durability and read capacity, but copies cannot update atomically, so you choose how stale a read may be.

## Explained
<!--meta block=explain-->

Place the copies in different racks or regions. In the common form one leader accepts every write, logs it in order, and ships the log to followers. They apply it in the same order and can take over if the leader dies. Choose it when one host dying would lose data, or when reads have outgrown one machine. If the data itself no longer fits on one machine, you need sharding instead, because copies add no storage or write capacity.

- **Replication lag.** Lag is follower staleness and writes lost at failover. Read your own writes from the leader; use synchronous copies where loss is unacceptable.
- **Failover risk.** Two leaders can both accept writes and diverge (split brain). Fence the old leader (cut it off from writes) and rehearse the switch.
- **No write scale.** Writes still funnel through the leader, so replication does not lift write throughput.

**Example.** A leader takes 500 writes a second and ships them to two followers with 200 ms of lag. A user saves a profile and the next page reads from a follower that is 200 ms behind. The old name shows and the user reports a bug. Reading from the leader for 1 s after a write fixes that. If the leader dies, up to 500 times 0.2, about 100 writes were never copied and are lost. Waiting for one follower to acknowledge each write closes that gap, if failover promotes a follower that holds every acknowledged write. The wait adds the follower's round trip to every write.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a second machine end up holding the same data? The primary orders every write into one log and ships it, and each replica replays that log in the same order. If step 5 waits until a replica confirms the entry, the write survives losing the primary."
flowchart LR
    C["Client"]
    subgraph Ord["One ordered log, replayed on every copy"]
        P["Primary"]
        WAL[("Write-ahead log")]
        RA["Replica A"]
        RB["Replica B"]
    end
    Rdr["Reader"]:::ext
    C -->|"1 write"| P
    P -->|"2 append entry"| WAL
    WAL -->|"3 ship entries in commit order"| RA
    WAL -->|"4 ship entries in commit order"| RB
    P -->|"5 acknowledge the write"| C
    RA -->|"6 serve a read from the copy"| Rdr
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Single-leader (primary-replica)** — One node accepts every write and ships an ordered log to followers. Simple to reason about; followers can lag behind, and a leader failure needs a handover.
- **Multi-leader** — Several nodes accept writes independently and replicate to each other. This is useful across datacenters, but concurrent writes to the same key can conflict and need reconciling.
- **[Leaderless (quorum-based)](./quorum-consensus.md)** — Any replica accepts reads and writes, with no single leader ordering them. Overlapping read and write quorums make a read meet a replica holding the latest acknowledged write. Read repair (fixing stale copies on read) or background anti-entropy (comparing copies) converges the rest.
- **Cascading (chained) topology** — A follower re-serves the log onward to further followers instead of every copy streaming from the leader. The leader pays for one connection rather than N. A distant site pulls one wide area network (WAN) stream and fans it out locally. Every relay adds a lag hop, and the relayed leg is normally asynchronous. So a copy two hops out trails more than the leader's own numbers suggest.
- **Synchronous or asynchronous** — Synchronous replication waits for a replica's acknowledgment before confirming a write — safer, slower, less available under a partition. Asynchronous confirms immediately and risks losing the most recent writes on failover.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Survives node, disk, or availability-zone failure**; with synchronous acknowledgment no acknowledged write is lost if you promote a copy that confirmed it. With async the newest writes can be.
- **Scales read traffic horizontally** by fanning reads out across replicas.
- **Lets you place a copy near each population of readers**, cutting read latency; writes still travel to the leader.
- **A live standby can be promoted in seconds**, once the old leader is fenced, instead of restoring from backup.

### Cons
<!--meta polarity=con-->

- **Replicas can lag**, so a read may return data that is already stale.
- **More copies mean more storage** and steady network cost to keep them in sync.
- **Failover has to elect** a new leader and reconcile any writes that never fully replicated.
- **Does not help write throughput** — writes still funnel through however many leaders you allow.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Survive losing one node** — losing one node must not lose acknowledged data; that needs synchronous acknowledgment.
- **Reads outgrow one node** — read traffic outstrips what one node's disk and CPU can serve.
- **Readers are geographically spread** and latency to a single copy matters.

### Avoid when
<!--meta polarity=avoid-->

- **Dataset too big for one node** — it exceeds what any single node can hold; that is a job for [Sharding](../routing/sharding.md), not more copies.
- **Every reader must see** the absolute latest write and cannot tolerate any lag — read from the leader or through a consensus read. Synchronous replication keeps acknowledged writes through failover but does not make follower reads current.
- **A single instance with regular** backups already meets your durability bar — replication adds operational cost you do not need yet.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Pin a user's reads to the leader right after a write** — Followers trail the leader by 200 ms. A profile read just after a save shows the old name. Send that user's reads to the leader for 1 s after each write. Set the window above the worst lag you measure, and keep the write time in the session, not one server's memory.

  ```typescript
  const STICKY_MS = 1_000;

  function pickNode(session: Session): Db {
    const t = session.lastWriteAt ?? 0;
    return Date.now() - t < STICKY_MS ? leader : anyFollower();
  }

  async function saveProfile(session: Session, p: Profile) {
    await leader.write(p);
    session.lastWriteAt = Date.now();
  }
  ```

- **Wait for a standby when an acknowledged write must survive** — A single-writer database confirms an append, then fails over. With a synchronous standby the leader replies only once the standby has the write, so promotion loses nothing acknowledged. You pay one round trip per write, and a stalled standby stalls writes: keep a second candidate and alert on in-sync replica count.

- **Copy a hot entry instead of splitting it** — One key draws more reads than a node can serve. Partitioning cannot split one key. Replicate that entry across N nodes and spread its reads over the copies. Read capacity grows roughly with N, but each update must reach all N copies, so a reader may briefly see the old value. A key that is also written often gains little.

- **Chain a distant region off one follower** — A second region needs several replicas. Streaming each from the leader costs N wide area network connections. Let one follower there pull a single stream and re-serve it locally. Each relay adds a lag hop, and a dead relay starves its region until repointed, so alert on far-end lag.

### Bad
<!--meta polarity=bad-->

- **Adding replicas to fix a full disk or a write bottleneck** — The dataset outgrows one node, so the team adds two followers. Every follower holds the whole dataset, so each one fills just as fast, and every write still funnels through the leader. Copies add read capacity and durability, never storage or write capacity. Split the data with sharding, then replicate each shard for safety.
- **Promoting a follower without fencing the old leader** — The leader stalls, a follower is promoted, and the old leader wakes up still accepting writes. Two leaders now take writes for the same keys, and their histories diverge into a split brain that someone must reconcile by hand. Fence the old leader before promotion.
- **Reading from async followers where a stale value does damage** — A checkout service checks stock on a follower that lags the leader. The follower still shows the last unit, so two orders claim it. Send any read that gates a decision to the leader, and make the claim one conditional write there: decrement only if stock is above zero.
- **Letting an orphaned replication slot fill the primary's disk** — PostgreSQL keeps write-ahead log for a standby's slot until that standby consumes it. A retired standby's slot is left behind, so the primary keeps every segment until the disk fills and writes stop. Drop the slot on retirement.

## Use cases
<!--meta block=usecases-->

- **A read-heavy service with one write path** — A storefront serves far more reads than writes, and the reads outstrip one node's disk and CPU. Send writes to the leader and spread reads across followers, accepting a short lag on catalog pages.
- **Readers spread across regions** — Users on several continents read the same data. A round trip to one region is the slowest part of each page. Place a copy near each population; reads get local latency while writes still travel to the leader.
- **A fail-closed component that cannot be down long** — Some rate limiters reject traffic when their store is unreachable. A store outage is then a site outage. A live replica that can be promoted in seconds, once the old leader is fenced, keeps that window short.
- **A cache tier that favours latency over the newest value** — A distributed cache must answer fast and stay up when a node dies. Asynchronous copies keep the write path short, and you accept that a failover may drop the last few writes the cache can rebuild.
- **Each shard of a partitioned store** — Once data is split across shards, losing any one host loses that slice. Replicate every shard so a host failure costs a node, not a portion of the dataset.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a single writer shipping its flow log to a synchronous standby"
// A flow's state transition is one log entry. The writer acknowledges only
// after the standby has it, so promoting that standby never loses a transition
// the caller was told had committed. Start with an empty standby.
// Sketch limits: no ack timeout, so a down standby blocks writes; a failed
// standby ack leaves the entry in the primary log only, so later writes can
// throw "gap in log"; attach must not run while a write is pending, or the
// replayed entry makes apply throw "gap in log"; `void` leaves a throwing
// async reader's rejection unhandled: Node 15+ exits.
interface LogEntry { seq: number; flowId: string; state: string }

class Primary {
  private log: LogEntry[] = [];
  private readers: Replica[] = [];              // asynchronous, may lag
  constructor(private standby: Replica) {}      // synchronous, in-region
  async write(flowId: string, state: string): Promise<void> {
    const entry: LogEntry = { seq: this.log.length, flowId, state };
    this.log.push(entry);
    await this.standby.apply(entry);                   // the ack waits here
    for (const r of this.readers) void r.apply(entry); // ship in commit order
  }
  attach(reader: Replica): void {
    this.log.forEach((e) => void reader.apply(e));     // catch up first
    this.readers.push(reader);
  }
}
class Replica {
  private flows = new Map<string, string>();
  private lastSeq = -1;
  async apply(e: LogEntry): Promise<void> {
    if (e.seq !== this.lastSeq + 1) throw new Error("gap in log");
    this.flows.set(e.flowId, e.state);
    this.lastSeq = e.seq;
  }
  read = (flowId: string) => this.flows.get(flowId); // an async reader may lag
}
```

## In the wild
<!--meta block=wild-->

- **PostgreSQL streaming replication** — since 9.0 (2010); ships the write-ahead log to read-only hot standbys. `synchronous_standby_names` (9.1, 2011) picks which must acknowledge a commit. {#wild-postgresql-streaming-replication}
- **MongoDB replica sets** — since 1.6 (2010); members elect a primary and secondaries replay its oplog. An election replaces a failed primary without an operator. {#wild-mongodb-replica-sets}
- **Apache Kafka** — since 0.8 (2013); followers fetch each partition leader's log, and only the in-sync replica set counts toward a commit. {#wild-apache-kafka}
- **Apache Cassandra** — open source since 2008; leaderless, and a per-request consistency level such as `QUORUM` sets how many replicas must answer. {#wild-apache-cassandra}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **acknowledgment level** — how many replicas must confirm before a write returns. Kafka uses \`acks=all\` with \`min.insync.replicas\`, and MongoDB uses write concern \`majority\`. In Postgres, \`synchronous_standby_names\` sets which standbys and how many. If it is empty, a commit waits for none. \`synchronous_commit\` sets how far each must get with the entry. Its values \`local\` and \`off\` wait for no standby. All control the same trade-off: commit latency and availability against durability of the newest writes
- **replication factor** — how many copies exist, and across which failure domains. Three is the common floor, because with two the first failure leaves you running unreplicated
- **read routing** — whether reads may hit followers, such as MongoDB read preferences. Replica reads give more throughput, but the data can be stale. Decide per query, not once per system
- **failover policy** — automatic election recovers in seconds but needs fencing of the old leader, or two nodes both believe they are primary. Kafka \`unclean.leader.election.enable\` decides whether an out-of-sync replica may lead and drop writes
- **log retention for catch-up** — how much log the leader keeps for lagging followers. Too little and a slow replica must be rebuilt from scratch. Too much, or a log pinned by a dead replica slot, and the leader disk fills

### Signals to watch
<!--meta polarity=signal-->

- **replication lag per replica** — in bytes or seconds. It is the staleness of follower reads. Under async replication it is also the size of your data-loss window on failover
- **in-sync replica count** — how many copies are currently keeping up. When it drops to the acknowledgment threshold, the next failure either blocks writes or loses them
- **retained log size on the leader** — grows when a follower falls behind or dies with a retention slot open. Alert on it before the disk fills
- **leader elections per day** — elections should be rare events you can explain; unexplained ones mean a flapping network or an overloaded leader

### Failure modes under load
<!--meta polarity=failure-->

- **split brain** — a partitioned old leader keeps accepting writes while a new one is elected. Without fencing or quorum both sides diverge, and reconciliation discards some acknowledged writes
- **failover data loss under async** — the leader dies with acknowledged writes not yet shipped. The promoted follower never saw them, so clients were told that lost data had committed
- **read-your-writes violation** — a user writes to the leader and reads the change back from a lagging follower, where it is missing. The user reports that the save failed
- **disk-full from a pinned log** — the slot or position of a decommissioned replica still pins retention. The leader keeps log for a follower that will never return, until the leader's disk fills

### Readiness checklist
<!--meta polarity=check-->

- measure and alert on replication lag — under async replication it is the size of your data-loss window
- practice failover deliberately in business hours; the first promotion should not happen during the outage
- fence the old leader before promoting a new one — never let two primaries live at once
- decide explicitly which reads may go to replicas; a default of any-replica quietly breaks read-your-writes
- clean up replication slots and offsets for decommissioned replicas, and monitor retained log on the leader

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [System Design Interview](../../../themes/system-design-interview.md) — Redundancy behind fault tolerance and read scaling {#fluency-system-design-interview}
- [CAP Theorem](../../../themes/cap-theorem.md) — The copies whose agreement CAP is about {#fluency-cap-theorem}
- [Scalability](../../../themes/scalability.md) — Scale reads with copies {#fluency-scalability}
- [Consistency & Replication](../../../themes/consistency-and-replication.md) — The copies to keep in agreement {#fluency-consistency-and-replication}
- [Scaling Reads](../../../themes/scaling-reads.md) — Multiply read capacity with follower copies {#fluency-scaling-reads}
- [Scale Units & Stamps](../../../themes/scale-units-and-stamps.md) — Keep the shared tier alive when a region is lost {#fluency-scale-units-and-stamps}
- [Data Platform](../../../themes/data-platform.md) — Where the copies live, and who is allowed to write {#fluency-data-platform}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Design to Scale Out](../../../principles/scale-out.md) — Read copies let readers scale out while writes stay single
- [Consistent Hashing](../routing/consistent-hashing.md) — Place primary and replicas around the ring
- [Sharding](../routing/sharding.md) — Partition for scale, replicate each shard for safety
- [Read-Through](../../caching/read-through.md) — A read-through cache can load its misses from a follower to spare the leader, but it can then keep a stale value
- [Gossip Protocol](./gossip-protocol.md) — Leaderless stores gossip membership and repair replicas in the background
- [Make Everything Redundant](../../../principles/redundancy.md) — Replication is this principle applied to data
- [Build for the Needs of the Business](../../../principles/build-for-business.md) — Synchronous or asynchronous replication decides how much data a failover can lose and what each write costs
- [Leader Election](./leader-election.md) — Picks the leader that orders writes and the follower promoted at failover
- [Regions & Availability](../../../capabilities/regions.md) — Where replicas sit decides which failures they survive
- [Write-Through](../../caching/write-through.md) — Write-through gives each node's cache a synchronous write path
- [Stateless Service](../routing/stateless-service.md) — Replicating the store is what keeps a stateless tier available.
- [Distributed Cache](../../caching/distributed-cache.md) — Replicated stores serve as the shared cache tier

**Enables**

- [Quorum & Consensus](./quorum-consensus.md) — Quorums make replicated writes agree
- [Geode](../routing/geode.md) — What makes each geographical node able to answer any request, not just local ones
- [Vector Clock](./vector-clock.md) — Replicas that take writes independently need a way to tell stale versions from concurrent ones.
- [CRDT](./crdt.md) — Replicas that accept writes need a merge rule, and a conflict-free replicated data type (CRDT) supplies it.
- [Merkle Tree](./merkle-tree.md) — Copies drift, and a Merkle tree finds where.
- [Failover](./failover.md) — Failover is what makes the copies useful when the primary dies.
- [Hedged Request](../resilience/hedged-request.md) — Hedged requests use replicas to dodge a slow copy

**Requires**

- [Write-Ahead Log](./write-ahead-log.md) — Ship the log to bring replicas up to date

**Often confused with**

- [Sharding](../routing/sharding.md) — Split data vs. copy data

**Prevents**

- [Hot Key](../../../hazards/hot-key.md) — Replicate the hot entry across nodes and spread reads over the copies
- [Busy Database](../../../hazards/busy-database.md) — Read replicas offload read-only statements from a busy store; write-path work stays on the primary
- [Hot Partition](../../../hazards/hot-partition.md) — Replicas spread reads of a hot value, not its writes

**Exposed to**

- [Split-Brain](../../../hazards/split-brain.md) — Replicas that each accept writes after a cut link can diverge into two histories.

**Demonstrated by**

- [Bitly](../../../designs/bitly.md) — Bitly keeps a replica of its 500 GB store for availability
- [Distributed Rate Limiter](../../../designs/distributed-rate-limiter.md) — master-replica replication supplies the fast failover a fail-open limiter needs to keep its unchecked window short
- [Facebook News Feed](../../../designs/fb-news-feed.md) — copying hot objects on top of sharding is the design's answer to a hot key — 4 copies split its reads with no coordination
- [Google News](../../../designs/google-news.md) — surviving a node loss by copying the article store to a synchronous standby is replication doing its job
- [Gopuff](../../../designs/gopuff.md) — the leader-plus-replica read/write split is replication used to scale a read-heavy workload
- [YouTube](../../../designs/youtube.md) — copying only masters and rows to a second Region, and rebuilding the rest, is replication priced against durability
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — synchronous chosen over asynchronous because the fact an async replica could drop is the append already promised to a client

**Implemented by**

- [Storage](../../../capabilities/storage.md) — Cloud storage exposes this as a redundancy tier rather than something you operate.
- [Databases](../../../capabilities/databases.md) — Managed database services run this for you; you choose the topology, not the mechanism.
- [Relational databases](../../../comparisons/relational-databases.md) — How each relational engine replicates for read scale.
- [Key-value & cache stores](../../../comparisons/key-value-stores.md) — Cassandra's tunable leaderless quorum against the asynchronous primary-replica of Redis, compared on what a lost node costs.

<!-- relationships:end -->
