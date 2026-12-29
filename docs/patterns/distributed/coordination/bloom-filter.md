---
title: Bloom Filter
description: "Probabilistic check: definitely absent, or maybe present"
area: distributed-data
owner: Oleksandr Derechei
tags: [performance, read-optimization, resource-management]
status: stable
aliases: [Bloom filter, probabilistic set, approximate set membership, membership test]
solves: [most of my lookups miss and every miss still costs a disk seek, I keep hitting the database for keys that turn out not to exist at all, an exact index of every key I have would never fit in memory, I need a quick check for whether I have already seen this item without keeping all of them around, checking whether an item is in a huge remote set means a network round trip every single time]
asks: ["How do I cheaply skip disk reads for keys that were never stored, using only a few bits each?", What is the compact data structure whose no is always right but whose yes is sometimes wrong?, How can I quickly tell that something is not in a huge list without storing the list?, How many bits per key and hash functions do I need for a one percent false-positive rate?]
---

# Bloom Filter

A compact bit array that answers "is this key in the set?" and is never wrong when it says absent, but is sometimes wrong when it says present.

## What it is
<!--meta block=description-->

Checking whether a key is in a set that is huge, remote or slow costs a disk seek or a network call, and most queries ask for keys that are not there. A Bloom filter is a small in-memory bit array set through several hash functions. A no is certain and skips the expensive lookup; a yes only means maybe. It cannot return a value or delete a key, and some yeses are wrong.

## Explained
<!--meta block=explain-->

Each key you add sets a few bits chosen by hash functions (scrambling formulas), and a query checks the same bits. If any bit is 0, the key is definitely absent, so you skip the disk or network call. If all bits are 1, the key is only probably there, so you still do the real lookup. Choose it over a plain in-memory set when the set is too big to hold exactly and most queries ask for keys that were never stored.

- **Wrong yeses** Each wasted lookup finds nothing; pick the false-positive rate from what a wasted lookup costs.
- **Fixed size** Past the planned key count the wrong-yes rate climbs; size for peak with headroom and rebuild when you outgrow it.
- **No deletes** Bits are shared, so a plain filter cannot delete a key; rebuild on a schedule, or use a variant that counts bits.

**Example.** A store holds 10 million keys on disk, and a read costs 5 ms. Of 1,000 reads a second, 900 ask for keys that do not exist. Without a filter those 900 cost 4.5 s of disk time every second, so you need five disks just for misses. A filter with 10 bits per key takes 100 million bits, 12.5 megabytes, and wrongly says yes about 0.8% of the time. Now 900 misses cause about 7 wasted reads, around 35 ms of disk time. Load 20 million keys into the same filter and only 5 bits per key remain, so the wrong-yes rate climbs to about 14%: 126 wasted reads, 0.63 s of disk time. That is the sizing cost.

## How it works
<!--meta block=structure-->

```mermaid caption="How do you skip a disk seek for a key that was never stored? Steps 1–3 cost a few hash computations and can answer \"no\" with certainty, so only step 4 pays — and a false positive is a step 4 that pays for nothing."
flowchart LR
    C["Reader"]
    subgraph Gate["The cheap in-memory gate"]
        H["k hash functions"]
        BA[("m-bit array")]
    end
    Store[("The keys, on disk or across the network")]:::ext
    C -->|"1 is key u42 in the set?"| H
    H -->|"2 the k bit positions for u42"| BA
    BA -->|"3 any bit still 0: definitely absent, answer now"| C
    C -->|"4 all k bits set: worth a real look"| Store
    Store -->|"5 the value, or the miss the filter mispredicted"| C
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Counting Bloom Filter** — Replaces each bit with a small counter, so a key can be removed by decrementing instead of only ever setting bits.
- **Scalable Bloom Filter** — Chains progressively larger filters as the set grows, holding a fixed false-positive bound without knowing the final size upfront.
- **Blocked Bloom Filter** — Confines each key's bits to one cache line, trading a slightly higher false-positive rate for far fewer memory fetches per lookup.
- **Cuckoo Filter** — Stores a per-key fingerprint in a cuckoo hash table instead of shared bits — supports deletion natively and often wins at low false-positive rates.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Uses a fraction** of the memory an exact set of the same keys would need. Burton Bloom described it in 1970 for hyphenating text against a word list too large for memory, where most words break by rule and only a minority needed the expensive lookup.
- **Lookup and insert are O(k)** — constant time no matter how many keys are stored.
- **No false negatives in the plain filter**: "absent" is always correct and safe to act on. Delete-capable variants keep that only if you remove keys that were actually inserted.
- **Filters with the same size, k and hashes merge** with a bitwise union (OR), so you can build shards separately and combine them.

### Cons
<!--meta polarity=con-->

- **False positives are inherent**, and the rate climbs as the filter fills past its design load.
- **Cannot enumerate, retrieve, or identify which key matched** — only yes/no per query.
- **The plain filter cannot delete a key**, since its bits are shared with others.
- **Must be sized** for the expected key count upfront; resizing means rebuilding from scratch.
- **A lookup touches k scattered bit positions**, so a large filter costs several cache misses; the blocked variant cuts this.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A real lookup is expensive** — a disk seek, a network hop, a cold cache fill — and most queries are for keys that are not there.
- **The candidate set is far** larger than an exact in-memory index could afford to hold.
- **An occasional false positive is cheap to absorb** — worst case you do the real lookup and get a miss.

### Avoid when
<!--meta polarity=avoid-->

- **You need exact membership with zero false positives** — a hash set or map answers that directly.
- **Deletion is required** and you have not chosen the counting variant.
- **The key set is small** enough that an exact structure already fits comfortably in memory.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A filter per on-disk file in a sorted-file store** — Keep one filter for each sorted-string-table (SSTable) file in a [log-structured merge (LSM) tree](lsm-tree.md). A read checks every filter in memory and opens only the files that answer maybe. Most reads for a missing key then cost a memory check instead of a disk seek per file.

- **A filter in front of a slow read path** — Ask the filter before a [cache-aside](../../caching/cache-aside.md) read falls through to the database, and add each key to the filter when you write it. A no then returns not-found with no round trip. A yes still does the real lookup, so a wrong yes costs one wasted read and never a wrong answer.

  ```typescript
  async function read(key: string): Promise<Row | null> {
    if (!filter.mightContain(key)) return null; // certain miss: skip the database
    return db.get(key);                          // maybe: do the real lookup
  }
  ```

- **Sized for peak with headroom** — For 10 million keys, spend 10 bits per key: 12.5 megabytes of memory and about 0.8% wrong yeses. Size for the peak key count plus room to grow. Watch the fill ratio: once more than about half the bits are set, the filter is past its design load, so rebuild it larger. The wrong-yes rate then stays at the figure you picked.

- **Shards built apart and merged** — Build one filter per shard with the same size, hash count and hash functions, each sized for the key count of the whole set. Merge them with a bitwise OR into one filter. Sized only for its own shard, the merged filter runs past its design load and its wrong-yes rate climbs.

### Bad
<!--meta polarity=bad-->

- **Treating a yes as proof** — A sign-up check that rejects a name whenever the filter says yes refuses some free names at the wrong-yes rate. A yes only means maybe. Do the real lookup on every yes, or use an exact set when a wrong yes is not cheap to absorb.
- **Filling past the planned key count** — Load 20 million keys into a filter sized for 10 million and only 5 bits per key remain. The wrong-yes rate climbs from 0.8% to about 14%. At 900 misses a second that is 126 wasted reads, 0.63 s of disk time a second instead of 35 ms.
- **Clearing bits to delete a key** — Bits are shared between keys, so clearing one key's bits can unset bits another key needs. The filter then says no for a key that exists, and you skip a lookup that would have found it. Rebuild on a schedule, or use a counting or cuckoo variant.
- **A filter over a small key set** — When the keys fit comfortably in memory as an exact hash set or map, a filter only adds wrong yeses and saves nothing worth having. Use the exact structure: it answers exactly, and a map can return the matching entry, which a filter never can.

## Use cases
<!--meta block=usecases-->

- **De-duplicating URLs in a crawler** — A [web crawler](../../../designs/web-crawler.md) must skip pages it has already fetched. A filter rules out most duplicates in little memory. A rare wrong yes skips one new page, which the crawl can absorb.
- **Never showing an item twice** — A feed that must never repeat an item needs the guarantee a filter gives: it never wrongly says unseen. Its cost is a wrong yes that hides one unseen item, so use it only where items are plentiful. The [Tinder design](../../../designs/tinder.md) rejects it for profiles, where hiding a fresh profile is not acceptable.
- **A new-series check per ingested point** — A [metrics pipeline](../../../designs/metrics-monitoring.md) checks whether each point's series is new before registering it. A no means definitely new, so the writer skips the index lookup. A yes still checks the index, so a wrong yes costs one read and never loses a series. It saves most when a new label floods in new series.
- **A table queried on many column combinations** — When queries filter on arbitrary sets of columns, one index per column grows large. The PostgreSQL bloom extension keeps one compact signature per row instead, trading precision for a single index.
- **A word list too large for memory** — A rule settles most of your words or keys, and only a few need a list too big to hold. Keep a filter of that list in memory and send only its yeses to the slow list. Burton Bloom built it this way for hyphenation in 1970.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal filter"
// fnv1a: any 32-bit string hash, assumed. 1<<20 bits holds about 100k keys at
// about 1%: size = n x bits per key, k = (size / n) x ln 2.
class BloomFilter {
  private bits: Uint8Array;

  constructor(private readonly size = 1 << 20, private readonly k = 7) {
    this.bits = new Uint8Array(Math.ceil(size / 8));
  }

  private *hashes(key: string): Generator<number> {
    const h1 = fnv1a(key), h2 = (fnv1a("x" + key) | 1) >>> 0; // odd, unsigned
    for (let i = 0; i < this.k; i++) yield ((h1 + i * h2) >>> 0) % this.size;
  }

  add(key: string): void {
    for (const bit of this.hashes(key)) this.bits[bit >> 3] |= 1 << (bit & 7);
  }

  mightContain(key: string): boolean {
    for (const bit of this.hashes(key)) {
      if (!(this.bits[bit >> 3] & (1 << (bit & 7)))) return false; // definitely absent
    }
    return true; // maybe present
  }
}
```

## In the wild
<!--meta block=wild-->

- **Apache Cassandra** — current; keeps an off-heap filter per SSTable, so a read skips files that cannot hold the partition key {#wild-cassandra}
- **RocksDB** — current; filter blocks in each table file turn most missing-key reads into a memory check; the Ribbon variant saves about 30% memory {#wild-rocksdb}
- **PostgreSQL bloom extension** — contrib module, current; one signature per row gives one compact index for queries on any column mix {#wild-postgresql-bloom}
- **Redis** — built in since Redis 8 (2025); `BF.RESERVE`, `BF.ADD` and `BF.EXISTS` give you one shared filter over the network {#wild-redis}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **target false-positive rate** — the primary design knob (Cassandra sets it as bloom_filter_fp_chance; RocksDB sets bits_per_key, which implies a rate). A lower rate costs more bits per key. Pick it from the cost of a wasted real lookup against the memory saved, not a default value
- **expected element count (n)** — you commit to a key count upfront. Load more than n and the realized false-positive rate climbs above target, since m and k were fixed for the smaller set
- **bits per key (m/n)** — memory footprint per key, which together with the target rate fixes the array size m. About 10 bits per key gives roughly 1% and about 14 gives roughly 0.1%, from m/n = -ln(p)/(ln 2)^2. The optimal hash count k is roughly (m/n)ln2 and is usually computed, not tuned by hand
- **deletion strategy** — a plain filter cannot forget a key, so decide up front: periodically rebuild from the current source, or adopt a counting or cuckoo variant that supports removal at extra cost

### Signals to watch
<!--meta polarity=signal-->

- **realized false-positive rate** — wasted real lookups divided by all queries for absent keys, the figure the 0.8% in the explain example uses. It shows whether the deployed filter meets its target
- **fill ratio** — the fraction of bits set to 1. It rises toward saturation as inserts accumulate; at the optimal k it is about 50% at design load, so a filter well past half full has drifted above its designed false-positive rate. Alert there and rebuild at a larger n
- **filter memory footprint** — bytes resident for the array — the cost side of the trade, and what grows if you rebuild larger to hold more keys

### Failure modes under load
<!--meta polarity=failure-->

- **saturation past design load** — more keys inserted than the filter was sized for; the false-positive rate climbs until the cheap gate rejects almost nothing and every read pays the expensive path anyway
- **stale bits from removed keys** — the source deletes a key but the plain filter cannot clear its bits. It keeps answering maybe-present for a gone key, a permanent false positive until you rebuild the filter
- **undersized build** — n guessed too low when the filter was created; it is over its target rate from day one, and the only fix is a full rebuild with a larger array

### Readiness checklist
<!--meta polarity=check-->

- Size for the real peak key count with headroom, as the n knob says
- Decide the deletion story up front: rebuild schedule or a counting variant
- Measure the realized false-positive rate in production, not just the designed one, and alert when it drifts up

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Performance](../../../themes/performance.md) — Skip lookups that would miss {#fluency-performance}
- [Approximate Answers](../../../themes/approximate-answers.md) — Gate a slow lookup with a cheap check that never wrongly says no. {#fluency-approximate-answers}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Cache-Aside](../../caching/cache-aside.md) — Skip a lookup the filter says will miss
- [LSM Tree](./lsm-tree.md) — Log-structured merge (LSM) read paths put a Bloom filter on each SSTable to avoid scanning files that lack the key

**Often confused with**

- [Count-Min Sketch](./count-min-sketch.md) — Both are hash-based sketches, but this tests membership where a Count-Min Sketch counts frequency
- [HyperLogLog](./hyperloglog.md) — Membership of one item, not a count of distinct items
- [Merkle Tree](./merkle-tree.md) — A filter answers is-it-present approximately, where a hash tree locates differences exactly.

**Demonstrated by**

- [Web Crawler](../../../designs/web-crawler.md) — approximate set membership rules out most duplicates with tiny memory, tolerating rare false positives
- [Tinder](../../../designs/tinder.md) — the never-re-show check weighs a Bloom filter and rejects it: a false positive hides a fresh profile, and a lost filter needs the full history

**Implemented by**

- [Key-value & cache stores](../../../comparisons/key-value-stores.md) — Redis 8 builds in Bloom filter commands, a shared filter your services query over the network

<!-- relationships:end -->
