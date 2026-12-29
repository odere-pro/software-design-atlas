---
title: Gossip Protocol
description: Nodes spread state by talking to a few random peers
area: distributed-coordination
owner: Oleksandr Derechei
tags: [coordination, availability]
status: stable
aliases: [epidemic protocol, epidemic algorithm, SWIM, rumor mongering]
solves: [every node telling every other node about changes makes the connection count explode, when the machine that broadcasts membership dies nobody learns who is still alive, nodes join and leave constantly and my static config file cannot keep up, I need to detect dead machines without one central health checker becoming a bottleneck, my cluster grew to hundreds of nodes and keeping everyone informed now costs more than the actual work]
asks: [How do I share cluster membership among a thousand servers without any coordinator?, What is it called when servers pass news to a few random neighbours until the whole cluster has heard it?, How can many computers all learn some news if each one only tells a few others?, "How do clusters propagate membership and failure suspicion peer to peer, and how do I tune fanout?"]
---

# Gossip Protocol

News from one node spreads, epidemic-style, through the whole cluster in a handful of rounds — no coordinator and no broadcast storm.

## What it is
<!--meta block=description-->

A gossip protocol spreads membership and state changes through a large cluster with no coordinator. Each round, every node swaps what it knows with a few random peers, and whoever learns something passes it on. An update reaches everyone in about log N rounds, not instantly, and nothing is guaranteed or ordered. Cassandra, Consul and Serf use it for membership and failure detection.

## Explained
<!--meta block=explain-->

In a gossip protocol, every node regularly picks a few random peers and swaps what it knows with them. News spreads through the cluster like a rumour, with no central broadcaster. Each node merges what it hears and passes it on in its next round. The work spreads evenly, and nodes can join or die mid-round. An update reaches everyone in rounds that grow with the logarithm of the cluster size. Choose it when membership changes fast and a view a few rounds stale is acceptable. The alternatives are one node telling all N peers, or an N-squared mesh of links.

- **No guarantees.** A slow node can lag by rounds and conflicts need a merge rule you supply.
- **Constant chatter.** Anti-entropy rounds, which compare full state, send even when nothing changed. Keep fanout (peers per round) and interval just high enough.
- **Flapping.** A failure timeout below the longest pause makes healthy nodes look dead. Set it above that pause.

**Example.** A cluster has 1,000 nodes, each pushing to 1 random peer per second. One node learns that node 42 left. The informed set roughly doubles each round at first, so after about 10 seconds more than half the nodes know. The last ones hear about 8 seconds later. Telling 3 peers a round informs more than half in about 5 rounds. Push-pull converges faster. Every node sends 1 message a second even when nothing changed, so the cluster carries 1,000 messages a second as steady chatter. With a 5 s failure timeout, a node paused for 8 s by garbage collection is declared dead and then returns. Set the timeout above 8 s.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one node's update reach the whole cluster without telling everyone itself? With a fanout of 1, every node that has heard pushes to one random peer each round and keeps doing so, so the informed set roughly doubles per round and reaches N nodes in about log N rounds."
flowchart LR
    A["Node A — has the update"]
    subgraph R1["Round 1 — 2 know"]
        B["Node B"]
    end
    subgraph R2["Round 2 — 4 know"]
        C["Node C"]
        D["Node D"]
    end
    subgraph R3["Round 3 — 8 know"]
        E["Node E"]
        F["Node F"]
        G["Node G"]
        H["Node H"]
    end
    A -->|"1 push to a random peer"| B
    A -->|"2 push again"| C
    B -->|"3 merge, then push"| D
    A -->|"4 push again"| E
    B -->|"5 push again"| F
    C -->|"6 merge, then push"| G
    D -->|"7 merge, then push"| H
```

## Variations
<!--meta block=variations-->

- **Anti-entropy or rumor-mongering** — Anti-entropy periodically reconciles full state with a random peer, so it self-heals but costs bandwidth. Rumor-mongering gossips an item only while it is still "hot" and drops it once it seems stale. That is cheaper but can leave stragglers behind.
- **Push, pull, push-pull** — Push sends your state to a peer, pull asks a peer for its state, and push-pull does both in one round-trip. Push-pull converges fastest and is the common default.
- **Indirect probing** — The Scalable Weakly-consistent Infection-style Process Group Membership (SWIM) protocol adds it to gossip. If a direct ping to a peer times out, ask a few other members to probe it before you declare it dead. One slow link then causes fewer false positives.
- **Epidemic broadcast trees (Plumtree)** — Builds a spanning tree from gossip's own membership view, so a normal broadcast sends few duplicate messages. When a branch breaks, plain gossip repairs the tree.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Scales to large**, dynamic clusters without a coordinator or an all-to-all broadcast.
- **Degrades gracefully**, since no single node's failure stalls dissemination.
- **Spreads load roughly evenly**, since peers are chosen at random; no fixed coordinator carries the whole cluster.
- **Membership tracking and failure detection** run on the same exchanges, though a usable detector still needs tuning.

### Cons
<!--meta polarity=con-->

- **Only eventually consistent** — a node can act on stale state for several rounds after an update.
- **Convergence is probabilistic**; a worst-case node can lag noticeably behind the rest.
- **Heartbeat and anti-entropy rounds** cost steady background bandwidth even when nothing changed; rumor-mongering alone goes quiet.
- **Concurrent conflicting updates need a merge strategy** of their own — gossip does not order anything.
- **Deletions need tombstones.** Keep each for the longest outage a node can rejoin from, plus the time of a full spread. Otherwise a returning peer re-introduces the removed entry.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The cluster is large** or its membership changes often — nodes joining, leaving, or failing.
- **You need failure detection** or state dissemination that keeps working when no coordinator is available.
- **Eventual consistency is fine** for the state being spread — membership, routing tables, cache invalidation.

### Avoid when
<!--meta polarity=avoid-->

- **You need a single agreed** value or linearizable reads — reach for [Quorum & Consensus](./quorum-consensus.md) instead.
- **The cluster is small** and static enough that a plain broadcast is simpler and cheap.
- **Updates must be observed** in a specific order by every node — gossip's arrival order is not guaranteed.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A 1,000-node cluster spreads a departure with fanout 3** — Each node tells 3 random peers a second. News that node 42 left reaches most nodes in about 5 rounds, not about 10 at fanout 1. The price is 3,000 messages a second of steady chatter. Feed that view into the [consistent hashing](../routing/consistent-hashing.md) ring, so keys move off the departed node without a central registry.
- **Indirect probes before declaring a peer dead** — Your direct ping to a peer times out. Ask a few other members to probe that peer for you. One slow link is then less likely to mark a healthy node dead. A paused node still fails every probe, direct or indirect, until it wakes.
- **Tombstones outlive the longest outage** — You delete an entry by gossiping a tombstone, a marker that says the entry is gone. A node that is down misses it. If the other nodes drop the tombstone before that node returns, the node gossips the removed entry back to everyone. Keep tombstones longer than the longest outage you allow plus the slowest spread you measure, such as 10 days in all. Wipe a node that was away longer before it rejoins.
- **Merge-safe state with a repair pass** — You gossip [conflict-free replicated data type (CRDT)](crdt.md) state. Its merge absorbs repeats and any arrival order, so concurrent updates converge although gossip does not order them. Because spread is probabilistic, a [Merkle tree](merkle-tree.md) comparison between peers catches the entries a straggler missed.

### Bad
<!--meta polarity=bad-->

- **Gossip picks the lock holder** — Two nodes each act on their own view of who holds a lock. Those views differ for several rounds after a change. Both nodes believe they own the lock, and both write. A single agreed value needs [quorum and consensus](quorum-consensus.md), which agrees on one answer now instead of eventually.
- **Ordered config changes sent by gossip** — You gossip a sequence of config changes that must apply in order. Arrival order is not guaranteed, so one node applies the older value after the newer one and keeps it. Gossip orders nothing. Put ordered changes through [quorum and consensus](quorum-consensus.md), or give each update a merge rule, such as a [CRDT](crdt.md), that resolves any order.
- **A 5 s failure timeout against 8 s pauses** — A paused node is declared dead, then rejoins. The cluster flaps, moving work off and back onto a healthy node. Set the timeout above the longest pause you observe.
- **Gossip on a small, static cluster** — A handful of nodes that never change membership gains nothing from random peer choice. Every update also arrives a round or more late. A plain broadcast to every peer is simpler and cheap at that size.

## Use cases
<!--meta block=usecases-->

- **Membership in a churning cluster** — Nodes join, leave and fail often, and every node needs a current list of who is up. Gossip carries [heartbeat](heartbeat.md) counters and suspicions, so no single node has to watch all the others.
- **Routing state across a sharded fleet** — Each node needs the current routing table or slot assignment to send a request to the right owner. Gossip fits when acting on a view a few rounds stale costs you little.
- **Cache invalidation across many nodes** — A change must reach every cache node, and serving the old value for a few rounds is acceptable. Gossip spreads the invalidation without one node sending to all N peers. A straggler can serve stale reads for several rounds longer.
- **Background repair between replicas** — Copies of the same data drift apart after missed writes. Anti-entropy rounds reconcile them with a random peer over time, which keeps [replication](replication.md) converging without a coordinator.
- **Membership feed for an election** — A [leader election](leader-election.md) needs to know which nodes are alive before it picks one. Gossip spreads that membership; the election itself runs on a mechanism that agrees on one value.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal gossip round"
type NodeId = string;
// generation rises at each restart of the owner; version rises at each change
interface PeerState { generation: number; version: number; data: Record<string, unknown>; }
type Digest = Map<NodeId, PeerState>;

class GossipNode {
  private state: Digest = new Map();
  private version = 0;

  constructor(
    private readonly self: NodeId,
    private readonly generation: number, // for example, the start time of this process
    private readonly peers: NodeId[],    // the caller adds and removes members
    private readonly fanout = 3,
  ) {}

  // Only the owner of an entry changes it; peers only copy newer ones.
  setOwn(data: Record<string, unknown>) {
    this.state.set(this.self, { generation: this.generation, version: ++this.version, data });
  }

  // One round: push-pull with a few random peers. A failed peer is skipped.
  // exchange must reject after a time limit, or a silent peer holds the round open.
  async round(exchange: (peer: NodeId, mine: Digest) => Promise<Digest>) {
    await Promise.allSettled(pickRandom(this.peers, this.fanout).map(async (peer) => {
      this.merge(await exchange(peer, this.state));
    }));
  }

  // The other side of exchange: merge what a peer pushed, answer with own state
  receive(incoming: Digest): Digest {
    this.merge(incoming);
    return this.state;
  }

  private merge(incoming: Digest) {
    for (const [id, remote] of incoming) {
      const local = this.state.get(id);
      const newer = !local || remote.generation > local.generation ||
        (remote.generation === local.generation && remote.version > local.version);
      if (newer) this.state.set(id, remote);
    }
  }
}

function pickRandom<T>(xs: T[], n: number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}
```

## In the wild
<!--meta block=wild-->

- **Apache Cassandra** — open source since 2008; every node gossips membership and heartbeat state each second, with no coordinator {#wild-cassandra}
- **HashiCorp Consul** — since 2014; local and wide-area gossip pools, built on the SWIM-based Serf library, discover servers and detect failed agents {#wild-consul}
- **Redis Cluster** — since Redis 3.0 (2015), also in its fork Valkey; a cluster bus on a second port gossips slot ownership and suspicions {#wild-redis-cluster}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **fanout** — the number of random peers each node exchanges with per round (`GossipNodes` in HashiCorp memberlist, the library under Serf and Consul). Higher fanout converges in fewer rounds but multiplies per-round bandwidth
- **gossip interval** — how often a round fires (`GossipInterval` in memberlist); shorter intervals cut convergence time and raise steady background chatter
- **failure-detection timeout** — how long a peer can be silent before others suspect it. In Redis Cluster this is `cluster-node-timeout`. Set it above the worst-case garbage-collection (GC) pause plus network jitter, or healthy nodes flap. Cassandra's `phi_convict_threshold` is a level of suspicion, not a duration. Raise it when an unstable network causes false failures
- **SWIM probe and suspicion settings** — three settings, with their names in memberlist. `ProbeTimeout` is the wait for one reply. Set it near the 99th percentile of round-trip time. `SuspicionMult` scales how long a silent peer stays suspect before it is declared dead. Raise it until that time covers the longest pause. `IndirectChecks` is how many other members also probe a silent peer. More of them cut false positives from one bad link, at some extra traffic

### Signals to watch
<!--meta polarity=signal-->

- **convergence time** — how long a fresh update takes to reach the whole cluster. Expect O(log N) rounds. A steady climb often means that fanout or interval no longer suits the cluster size
- **per-node gossip bandwidth** — bytes per second of gossip traffic on each node. This is the steady cost of anti-entropy, and it grows with membership size and message payload
- **membership flap rate** — how often nodes go up and down in the membership view. Repeated flapping of a node that is alive means the failure detector gives false positives
- **membership view divergence** — disagreement between nodes about who is currently alive. A persistent gap means some nodes do not converge and act on stale membership

### Failure modes under load
<!--meta polarity=failure-->

- **false-positive death under load** — a busy or GC-paused node misses its probes, is declared dead by peers, and then reappears. Routing and rebalancing move work away and back, although no node left
- **straggler lag at scale** — one node keeps an old member list and can still route to departed nodes. Watch convergence time per node, not the cluster average
- **gossip storm** — gossip traffic saturates the network even when nothing has changed. The cause is a fanout set too high, an interval too short or a membership payload grown too large
- **partition splits membership** — a network partition lets each side converge to its own consistent view. When it heals, merge the two views, and give any conflicting state a reconciliation rule of its own

### Readiness checklist
<!--meta polarity=check-->

- Tune fanout and interval to the cluster size — convergence is O(log N) rounds, so a higher fanout soon adds more traffic than speed
- Bound gossip message size and prefer incremental deltas over full-state exchange as membership grows
- Monitor convergence time and flap rate, and alert on a node that repeatedly transitions up and down
- Define a reconciliation rule for conflicting state, since gossip merges views but orders nothing

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [CAP Theorem](../../../themes/cap-theorem.md) — availability-first (AP)-style membership that converges eventually {#fluency-cap-theorem}
- [Consistency & Replication](../../../themes/consistency-and-replication.md) — Converge membership and state over time {#fluency-consistency-and-replication}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Leader Election](./leader-election.md) — Membership spreads by gossip; a leader is chosen
- [Consistent Hashing](../routing/consistent-hashing.md) — Gossip membership feeds the hash ring
- [Replication](./replication.md) — Anti-entropy rounds reconcile divergent copies between peers over time
- [CRDT](./crdt.md) — Gossip can carry conflict-free replicated data type (CRDT) state because the merge absorbs repeats and any order.
- [Merkle Tree](./merkle-tree.md) — Dissemination is probabilistic, so a tree-based repair catches what it missed.
- [Heartbeat](./heartbeat.md) — Gossip carries heartbeat counters and suspicions, so no node watches all the others.

**Alternative to**

- [Quorum & Consensus](./quorum-consensus.md) — Gossip converges eventually; quorum agrees on one value now

**Exposed to**

- [Split-Brain](../../../hazards/split-brain.md) — A partition lets each side converge to its own membership view, to be merged on heal

<!-- relationships:end -->
