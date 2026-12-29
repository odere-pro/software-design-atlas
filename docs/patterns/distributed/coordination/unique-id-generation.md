---
title: Unique ID Generation
description: "Generate keys on any node without asking a central allocator, and still index well"
area: distributed-data
owner: Oleksandr Derechei
tags: [data-modeling, throughput]
status: stable
aliases: [snowflake id, UUIDv7, ULID, distributed id generation, time-ordered id, sortable id, auto-increment alternative]
solves: [two servers generated the same primary key and one insert failed, our inserts got slower as the table grew and the primary key is a random uuid, asking the database for the next number has become a bottleneck on the write path, I need ids that can be generated while partitioned and merged later without collisions, I want to know roughly when a row was created from its id alone]
asks: [How do I create primary keys on many servers without collisions and without a shared sequence?, What are those record keys called that start with a timestamp so they sort by when they were made?, How can many computers each number their own records without ever picking the same number?, Random v4 keys are causing B-tree page splits; which 64-bit or 128-bit key layout keeps inserts at the right edge?]
---

# Unique ID Generation

Builds an identifier from a clock reading, followed by random bits or by a machine number and a counter. Any node can generate a key that nothing else will produce. The clock sits in the high bits, so keys reach the index in roughly creation order.

## What it is
<!--meta block=description-->

Random bits let every machine make its own ids with no central counter, but random keys scatter inserts across an index and slow writes. A time-ordered id starts with a clock reading. Random bits, or a machine number and a counter, follow it. Ids from any machine then sort roughly by creation time, so they land at the end of the index. They stay unique with no coordination for each id.

## Explained
<!--meta block=explain-->

Unique id generation lets every machine issue its own ids without asking a central counter. Each id has a clock reading in its highest bits. In UUIDv7 (universally unique identifier, version 7), the standard 128-bit form, the rest is random, sometimes with a counter. In the 64-bit form, the rest is the machine's own number and a counter for ids made in the same millisecond. Ids then sort roughly by creation time, so inserts land at the end of an index instead of scattering across it. A fully random key sends most inserts to a different page. Page splits (a full index page cut in two) then happen all over the index, and cache is wasted. Choose a time-ordered id when one database sequence (a counter the database hands out) cannot serve every writer. The cause can be throughput, several independent writers or offline writes. Otherwise a sequence is smaller, denser and simpler.

- **Clock steps back.** In the 64-bit form, a clock that moves backwards can repeat an id, so refuse to issue ids until it catches up.
- **Hot index tail.** At extreme rates the newest end of the index is hot, so put a shard or tenant prefix before the timestamp.
- **The id leaks.** It shows creation time, and the 64-bit form shows fleet size. Expose an opaque random id at your API boundary.

**Example.** A 64-bit layout holds 41 bits of milliseconds, 10 bits of machine number and 12 bits of counter. So 1,024 machines can each make 4,096 ids per millisecond, about 4.1 million a second per machine. The 41-bit clock lasts about 69 years from its chosen start date. Machine 7 last issued an id at millisecond 1,000, and its clock now reads 970 after a correction. It refuses to issue for 30 ms and raises an alert, rather than risk repeating an id. The 4,097th request inside one millisecond waits for the next.

## How it works
<!--meta block=structure-->

```mermaid caption="Why do ids from two machines land on the same index page? The timestamp sits highest, so ids sort by time and inserts land at the index tail. With the node id above the timestamp instead, each node gets its own region of the index, which spreads a hot tail page but gives up time order."
flowchart LR
    subgraph G1["Generator, node id 5"]
        A1["assemble: time | 5 | seq"]
    end
    subgraph G2["Generator, node id 9"]
        A2["assemble: time | 9 | seq"]
    end
    W["Writer"]
    IDX[("Primary key index")]
    TAIL["Tail leaf page"]
    A1 -->|"1 generate locally, no round trip"| W
    A2 -->|"1 generate locally, no round trip"| W
    W -->|"2 insert"| IDX
    IDX -->|"3 time in the high bits, so both land here"| TAIL
```

```mermaid caption="How are the 64 bits divided, and what does each field limit? The timestamp lasts 69 years, the node id allows 1,024 generators, and the sequence allows 4,096 ids per generator per millisecond. After that, the generator waits for the next millisecond."
flowchart LR
    subgraph ID["One 64-bit id, highest bit on the left"]
        S["sign: 1 bit, always 0"] -->|"next lower bits"| T["timestamp: 41 bits, ms since a chosen epoch"]
        T -->|"next lower bits"| N["node id: 10 bits, 1024 generators"]
        N -->|"next lower bits"| Q["sequence: 12 bits, 4096 per node per ms"]
    end
```

## Variations
<!--meta block=variations-->

- **Fully random 128-bit identifier (UUIDv4)** — No clock, no node id, no coordination, and no ordering. Use it when the identifier is public and must reveal nothing. Avoid it as the primary key of a large indexed table.
- **Time-ordered 128-bit identifier (UUIDv7)** — A millisecond timestamp prefix, then randomness. UUIDv7 is standardized in Request for Comments (RFC) 9562, an internet standard, in May 2024, replacing RFC 4122. It puts 48 bits of Unix milliseconds first. Many libraries provide it. It has no node id, so there is none to assign. The default choice for a new system.
- **Compact 64-bit time, node and sequence (Snowflake ID)** — Half the width of a UUID, which saves space in every index and foreign key. The price, which only this form pays, is assigning each generator a distinct node id and keeping that assignment correct as the fleet changes.
- **Sortable text encoding (ULID)** — A millisecond timestamp and random bits, written in a case-insensitive base32 alphabet. The string sorts the same way the bytes do. Useful when the id travels through systems that only handle text, such as object keys or log lines.
- **Range allocation from a coordinator** — A coordinator hands each node a block of numbers. The node issues ids from it locally until the block is used up. Ids stay small and dense, and the cost is a dependency and one round trip per block.
- **Shard-prefixed identifier** — Put a [shard](../routing/sharding.md) or tenant discriminator above the timestamp. Global ordering is given up on purpose, in exchange for spreading inserts across as many hot pages as there are shards.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Any node generates a key** with no round trip, so the write path has no central allocator to queue behind or lose.
- **A time-ordered key keeps inserts** at the index tail, so pages fill densely and the hot pages stay cached.
- **Writers can be partitioned**, offline or in different regions and still produce keys that do not collide. In the 64-bit form, each writer needs a distinct node id.
- **The key doubles as a rough creation timestamp**, which makes range scans and retention windows cheap.

### Cons
<!--meta polarity=con-->

- **The identifier leaks what it encodes**: creation time to anyone holding one. The 64-bit form also shows fleet size to anyone collecting a few.
- **Correctness depends on the clock**, so a backwards step can produce a duplicate or an out-of-order key.
- **128-bit keys double index** and foreign-key width against a 64-bit integer, on every table that references them.
- **Node-id assignment still needs coordination** in the 64-bit form, once per process instead of once per id.
- **Each field is a ceiling** in the 64-bit form: the epoch choice sets an exhaustion date. When the sequence runs out inside one tick, the generator waits for the next.
- **Ordering is only as good** as clock agreement between nodes, so two ids a few milliseconds apart say nothing reliable about which event happened first.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several independent databases** or shards hold one logical table, so no single sequence can number all its rows.
- **The identifier is the primary** key of a large, heavily-written indexed table, where random keys cost extra page splits and log volume.
- **Writers must keep working while partitioned** from each other, or offline, and reconcile later.

### Avoid when
<!--meta polarity=avoid-->

- **One database writer already owns** the sequence and has the throughput — a native sequence is smaller, denser and has no clock dependency.
- **The identifier is public and must reveal nothing**: use randomness, and keep any sortable key internal.
- **You need a total order** you can reason about across nodes — this gives approximate order, not consensus.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Time-ordered key on a heavily-written table** — Make the primary key of your largest table a time-ordered id. Every insert lands at the index tail, so pages fill densely and the hot pages stay cached. With random keys, most inserts touch a different page, which is often not in the cache. Pages split across the whole index and stay partly empty, which raises [write-ahead log](write-ahead-log.md) volume.

- **Refuse when the clock steps back** — Machine 7 last issued at millisecond 1,000, and its clock now reads 970 after a correction. It refuses to issue for 30 ms and raises an alert, so no id repeats. You pay 30 ms of stalled writes on one machine instead of a duplicate key. Save a timestamp ahead of the ids you issue. After a restart, wait past it, because "last" is lost with the memory. See [clock skew](../../../hazards/clock-skew.md).

  ```typescript
  function nextId(): bigint {
    let now = Date.now() - EPOCH;
    if (now < last) throw new ClockWentBack(last - now); // refuse and alert
    if (now === last) {
      seq = (seq + 1) & 0xfff;           // 12-bit counter
      if (seq === 0) while ((now = Date.now() - EPOCH) <= last) {} // wait for next ms
    } else {
      seq = 0;
    }
    last = now;
    return (BigInt(now) << 22n) | (BigInt(node) << 12n) | BigInt(seq);
  }
  ```

- **Opaque id at the API, sortable key inside** — Keep the time-ordered id as the internal primary key and hand clients a separate random id. The index keeps its tail locality. Anyone holding a public id learns nothing about creation time or fleet size.

- **Shard prefix at extreme insert rates** — When the newest end of the index becomes hot, put a [shard](../routing/sharding.md) or tenant number above the timestamp. Inserts spread across as many hot pages as there are shards. You give up global ordering on purpose, so a query by time must merge across shards.

### Bad
<!--meta polarity=bad-->

- **Random 128-bit primary key on a large table** — A fully random key sends most inserts to a different index page. Pages split across the whole index, half-empty pages waste cache, and write volume climbs.
- **Deciding which event came first from id order** — Two machines make ids a few milliseconds apart. Their clocks can disagree by more than that, so the ids do not show which event happened first. If your logic needs a true order across nodes, have one writer assign it or agree it by consensus, and read id order as approximate.
- **Publishing the time-ordered id** — A sortable id in a public URL shows when each record was created. Expose a random id at the boundary instead.
- **Two generators sharing one machine number** — Uniqueness holds only while each generator holds a distinct machine number. Two processes started with the same number issue identical ids in the same millisecond, and the second insert fails or overwrites.

## Use cases
<!--meta block=usecases-->

- **One table spread over several databases** — Several shards or regional databases hold one logical table, so no single sequence can number all rows. Each process issues its own keys with no round trip.
- **Writers that work offline or partitioned** — Writers in different regions, or cut off from each other, keep producing keys and reconcile later. In the 64-bit form, give each writer a distinct machine number so that ids do not collide.
- **Retried writes from a client** — A client generates the id before its first attempt and sends the same id on every retry. The id doubles as the [deduplication key](../../messaging/idempotency.md), so a retried write lands once.
- **Retention windows and time-range scans** — The key doubles as a rough creation timestamp. Deleting records past a retention window, or scanning one span of time, becomes a key-range operation with no separate time index.
- **Ids that travel as text** — Object keys and log lines carry the id as a string. Write the time-ordered bits in a case-insensitive base32 alphabet, as ULID does, and the text still sorts by time.
- **Ids that must stay short** — A public code has room for only a few characters, too few for a clock-plus-counter id. A coordinator hands each node a block of numbers to issue locally. The [short-link design](../../../designs/bitly.md) shows it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the 64-bit layout, including the clock-went-backwards branch"
const EPOCH = 1_700_000_000_000n; // chosen once; changing it invalidates every existing id
const NODE_BITS = 10n, SEQ_BITS = 12n;
const MAX_SEQ = (1n << SEQ_BITS) - 1n;
const nowMs = () => BigInt(Date.now()) - EPOCH;

class IdGenerator {
  // In memory only. After a restart, wait past a saved timestamp that is ahead of every issued id
  // before the first id: a clock that stepped back meanwhile would pass the check below.
  private lastMs = -1n;
  private seq = 0n;
  constructor(private nodeId: bigint) {
    if (nodeId >> NODE_BITS) throw new Error("node id does not fit in 10 bits");
  }

  next(): bigint {
    let ms = nowMs();
    if (ms === this.lastMs) {
      this.seq = (this.seq + 1n) & MAX_SEQ;
      // 4096 ids used inside one millisecond: the only correct move is to wait.
      if (this.seq === 0n) while ((ms = nowMs()) <= this.lastMs);
    } else if (ms < this.lastMs) {
      // The clock moved backwards. Issuing now risks repeating an id we already
      // handed out, so refuse rather than produce a duplicate silently.
      throw new Error(`clock went backwards by ${this.lastMs - ms}ms`);
    } else {
      this.seq = 0n;
    }
    this.lastMs = ms;
    // Field order IS the sort order: time highest, so ids compare by time first.
    return (ms << (NODE_BITS + SEQ_BITS)) | (this.nodeId << SEQ_BITS) | this.seq;
  }
}
```

## In the wild
<!--meta block=wild-->

- **PostgreSQL 18** — 2025; the built-in `uuidv7()` function generates RFC 9562 version 7 keys, so a key column can default to it. {#wild-postgres-uuidv7}
- **Python 3.14** — 2025; `uuid.uuid7()` in the standard library issues version 7 ids, with a counter that keeps them increasing within one millisecond. {#wild-python-uuid7}
- **Snowflake** — Twitter, 2010, repository archived in 2021; the 64-bit time, machine and sequence generator that gave the compact layout its name. {#wild-snowflake}
- **MongoDB ObjectId** — The default `_id`; the driver builds 12 bytes from a seconds timestamp, a per-process random value and a counter. {#wild-mongodb-objectid}
- **ULID** — Universally Unique Lexicographically Sortable Identifier, an open specification; its 26-character base32 text sorts the same way its bits do. {#wild-ulid}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Field widths and epoch** — How many bits go to timestamp, node id and sequence, and which epoch the timestamp counts from. Each choice is a ceiling: generator count, ids per tick, and the date the timestamp field overflows.
- **Node-id assignment source** — How a generator of the 64-bit form gets its own id. The source is static config, a lease from a coordination service, or the instance address. It decides what happens when the fleet is replaced.
- **Clock-regression policy** — Whether a backwards clock step blocks id generation, throws, or is absorbed by a counter that only increases. That counter ignores the wall clock until the clock catches up. State held only in memory is lost in a restart. Save a timestamp ahead of the ids you issue, and wait past it before the first id.
- **Key width at rest** — 64-bit integer versus 128-bit value, which propagates into every index and foreign key that references the row.
- **Backwards-skew tolerance** — The largest backwards clock step the generator waits out before it throws and alerts. Set it from the clock offset you observe against a reference (see the clock offset signal).

### Signals to watch
<!--meta polarity=signal-->

- **Index page splits and write amplification** — Splits per second and bytes written to the log per row inserted. The direct measure of whether keys are arriving in order.
- **Sequence exhaustion events** — How often a generator uses its whole per-tick sequence and has to wait. Tells you the current headroom against burst write rate.
- **Clock offset against a reference** — How far each generator drifts from a trusted time source. Correctness rests on this, and nothing else reports it.
- **Duplicate-key rejection rate** — Unique-constraint violations on the primary key. Should be zero; a nonzero count points first to two generators sharing a node id, then to clock regression or retried inserts.

### Failure modes under load
<!--meta polarity=failure-->

- **Two generators share a node id** — A misconfigured or reused node id makes two machines produce identical ids in the same millisecond. The collision shows as a unique-constraint violation on insert, or as silent overwrites where there is no constraint.
- **Insert throughput decays as the table grows** — This is the sign of random keys. Inserts are fast on an empty table. They slow down as the index outgrows the buffer cache and most inserts touch an uncached page.
- **Clock step stalls the write path** — A time correction moves the clock backwards. The generator refuses to issue ids until the clock catches up. Writes block for the length of the correction.
- **Tail page becomes the write hot spot** — Perfect time ordering puts every insert on the rightmost leaf page. The locality win turns into lock contention on that one page.

### Readiness checklist
<!--meta polarity=check-->

- In the 64-bit form, node ids are unique by construction — leased or computed, not hand-assigned in config where a copy-paste reuses one.
- A test that steps the clock backwards, also across a restart, shows generation stopping and an alert firing, with no id reissued.
- The key width and the epoch are recorded as decisions, since neither can be changed later without rewriting every stored id.
- Sequence exhaustion is measured, so the per-tick ceiling is known against real burst rates rather than assumed.
- Any identifier exposed publicly is opaque, so the internal sortable key does not leak creation time or fleet size.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Scaling Writes](../../../themes/scaling-writes.md) — Issue time-ordered ids on any node so inserts stay cheap to index. {#fluency-scaling-writes}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Sharding](../routing/sharding.md) — A shard prefix above the timestamp spreads inserts, at the cost of global ordering
- [Write-Ahead Log](./write-ahead-log.md) — Random keys cause more page splits, and each split adds log volume
- [Idempotency](../../messaging/idempotency.md) — A client-generated id doubles as the deduplication key for a retried write
- [LSM Tree](./lsm-tree.md) — Compaction cost depends on key order, so the same ordering that helps a B-tree helps here

**Often confused with**

- [Correlation Identifier](../../messaging/correlation-identifier.md) — This generates primary keys; a correlation id tags related messages and is not meant to be a record's key.

**Exposed to**

- [Clock Skew](../../../hazards/clock-skew.md) — A backwards or disagreeing clock can repeat or misorder an id, so the generator must refuse or wait.

**Demonstrated by**

- [Bitly](../../../designs/bitly.md) — Bitly shows it end to end: blocks of 1000 ids, permuted, then encoded as seven characters.

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Managed open-source relational engines generate time-ordered keys in the database, as PostgreSQL 18's uuidv7() does.

<!-- relationships:end -->
