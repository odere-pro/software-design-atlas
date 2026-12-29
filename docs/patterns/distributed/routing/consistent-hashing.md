---
title: Consistent Hashing
description: Distributes keys so adding a node reshuffles the least
area: distributed-scale
owner: Oleksandr Derechei
tags: [partitioning, load-balancing]
status: stable
aliases: [hash ring, ring hashing, consistent hash, token ring]
solves: [adding one cache node made the entire cache go cold, our hit rate collapses every time the cluster is resized, going from eight nodes to nine moved almost every key to a different machine, we cannot add a machine without a maintenance window to reshuffle all the data, losing one node dumped its entire share of traffic onto a single neighbour]
asks: [How do I assign keys to servers so that growing the cluster relocates only a small fraction of them?, What is the technique called where servers and keys sit on a circle and you walk clockwise to the owner?, How do I share data between computers so that adding another one does not mix everything up?, "We shard our cache with hash mod N, so what should replace it, and how many virtual nodes are enough?"]
---

# Consistent Hashing

Maps nodes and keys onto the same ring. Adding, removing, or resizing a node then remaps only a thin slice of the keyspace, not all of it.

## What it is
<!--meta block=description-->

**Consistent hashing** puts nodes and keys on one fixed circle, and a key belongs to the first node found walking clockwise. Adding or removing a node then moves only the keys beside it. The usual hash(key) mod N ties every key to the node count, so one added node moves almost every key and a cache goes cold.

## Explained
<!--meta block=explain-->

Consistent hashing decides which node stores a key in a way that moves only a small share of keys when nodes join or leave. Hash the nodes and the keys onto the same circle, and give a key to the first node you meet walking clockwise. A node that joins or leaves affects only the keys next to it. With mod N, adding one node changes N, so almost every key moves. A cache with a million entries then goes cold when you add one node. Choose the circle over mod N whenever nodes come and go, and keep mod N when the count never changes.

- **Uneven slices.** One point per node gives uneven slices, so give each node many virtual points on the circle, keeping the count modest.
- **Shared view.** Two nodes with different views of the circle disagree on an owner, so spread membership changes reliably.
- **Hot keys.** One very popular key still overloads its single owner, so copy or split hot keys.

**Example.** A cache of 1,000,000 keys runs on 10 nodes and grows to 11. With mod N, a key stays only if its hash gives the same answer mod 10 and mod 11, about 1 key in 11. Roughly 909,000 keys move and the cache goes cold. With the circle, only the new node's slice moves, so roughly 91,000 keys, provided the slices are even. With 100 points per node they are close to even. With one point each, the new node's slice can be far larger or smaller. The cost is memory for 1,100 points, and a binary search of about 10 steps per lookup instead of one mod.

## How it works
<!--meta block=structure-->

```mermaid caption="Which node owns a given key? Keys and nodes hash onto the same ring, so a key belongs to the first node clockwise of it, and its replicas sit on the next nodes clockwise."
flowchart LR
    Client["Client or router"]
    subgraph Ring["One hash ring, shared by keys and nodes"]
        P(["key hash lands here"])
        A[("Node A")]
        B[("Node B")]
        C[("Node C")]
    end
    Client -->|"1 hash the key onto the ring"| P
    P -->|"2 walk clockwise"| B
    B -->|"3 owns the key: read and write here"| Client
    B -->|"4 replicas take the next positions"| C
    C -->|"ring order, wraps to"| A
    A -->|"ring order, continues to"| P
```

## Variations
<!--meta block=variations-->

- **Virtual nodes (vnodes)** — Each physical node is hashed to dozens or hundreds of ring points instead of one. When a node leaves, its keys spread across many remaining nodes instead of all landing on one neighbor.
- **Bounded-load consistent hashing** — Caps any node at roughly (1 + ε) times the average load. A request that would push a node past the cap falls through to the next node on the ring. You trade a pure single-hash lookup for a fairness guarantee.
- **Rendezvous (highest random weight) hashing** — Skips the ring entirely: compute a weight per node per key and take the highest. No sorted structure to maintain, and membership changes remap just as few keys. But every lookup weighs the key against every member. The cost grows with the cluster instead of staying logarithmic, unless you layer a hierarchy over it.
- **Jump consistent hash** — A tiny, allocation-free function that maps a key to a bucket index in O(log n) time with no stored ring. It only supports removal from the end of the bucket list, not from the middle.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **With an even spread, one node joining or leaving** remaps about 1/N of keys, not the whole keyspace.
- **Lets a cluster scale horizontally** without a coordinated full re-shard.
- **Underpins distributed caches**, distributed hash tables (DHTs), and sharded databases at large scale.
- **With enough virtual nodes**, load spreads far more evenly than with one point per node, though not perfectly.

### Cons
<!--meta polarity=con-->

- **One ring point per node gives uneven load**; fixing it with vnodes adds memory and lookup cost.
- **Ring lookup** is O(log n) against a sorted structure, slower than O(1) modulo hashing, and each membership change rebuilds that structure.
- **Every node needs a consistent** view of ring membership — a stale view means two nodes disagree about who owns a key.
- **Does not fix hot-key skew**: one very popular key still overloads whichever single node owns it.
- **More vnodes per machine means more ring neighbours.** The same number of simultaneous node failures then leaves more ranges unavailable, and ring-wide repair grows with the token count.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Nodes come and go** — scaling, failures, rolling deploys — and you need placement to survive that.
- **Minimizing data movement** or cache invalidation on membership change matters.
- **Building a [distributed cache](../../caching/distributed-cache.md), a distributed hash table, a sharded store, or a load balancer** that should stick clients to backends.

### Avoid when
<!--meta polarity=avoid-->

- **The node count is fixed** and essentially never changes — a static mod-N hash is simpler and needs no ring bookkeeping.
- **Strict, real-time load balancing** matters more than minimal movement — pair with a bounded-load variant or a dedicated load balancer instead.
- **A small**, centralized directory of key-to-node assignments is simpler than propagating ring membership everywhere.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Grow a cache from 10 nodes to 11 on the circle** — Your cache holds 1,000,000 keys. With mod N, about 909,000 keys change node and the cache goes cold. On the circle with 100 points per node, only the new node's slice moves, about 91,000 keys. You pay a binary search of about 10 steps per lookup instead of one mod.
- **Give each node many points, but a modest count** — Hash each cache node to many points, such as 100, instead of one. Load then spreads close to evenly, and one node's churn spreads across many neighbours. Stop short of very large counts. Each extra point adds ring neighbours, so simultaneous failures leave more ranges unavailable and repair grows.
- **Put replicas on the next nodes clockwise** — Store a key on its owner and copy it to the next nodes clockwise. Cassandra does this with its replication factor. A failed owner then leaves the key readable from its neighbours. Its range moves only to those neighbours, so the rest of the cluster keeps its data. See [replication](../coordination/replication.md).

### Bad
<!--meta polarity=bad-->

- **A ring over a node count that never changes** — Your cluster runs a fixed set of nodes with no scaling and no replacement. The ring then saves no key movement, because no node ever joins or leaves. You still pay a sorted lookup instead of one mod, plus membership bookkeeping on every node. Use hash(key) mod N instead.
- **Adding nodes to cool one hot key** — One very popular key belongs to a single owner, however many nodes or points you add. That owner overloads while its neighbours idle, because the ring balances key count, not traffic. Copy or split the hot key instead. See [hot key](../../../hazards/hot-key.md).
- **Nodes that hold different views of the circle** — You push membership changes unreliably, so one node still sees a member that another has dropped. The two then disagree on who owns a key. A write lands on one owner and a later read asks the other, so the read misses the data. Spread changes reliably, for example through [gossip](../coordination/gossip-protocol.md).

## Use cases
<!--meta block=usecases-->

- **A cache cluster that scales with traffic** — Your [distributed cache](../../caching/distributed-cache.md) adds nodes at peak and drops them overnight. Each change remaps only about 1/N of entries, so the cache stays warm through the resize.
- **A sharded store that needs more capacity** — Your [shards](sharding.md) fill up and you add machines. The ring moves about one node's share of keys to each new machine, so you avoid a coordinated full re-shard.
- **Pinning clients to backends without a table** — Your [load balancer](load-balancer.md) hashes a client or session key onto the ring. The same client reaches the same backend, so you keep [sticky sessions](sticky-session.md) without storing one entry per client.
- **Stateful connections across servers that come and go** — You route long-lived connections, such as viewers of one live video, by hashing the video id. Each server owns a stable slice of the circle. A server that joins or fails moves only the connections in that slice, and the rest stay connected.
- **Per-client counters spread across nodes** — A distributed rate limiter keeps each client's counter on one node. Hashing the client id onto the ring pins the client there, so adding a node moves only a small share of counters.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a ring with virtual nodes"
class HashRing {
  private ring = new Map<number, string>(); // ring position -> node id
  private positions: number[] = [];
  private readonly vnodes = 100;
  private nodes = new Set<string>();
  addNode(node: string): void { this.nodes.add(node); this.rebuild(); }
  removeNode(node: string): void { this.nodes.delete(node); this.rebuild(); }

  private rebuild(): void {
    this.ring.clear();
    // Sorted, so two points with the same hash get the same owner on every machine
    for (const node of [...this.nodes].sort())
      for (let i = 0; i < this.vnodes; i++) this.ring.set(hash(`${node}#${i}`), node);
    this.positions = [...this.ring.keys()].sort((a, b) => a - b);
  }

  getNode(key: string): string {
    if (this.positions.length === 0) throw new Error('ring has no nodes');
    const h = hash(key);
    // Binary search for the first position >= h: about log2(n) steps
    let lo = 0, hi = this.positions.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.positions[mid] >= h) hi = mid; else lo = mid + 1;
    }
    const pos = this.positions[lo === this.positions.length ? 0 : lo]; // wrap past the end
    return this.ring.get(pos)!;
  }
}
```

## In the wild
<!--meta block=wild-->

- **Apache Cassandra** — 2008, a Dynamo-style token ring; `num_tokens` gives each node many virtual nodes, and replicas take the next nodes clockwise. {#wild-cassandra}
- **Akamai** — Its content delivery network (CDN) picks servers inside a cluster by consistent hashing, which a 1997 paper by Karger and colleagues introduced. {#wild-akamai}
- **Ketama** — Last.fm, 2007; the ring libmemcached and other memcached clients offer to pick a server. {#wild-ketama}
- **Envoy** — Cloud Native Computing Foundation graduated proxy; its `RING_HASH` and `MAGLEV` policies send each hash key to the same upstream host. {#wild-envoy}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Virtual nodes per physical node** — How many ring points (tokens) each node owns; more evens out load but adds ring metadata and lookup cost. Tune against the ratio of maximum to mean per-node load: raise the count only until that ratio meets your target.
- **Replication factor** — How many distinct physical nodes hold a copy of each key. Find them by walking clockwise, and skip points of a node already chosen. Pick it from the failures you must survive.
- **Bounded-load factor** — In the bounded-load variant, a node overflows to the next on the ring at (1 + epsilon) times average load. A smaller epsilon evens load more but sends more requests to overflow nodes.
- **Hash function** — The function mapping keys and nodes onto the ring; it must spread inputs uniformly or the ring is skewed from the start.

### Signals to watch
<!--meta polarity=signal-->

- **Per-node load distribution** — How evenly keys and request volume spread across nodes.
- **Data movement on membership change** — The fraction of keys that remap when a node joins or leaves.
- **Hot-key / hot-partition rate** — Request rate concentrated on a single key or partition regardless of ring balance.
- **Ring-membership convergence** — How long nodes take to agree on the current ring, and how many hold a divergent view.

### Failure modes under load
<!--meta polarity=failure-->

- **Uneven load from too few vnodes** — One physical node owns an oversized arc and runs hot while others idle.
- **Stale ring view** — Nodes disagree on who owns a key, so requests are misrouted or a key is briefly double-owned during churn.
- **Hot key** — A single very popular key overloads whichever node owns it, which balancing across the ring cannot fix.
- **Correlated churn** — Losing or adding several nodes at once still moves a large slice of keys, cooling caches.

### Readiness checklist
<!--meta polarity=check-->

- Virtual-node count tuned for even distribution against ring metadata and lookup overhead.
- Membership propagation (such as gossip) tested for convergence time under node churn.
- Per-node load distribution monitored, not assumed uniform.
- Hot-key mitigation — extra replication or a front cache — in place for known skewed keys.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [System Design Interview](../../../themes/system-design-interview.md) — Pick a shard with minimal reshuffle {#fluency-system-design-interview}
- [Performance](../../../themes/performance.md) — Route to the node that already has the data warm {#fluency-performance}
- [Scalability](../../../themes/scalability.md) — Place partitions with minimal reshuffle {#fluency-scalability}
- [Real-Time Updates](../../../themes/realtime-updates.md) — Assign each connection to an owning server {#fluency-realtime-updates}

<!-- fluency:end -->

## Check yourself
<!--meta block=selfcheck-->

> **Why does one ring point per node give uneven load?**
>
> Arcs between random points differ in length, and virtual nodes fix it at a memory and lookup cost, see [con 1](consistent-hashing.md#tradeoffs-con-1).

> **What goes wrong when two nodes hold different ring views?**
>
> They disagree about who owns a key, see [con 3](consistent-hashing.md#tradeoffs-con-3).

> **When is plain mod-N hashing the better choice?**
>
> When the node count is fixed and never changes, see [avoid 1](consistent-hashing.md#usage-avoid-1).

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Load Balancer](./load-balancer.md) — Hash to pin a client to an instance
- [Replication](../coordination/replication.md) — Place primary and replicas around the ring
- [CDN](./cdn.md) — Edge nodes are chosen by hashing
- [Gossip Protocol](../coordination/gossip-protocol.md) — Gossip membership feeds the hash ring
- [Distributed Cache](../../caching/distributed-cache.md) — Picks the owning cache node in a clustered cache
- [Partition Around Limits](../../../principles/partition-around-limits.md) — Consistent hashing is what makes partition count cheap to change
- [Sharding](./sharding.md) — Consistent hashing is how shards are placed
- [Sticky Session](./sticky-session.md) — A ring over client or session keys gives sticky routing without a per-client table.
- [Merkle Tree](../coordination/merkle-tree.md) — Ring membership changes shift ranges, and Merkle trees over them must be rebuilt

**Prevents**

- [Hot Partition](../../../hazards/hot-partition.md) — With enough virtual nodes, key ranges are close to even, so no node holds far more keys than the others

**Exposed to**

- [Hot Key](../../../hazards/hot-key.md) — Can fall into hot key when placement by hash balances key count, not traffic

**Demonstrated by**

- [Distributed Cache](../../../designs/design-distributed-cache.md) — demonstrates the ring both distributing keys evenly and doubling as a client-side routing table
- [Tinder](../../../designs/tinder.md) — consistent hashing keeps a pair's swipes on one partition while unique pairs spread over 70 or more
- [Facebook Live Comments](../../../designs/fb-live-comments.md) — hashing viewers by video id routes a stable subset of connections to each server and tolerates servers joining and leaving
- [Google Docs](../../../designs/google-docs.md) — hash(documentId) maps keys onto a ring of nodes, keeping churn minimal when membership changes
- [Online Chess](../../../designs/online-chess.md) — routing hundreds of thousands of stateful sessions with minimal reshuffling on scale-up or failure is exactly the job consistent hashing exists for
- [Uber](../../../designs/uber.md) — A ring keeps most keys in place when a node is added or removed

**Implemented by**

- [Key-value & cache stores](../../../comparisons/key-value-stores.md) — Cassandra's token ring and the Ketama scheme in memcached clients are this pattern as shipped; DynamoDB repartitions for you and never exposes the ring.
- [Load balancers, proxies & gateways](../../../comparisons/load-balancers-and-gateways.md) — Envoy's ring-hash and Maglev policies, and NGINX's hash ... consistent, are this pattern shipped in a proxy

<!-- relationships:end -->
