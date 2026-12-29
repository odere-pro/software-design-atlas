---
title: Vector Clock
description: "Per-replica counters on each version, so a store can tell an older write from a concurrent one"
area: distributed-coordination
owner: Oleksandr Derechei
tags: [consistency, state-management]
status: stable
aliases: [version vector, logical clock, Lamport timestamp, causal ordering, happened-before, dotted version vector]
solves: ["two replicas took a write for the same key while cut off, and now I cannot tell which is newer", last write wins by timestamp keeps dropping one of two simultaneous edits without any error, my shopping cart lost an item when the phone and the laptop both added one, I need to know whether one update came before another without trusting machine clocks]
asks: [How do I detect that two edits to one record happened independently instead of one following the other?, "What is the technique that tags each version with a map of counts, one for every server that wrote it?", Two people changed the same thing at once on different computers; how can the system notice that?, "In our leaderless store, how do we return siblings for conflicting writes instead of trusting NTP-synchronised timestamps?"]
---

# Vector Clock

Give every version of a value a map of per-replica counters. Any two versions then compare as one older than the other, or as concurrent.

## What it is
<!--meta block=description-->

When replicas accept writes without coordinating, a store that orders versions by wall-clock time silently loses one of two concurrent writes. A vector clock attaches a map of counters, one per replica, to each version. Comparing two maps shows whether one version came from the other or the two are concurrent. The store keeps concurrent versions side by side, as siblings. It does not merge them for you.

## Explained
<!--meta block=explain-->

The replica that takes a write adds one to its own counter in the clock the client read. If that clock lacks the replica's last count for the key, the client missed a write. The replica then makes it read again, or keeps both versions. A client that merges siblings sends back the larger counter for each entry. To compare two versions, check every entry. If one map is at most the other everywhere, that version is an ancestor or a copy, and you can drop it. If each map is ahead somewhere, the writes were concurrent, meaning neither writer saw the other, and you keep both. Choose it over last-write-wins by timestamp when replicas accept writes without a leader and losing an update is costly. Machine clocks drift, and timestamps pick a winner by accident.

- **No merge.** It finds conflicts only. Write a merge rule, or use a conflict-free replicated data type (CRDT), which merges by itself.
- **Growing clock.** A vector clock gets one entry per writer. Server IDs keep it short. Pruning old entries does too, but causes false conflicts.

**Example.** Three replicas hold a cart. A stores \[milk\] with clock {A:1}. Phone and laptop both read it. The phone writes through B: \[milk, eggs\], clock {A:1, B:1}. The laptop writes through C: \[milk, bread\], clock {A:1, C:1}. When a replica compares them, B is ahead on one entry and C on the other, so it keeps both. The next read returns both carts, and the app takes the union \[milk, eggs, bread\]. It writes that back through A, which stores clock {A:2, B:1, C:1}, ahead of both. Timestamps would have dropped one of the two items without a trace. A union cannot tell a removed item from an unseen one, so deletes can return.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a store tell a stale version from a concurrent one? Each write at 1 and 2 adds one to its own replica's counter, so v1, behind both, is dropped at 3. After the fetch at 4, the comparison at 5 finds that v2 and v3 each lead on one entry and keeps both, and the merged write at 6 ticks A, which puts v4 ahead of both."
flowchart LR
    V1["v1 {A:1}"]
    V2["v2 {A:1, B:1}"]
    V3["v3 {A:1, C:1}"]
    Cmp{"Compare v2 and v3"}
    Keep["Keep both as siblings"]
    Drop["Drop v1"]
    V1 -->|"1 B reads v1, writes"| V2
    V1 -->|"2 C reads v1, writes"| V3
    V1 -->|"3 behind both"| Drop
    V2 -->|"4 reader fetches"| Cmp
    V3 -->|"4 reader fetches"| Cmp
    Cmp -->|"5 B:1 vs 0, C:0 vs 1"| Keep
    Keep -->|"6 caller merges, writes v4 via A"| V4["v4 {A:2, B:1, C:1}"]
```

```mermaid caption="What happens when two replicas write without seeing each other? Replica B finds each version ahead on one entry and returns both, and the merged write replaces them."
sequenceDiagram
    autonumber
    participant A as Replica A
    participant B as Replica B
    participant R as Reader
    A->>A: write x, clock {A:1}
    B->>B: write x, clock {B:1}
    Note over A,B: neither saw the other's write
    A->>B: replicate x {A:1}
    B->>B: compare {A:1} with {B:1}
    Note over B: each is ahead on one entry, so concurrent
    B->>B: keep both versions
    R->>B: read x
    B-->>R: both versions with their clocks
    R->>B: write merged x, clock read {A:1, B:1}
    B->>B: own last count is 1, so store x {A:1, B:2}
```

The clock travels with the data. Each replica also keeps, on its own disk, the last count it issued for each key. Four rules:

1. **On a local write**, the replica checks that the clock the client read holds its own last count. If so, it adds one to that entry. If not, the client missed a write. The replica makes it read again, or keeps both versions with a dot (see Variations).
2. **On receiving a version**, it compares the incoming clock with each clock it holds.
3. **If one clock is at most the other everywhere**, the replica drops the lower version, an ancestor or a copy.
4. **If neither is**, the versions are concurrent and the replica keeps both. The next reader gets both and merges the values by the application's rule. It sends the result back with the larger counter per entry. The replica that takes the write adds one on its own entry. That clock is ahead of both siblings, which retires them.

## Variations
<!--meta block=variations-->

- **Lamport timestamp** — Leslie Lamport's logical clock (1978): one counter per process instead of a vector. Every message carries it, and every receiver moves its own past the sender's value. Colin Fidge and Friedemann Mattern independently proposed the vector form in 1988. It is tiny and gives a total order that respects cause and effect: one fixed place per event, with ties broken by process ID. That suits ordering a log. It cannot say two events were concurrent, so it cannot detect a conflict.
- **Version vector** — the exact name for the clocks on this page. It counts versions of one item per replica, and only a write to that item advances it. A strict vector clock counts the events of each process and also advances on messages.
- **Dotted version vector** — a version vector that keeps the clock the client read apart from a dot. The dot is the replica and count of this one write. A write replaces a version only if the clock its client read covers that dot. One replica can then serve many clients without falsely ordering their concurrent writes or keeping replaced values as siblings. Riak adopted it to stop that sibling growth.
- **Pruned clock** — a vector cut to a fixed size by removing the oldest entries. Amazon's 2007 Dynamo paper, whose shopping cart made vector clocks known, does this. It stores a time with each entry to find the oldest; DynamoDB does not use vector clocks. The clock stays small, but a removed entry makes a descendant look concurrent, so you get a few extra siblings.
- **Hybrid logical clock** — a wall-clock reading and a small counter in one value, which stays close to real time and still orders causally. It orders versions but, like a Lamport timestamp, cannot detect concurrency. Choose it for ordered timestamps that humans can read; see [Clock Skew](../../../hazards/clock-skew.md).

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Detects concurrent writes** — the store keeps both, where wall-clock order drops one without a sign. This holds if each replica checks a write against its own last count, or uses dots.
- **Needs no synchronised clocks** — it counts events, not seconds, so a replica with a clock hour off still orders correctly.
- **Needs no coordination on write** — a replica ticks its own counter locally, so writes stay available during a partition.
- **Proves ancestry both ways** — a lower clock means an ancestor and a concurrent pair means a conflict, which a Lamport timestamp cannot tell you.

### Cons
<!--meta polarity=con-->

- **Detects conflicts but does not resolve them** — siblings go back to the reader. Write a merge rule, or keep the data in a [conflict-free replicated data type (CRDT)](./crdt.md).
- **The clock grows with the writers** — one entry per replica or client that ever wrote. A large fleet can give a clock as large as the value.
- **Siblings pile up** — if readers do not merge and write back, you store, ship and return every concurrent version.
- **Entries are tied to identity** — a client that gets a new ID on each restart adds a new entry every time. A replica that loses its counter must take a new ID, because reused counts corrupt ordering.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several replicas accept writes** for the same key with no leader, and you must not lose either of two concurrent updates.
- **You cannot trust the clocks** on your machines to order writes, and a lost update would cost money or a customer's data.
- **You want to show the user a conflict** or merge it by rule, such as a union of two carts.

### Avoid when
<!--meta polarity=avoid-->

- **A single leader orders every write** — a position in its [replicated log](./replication.md) is already a total order, and a vector adds bytes for nothing.
- **Losing the older of two writes is acceptable** — last-write-wins by timestamp is simpler, with the risk set out under [Clock Skew](../../../hazards/clock-skew.md).
- **You want merges to need no code** — put the value in a [CRDT](./crdt.md), which merges by construction.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Keep both carts and merge them by union** — A phone writes \[milk, eggs\] through B with {A:1, B:1}. A laptop writes \[milk, bread\] through C with {A:1, C:1}. Each is ahead on one entry, so the store keeps both and the app writes the union back. Timestamps would drop one item.

- **Filter a quorum read down to the true conflicts** — A [quorum read](quorum-consensus.md) returns several versions of one key. Drop every version whose clock is at most another's on every entry, keeping one copy of equal clocks, because it is an ancestor. Return the concurrent survivors with their merged clock, so the client's write-back replaces them.

  ```typescript
  type Clock = Record<string, number>;

  function compare(a: Clock, b: Clock): "before" | "after" | "equal" | "concurrent" {
    let aAhead = false;
    let bAhead = false;
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const x = a[id] ?? 0;
      const y = b[id] ?? 0;
      if (x > y) aAhead = true;
      if (y > x) bAhead = true;
    }
    if (aAhead && bAhead) return "concurrent";
    if (aAhead) return "after";
    return bAhead ? "before" : "equal";
  }
  ```

- **Pick the winner after a Merkle repair** — A [Merkle tree](merkle-tree.md) comparison finds the keys where two replicas differ. Compare the clocks of each differing pair. If one descends from the other, copy the newer version over. If they are concurrent, keep both as siblings, so the repair overwrites neither.

### Bad
<!--meta polarity=bad-->

- **A vector clock behind a single leader** — When one [leader](leader-election.md) orders every write, its position in the replicated log is already a total order. The vector clock never finds a conflict there. Drop it and use the log position.
- **Detecting siblings and never merging them** — The clock finds the conflict and hands both versions back. If readers do not merge and write back, every read ships both. Write a merge rule, or keep the value in a [CRDT](crdt.md) that merges by construction.
- **A new client ID on every restart** — A client with a fresh ID per restart adds an entry every time. A replica that restarts with an empty counter reuses old values and corrupts ordering. Keep writer IDs stable, and give a replica that lost its counter a new ID.
- **Writing without the context you read** — A write must carry the clock its client read. Without it, a replica that only adds one can drop the new write or replace a version the client never saw. Make the client read again, or keep both versions with a dot.

## Use cases
<!--meta block=usecases-->

- **Leaderless writes to the same key** — Several replicas accept writes for one key with no leader. The clock tells you which writes were concurrent, so you keep both.
- **Machine clocks you cannot trust** — Drifting clocks would pick a winner by accident, and a lost update costs money or customer data. A vector clock reads no machine clock. See [clock skew](../../../hazards/clock-skew.md).
- **Writes that must stay open during a partition** — Each replica must accept writes while cut off from the others. A replica checks and ticks only its own counter. After the partition heals, your merge rule resolves the siblings.
- **Conflicts you show to the user or merge by rule** — Two concurrent edits must reach a person or a merge rule. The siblings carry both to the reader.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — tick, merge and compare a vector clock"
type VC = Record<string, number>;

// `read` is the clock the client read. `issued` is this replica's last count for
// the key; save the new count in the same step as the check.
function tick(read: VC, me: string, issued: number): VC {
  // Lower: the client missed a write. Higher: this replica lost its counter.
  if ((read[me] ?? 0) !== issued) throw new Error("read again, or take a new ID");
  return { ...read, [me]: issued + 1 };
}

// A client reconciling siblings takes the larger counter per entry, then writes.
// (Message-passing clocks merge on every receipt; a store keeps both instead.)
function merge(a: VC, b: VC): VC {
  const out: VC = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
  return out;
}

// "before" means a is an ancestor of b; "concurrent" means keep both.
function compare(a: VC, b: VC): "before" | "after" | "equal" | "concurrent" {
  let behind = false, ahead = false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k] ?? 0, y = b[k] ?? 0;
    if (x < y) behind = true;
    if (x > y) ahead = true;
  }
  if (behind && ahead) return "concurrent";
  return behind ? "before" : ahead ? "after" : "equal";
}
```

## In the wild
<!--meta block=wild-->

- **Riak** — Vector clocks, then dotted version vectors from 2.0; returns siblings where the bucket type allows them. Community-maintained since Basho closed in 2017. {#wild-riak}
- **Syncthing** — Actively developed file sync; each file carries a version vector, and concurrent edits on two devices become a `.sync-conflict` copy. {#wild-syncthing}
- **Couchbase Lite** — Version vectors since 4.0, one source ID per database instance; a custom resolver gets both documents, and the default is last-write-wins. {#wild-couchbase-lite}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **clock entry identity** — Use a replica or server ID as the entry, not a client ID, so the number of servers bounds the clock. Two clients that write through one server then share an entry. The server must refuse a write whose clock lacks its last count, or pair each version with a dot (see Dotted version vector).
- **pruning threshold** — The maximum number of entries kept before the oldest is dropped. A lower cap keeps values small, and a higher cap avoids false siblings. Set it above the number of server IDs that ever wrote a key, retired ones included, then raise it while the false-sibling rate falls.
- **merge rule** — What reconciles siblings on read: a union, a per-field choice or a call back to the application.

### Signals to watch
<!--meta polarity=signal-->

- **sibling count per key** — A rising count means no reader is merging and writing back.
- **clock size** — Entries or bytes per version; it grows with the number of distinct writers, so a steady climb points at unstable client IDs.
- **share of reads returning several versions** — The direct measure of how often concurrent writes reach a reader.

### Failure modes under load
<!--meta polarity=failure-->

- **sibling explosion** — With dots, many writers that update a hot key without reading first each add a version. Each read then returns a long list.
- **false conflicts after pruning** — A dropped entry makes an ordered pair look concurrent, so you merge versions that were not in conflict. Count merges whose result equals one of the siblings. Some are true conflicts, so watch the trend, and raise the cap if it climbs.
- **entry sprawl** — Unstable writer IDs grow the clock without bound.

### Readiness checklist
<!--meta polarity=check-->

- Decide who merges siblings and write that merge rule before the first release
- Use stable server IDs. Cap the clock above the number of server IDs that ever wrote a key. Check each write against the server's last count or use dots
- Read before you write, and pass the clock back, so each write descends from what it read
- Alert on keys whose sibling count keeps rising

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Consistency & Replication](../../../themes/consistency-and-replication.md) — Per-replica counters tell an older version from a concurrent one, so no update is silently dropped when replicas take writes alone. {#fluency-consistency-and-replication}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Quorum & Consensus](./quorum-consensus.md) — A Dynamo-style quorum returns several versions and the clocks say which are concurrent.
- [Merkle Tree](./merkle-tree.md) — A Merkle repair finds the differing keys, and the clocks pick the newer version.

**Alternative to**

- [Optimistic Concurrency Control](./optimistic-concurrency-control.md) — Detects concurrent writes across replicas with no single version counter to check.
- [CRDT](./crdt.md) — Detects the conflict and leaves the merge to you.
- [Leader Election](./leader-election.md) — A leader gives one write order, so no clock is needed; a vector clock serves replicas with no leader.

**Requires**

- [Replication](./replication.md) — Version comparison only matters once more than one copy of the data accepts writes.

**Often confused with**

- [Fencing Token](./fencing-token.md) — Also a rising number on writes, but one lock service issues it to reject a stale holder.

**Prevents**

- [Clock Skew](../../../hazards/clock-skew.md) — Removes the dependence on wall-clock order that skew breaks.

<!-- relationships:end -->
