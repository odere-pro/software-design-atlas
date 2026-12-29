---
title: Leader Election
description: "Exactly one node coordinates, and the group agrees who"
area: distributed-coordination
owner: Oleksandr Derechei
tags: [coordination, availability]
status: stable
aliases: [master election, leader selection, primary election, singleton election, active-passive failover]
solves: [I scaled to three replicas and now my nightly job runs three times, when the box that runs the scheduler dies nothing happens until someone restarts it by hand, two nodes both think they are in charge and are writing conflicting data, I need exactly one worker to own this queue but I do not want to hardcode which machine it is, failover currently means paging a human at 3am to promote a replica]
asks: ["How do I make sure only one of several identical instances runs the scheduler, with automatic takeover if it crashes?", What is it called when a group of equal servers votes for one of them to be the boss?, "How do a few computers pick one to be in charge, and pick again if it breaks?", Should our replicas compete for a renewable lease with fencing tokens so a GC-paused coordinator cannot cause split brain?]
---

# Leader Election

Exactly one node in the cluster acts as coordinator at any moment. Every peer runs the same protocol to agree on who that is, so writes, scheduling and partition ownership never contend for the job.

## What it is
<!--meta block=description-->

Leader election lets a group of equal nodes agree on one of themselves for a job that is only correct when one node does it. It needs no operator and no fixed owner. Survivors notice a dead leader and pick a new one. A paused leader can wrongly believe it still leads. So each leadership carries a rising term number (a counter that grows with every election), and the resource being written rejects any stale term.

## Explained
<!--meta block=explain-->

Leader election lets a group of equal nodes pick one of themselves for a job that is only correct when one node does it. The nodes vote, or race for a time-limited lock, and one wins. When the leader dies, the survivors notice and pick a replacement, so nobody is paged to promote one by hand. Choose it over naming a fixed owner when that owner must survive the loss of its machine. A paused leader can lose the role without knowing, and then two nodes both write. That is split brain. Give each leader a rising term number. Make the resource keep the highest term it has seen and reject older ones atomically with each write.

- **One bottleneck.** Everything the leader owns funnels through one process. Shard the job across several leaders if it saturates.
- **Wrong timeouts.** A short timeout lets a pause unseat a healthy leader. Size above typical pauses and round trips; the term check covers rarer ones.
- **Hard to prove.** A hand-written protocol is yours to verify. Lean on a coordination service and own that dependency.

**Example.** Five nodes compete for a lease (a lock that expires) that lasts 15 s and is renewed every 5 s. Node 1 leads with term 7 and then freezes for 20 s in a garbage-collection pause. At 15 s the lease expires, node 3 wins with term 8, and the job continues with no human involved. At 20 s node 1 wakes, still believes it leads, and writes with term 7. Storage has seen term 8 and rejects it. The cost is the gap: after a real crash there is up to 15 s with no leader. A 3 s lease renewed every 1 s would shorten that gap, but a 4 s pause would unseat a healthy leader.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a group of equal nodes end up with exactly one doing the job? Node A wins the term (1, 2), and B and C watch its lease (3, 4) while A renews it (6). An expired lease opens the next election. Every write carries the term (5), so the downstream store can reject a replaced leader."
flowchart LR
    subgraph Peers["The peer group — equal until one holds the term"]
        A["Node A"]
        B["Node B"]
        C["Node C"]
    end
    Lease[("Lease and term store")]
    Down[("Downstream store")]:::ext
    A -->|"1 claim leadership for term 7"| Lease
    Lease -->|"2 granted, nobody else holds it"| A
    B -->|"3 watch for lease expiry"| Lease
    C -->|"4 watch for lease expiry"| Lease
    A -->|"5 write, stamped with term 7"| Down
    A -->|"6 renew before the TTL runs out"| Lease
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How does a node move between follower, candidate and leader in Raft, which uses heartbeats and votes in place of a lease store? A follower that stops hearing from the leader becomes a candidate, requests votes, and wins the term with a majority. After a split vote it tries again in a new term; any node that sees a higher term steps back down."
stateDiagram-v2
    [*] --> Follower: node starts
    Follower --> Candidate: election timeout, no heartbeat
    Candidate --> Leader: majority votes for this term
    Candidate --> Candidate: split vote, timeout, new term
    Candidate --> Follower: rival won this term, or higher term discovered
    Leader --> Follower: higher term discovered
    Follower --> [*]: node stops or crashes
    Leader --> [*]: node stops or crashes
    Candidate --> [*]: node stops or crashes
    note right of Follower: waits for a heartbeat from the leader
    note right of Candidate: requests votes for its term
    note right of Leader: sends heartbeats, serializes writes
```

## Variations
<!--meta block=variations-->

- **Bully algorithm** — Any node that notices a dead leader starts an election among the nodes with higher IDs. The highest live ID wins and announces itself; lower-ID nodes yield. Simple, but chatty: a recovering high-ID node can trigger repeated re-elections. It assumes a reliable failure detector, so a partition can give it two leaders.
- **Ring algorithm (Chang-Roberts)** — An election message circulates a logical ring of nodes. Each node forwards the higher of its own ID and the ID it received. A node that receives its own ID back has won. It then sends an elected message round the ring.
- **[Quorum & Consensus](./quorum-consensus.md)** — Term-based voting. Raft elects by randomized timeouts and a majority vote; Multi-Paxos uses ballot numbers to pick a distinguished proposer. A candidate needs a majority quorum before it may act as leader.
- **[Gossip Protocol](./gossip-protocol.md)** — Gossip spreads liveness, and can announce the elected leader, peer-to-peer instead of through heartbeats to every node. This suits large, high-latency clusters but converges more slowly. Gossip does not elect: a separate rule or consensus step must still pick one leader and issue terms.
- **Lease-based external election** — Delegate the decision to a coordination service (ZooKeeper, etcd, Consul). A node holds leadership only while it can renew a time-bound lease, so a crashed leader's slot expires on its own. In ZooKeeper each contender creates an ephemeral sequential znode, and the lowest number leads. Each contender watches only the znode numbered just below its own, so a leader's crash wakes one node, not every contender.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Serializes coordination through one node**, so contending replicas never need to fight over the same write.
- **Automatic failover** — the group detects a dead leader and elects a fresh one without an operator.
- **Once elected, the leader decides** without a per-request vote, but writes still carry a term and may wait on quorum replication.
- **Well-studied algorithms** (Raft, Paxos, ZooKeeper Atomic Broadcast (ZAB)) come with published correctness proofs.

### Cons
<!--meta polarity=con-->

- **The elected leader is a bottleneck** and a single target for load on everything it owns.
- **Split brain is a real risk under partitions** — needs terms, epochs, or fencing tokens to rule out.
- **Flaky networks or long pauses cause election churn**, repeatedly disrupting an otherwise-healthy leader.
- **Getting the protocol right** — timeouts, quorum sizes, fencing — is genuinely hard to do from scratch.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several replicas exist**, but exactly one must issue writes, run a scheduled job, or own a partition.
- **You need automatic failover** with no human deciding who takes over next.
- **Serializing through a leader** is cheaper than having every node coordinate with every other on each write.

### Avoid when
<!--meta polarity=avoid-->

- **A single always-on process is acceptable** — a static, manually assigned owner needs no election.
- **Work can be sharded so nodes never compete** for the same duty in the first place.
- **Idempotent, at-least-once processing is good enough** — sidestep exclusive ownership entirely.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Lease plus term check through a long pause** — Five nodes compete for a 15 s lease renewed every 5 s. Node 1 leads with term 7, then freezes for 20 s. At 15 s node 3 wins term 8 and the job carries on. Node 1 wakes and writes with term 7, and storage rejects it because it has seen term 8. Pair the election with a [fencing token](fencing-token.md), so a deposed leader's late write fails instead of corrupting data.

  ```typescript
  // A stand-in for a stored column: keep it in the same durable store and transaction as
  // the value, because a restart that resets it accepts old terms.
  let highestTerm = 0;

  function write(term: number, value: string): void {
    // check, update and store in one transaction
    if (term < highestTerm) throw new Error(`stale term ${term}`);
    highestTerm = term;
    store(value);
  }
  ```

- **One runner for a scheduled job** — Several replicas each carry a cleanup job. Two runs at once scan the same large table twice and wait on each other's row locks. Run the job only on the elected leader. Stamp its deletes with the leader's term, so a paused former leader's run is rejected. If the leader crashes, a survivor takes the role once the [lease](lease.md) expires. The [sweep](sweeper.md) is then late by one lease interval, not skipped.

- **A leader per partition, not one for the cluster** — One leader for the whole cluster takes every write, so it saturates first. Elect a separate leader for each partition. Each leader serializes writes for its own slice, and the load spreads across nodes. A dead leader then stalls one partition while it is replaced, not every write.

- **Campaign through a coordination service** — A hand-written protocol of timeouts, quorum sizes and fencing is yours to prove correct. Campaign instead on a lease-bound key in etcd, or contend for a Lease object as Kubernetes controllers do. Leadership lapses on its own when the lease is not renewed. You own one dependency in return, and its outage blocks every election.

### Bad
<!--meta polarity=bad-->

- **Promotion on a missed heartbeat alone** — A standby stops hearing the leader's [heartbeat](heartbeat.md) and promotes itself, with no term on its writes. The old leader was only paused or cut off, so it keeps writing too. Two nodes now accept writes for the same data, which is [split brain](../../../hazards/split-brain.md). Give every leader a rising term and make the resource reject older ones.
- **A lease shorter than the pauses it must survive** — A 3 s lease renewed every 1 s shortens the leaderless gap after a crash. A 4 s garbage-collection pause then unseats a healthy leader, and every such pause starts a fresh election. On a flaky network the group churns and does less work than one stable leader would. Size the lease above typical pauses and round trips, watch the renewal margin, and let the term check cover rarer ones.
- **Bully election on a network that partitions** — Once the current leader looks unreachable, the highest ID that still answers wins. The algorithm trusts its failure detector, so a partition gives each side its own highest ID and two leaders. A recovering high-ID node also forces repeated re-elections. Use a majority [quorum](quorum-consensus.md) instead: only one side of a partition can hold a majority.
- **Electing a leader for work that needs none** — A team elects one consumer to process every event, though handling each event twice is harmless. All events now wait on one node, and its failure stops the stream until a new leader wins. Shard the work so nodes never compete, or accept at-least-once processing, and drop the election. See [minimize coordination](../../../principles/minimize-coordination.md).

## Use cases
<!--meta block=usecases-->

- **One writer per partition** — Several replicas hold a partition, and two writers would diverge. Elect one to take the writes and let the rest follow. Each write carries the leader's term and the replicas reject an older term, so a replaced leader's writes never reach the data.
- **A scheduled job across many replicas** — Every replica ships the same [scheduler](../../concurrency/scheduling.md), but the job must run once per period. Run it only on the leader and fence its writes with the term. Record the finished period in the same transaction as those writes. A new leader checks that record first, so it repeats no finished run.
- **Failover nobody is paged for** — The node that owns a duty dies at night. The survivors notice through missed heartbeats and elect a replacement under a higher term. No operator chooses who takes over, and the old owner's late writes are rejected.
- **Active-passive controllers** — Several copies of a controller run for availability, but only one may reconcile. Have them contend for a lease, so a standby takes over when the active copy stops renewing.
- **One scheduler that survives its machine** — A pipeline's scheduler must run alone, but a single deployed copy dies with its machine. Have the copies take a lease. A crashed scheduler then costs one lease interval of delay, not a stopped pipeline, as in the [identity verification design](../../../designs/persona-identification.md).

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a lease-based elector"
interface LeaseStore {
  acquire(nodeId: string, ttlMs: number): Promise<number | null>;
  renew(nodeId: string, ttlMs: number): Promise<number | null>;
}

class LeaderElector {
  private term: number | null = null;
  private until = 0; // local lease deadline

  constructor(
    private readonly store: LeaseStore,
    private readonly nodeId: string,
    private readonly ttlMs = 5_000,
  ) {}

  async tryBecomeLeader(): Promise<boolean> {
    const sentAt = Date.now(); // the lease runs from the request, not the reply
    this.term = await this.store.acquire(this.nodeId, this.ttlMs);
    this.until = sentAt + this.ttlMs;
    return this.term !== null;
  }

  // Call on an interval of about ttlMs / 3, so one missed renewal does not lose the lease.
  async renew(): Promise<void> {
    if (this.term === null) return;
    const sentAt = Date.now();
    this.term = await this.store.renew(this.nodeId, this.ttlMs); // null: lease lost, step down
    this.until = sentAt + this.ttlMs; // a throw or a hang leaves the old deadline
  }

  // Stamp every write with currentTerm; the resource must reject older terms.
  get currentTerm(): number | null { return this.term; }

  // Steps down at the deadline even when the store is unreachable.
  // A pause can still make it stale, so never trust it alone.
  get leading(): boolean { return this.term !== null && Date.now() < this.until; }
}
```

## In the wild
<!--meta block=wild-->

- **Apache ZooKeeper** — active; its election recipe of ephemeral sequential znodes, lowest number leads, runs in Curator's LeaderLatch and Solr's LeaderElector {#wild-zookeeper}
- **etcd** — Raft-backed v3 election API (Campaign, Resign); a candidate's key is attached to a lease, and leadership passes on when the lease expires {#wild-etcd}
- **Kubernetes** — stable coordination.k8s.io/v1 Lease; kube-controller-manager and kube-scheduler run active-passive on it, but the client-go election does not fence a stale holder {#wild-kubernetes}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **lease time to live (TTL) / session timeout** — how long a lease or session lives before it expires. Examples are the etcd lease TTL, the ZooKeeper session timeout and Kubernetes leaseDurationSeconds. Short means faster failover but more false failovers; long means the opposite.
- **renewal interval** — how often the leader renews its lease or heartbeats. Keep it well under the TTL so one missed renewal does not lose leadership on ordinary jitter. The Kubernetes leaderelection package calls it retryPeriod; its renewDeadline is how long the leader keeps retrying before it gives up.
- **election timeout** — how long a follower waits without hearing from a leader before it starts an election. In Raft it is randomized across a range, so peers do not all campaign at once and split the vote.
- **quorum size** — the majority a candidate must win to lead. Run three or five voters: three survive one failure and five survive two. A fourth voter adds cost and no tolerance
- **fencing token / term** — the rising epoch stamped on every action the leader takes. Downstream stores reject any term older than the highest they have seen, so a stale leader cannot overwrite the new leader's work.

### Signals to watch
<!--meta polarity=signal-->

- **election rate** — how many elections happen per hour or day. Leadership changes are normally rare. An unexplained climb often points to an unstable network or an overloaded leader that loses its lease
- **leaderless gap** — the time the group spends with no recognized leader during a failover. Work that needs exactly one owner stalls for that time
- **lease-renewal margin** — how close each renewal runs to the TTL. If renewals keep landing near the deadline, one more pause makes a healthy leader lose its lease
- **quorum member health** — how many voters are currently reachable. Below a majority, no leader can be elected, so a falling count warns of a total stall

### Failure modes under load
<!--meta polarity=failure-->

- **split brain** — after a partition or a long garbage-collection (GC) pause, a stale leader keeps acting although the group has elected a new one. Without a fencing token both write, and you must discard someone's work to reconcile.
- **election churn** — timeouts shorter than real network jitter make followers time out and re-elect again and again. Each round unseats a healthy leader and stalls work
- **quorum loss stalls writes** — too many voters become unreachable, so no majority can form. The group cannot elect a leader, and every operation that needs one blocks until quorum returns

### Readiness checklist
<!--meta polarity=check-->

- Tie every leader action to a fencing token or term that downstream validates — never trust an I-am-leader flag on its own
- Set the lease TTL with margin above typical pauses and network round trips, and let the term check fence the rare longer pause
- Run an odd number of voters and monitor quorum health, since losing a majority stalls elections entirely
- Rehearse failover and a partition. Have the new leader register its term at every downstream store first, then confirm that each store rejects the old term
- Alert on election frequency — elections should be rare and each one explicable

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [CAP Theorem](../../../themes/cap-theorem.md) — A single writer trades availability for consistency {#fluency-cap-theorem}
- [Consistency & Replication](../../../themes/consistency-and-replication.md) — Serialize writes through one node {#fluency-consistency-and-replication}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Gossip Protocol](./gossip-protocol.md) — Gossip spreads the member list; the election then picks one leader from those members
- [Scheduling](../../concurrency/scheduling.md) — A singleton scheduler runs only on the elected leader
- [Sweeper](./sweeper.md) — a scheduled sweep runs on one elected runner to save duplicate work, while its guarded writes keep an overlap safe
- [Make Everything Redundant](../../../principles/redundancy.md) — Election is redundancy applied to the coordinator itself
- [Conditional Write](./conditional-write.md) — The term check is a conditional write
- [Failover](./failover.md) — Failover is the act of moving the leader role to a standby once the old leader is gone.
- [Lease](./lease.md) — Election commonly hands out the leader role as a lease that must be renewed.
- [Fencing Token](./fencing-token.md) — Election grants the role; a rising fencing token makes a deposed leader's late writes fail.
- [Replication](./replication.md) — Replication gives the elected leader followers to lead and a log to resume from

**Alternative to**

- [Minimize Coordination](../../../principles/minimize-coordination.md) — A leader is coordination you accept when partitioning will not work
- [Sharding](../routing/sharding.md) — Shard the duty so nodes never compete for it
- [Vector Clock](./vector-clock.md) — Where there is no single leader, a vector clock tells concurrent writes apart.

**Requires**

- [Quorum & Consensus](./quorum-consensus.md) — The group needs a way to agree on one member, and a majority vote is that agreement
- [Heartbeat](./heartbeat.md) — Election needs a timely signal that the leader is gone before it can start a new one.

**Often confused with**

- [Distributed Lock](./distributed-lock.md) — Both grant a single owner — election picks a role holder, a lock guards a resource

**Prevents**

- [Split-Brain](../../../hazards/split-brain.md) — Promotion on timeout alone is exactly what produces two leaders

**Exposed to**

- [Clock Skew](../../../hazards/clock-skew.md) — Lease expiry is judged by local clocks

**Demonstrated by**

- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — The recovery scheduler holds a lease, so another copy takes over when it crashes. Each of its writes checks the lease token.

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Managed engines do this internally on failover.

<!-- relationships:end -->
