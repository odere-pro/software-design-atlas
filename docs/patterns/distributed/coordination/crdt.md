---
title: CRDT
description: "Data types whose replicas merge in any order, with repeats, and still converge, with no coordination"
area: distributed-data
owner: Oleksandr Derechei
tags: [consistency, availability]
status: stable
aliases: [conflict-free replicated data type, convergent replicated data type, commutative replicated data type, G-Counter, PN-Counter, OR-Set, mergeable replicated data type]
solves: [two devices edited the same list offline and syncing them overwrites one side, a counter incremented in two data centres gives the wrong total after they sync, users edit the same document with no server to order their keystrokes, each replica accepts writes during a partition and I do not want to write merge code, several people edit the same file at once and each copy must merge their edits without a central server]
asks: [How do I let offline phones change shared data and combine it later without conflicts or a central server?, What are the special counters and sets called that always end up equal however their copies are combined?, Two people changed the same list without internet; how can both changes be kept automatically?, "Which structures have a commutative, associative, idempotent merge, so multi-leader regions converge without consensus or last-write-wins loss?"]
---

# CRDT

A data type whose replicas change independently and merge in any order, with any repeats. Replicas that have the same updates hold the same value, with no coordination between them.

## What it is
<!--meta block=description-->

A conflict-free replicated data type (CRDT) is a data type that several replicas change on their own. The replicas merge in any order, with repeats, and end on the same value. For types that keep both sides, such as counters and sets, it removes the lost update and the manual repair after a partition. It needs no leader, and some types need agreement only to drop old metadata. It cannot enforce a rule across replicas, such as "no negative balance".

## Explained
<!--meta block=explain-->

A conflict-free replicated data type, or CRDT, is a data structure with a built-in merge. The merge gives the same answer in any order, in any grouping and with repeats: it is commutative, associative and idempotent. Because of that, replicas can take writes alone and still agree once they have seen the same updates. State-based types, which ship whole state, can swap it in any order over a lossy network. A counter keeps one slot per replica and merges by taking the larger value per slot. A set tags each add so a remove deletes only what it saw. Choose a CRDT over a leader or [quorum](quorum-consensus.md) when replicas must keep writing while cut off.

- **No cross-replica rules.** A CRDT cannot stop a stock level from going below zero. Keep such rules on a consensus path.
- **Growing metadata.** In text types and simple sets, delete markers (tombstones) stay until every replica confirms them. Counters keep one slot for each replica.

**Example.** Two data centres each count likes on a post with a counter that has one slot per site. During a 10-minute split, site A records 40 likes and site B records 25. Each keeps its own slot only. When the link returns they swap state and merge by taking the larger value per slot, so both show 65. Sending the same state twice, or in the other order, still gives 65. A single shared counter with last-write-wins would have kept 40 or 25 and lost the rest. The cost is that the counter can only go up, and removing a like needs a second slot.

## How it works
<!--meta block=structure-->

```mermaid caption="How can two replicas that never coordinated agree on a count? Each one writes only its own slot at 1 and 2, they swap state at 3, and merging by taking the larger number per slot at 4 and 5 gives both the same total."
flowchart LR
    A["1 Replica A counts 2 locally<br/>{A:2, B:0}"]
    B["2 Replica B counts 3 locally<br/>{A:0, B:3}"]
    MA["A after merge {A:2, B:3}<br/>value = sum = 5"]
    MB["B after merge {A:2, B:3}<br/>value = sum = 5"]
    A -->|"3 send state"| B
    B -->|"3 send state"| A
    A -->|"4 max per slot"| MA
    B -->|"5 max per slot"| MB
```

```mermaid caption="What happens when one replica removes x while another adds it again? A remove marks only the add tags it has seen as removed, so the new tag t2 survives the merge and x stays."
sequenceDiagram
    autonumber
    participant A as Replica A
    participant B as Replica B
    Note over A,B: both hold x with tag t1
    A->>A: remove x, marks tag t1 removed
    B->>B: add x again, tag t2
    A->>B: send state, adds t1, removed t1
    B->>A: send state, adds t1 and t2, removed none
    Note over A,B: merge is the union of adds minus the union of removed, so t2 remains
    Note over A,B: both replicas now show x
```

Every state-based CRDT has the same shape: a local state, local updates that only move the state forward, and a merge that joins two states. A grow-only counter (G-Counter) is the smallest example. The state is a map from replica to a count. An increment adds one to your own entry, the merge takes the larger number for each entry, and the value is the sum. A counter that also decrements keeps two of them, one for adds and one for removes.

The first diagram shows this. Each replica writes alone, then sends its state to the other, in either order or twice. The maximum per entry gives the same answer.

Sets need more care, because an add and a remove can be concurrent. The **observed-remove (OR) set**, or OR-Set, tags each add with a unique id. A remove deletes only the tags it has seen, so a concurrent re-add survives, as the second diagram shows. Text also needs an order. A **sequence CRDT** gives each character an identifier that never changes and that fixes its place between its neighbours. In many of these types a delete leaves a hidden marker, so later merges still find the place.

## Variations
<!--meta block=variations-->

- **State-based (convergent)** — each replica sends its whole state, and the receiver merges. Delivery can be late, lost, reordered or repeated, because the next full state carries everything and the merge ignores repeats. The cost is size: you ship the whole state even when one item changed.
- **Operation-based (commutative)** — replicas send each operation, such as "add x with tag t2". The messages are small, but the network must deliver every operation to every replica, in causal order. It must also remove duplicates, unless the operations are idempotent.
- **Delta-state** — send only the part of the state that changed since the last exchange, and merge it with the same function. Messages are usually far smaller than full state when updates are sparse. Late and repeated deltas do no harm, but a lost delta leaves a gap: send it again, or fall back to full state. A type that keeps a version vector, such as the optimised OR-Set, must also merge deltas in causal order.
- **Counters, registers and sets** — a G-Counter only goes up, and a positive-negative (PN) counter, or PN-Counter, goes up and down. A last-write-wins register keeps the value with the higher timestamp (see [Clock Skew](../../../hazards/clock-skew.md) for its risk). A multi-value register keeps every concurrent value for the app to choose from. An OR-Set lets items be added and removed. An optimised OR-Set keeps no tombstones: a version vector, with one counter per replica, records which adds a replica has seen.
- **Sequence CRDTs for text** — each character or run of characters gets an identifier that fixes its place between its neighbours. This is the CRDT answer to the editing problem the [Google Docs](../../../designs/google-docs.md) design solves with a central server.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **No coordination on write** — each replica applies updates locally and stays available through a partition or offline.
- **Most types merge without app code** — a counter or a set decides the result itself. A multi-value register keeps both concurrent values and leaves the choice to your app.
- **Forgives bad delivery** — state-based types survive duplicate, late and reordered messages, so the sync layer can be as simple as gossip.
- **Peer-to-peer works** — with no central server, devices can sync directly or through any relay.

### Cons
<!--meta polarity=con-->

- **No cross-replica rules** — a limit, a unique name or a balance that must stay non-negative needs agreement, which a CRDT cannot give.
- **Metadata grows** — text types and simple sets keep a tombstone for each delete, and every replica must confirm the delete before you drop it. For sets, prefer an optimised OR-Set, which keeps no tombstones and needs no such agreement. Its version vector still holds one counter for each replica that ever wrote, so it grows with the number of devices.
- **Results can surprise** — an add wins over a concurrent remove, so an item that one user deleted can stay. Two users who fix the same typo offline can leave both corrections in the text. Both results are correct by the type's rule.
- **Each type takes care to design** — a CRDT for your own structure is hard to get right, so use a vetted type or library.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Replicas must keep taking writes** while cut off, such as devices offline or data centres split, and you want them to converge on reconnection.
- **The data is a counter, a set, a map or text** that merges naturally, such as likes, tags, a cart or a shared document.
- **You have no central server to order writes**, or you want users to keep editing during an outage of it.

### Avoid when
<!--meta polarity=avoid-->

- **A rule spans replicas** — stock must not go below zero, for example. Use [Quorum & Consensus](./quorum-consensus.md) for a decision that all replicas agree on.
- **A central server already orders everything** — a single leader with [replication](./replication.md) is simpler and carries no growing metadata.
- **You only want conflict detection** — a [Vector Clock](./vector-clock.md) shows which versions are concurrent, and your code merges them.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A like counter split across two data centres** — Give each site its own slot and merge by taking the larger value per slot. During a 10-minute split, site A records 40 likes and site B 25; on reconnection both show 65, even after a repeated or reordered exchange. To remove a like, use a PN-Counter, with a second per-site slot for removals.
- **A shared document that users edit while its server is down** — Use a vetted library such as Yjs or Automerge. It gives each character an identifier that fixes its place between its neighbours. Every user keeps typing offline, and the copies merge on reconnection. Two words typed at the same place are both kept, in the same order in every copy. Two users who fix the same typo can still leave both corrections in the text.
- **A cart changed on a phone and a laptop** — The phone removes milk while offline, and the laptop adds milk again. Each add has its own tag, so the remove deletes only the add that the phone saw. After the merge, milk is still in the cart, with no app code. A simple set keeps a tombstone for the removed tag until every replica confirms it. An optimised OR-Set keeps none.
- **A block list gossiped between 50 edge servers** — Each server keeps the list as an OR-Set. In each round it sends its whole state to a few random peers. A lost message does no harm: the same entries arrive in a later round, and the merge ignores repeats. So [gossip](gossip-protocol.md) is enough. If you send deltas to cut size, resend a lost delta or fall back to full state, because later deltas do not contain its entries.

### Bad
<!--meta polarity=bad-->

- **A stock level that must not go below zero** — During a split, two sites each see one unit in stock, and both sell it. The merge counts both sales, so stock ends at minus one and you oversell. A CRDT cannot enforce a rule that spans replicas. Put the decrement on a [consensus](quorum-consensus.md) path, where a majority of replicas agrees before the sale commits.
- **A last-write-wins register on servers with drifting clocks** — The register keeps the value with the higher timestamp. A server whose clock runs ahead wins every concurrent write, so a later edit from another server is dropped with no error. The merge still converges, just on the wrong value. Treat [clock skew](../../../hazards/clock-skew.md) as a hazard, or use a multi-value register, which keeps both concurrent values for the app to choose from.
- **A CRDT behind a single leader** — A publishing system stores article tags as an OR-Set, but one database leader orders every write. No conflict ever reaches the merge. You still carry the tombstones and tags of the set, and they grow. A plain set on a single leader with [replication](replication.md) gives the same result without that metadata.
- **A home-made merge for your own data structure** — A reading app merges two page counts by adding them. Device A holds 3 and device B sends 2, so A shows 5. The network repeats the message, A shows 7, and nothing reports the error. A state merge must be commutative, associative and idempotent. Build on a vetted type or library, and test any merge with duplicated, reordered and delayed messages before it ships.

## Use cases
<!--meta block=usecases-->

- **Devices that edit while offline** — Inspectors fill in a site checklist on tablets with no signal. Each tablet applies its own changes at once, so nobody waits for the network. After the next sync all copies agree, and two inspectors who added different items both keep their work.
- **Data centres that keep writing through a split** — A shop keeps carts in two regions, and the link between the regions fails. Both sides accept changes, and the carts merge when the link returns. Sets and counters keep the writes of both sides, so there is none of the manual repair that [split brain](../../../hazards/split-brain.md) otherwise leaves behind.
- **Peer-to-peer sync with no central server** — Two laptops share a notes file on a train with no internet. They sync directly, or later through any relay, because no server has to order the writes. No server outage can stop an edit.
- **Counts gathered on many nodes** — Twenty web servers count page views. Each server keeps its own counter slot, and servers merge by taking the larger value per slot, in any order. You get one total without a coordinator that collects raw events. A [cardinality sketch](hyperloglog.md), which estimates unique visitors, merges the same way.
- **Tags or sets edited by many writers at once** — Two support agents change the labels of one ticket at the same time. The set merges their adds and removes, so no app code resolves a clash. First check that your users accept the rule: when one agent removes a label and the other adds it again, the label stays.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a G-Counter and an OR-Set, merged without coordination"
// G-Counter: each replica writes only its own slot; merge = max per slot.
type GCounter = Record<string, number>;
const inc = (c: GCounter, me: string): GCounter => ({ ...c, [me]: (c[me] ?? 0) + 1 });
const value = (c: GCounter) => Object.values(c).reduce((a, b) => a + b, 0);
function mergeCounter(a: GCounter, b: GCounter): GCounter {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
  return out;
}

// OR-Set: adds carry a unique tag; a remove marks only the tags it saw. The marks in `removed` are the tombstones.
type ORSet = { adds: Map<string, string>; removed: Set<string> }; // tag -> item
const add = (s: ORSet, item: string, tag: string) => s.adds.set(tag, item);
const remove = (s: ORSet, item: string) => {
  for (const [tag, it] of s.adds) if (it === item) s.removed.add(tag);
};
const has = (s: ORSet, item: string) =>
  [...s.adds].some(([tag, it]) => it === item && !s.removed.has(tag));
function mergeSet(a: ORSet, b: ORSet): ORSet {
  return { adds: new Map([...a.adds, ...b.adds]), removed: new Set([...a.removed, ...b.removed]) };
}
```

## In the wild
<!--meta block=wild-->

- **Yjs** — Open source, current; a CRDT library for shared text and structured data, used to build collaborative editors. {#wild-yjs}
- **Automerge** — Automerge 3, 2025; an open-source CRDT library that stores a JSON-like document and merges changes made on different devices, including offline. {#wild-automerge}
- **Redis Active-Active** — Redis Software and Redis Cloud, current; multi-region databases. Counters and sets merge by CRDT rules; strings keep the last write. {#wild-redis-active-active}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **state or operation based** — State-based types tolerate lossy delivery and ship more bytes; operation-based types ship less and need reliable, causally ordered delivery.
- **sync interval and delta size** — A longer interval widens the window in which replicas disagree. Shorten it when replica divergence passes what your readers accept. Send deltas when full state is too large to send each time, and resend a lost delta.
- **garbage-collection schedule** — When tombstones are removed; every replica must first confirm that it has seen the delete. Run it more often when metadata per object rises between runs. Keep the counter slot of a retired replica, because the slot holds part of the total.

### Signals to watch
<!--meta polarity=signal-->

- **metadata size per object** — Tombstones, tags and per-replica entries as a share of live data. A steady rise often means that no compaction runs, or that one replica never confirms.
- **replica divergence** — The age or version gap between a replica's last merged state and each peer's latest. It is the staleness that a reader can see.
- **merge time** — How long a merge takes on a large object; it rises with metadata and delays sync.

### Failure modes under load
<!--meta polarity=failure-->

- **unbounded growth** — A long-lived document or simple set that is never compacted keeps every tombstone. Memory and load time then grow with its history, not with its live size.
- **violated invariant** — Two replicas each accept a change that is valid alone. The merged result breaks a rule, such as a limit or a unique key.
- **replica that never returns** — A device gone for good blocks compaction, which waits for every replica to confirm. Set a timeout after which the replica leaves the confirm set. If the device returns, replace its old state with a full copy, because merging the old state brings removed items back. Writes that the device never sent are lost with its old state, unless the app first saves them and applies them again as new writes.

### Readiness checklist
<!--meta polarity=check-->

- Confirm the rule you care about needs no agreement across replicas, or keep it on a consensus path
- Pick a vetted type or library before you design your own
- Decide when tombstones are compacted and who confirms a delete
- Decide what a replica that returns late does with its old state and its unsent writes
- Test merges with duplicated, reordered and delayed messages

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Consistency & Replication](../../../themes/consistency-and-replication.md) — A merge built into the data type lets replicas take writes alone and still converge. {#fluency-consistency-and-replication}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Gossip Protocol](./gossip-protocol.md) — State-based conflict-free replicated data types (CRDTs) spread by gossip and tolerate its duplicates and reordering.
- [HyperLogLog](./hyperloglog.md) — A cardinality sketch merges like a conflict-free replicated data type: replicas take the larger value per register, in any order.
- [CAP Theorem](../../../themes/cap-theorem.md) — A system that stays available during a split can use a conflict-free merge to bring its replicas back to one value.

**Alternative to**

- [Vector Clock](./vector-clock.md) — Builds the merge into the type, so counters and sets leave no conflict for the app to resolve.
- [Quorum & Consensus](./quorum-consensus.md) — Converges with no agreement step, at the cost of enforcing no cross-replica rule.

**Requires**

- [Replication](./replication.md) — A conflict-free replicated data type (CRDT) is useful only where several replicas accept writes.

**Prevents**

- [Split-Brain](../../../hazards/split-brain.md) — Both sides keep writing during a partition, and counters and sets merge with no choice of winner.

**Exposed to**

- [Clock Skew](../../../hazards/clock-skew.md) — A last-write-wins register keeps the value with the higher timestamp, so skewed clocks pick the wrong winner.

<!-- relationships:end -->
