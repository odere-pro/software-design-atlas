---
title: Merkle Tree
description: "A tree of hashes over key ranges, so two replicas find which ranges differ with a few comparisons"
area: distributed-data
owner: Oleksandr Derechei
tags: [replication, durability]
status: stable
aliases: [hash tree, anti-entropy tree, anti-entropy repair, tree of hashes, Merkle hash tree]
solves: [two replicas should hold the same millions of keys and I cannot afford to compare every one, a replica missed some writes and nothing repairs keys that nobody reads, I need to find the few records that differ between two big copies without sending all of the data, how to check that two copies of a large dataset match by comparing one small value]
asks: [How do I find which key ranges are out of sync between two database nodes by exchanging few checksums?, "Which data structure has parents that hash their children, so equal roots prove that the contents are equal?", "I have two huge copies of the same files, so how do I quickly spot the parts that are different?", How can a leaderless store run background replica reconciliation without streaming every row between nodes?]
---

# Merkle Tree

Hash each block of data, then hash the hashes in pairs up to one root. Two replicas compare that one value to learn if they match, then walk down to the ranges that differ.

## What it is
<!--meta block=description-->

Two replicas holding millions of items drift apart, and comparing every key moves the whole dataset to find a handful of differences. A Merkle tree is a tree of hashes over the data, where each parent hashes its children. Replicas compare roots, then descend only into the child that differs, so the work scales with the number of differences.

## Explained
<!--meta block=explain-->

You cut the key space into ranges and hash the keys and values in each range. You then hash those hashes in pairs up to one root hash. Two replicas compare roots. If they match, the data matches as of the moment each tree was built, and the check cost one message. If not, they compare the two child hashes and descend only into the child that differs. They repeat this until they reach each range that differs. There they swap the keys and values and keep the newer version. Choose it over a full scan when replicas hold millions of items that mostly agree. This background repair is called anti-entropy.

- **Build cost.** Building the tree means reading the data. Build it off-peak or update it as you write.
- **Same ranges needed.** Both sides must cut ranges the same way. Rebuild after nodes join or leave.

**Example.** Replica A holds 1,048,576 keys in 1,024 ranges of about 1,024 keys, a tree 10 levels deep. Replica B lacks nine of those keys, all in one range. The roots differ. At each of the 10 levels the replicas exchange two hashes, so about 20 hashes cross the network and one range is found. They then swap the keys of that range, about 1,024 a side, and B gains its nine. Comparing every key would have meant checking over a million keys to find nine. The cost is the build. A tree built on demand means one pass over all the data on each node, every run.

## How it works
<!--meta block=structure-->

```mermaid caption="How do two replicas find the one range that differs among a million keys? They compare roots at 1 and stop if the roots match. If not, they compare children at 2 and 3 and skip each child that matches. They reach the single differing range at 4, so only that range is copied at 5."
flowchart TB
    Root{"1 Compare roots"}
    Stop["Replicas agree, stop"]
    Kids{"2 Compare the two children"}
    L["Left child: skip"]
    R{"3 Compare the right child's two children"}
    RL["Right-left: skip"]
    RR["4 Right-right: the one range that differs"]
    Fix["5 Copy only the keys in that range"]
    Root -->|"roots match"| Stop
    Root -->|"roots differ"| Kids
    Kids -->|"left matches"| L
    Kids -->|"right differs"| R
    R -->|"left matches"| RL
    R -->|"right differs"| RR
    RR -->|"copy"| Fix
```

```mermaid caption="What crosses the network during one repair? Replicas A and B exchange hashes one level at a time and stop descending wherever the hashes agree, so the traffic is a few hashes plus one range of keys."
sequenceDiagram
    autonumber
    participant A as Replica A
    participant B as Replica B
    A->>B: root hash
    B-->>A: differs
    A->>B: hashes of the two children
    B-->>A: left matches, right differs
    A->>B: hashes of the right child's two children
    B-->>A: left matches, right differs
    A->>B: keys and values of the leaf range
    B-->>A: its keys and values for that range
    Note over A,B: each side keeps the newer version of every key in the range
```

Building the tree takes three decisions. Both replicas must cut the key space into the same ranges, because a hash only matches if it covers the same keys. Each leaf holds the hash of the keys and values in its range. Each inner node holds the hash of its two children's hashes, up to one root.

Comparing then runs top down. Equal hashes mean equal data below, so you skip the whole subtree. Different hashes mean something below differs, so you descend and compare the children. At a leaf you exchange the actual keys, compare versions and copy what is missing. Keep each delete as a tombstone until repair has run on every replica, or the replica that missed the delete copies the old value back. The tree does not say which side is right, only where to look. For that you need a version rule, such as a [vector clock](./vector-clock.md) or a timestamp.

## Variations
<!--meta block=variations-->

- **Anti-entropy repair between replicas** — each node keeps a tree per key range it holds and trades hashes with a peer on a schedule. Dynamo-style stores use this. It runs beside read repair, which only fixes keys someone reads.
- **Tree built on demand** — the tree is computed when a repair starts, by scanning the data, so nothing is stored between runs. It costs a scan of disk each time, and the tree reflects the data at scan time.
- **Tree kept up to date** — the tree is updated as writes arrive, so a comparison is cheap at any moment. It costs extra work on every write and extra space.
- **Branching factor and depth** — a wider tree means fewer levels and more hashes per message. A deeper binary tree sends less per round and needs more rounds. The number of leaves sets how many keys you copy for one difference.
- **Proof of inclusion** — the hashes along one path are enough to prove that an item is in the set, without holding the set. Bitcoin's simplified payment verification and Certificate Transparency logs rely on it.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **A match costs one message** — with trees kept up to date, two healthy replicas confirm they agree by exchanging one root hash. Repair on a cluster without drift is then nearly free.
- **Work scales with the differences, not the data** — one differing range costs about as many comparisons as the tree is deep. The work follows the drift, not the data size.
- **Finds drift nobody reads** — keys that stay cold and never trigger a read repair still get checked.
- **Needs no clocks to find drift** — the tree only says where two copies differ. You still supply a version rule that picks the winner.

### Cons
<!--meta polarity=con-->

- **The tree costs to build** — hashing every key means reading the data, which loads the disk of a busy node. Build the tree off-peak or incrementally.
- **A hot range needs fresh hashes** — hashes of data that keeps changing are stale by the time you compare. You then copy ranges whose data has changed again since the hash was taken.
- **Coarse leaves copy extra** — one differing key makes you exchange the whole leaf range, so tune the number of leaves to the data size.
- **Both sides must cut ranges the same way** — when nodes join or leave and ranges change, trees must be rebuilt. That adds a burst of work while the cluster is already moving data.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Replicas hold millions of items** and drift apart slowly, so a full scan to compare them is too slow and too costly in network.
- **You need a background repair** that finds the keys no read has touched, in a store without a central log.
- **You must prove data is intact** or an item belongs to a set, with a short proof, without trusting the holder.

### Avoid when
<!--meta polarity=avoid-->

- **The question is membership of one key** — a [Bloom Filter](./bloom-filter.md) answers it from a few bits, with a small false-positive rate.
- **Copies are small or change in a stream** — send the change log from a [replicated](./replication.md) leader. A log gives order and a tree does not.
- **You only need to spread news of changes** — [gossip](./gossip-protocol.md) carries it; a tree is for finding missed ones afterward.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Repair two replicas of a million keys by trading hashes** — Replica A holds 1,048,576 keys in 1,024 ranges. Replica B lacks nine of them, all in one range. Compare the roots, then descend only into the child hash that differs. About 20 hashes cross the network before you reach the one stale range. You then swap about 1,024 keys a side instead of checking over a million.

  ```typescript
  function diff(a: Node, b: Node, out: Range[]): void {
    if (a.hash === b.hash) return;          // subtree agrees: skip it
    if (a.isLeaf) { out.push(a.range); return; }
    for (let i = 0; i < a.children.length; i++) {
      diff(a.children[i], b.children[i], out);
    }
  }
  ```

- **Keep the tree up to date on a cluster you repair often** — A tree built on demand costs a full disk scan every run. Update the hashes as writes arrive instead, so the tree is ready at any moment. You pay extra work and space per write.

- **Pair the tree with a version rule to pick the winner** — The tree tells you which range differs, but not which copy is right. Attach a [vector clock](vector-clock.md) or another version rule to each key. When the replicas swap the stale range, each key keeps its newer version. Without that rule, a repair can overwrite a newer write with an older one.

- **Prove an item is in a log without trusting the holder** — The holder sends sibling hashes from one leaf up to the published root. You rehash the path, placing each hash by leaf index and tree size, and compare the result with the root. The path grows with tree depth, not log size. Hash leaves and inner nodes with different prefixes, as Certificate Transparency does, or a holder can pass an inner node off as a leaf.

### Bad
<!--meta polarity=bad-->

- **Building a tree to ask whether one key exists** — A tree answers where two sets differ, not whether one key is present. Building it means reading every key, which is a full pass over the data for a yes-or-no question. A [Bloom filter](bloom-filter.md) answers membership from a few bits, with a small false-positive rate.
- **Comparing a range that keeps changing** — A hot range gets new writes while you build and compare its hashes. By the time the replicas agree on which range differs, the data has changed again. You copy a range that is stale on arrival and repeat the work next run.
- **Syncing small copies that change in a stream** — A tree finds where copies differ but carries no order of the changes. For small copies fed by a steady stream of writes, building and comparing trees is wasted work. Send the change log from a replicated leader instead.
- **Leaving the ranges as they were after nodes join** — Both sides must cut the key space into the same ranges. When nodes join or leave, the ranges shift, and every hash on one side stops lining up with the other. The comparison then reports differences everywhere. Rebuild both trees after the change.

## Use cases
<!--meta block=usecases-->

- **Nightly repair in a store with no central log** — Replicas of a leaderless store drift apart slowly. A scheduled job compares trees per key range and swaps only the ranges that differ. The network cost then follows the drift, not the data size.
- **Finding keys no read ever touches** — Read repair fixes only the keys someone reads. A cold key stays wrong until a read arrives. A tree comparison checks every range, read or not, so those keys get repaired too.
- **Catching writes that gossip missed** — [Gossip](gossip-protocol.md) spreads news of new writes, but a node that was down misses some. A tree comparison afterward finds exactly which ranges that node is missing.
- **Bringing a node back after a long outage** — A replica that was down misses writes across many ranges, not one. Compare its tree with a healthy peer and copy only the ranges that differ. Each differing range costs about one tree depth of comparisons, so drift scattered over many ranges erodes the saving over a full copy.
- **Telling two snapshots apart without walking both** — You keep versioned snapshots of files or objects and need what changed between two. Hash each node over its entries, so equal roots mean equal snapshots and an equal subtree hash lets you skip that subtree, as Git does.
- **Proving an entry sits in a public log** — A reader holds only the root hash. A short path of hashes confirms that an entry is in the log. Certificate Transparency logs use this to prove that a certificate was logged.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — build a hash tree over ranges, then list the ranges that differ"
import { createHash } from "node:crypto";

type Node = { hash: string; lo: number; hi: number; kids?: [Node, Node] };
const h = (s: string) => createHash("sha256").update(s).digest("hex");

// Leaves hash the entries of one range, sorted by key; parents hash their children.
// JSON keeps entry borders, so ["a|b"] and ["a", "b"] hash differently.
function build(ranges: string[][], lo = 0, hi = ranges.length): Node {
  if (hi - lo <= 1) return { hash: h(JSON.stringify(ranges[lo] ?? [])), lo, hi };
  const mid = (lo + hi) >> 1;
  const l = build(ranges, lo, mid), r = build(ranges, mid, hi);
  return { hash: h(l.hash + r.hash), lo, hi, kids: [l, r] };
}

// Skip any subtree whose hashes match; descend only where they differ.
function diff(a: Node, b: Node): number[] {
  if (a.hash === b.hash) return [];
  if (!a.kids || !b.kids) return [a.lo];
  return [...diff(a.kids[0], b.kids[0]), ...diff(a.kids[1], b.kids[1])];
}
// Both trees must be built over the same ranges, in the same order.
```

## In the wild
<!--meta block=wild-->

- **Amazon Dynamo** — The 2007 Dynamo paper uses Merkle trees per key range for anti-entropy, so replicas find divergent keys while exchanging only hashes. {#wild-dynamo}
- **Apache Cassandra** — Anti-entropy repair, run with nodetool repair, builds Merkle trees of each replica's data and streams the ranges that differ. {#wild-cassandra}
- **Git** — Since 2005, object ids hash content and each tree object hashes its entries' ids, so unchanged subtrees are skipped. {#wild-git}
- **Certificate Transparency** — Since 2013, public certificate logs are Merkle trees, and a short hash path proves a certificate is in the log. {#wild-ct}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **number of leaf ranges** — More leaves mean fewer keys copied for one difference and a larger tree to hold and send. Fewer leaves mean the reverse. Size it as total keys divided by the keys you accept copying per difference. Check it against bytes streamed per repair.
- **repair schedule** — How often replicas compare trees; it bounds how long drift can last before it is found. Set the interval shorter than the tombstone retention window, such as Cassandra's `gc_grace_seconds`, or deleted keys come back. Check the interval against ranges found different per run.
- **build mode** — Build the tree on demand by scanning, or keep it updated on each write. The first costs disk reads per run and the second costs work per write.

### Signals to watch
<!--meta polarity=signal-->

- **tree build time and disk read load** — The cost of a repair run on a busy node. Watch it when repair competes with live traffic.
- **ranges found different per run** — A steady rise outside outages and topology changes means writes are being missed in normal operation. Alert when a run exceeds its own recent average.
- **bytes streamed per repair** — The data actually copied, which should track the real differences.

### Failure modes under load
<!--meta polarity=failure-->

- **repair competes with traffic** — Hashing every key on a node already near its disk limit raises read latency until the build ends.
- **stale trees on hot ranges** — Data changes between hashing and comparing, so ranges that already converged get copied again.
- **mismatched ranges after topology change** — Nodes that cut ranges differently produce hashes that never match, and each comparison falls to the leaves.

### Readiness checklist
<!--meta polarity=check-->

- Fix the range boundaries so every replica cuts the key space the same way
- Run repair often enough that drift is found before data is lost on the only good copy
- Schedule builds off-peak or throttle them
- Decide the version rule that picks the winner for a differing key

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Consistency & Replication](../../../themes/consistency-and-replication.md) — Compares hashes down a tree to find the few ranges two replicas disagree on, so repair does not scan everything. {#fluency-consistency-and-replication}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Vector Clock](./vector-clock.md) — The tree says where copies differ and a version rule such as a vector clock picks the winner.
- [Gossip Protocol](./gossip-protocol.md) — Gossip tells replicas about new writes and a Merkle repair finds the ones that were missed.
- [Quorum & Consensus](./quorum-consensus.md) — Repair brings replicas back toward the state a quorum write intended.
- [Consistent Hashing](../routing/consistent-hashing.md) — Trees cover the key ranges the ring assigns, so a ring change forces a rebuild

**Requires**

- [Replication](./replication.md) — Exists to find drift between copies.

**Often confused with**

- [Bloom Filter](./bloom-filter.md) — Both summarise a large set, but a tree finds exactly which ranges differ and a filter answers membership with false positives.

**Implemented by**

- [Key-value & cache stores](../../../comparisons/key-value-stores.md) — Cassandra's nodetool repair builds Merkle trees per replica and streams only the ranges that differ

<!-- relationships:end -->
