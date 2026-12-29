---
title: HyperLogLog
description: Estimate the number of distinct items in a stream in ~kilobytes
area: distributed-data
owner: Oleksandr Derechei
tags: [performance, resource-management]
status: stable
aliases: [HLL, HyperLogLog++, HLL++, cardinality estimator, approx_count_distinct, distinct count sketch]
solves: [I need unique-visitor counts over billions of events without storing every id, counting distinct values exactly uses far too much memory, an approximate count of unique items is fine if it fits in a few kilobytes, recomputing the distinct count means rescanning every event from the beginning, adding up my daily unique counts double-counts anyone who came back]
asks: [How do I estimate how many different people visited this month by merging small daily summaries instead of raw ids?, What is the algorithm that guesses how many different things it has seen by looking at leading zeros in hashes?, How can I roughly count how many different people came to my site without keeping a list of them?, Which mergeable probabilistic sketch gives cardinality across shards with under one percent standard error in about 12 KB of registers?]
---

# HyperLogLog

A fixed bank of small registers that estimates how many distinct items a stream has contained. Each register keeps the rarest hash pattern it has seen, and the average across registers gives the count with a typical error below 1%.

## What it is
<!--meta block=description-->

HyperLogLog estimates how many distinct items a stream has held. It uses a small fixed bank of registers instead of a set that grows with every id. About 12 KB counts billions of items with a typical error under 1%. It answers only how many, not which ones, and sketches from separate shards or days merge without loss.

## Explained
<!--meta block=explain-->

HyperLogLog estimates how many different items have passed through a stream, using a fixed bank of about 12 KB however many arrive. It hashes each item to a random-looking number and notes how many leading zeros the hash has. A long run of zeros is rare, so the longest run seen hints at how many different items it took to produce it. Many small registers, each keeping its own longest run, average out the noise. Choose it over an exact set of ids when the stream is too big to keep every id and a small error is fine.

- **Never exact.** Keep it away from billing. Below about 1,500 items, a plain list of 8-byte ids is smaller than the full 12 KB.
- **Counts only.** It cannot say which items it counted or whether one was present.
- **Poor overlaps.** Merging by register maximum is lossless for totals, but overlap of two sets compounds two errors. Count totals only.

**Example.** You count unique daily visitors, about 1 billion ids. An exact set of 8-byte ids needs about 8 gigabytes (GB). A sketch with 16,384 registers and a 64-bit hash takes 12 KB. Its standard error is 0.81%, or 8.1 million on 1 billion. About two runs in three land within 8 million of the truth, and about 95 in 100 within 16 million. You keep one sketch per day and merge 30 by taking the larger value in each register, giving monthly uniques from 360 KB. You cannot count visitors who came on both Monday and Tuesday without compounding two errors of that size.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a fixed 12 KB answer \"how many different items have passed through\"? Steps 2 and 3 keep only the rarest hash pattern per register, so memory never grows with the stream. Steps 5 and 6 turn those maxima back into a count whose error you chose in advance."
flowchart LR
    Stream["Event stream"]:::ext
    Svc["Counting service"]
    subgraph Sketch["One sketch — fixed ~12 KB"]
        Regs[("m registers, 6 bits each")]
    end
    Est["Estimator"]
    Client["Dashboard"]:::ext
    Stream -->|"1 item arrives"| Svc
    Svc -->|"2 hash it, top bits pick a register"| Regs
    Svc -->|"3 keep the longer zero run"| Regs
    Client -->|"4 how many distinct?"| Est
    Est -->|"5 read all m registers"| Regs
    Est -->|"6 harmonic mean, bias-corrected"| Client
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How does one item update one register? It is hashed once; its leading bits choose a register and the run of leading zeros in the rest records the rarest pattern that register has seen. A harmonic mean across all registers turns \"rare patterns imply scale\" into a cardinality estimate."
flowchart LR
    K["Item"] -->|"hash once"| H["64-bit hash"]
    H -->|"first p bits"| B["Pick a register"]
    H -->|"remaining bits"| Z["Count leading zeros"]
    Z -->|"rank = zeros + 1"| R["Register = max(old, rank)"]
    B -->|"index"| R
    R -->|"across all registers"| M["Harmonic mean"]
    M -->|"bias-corrected"| E["Estimated distinct count"]
```

## Variations
<!--meta block=variations-->

- **HyperLogLog++** — Google's refinement. A 64-bit hash avoids collisions at very large counts, and a fitted bias correction improves estimates at small counts. Between the two, the error is the same. A sparse mode makes the sketch smaller when the set is small.
- **Sparse versus dense representation** — While the set is small, store only the registers that hold a value, for example as (index, value) pairs. Switch to the full flat array, the dense form, once enough registers fill. A near-empty sketch then takes far less than 12 KB.
- **LogLog and SuperLogLog** — The predecessors. LogLog takes the arithmetic mean of the registers, at about 1.30/√m error. SuperLogLog drops the largest registers before averaging, which cuts the error to about 1.05/√m. HyperLogLog's harmonic mean replaces that heuristic with an estimator you can analyse, at a slightly lower 1.04/√m.
- **Streaming rollup versus one-pass scan** — Because registers merge by element-wise maximum, sketches union losslessly. Keep one sketch per shard or per time window, update it as events arrive, and combine the sketches into a total without re-reading raw events. Or compute one sketch in a single scan over stored data.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Tiny, fixed memory** — roughly 12 KB of registers estimates cardinalities into the billions, versus gigabytes for an exact set of the same keys.
- **Predictable error** — the typical error is known in advance and more registers tighten it; single runs can exceed it.
- **Sketches merge losslessly by element-wise maximum** — union per-shard or per-day sketches into a grand total without double-counting or re-reading events.
- **Insert is O(1): one hash**, then a single max against one register.

### Cons
<!--meta polarity=con-->

- **Estimates only cardinality** — it cannot tell you whether a specific item is present, how often it appeared, or list what it counted.
- **Always approximate**: a small percentage error is inherent, so it is wrong for exact billing, dedup, or anything that must reconcile to the unit.
- **Overkill for small sets** — the dense 12 KB array takes the space of about 1,500 raw 8-byte ids. Below that count, a plain list of ids is smaller and exact. A sparse sketch stays small, but it is still an estimate.
- **Intersections are hard** — union is exact via max, but estimating the overlap of two sets by inclusion-exclusion compounds the error badly.
- **No removal or windowing** — a sketch cannot forget an item, so a sliding-window distinct count needs one sketch per window.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need the count of distinct items** — unique visitors, distinct IPs, distinct search terms — over a volume too large to keep every id.
- **A typical error near 1%** is acceptable, and the whole running count must fit in kilobytes.
- **You want to union counts** across shards or time windows cheaply — daily sketches that roll up into a monthly unique total.

### Avoid when
<!--meta polarity=avoid-->

- **You need an exact distinct count**, or the number feeds billing or dedup that must reconcile exactly.
- **The expected cardinality is small** — below about 1,500 items a plain list of ids is smaller than the dense sketch, exact, and simpler.
- **You need per-item frequency** ("how many times") or membership ("is this one present"). Use a [Count-Min Sketch](./count-min-sketch.md) for frequency and a [Bloom filter](./bloom-filter.md) for membership.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Daily visitor sketches rolled up to a month** — You count about 1 billion visitor ids a day. Keep one 12 KB sketch per day instead of an 8 GB set of ids. Merge 30 daily sketches for monthly uniques from 360 KB, with no raw event re-read.
- **Per-shard sketches merged at the end** — Each shard counts the distinct IPs it sees in its own sketch. All sketches use the same precision and hash. A reduce step unions them by element-wise maximum, as in [MapReduce](mapreduce.md). An IP seen on three shards still counts once, and no shard ships its list of IPs.
- **Registers sized from the error you can accept** — Your dashboard of distinct search terms tolerates about 1% error. The standard error is about 1.04/√m, so 16,384 registers give 0.81% in about 12 KB. About one run in three lands outside 0.81%.

### Bad
<!--meta polarity=bad-->

- **Billing customers on the estimate** — You invoice per unique active user from a sketch. At 0.81% standard error, 1 billion users carries about 8.1 million of error. The invoice cannot reconcile to the unit. Count billable users with an exact set or a database query instead.
- **Counting the overlap of two days** — You want visitors who came on both Monday and Tuesday. You add the two daily estimates and subtract the estimated union. A small true overlap disappears inside both errors, and the answer can come out negative. Union is exact by register maximum; intersection is not.
- **Asking whether one user was seen** — You try to check if a given id is already in the sketch before sending a welcome email. The registers keep only the longest zero run per bucket, so the item itself is gone. The sketch answers how many, never which ones. Use a [Bloom filter](bloom-filter.md) for membership, or a [Count-Min Sketch](count-min-sketch.md) for how often.
- **One sketch per small tenant** — You give each of thousands of tenants a sketch, and most see a few hundred distinct users. If the library stores only the dense form, each sketch takes 12 KB, while 300 ids of 8 bytes take 2.4 KB. With a sparse form the sketch is small too, but the count is still an estimate. Use an exact set until a tenant outgrows it.

## Use cases
<!--meta block=usecases-->

- **Unique visitors on a high-traffic site** — Count distinct visitors per page per day when the ids run into the billions. About 12 KB per counter replaces gigabytes of stored ids.
- **Distinct IPs or search terms in a log stream** — Report how many different sources or queries a service saw each hour. An error near 1% does not change the report, and the counter stays at its fixed size however many events arrive.
- **Rollups across arbitrary date ranges** — Store one sketch per group per day in a reporting table. A query unions the days it needs, so a week or a year comes without re-reading events. A year costs 365 unions per group on every read.
- **Replicas that count without coordination** — Let each replica update its own sketch, with the same precision and hash, and merge by register maximum. The merge ignores order and repeats, like the merge of a [conflict-free replicated data type (CRDT)](crdt.md), so replicas converge on the same count.
- **Sliding-window distinct counts** — Keep one sketch per window, such as one per hour, and union the windows inside the range. A sketch cannot forget an item, so you drop a whole window when it ages out.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal estimator"
class HyperLogLog {
  // Uint8Array spends 16 KB at p = 14; packing 6-bit registers gives the 12 KB figure
  private readonly registers: Uint8Array;

  // p bucket bits → m = 2^p registers; p = 14 gives ~0.81% standard error
  constructor(private readonly p = 14) {
    this.registers = new Uint8Array(1 << p);
  }

  add(key: string): void {
    // hash32: any well-mixed 32-bit hash; every writer must use the same function and seed
    const h = hash32(key);
    const bucket = h >>> (32 - this.p);               // top p bits pick the register
    const rest = (h << this.p) | (1 << (this.p - 1)); // remaining bits, with a tail guard
    const rank = Math.clz32(rest) + 1;                // position of the leftmost 1-bit
    if (rank > this.registers[bucket]) this.registers[bucket] = rank;
  }

  count(): number {
    const m = this.registers.length;
    let sum = 0;
    let zeros = 0;
    for (const r of this.registers) {
      sum += 2 ** -r;                                 // harmonic-mean denominator
      if (r === 0) zeros++;
    }
    const alpha = 0.7213 / (1 + 1.079 / m);           // bias constant
    const raw = (alpha * m * m) / sum;
    if (raw <= 2.5 * m && zeros > 0) return m * Math.log(m / zeros); // small range: linear counting
    return raw;                                       // 32-bit hash, no large-range correction: collisions bias it past ~100 million
  }

  // union: element-wise maximum; both sketches need the same p and hash
  merge(other: HyperLogLog): void {
    if (other.p !== this.p) throw new Error("precision mismatch");
    for (let i = 0; i < this.registers.length; i++) {
      if (other.registers[i] > this.registers[i]) this.registers[i] = other.registers[i];
    }
  }
}
```

## In the wild
<!--meta block=wild-->

- **Redis and Valkey** — `PFADD` adds items, `PFCOUNT` estimates the distinct count, `PFMERGE` unions sketches; Valkey, the 2024 open-source fork, keeps the same commands. {#wild-redis}
- **PostgreSQL postgresql-hll** — An `hll` column type with `hll_add` and `hll_union_agg`, so per-group distinct counts are stored and unioned in SQL. {#wild-postgresql-hll}
- **Google BigQuery** — `HLL_COUNT.INIT` builds a HyperLogLog++ sketch, `HLL_COUNT.MERGE_PARTIAL` unions stored sketches into one, and `HLL_COUNT.EXTRACT` reads the estimate. {#wild-bigquery}
- **Presto / Trino** — `approx_distinct()` returns an estimate; `approx_set()` builds a HyperLogLog sketch to store, and `merge()` unions stored sketches. {#wild-presto-trino}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Precision p / register count** — m = 2^p registers set the accuracy. The standard error is about 1.04/√m, so p = 14 (16,384 registers) gives about 0.81% in roughly 12 KB. A higher p costs more bytes and lowers the error. You cannot raise p on a stored sketch.
- **Hash width** — 32-bit versus 64-bit hashes. Collisions in a 32-bit hash make the count read about 1% low at 100 million distinct items, and lower beyond that. HyperLogLog++ uses 64 bits for this reason. Choose the width from the largest count you expect.
- **Sparse-to-dense threshold** — How large the sparse encoding can grow before the sketch switches to the dense array. Redis and Valkey call this setting `hll-sparse-max-bytes`. A higher value saves memory on small sketches. A lower value uses the full 12 KB sooner but keeps updates cheap.
- **Rollup granularity — the sketch key** — Which dimensions and time buckets each get their own sketch (per shard, per hour, per campaign). Fine granularity buys flexible unions later, but multiplies the fixed per-sketch footprint by the whole key cross-product.

### Signals to watch
<!--meta polarity=signal-->

- **Measured relative error** — the estimate against an exact distinct count on a bounded window or a sample. Readings should fall within about two standard errors (2 × 1.04/√m); persistent bias is the alarm.
- **Total sketch storage** — Live sketch count × bytes per sketch. Each sketch is capped, so total memory is driven by the number of sketches, not their size.
- **Per-sketch size distribution** — Bytes per stored sketch shows how many sketches are still sparse and how many use the full dense array. Many sketches close to the sparse limit mean that storage will soon step up
- **Rollup latency versus sketches unioned** — Time to answer a rolled-up count, plotted against how many sketches the union touches. Latency grows with the number of sketches unioned.
- **Estimated cardinality against the hash ceiling** — The estimate itself, compared with the usable range of the hash. A 32-bit hash is usable to about 100 million distinct items. Beyond that range, collisions make the count read more than 1% low.

### Failure modes under load
<!--meta polarity=failure-->

- **Sketch-count explosion** — The footprint of one sketch is fixed; the number of sketches is not. A rollup key with many values, such as one per user or per URL, can create tens of millions of sketches. At 12 KB each, 10 million dense sketches take 120 GB
- **Slow rollup over many sketches** — A month-from-days or global-from-shards answer unions every constituent sketch at read time, so latency grows with the number merged
- **Bulk sparse-to-dense transition** — A traffic spike pushes many near-empty sketches past the sparse threshold at once. Memory steps up to the full register array for all of them together.
- **Collisions near the hash ceiling** — With a 32-bit hash, distinct items begin to share hashes, so the estimate reads low. The shortfall is about 1% at 100 million items and about 11% at 1 billion. No error is raised, and the number still looks plausible
- **Compounded error on intersections and subtraction** — Union is lossless by element-wise maximum, but overlap computed by inclusion-exclusion adds and subtracts estimates. When the true overlap is small compared with the union, the errors are larger than the answer, which can even be negative

### Readiness checklist
<!--meta polarity=check-->

- Pick the precision from a written error budget (1.04/√m) before you store any sketch. Sketches built with different hash functions can never be merged. Different precisions merge only where the library reduces them to the lowest one, with its larger error.
- Budget storage as sketch count × bytes across the full cross-product of the rollup key, not as the size of one sketch.
- Choose the hash width from the largest cardinality the system will ever count, not from today's traffic.
- Compare the deployed estimate with an exact count on a bounded window before anyone relies on the dashboard.
- Before you store any sketch, fix one well-mixed hash function and a storage format that every reader and writer understands.
- Do not answer overlap questions by subtracting estimates. Use an exact set, or a Theta sketch, which supports intersection. Check its error too, because that error also grows when the overlap is small compared with the union.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Approximate Answers](../../../themes/approximate-answers.md) — Estimate how many distinct items a stream held in kilobytes. {#fluency-approximate-answers}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [MapReduce](./mapreduce.md) — Per-split sketches merge in the reduce stage by element-wise maximum
- [CRDT](./crdt.md) — Per-register maximum is an order-free, repeat-safe merge, so replicas can union sketches without coordination.

**Often confused with**

- [Count-Min Sketch](./count-min-sketch.md) — Same sketch family, different question: distinct-count here, per-item frequency there
- [Bloom Filter](./bloom-filter.md) — Same sketch family: how many distinct here, is it present there

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Managed warehouses and Redis-compatible stores ship this as a built-in function or command.

<!-- relationships:end -->
