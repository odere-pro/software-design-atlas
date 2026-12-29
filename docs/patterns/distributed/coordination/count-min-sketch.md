---
title: Count-Min Sketch
description: Estimate per-item frequency in sublinear memory with hashed counters
area: distributed-data
owner: Oleksandr Derechei
tags: [performance, resource-management]
status: stable
aliases: [CMS, count-min sketch, frequency sketch, count min sketch, approximate frequency counter]
solves: [I need the most frequent items in a huge stream but cannot keep a counter for each key, exact per-item counts for billions of keys won't fit in memory, "which items are trending right now, approximately, without a full count", "each worker only sees part of the stream, so no single machine knows the real totals", a full group-by just to find the most common values scans the entire dataset]
asks: [How do I estimate how many times each search term appeared using only a few kilobytes?, Which probabilistic data structure hashes each element into several rows and returns the smallest cell as its tally?, How can I roughly count how often each word shows up without remembering every word?, How wide and deep should a hashed grid be to bound overestimation of heavy hitters at 98% confidence?]
---

# Count-Min Sketch

A compact grid of counters that answers "about how many times has this key appeared?" over a stream. Memory is fixed in advance, whatever the number of distinct keys. The cost is a small over-estimate that never turns into an undercount.

## What it is
<!--meta block=description-->

A count-min sketch is a fixed grid of counters with one hash function per row. Recording a key raises one counter per row. Estimating it reads those counters and takes the minimum, which is an upper bound while counters only grow. It counts per-item frequency over a stream whose distinct keys are too many for an exact counter each, in memory that does not grow. It stores no keys, so pair it with a structure that holds candidates.

## Explained
<!--meta block=explain-->

A count-min sketch estimates how often each item appeared in a huge stream using a small grid of counters whose size never grows. Each row has one hash function, a formula that maps an item to a column. Every occurrence adds one to the item's cell in each row. To ask for a count, you read that item's cells and take the smallest. Other items sharing a cell can only inflate it, so the answer is never too low. Choose the sketch over exact counters when the distinct items, such as every search term or URL, are too many to hold. An over-count must also be harmless.

- **Noisy tail.** Busy items inflate their neighbours, so trust the head of the distribution, treat rare items as noise, or widen the grid.
- **Fixed shape.** Grids merge only when width, depth and hash seeds all match, so fix them before the first shard counts.
- **No keys.** You cannot list frequent items from it, so pair it with a small heap of candidate keys; add decay for recent counts.

**Example.** You count 10 million search queries in a grid of 4 rows by 2,000 columns, 8,000 counters, about 32 KB. Each estimate can be too high by about 0.14% of the stream, which is up to 13,600, with 98% confidence for any one query. A trending term searched 300,000 times reads at most 313,600, a 4.5% over-count. Terms more than 13,600 apart are unlikely to swap order. A term searched 50 times may read as high as 13,650, so the tail is useless. Doubling the width to 4,000 halves that error to 6,800 and doubles the memory to 64 KB.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one fixed grid of counters answer \"how often?\" for a key space too large to tally? Steps 2 to 4 raise one cell per row. Step 5 offers the key to a small heap of candidates, since the grid stores no keys. A full heap drops its lowest key when the new key's estimate is higher. The estimate at 7 to 9 takes the smallest of the key's cells."
flowchart LR
    Stream["Event stream"]:::ext
    Counter["Counting service"]
    subgraph Grid["One fixed grid — d rows, w columns"]
        R1[("Row 1 counters")]
        R2[("Row 2 counters")]
        R3[("Row 3 counters")]
    end
    Min["Estimate: min of the d cells"]
    Heap["Candidate keys"]:::ext
    Stream -->|"1 key arrives"| Counter
    Counter -->|"2 hash key, bump one cell"| R1
    Counter -->|"3 hash key, bump one cell"| R2
    Counter -->|"4 hash key, bump one cell"| R3
    Counter -->|"5 offer the key"| Heap
    Heap -->|"6 ask how often this key"| Min
    R1 -->|"7 read that key's cell"| Min
    R2 -->|"8 read that key's cell"| Min
    R3 -->|"9 read that key's cell"| Min
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Conservative Update** — On insert, raise only the counters that are currently at the key's minimum rather than all d of them. This shaves the over-estimate substantially on skewed streams, at the price of no longer supporting decrements or deletions.
- **Count-Mean-Min Sketch** — Estimates the collision noise in each row from the total volume and subtracts it from each counter. It then takes the median instead of the minimum. This corrects much of the upward bias — useful when the long tail matters, not only the heavy hitters.
- **Count Sketch** — Adds a second ±1 hash per row and takes the median of the signed counters. The estimate is unbiased: it can err in either direction, so it is not an upper bound. Better when rare items and frequent ones both need estimating.
- **Decayed / [sliding-window](./sliding-window.md) sketch** — Periodically scales every counter down, or keeps per-window sketches and ages the oldest out. Recent occurrences then outweigh old ones, so the estimate tracks what is frequent now, not all-time totals.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Fixed memory**, independent of the number of distinct keys — w×d counters whether you track thousands of keys or billions.
- **Insert and query are O(d)** — a handful of hashes and increments, constant no matter how long the stream or how many keys.
- **Never undercounts under two conditions**: no key's true count drops below zero, and counters never wrap, saturate or age. The estimate is then an upper bound on the true frequency. Plain update keeps the bound through valid deletions; conservative update with deletions, and the median variants, lose it.
- **Two sketches with the same dimensions, hash functions and seeds add cell by cell.** Combine per-shard sketches into a global one, so counting spreads across a cluster.

### Cons
<!--meta polarity=con-->

- **Over-estimates by design**, and the bound grows with total volume. Skew decides which keys absorb the error, as heavy hitters spill onto everything that collides with them.
- **Cannot enumerate or recover keys** — it stores counts against hashed cells, not the keys. It needs a companion structure that holds the candidates.
- **Accurate for the heavy hitters**, noisy for the long tail. A rare key's small true count is easily swamped when frequent keys share its cells in every row.
- **Width and depth are sized** upfront for an assumed volume and error target. A stream far larger than planned raises the absolute error past that target.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need approximate per-item frequencies**, or the heavy hitters and top-K. The stream has far too many distinct keys to keep an exact counter for each.
- **A small over-count is acceptable** and you care most about the frequent items: trending topics, hot keys, most-viewed content.
- **You want fixed**, predictable memory and mergeable per-shard counters, so the counting can spread across a cluster.

### Avoid when
<!--meta polarity=avoid-->

- **You need exact counts**, or downstream logic breaks on an over-estimate — reach for exact counters or a database aggregate.
- **The number of distinct keys** is small enough that a plain hash map of counters fits comfortably in memory.
- **Distinct counts, not frequencies** — the question is "how many distinct items" rather than "how often each one". That is a cardinality estimator like HyperLogLog; "is this item present at all" is a Bloom filter.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Trending search terms in 32 KB** — You count 10 million queries in a grid of 4 rows by 2,000 columns. With 98% confidence an estimate runs high by at most 13,600, so a term searched 300,000 times reads at most 313,600. You rank only the head, where terms more than 13,600 apart are unlikely to swap order. A small heap of candidate keys holds the terms, because the grid stores none.
- **Per-shard sketches merged into one** — You fix width, depth and hash seeds before the first shard counts. Each shard then fills its own grid, and a combiner adds the grids cell by cell into a global one. Counting spreads across the cluster with no exchange of keys, because only fixed-size grids move.
- **Column frequencies without a full shuffle** — In Apache Spark you call \`DataFrame.stat.countMinSketch(col, eps, confidence, seed)\` on a column. You get a sketch you query one known value at a time, with no group-by that shuffles the whole dataset. You accept a bounded over-count in exchange for skipping the shuffle.
- **Conservative update on a skewed stream** — On each insert you raise only the counters at the key's current minimum. Heavy hitters then spill less onto the keys that share their cells, so estimates drift less above the truth. You give up decrements and deletions, so use it only on a stream that never subtracts.

### Bad
<!--meta polarity=bad-->

- **Billing customers from the estimate** — A service charges each customer per call using the sketch's count. The sketch over-counts by design, so every collision with a busy customer turns into an overcharge. Downstream logic that breaks on an over-estimate needs exact counters or a database aggregate.
- **Acting on rare keys** — A job flags terms searched fewer than 100 times. In the 10-million-query grid, a term searched 50 times can read as high as 13,650, so rare terms vanish into collision noise. Trust only the head, widen the grid, or use Count-Mean-Min, which corrects the tail but loses the upper bound.
- **Counting distinct users** — A team feeds user ids into the grid to learn how many distinct users visited. The grid answers how often each key appeared, not how many keys there are, so it cannot answer that question. That is a job for [HyperLogLog](hyperloglog.md); a presence check is a [Bloom filter](bloom-filter.md).
- **Merging grids of different shapes** — One shard sizes its grid at 2,000 columns and another at 4,000 after a config change. The cells no longer line up, so a cell-by-cell sum adds counters of unrelated keys. Fix width, depth and seeds before any shard counts, and rebuild every shard when they change.

## Use cases
<!--meta block=usecases-->

- **Top-K most-viewed content** — You rank the most-viewed items across billions of distinct keys. The sketch holds the counts in fixed memory, where an exact table grows with every key. A heap keeps the candidate keys with the highest estimates. Do not use the sketch where the ranking must be exact: the [Top-K](../../../designs/top-k.md) case study keeps exact counts for that reason.
- **Hot keys in a cache** — You name the heavy hitters in a cache's request stream in fixed memory. Act only on keys whose estimate sits well above the error bound, because a cold key sharing cells with a hot one can read hot. See [distributed cache](../../../designs/design-distributed-cache.md).
- **Cache admission by frequency** — You decide whether a key is hot enough to admit to a cache. Caffeine keeps a count-min sketch of 4-bit counters, halved periodically, so old popularity ages out and the admission signal tracks recent use.
- **Bigram counts for post search** — You count word pairs across every post, a key space too large to give each pair its own counter. The sketch estimates each pair's count in fixed memory. You then index only the pairs with a high estimate, so most rare pairs stay out of the search index.
- **What is frequent now** — You care about recent frequency, not all-time totals. Keep one sketch per [window](sliding-window.md) and age the oldest out. A key that was hot last week then stops outranking a key that is hot today.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal sketch"
class CountMinSketch {
  private readonly rows: Uint32Array[];

  constructor(private readonly width = 1 << 16, private readonly depth = 5) {
    this.rows = Array.from({ length: depth }, () => new Uint32Array(width));
  }

  // One independent hash per row: murmur3 takes the row as its seed. A weak hash
  // such as FNV-1a over key + row makes keys that collide in one row collide in all.
  private column(row: number, key: string): number {
    return murmur3(key, row) % this.width;
  }

  add(key: string, count = 1): void {
    for (let r = 0; r < this.depth; r++) this.rows[r][this.column(r, key)] += count;
  }

  estimate(key: string): number {
    let min = Infinity;
    for (let r = 0; r < this.depth; r++) {
      min = Math.min(min, this.rows[r][this.column(r, key)]);
    }
    return min; // an upper bound: collisions only inflate, until a 32-bit cell overflows and wraps
  }
}
```

## In the wild
<!--meta block=wild-->

- **Redis 8** — Built into Redis Open Source since 2025, AGPLv3 option: `CMS.INCRBY` counts, `CMS.QUERY` estimates, `CMS.MERGE` folds shards. Valkey's bloom module has none. {#wild-redis-stack}
- **Apache Spark** — `DataFrame.stat.countMinSketch`, since 2.0 (2016), builds a sketch over a column: approximate frequencies with no group-by shuffle. {#wild-apache-spark}
- **Twitter Algebird** — Scala library, last release 2023: `CMS` merges by simple addition, and `TopNCMS` keeps the heaviest keys beside the sketch for top-K. {#wild-algebird}
- **Caffeine** — Java W-TinyLFU cache, 3.x current. A new key usually stays in a full cache only if its count-min estimate beats the eviction victim's. {#wild-caffeine}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Sketch width (w) — columns per row** — Sets the accuracy. The error bound is about e/w of the total counted volume (e is 2.718). Doubling the width halves that bound and doubles the memory. In Redis, `CMS.INITBYDIM` takes width and depth directly and `CMS.INITBYPROB` computes them from an error rate and a probability.
- **Sketch depth (d) — rows and independent hashes** — How many chances each key gets to land on a lightly loaded cell. Roughly ln(1/delta) rows keep the probability that the error exceeds the width's bound at delta. Depth also sets per-operation cost, since insert and query are both O(d).
- **Counter width in bits** — Bits per cell, from 4-bit nibbles up to 64-bit integers. Narrow counters shrink the sketch by up to 8x against 32-bit counters, and you can spend the savings on more width. They saturate on hot keys, so pair them with a decay scheme that pulls values back down.
- **Update rule — plain or conservative** — Choose between incrementing all d counters and the Conservative Update variation above. Conservative update breaks per-key decrements and window subtraction; halving every counter still works.
- **Aging policy — reset, decay or window rotation** — The error bound scales with everything counted since the last reset. An unaged sketch therefore only gets less accurate. Choose one: zero it on a schedule, periodically halve every counter, or keep per-window sketches and drop the oldest. The interval is what defines the window over which “frequent” is meant.

### Signals to watch
<!--meta polarity=signal-->

- **Total increments since last reset** — The volume the sketch's error bound scales against. Compare it to the volume you sized for and you have the current drift from plan.
- **Measured over-estimate on a control set** — Keep exact counters for a small fixed sample of keys and periodically diff the sketch's estimate against them. The gap is the only ground-truth accuracy number you will ever have, and it is cheap for a few dozen keys.
- **Non-zero cell share per row** — The fraction of each row's counters that have ever been touched. As it approaches saturation every lookup is reading a cell shared with other keys, and estimates for anything outside the heavy hitters stop meaning much.
- **Saturated cell share** — The fraction of counters pinned at the maximum value the counter width can represent. Only relevant with narrow counters, where it is the direct measure of whether decay is keeping up with the hottest keys.
- **Row spread on queried keys** — The gap between the largest and smallest of a key's d counters. It costs nothing extra, since every query reads all d. A wide spread means that the key collides with heavy traffic in some rows. When spreads grow across many keys, the sketch is getting crowded.

### Failure modes under load
<!--meta polarity=failure-->

- **Error grows with the stream, not with the sketch** — An unaged sketch keeps getting worse the longer it runs, at constant width and depth. Rare keys drift into plausible-but-wrong non-zero counts long before anything alerts.
- **Heavy hitters swamp the tail** — Every counter is shared. The minimum is accurate only if at least one of the key's d cells stayed clean. Once traffic skews hard enough that a key collides with a heavy hitter in all d rows, its estimate is dominated by someone else's volume.
- **Counter saturation on hot keys** — With narrow counters, a burst pins the hottest keys at the maximum value. They all then compare equal. Any ranking or admission decision built on the sketch loses its ordering during the load spike it was meant to handle.
- **Merge fails on mismatched sketches** — Cell-by-cell addition is only valid between sketches with identical width, depth, hash functions and seeds. A rolling deploy that changes the dimensions leaves per-shard sketches that do not match. They either refuse to merge or, if the code adds them anyway, silently return wrong counts.
- **Discontinuity at the reset boundary** — Clearing the sketch throws away all history at once, so every key reads as cold immediately afterwards. Anything downstream that admits, evicts or throttles on frequency changes behaviour at that instant. Halving every counter is therefore usually preferred over a reset to zero.

### Readiness checklist
<!--meta polarity=check-->

- Size width and depth from an explicit error target and the volume you expect between resets. Record that volume as part of the specification.
- Seed each row's hash independently, and use a hash such as murmur that sends similar keys to unrelated columns. Rows that correlate reduce the depth guarantee to a single row's accuracy.
- Keep a small control set of keys with exact counts in production. Compare the estimates against it, so accuracy drift is measured rather than assumed.
- Decide the aging policy before shipping — reset, halve or window-rotate. Pick the counter width so the hottest key cannot saturate before the next decay.
- Verify that every sketch you intend to merge shares identical dimensions, hash functions and seeds, and version them so a deploy cannot change them mid-stream.
- Confirm the downstream logic is safe with an upper bound. Never let a rare key's inflated count drive a decision that breaks on an over-count.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Approximate Answers](../../../themes/approximate-answers.md) — Estimate how often each key appears in fixed memory, never under-counting. {#fluency-approximate-answers}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Sliding Window](./sliding-window.md) — Per-window sketches aged out keep the estimate tuned to what is frequent now
- [Distributed Cache](../../caching/distributed-cache.md) — The sketch finds hot keys and drives frequency-based admission in a cache's request stream

**Often confused with**

- [Bloom Filter](./bloom-filter.md) — Both are hash-based sketches, but this counts frequency where a Bloom filter tests membership
- [HyperLogLog](./hyperloglog.md) — Same sketch family, different question: per-item frequency here, distinct-count there

**Demonstrated by**

- [Distributed Cache](../../../designs/design-distributed-cache.md) — naming the heavy hitters in a cache's request stream in fixed memory, wrong only by over-counting

<!-- relationships:end -->
