---
title: LSM Tree
description: Turn random writes into sequential ones via an in-memory table flushed to sorted files
area: distributed-data
owner: Oleksandr Derechei
tags: [persistence, throughput, durability]
status: stable
aliases: [LSM tree, log-structured merge-tree, LSM, LSM-tree, SSTable, memtable]
solves: [my write throughput is capped by random-write disk seeks, I need to ingest tens of thousands of writes a second and can accept slightly slower reads, a B-tree index is too slow for my write-heavy workload, my event ingest falls behind at peak and the disk is the bottleneck, "I store far more sensor readings than anyone reads back, and writing them is the expensive part"]
asks: [How do I design a storage engine that absorbs heavy inserts by appending instead of updating pages in place?, "What is the disk structure called that buffers writes in RAM, dumps immutable sorted files and merges them later?", How do some databases save new data so fast without going back to change what is already on the disk?, "Why do Cassandra and RocksDB suffer from compaction, tombstones and write amplification, and when is that worth it?"]
---

# LSM Tree

A write-optimized storage engine: buffer writes in a sorted in-memory table and log each one for durability. Flush the table to immutable sorted files that a background process merges. You trade a little read work for very high write throughput.

## What it is
<!--meta block=description-->

Updating a B-tree in place means seeking to scattered pages, which makes a write-heavy workload slow. A log-structured merge (LSM) tree never updates in place. It logs each write, holds it in a sorted memory table, and flushes that to disk as one sorted file. Reads may check several files, and background merging costs disk I/O and CPU, but writes run near disk speed.

## Explained
<!--meta block=explain-->

An LSM tree is a storage engine that turns many small random writes into a few big sequential ones. Each write is logged for safety, then put in a sorted in-memory table. A machine crash can still lose the last writes if the log was not yet synced to disk. When the table fills, it is written to disk in one pass as a sorted, never-changed file. Deletes are stored as markers that hide the old value. A B-tree updates pages in place and finds any key in a few page reads. Choose an LSM tree instead when writes far outnumber reads and slower, more variable reads are acceptable. Cassandra, RocksDB and LevelDB use it.

- **Reads check many files.** A key may sit in several files. Keep a per-file [Bloom filter](bloom-filter.md) (a set test) and index to skip most.
- **Compaction rewrites data.** Background merging rewrites bytes several times and needs free disk. Leave headroom, and watch file count so reads do not slow.
- **Resurrected deletes.** Markers dropped early bring deleted data back. Keep them past your repair interval (replica sync time).

**Example.** A store takes 50,000 writes a second of 200 bytes, which is 10 megabytes (MB) a second. A 64 MB memtable fills every 6.4 s and is flushed as one sequential file. Merging 4 files into 256 MB, then 4 of those into 1 gigabyte (GB), writes each byte 3 times, which is 30 MB a second. The log adds 10 MB a second, so the disk takes about 40 MB a second, not 10. This store stops merging at 1 GB. The last merge keeps its inputs until its 1 GB of output is written. Keep at least 1 GB free beyond the live data. If compaction slows, a read may check ten files instead of three.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a store absorb a flood of scattered writes without scattered disk seeks? Steps 1 to 3 never write to scattered disk locations: append to the log, insert in memory, then flush once in sequence. Reads pay for that at 6 to 8. They check memory first, and the Bloom filter rules out nearly every file."
flowchart LR
    App["Client write"]
    Rd["Client read"]
    MT["Memtable — sorted, in memory"]
    BF["Bloom filter + block index"]
    Comp["Compaction"]
    subgraph Disk["On disk — written sequentially, never in place"]
        WAL[("Write-ahead log")]
        SS[("SSTables — immutable, sorted")]
    end
    App -->|"1 append record"| WAL
    App -->|"2 insert into sorted map"| MT
    MT -->|"3 flush when full, one sequential pass"| SS
    SS -->|"4 background merge-sort"| Comp
    Comp -->|"5 write fewer, larger files"| SS
    Rd -->|"6 check newest data first"| MT
    Rd -->|"7 which files might hold this key?"| BF
    BF -->|"8 read the one or two candidates"| SS
```

## Variations
<!--meta block=variations-->

- **Size-tiered or leveled compaction** — Size-tiered compaction merges SSTables of similar size into one larger table. Writes are cheap, but a key can sit in many overlapping tables, so reads and space suffer. Leveled compaction keeps non-overlapping tables within each level below level 0, whose fresh flushes overlap. A key is then in at most one table per lower level. You get steadier read latency and lower space amplification, at the cost of more write amplification. The right choice follows the read/write mix.
- **[Bloom filter](./bloom-filter.md) and sparse block index** — Each SSTable carries a Bloom filter over its keys and a sparse index of block offsets. A point read consults the filter first and skips any file that definitely lacks the key, with no disk I/O. False positives still cost a read, and range scans get no help from the filter.
- **Key/value separation** — For large values, some engines store the value in a separate log and keep only a pointer in the LSM tree. Compaction then rewrites small keys, not big payloads, which cuts write amplification. Reads pay an extra lookup. RocksDB's BlobDB and the WiscKey design work this way.
- **Time-window or first-in-first-out (FIFO) compaction** — For time-series and time-to-live (TTL) data, group files by time window or by age. Drop whole expired files, so expiry needs no rewrite and no tombstone scan.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Turns random writes into large sequential ones** — sustained write throughput far above an in-place B-tree.
- **Writes do not wait on reads**: they land in the memtable while compaction reorganizes older data in the background. Writes do stall if compaction falls behind (see the compaction con below).
- **Immutable SSTables are simple to cache**, replicate, and back up — there is no in-place mutation to coordinate.
- **Sorted, batched**, write-once files compress well, so on-disk footprint per record is often smaller than a B-tree's.

### Cons
<!--meta polarity=con-->

- **Read amplification** — a key may sit in the memtable and several SSTables, so a read can touch many files. Bloom filters and indexes reduce this cost but do not remove it.
- **Write and space amplification** — compaction rewrites the same data multiple times and needs free disk headroom to run.
- **Compaction uses I/O and CPU** in the background; if it falls behind, reads degrade and writes stall.
- **Tombstones and overwritten values linger** until compaction reclaims them, temporarily inflating space and slowing reads.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Writes vastly outnumber reads** — ingest-heavy workloads such as metrics, logs, events or time series, where an in-place B-tree cannot keep up.
- **Reads are mostly point lookups**, or range scans that you accept will merge every overlapping file, and higher, more variable read latency is acceptable.

### Avoid when
<!--meta polarity=avoid-->

- **The workload is read-heavy or read-latency-critical**, where a B-tree's single-lookup reads win.
- **Writes are modest** and a B-tree already keeps up — the compaction machinery is then pure overhead.
- **You cannot spare the disk** headroom or background I/O and CPU that compaction demands.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A point-lookup store keeps a Bloom filter on every file.** — A read checks the memtable first. It then asks each file's filter whether the key could be there. A file that definitely lacks the key is skipped with no disk I/O. A false positive costs one wasted read, so size the filter for a low rate. Range scans get no help.

  ```typescript
  function get(key: string): Value | undefined {
    const hit = memtable.get(key);
    if (hit) return hit.tombstone ? undefined : hit.value;
    for (const file of sstablesNewestFirst) {
      if (!file.bloom.mightContain(key)) continue; // no disk I/O
      const rec = file.find(key); // sparse index, one block read
      if (rec) return rec.tombstone ? undefined : rec.value;
    }
    return undefined;
  }
  ```

- **You size the disk for compaction, not only for the live data.** — 50,000 writes a second of 200 bytes is 10 MB a second. Merging 4 files into 256 MB, then 4 of those into 1 GB, writes each byte 3 times. With the log, the disk takes about 40 MB a second. Merging stops at 1 GB here. That last merge keeps its inputs until it finishes, so keep at least 1 GB free beyond the live data.

- **A store with a steady read share picks leveled compaction.** — Below level 0, the tables within a level do not overlap. A key then sits in at most one table per lower level. Reads get steadier latency. You pay with more write amplification. A write-only log store keeps size-tiered compaction instead, because there cheap writes matter more than read latency.

- **A store with large values keeps them out of compaction.** — The values live in a separate log. The tree holds only a pointer to each. Compaction then rewrites small keys instead of big payloads, which cuts write amplification. Each read pays one extra lookup to fetch the value.

### Bad
<!--meta polarity=bad-->

- **A read-heavy product catalog moves onto an LSM engine.** — Writes are modest and a B-tree already keeps up, so compaction is pure overhead. Every read may check the memtable and several files instead of a few page reads. Read latency rises and turns variable, and the background merging spends I/O and CPU that buys nothing.
- **Delete markers are purged before every replica has seen them.** — The grace period for tombstones is shorter than the repair interval. A replica that missed the delete still holds the old value, and repair copies it back, so the deleted data reappears. Keep tombstones longer than your repair interval, so every copy learns of the delete first.
- **The disk is filled with live data and no headroom.** — Compaction writes its output while its inputs stay on disk. With no free space the merges cannot run. Files pile up, and a read checks ten files instead of three. Once compaction falls far enough behind, writes stall. Leave free space at least the size of your largest merge, and alert when compaction backlog stays above its healthy baseline.
- **A queue table deletes each row right after reading it.** — Each delete writes a tombstone instead of freeing space. Until compaction reclaims them, the scan for the next item steps over every tombstone and slows. Space stays inflated too. Keep high-churn queue state in a B-tree store, which reuses space inside its pages. In PostgreSQL, vacuum must keep up with the deletes. Where items expire by age instead, drop whole files with time-window or FIFO compaction.

## Use cases
<!--meta block=usecases-->

- **Metrics, logs and events arrive faster than anyone reads them.** — Each write lands in memory and leaves as one sequential file. Throughput then follows disk bandwidth instead of seek time, so the store keeps up with a steady append-only stream.
- **A store records every user action, such as each swipe or like.** — Actions far outnumber reads, and the reads are mostly point lookups. The write path absorbs the stream, and per-file Bloom filters keep each lookup to the few files that may hold the key.
- **Time-series data has a fixed retention window.** — Group files by time window and drop whole files once they expire. Expiry then needs no rewrite and no tombstone scan, so retention costs almost nothing.
- **A search index grows as new documents arrive.** — New documents land in a fresh sorted segment, and background merging folds segments together. This is the LSM idea in a neighbouring engine, not an LSM tree itself, and it pays the same merge cost in disk I/O.
- **You back up or replicate a large store without pausing writes.** — Finished files never change, so you copy them without coordinating in-place updates. Pin the file list first, because compaction deletes merged inputs mid-copy, and copy the log too, because the newest writes are in no file yet.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — memtable, flush to an immutable SSTable, read newest-first"
// null value = tombstone: the key is deleted, but the marker lingers
// until compaction reclaims it.
type Table = Map<string, string | null>;

class LsmTree {
  // A real memtable stays sorted, as in a skip list. This Map is sorted at flush.
  private memtable: Table = new Map();
  private sstables: Table[] = []; // immutable, newest first
  private readonly flushAt = 1000;
  set(key: string, value: string) { this.write(key, value); }
  delete(key: string) { this.write(key, null); } // writes a tombstone

  private write(key: string, value: string | null) {
    // A real engine appends to a write-ahead log here first, for durability.
    this.memtable.set(key, value);
    if (this.memtable.size >= this.flushAt) this.flush();
  }
  // Memtable full: freeze it as a sorted, immutable file and start fresh.
  private flush() {
    const sorted = [...this.memtable].sort(([a], [b]) => (a < b ? -1 : 1));
    this.sstables.unshift(new Map(sorted)); // never mutated again
    this.memtable = new Map();
  }
  // Newest wins: memtable, then SSTables newest-to-oldest. A real read
  // consults a per-SSTable Bloom filter to skip most files.
  get(key: string): string | null {
    const hit = [this.memtable, ...this.sstables].find((t) => t.has(key));
    return hit?.get(key) ?? null; // a tombstone (null) reads as absent
  }
}
```

## In the wild
<!--meta block=wild-->

- **Apache Cassandra** — 5.0 (2024) added the Unified Compaction Strategy beside size-tiered, leveled and time-window, chosen per table; size-tiered stays the default. {#wild-cassandra}
- **RocksDB / LevelDB** — RocksDB (Meta, 2013) forks LevelDB (Google, 2011), adds universal and FIFO compaction and BlobDB; Kafka Streams and TiKV embed it. {#wild-rocksdb-leveldb}
- **Apache HBase** — 2.6 line maintained in 2026. The MemStore flushes to immutable HFiles on Hadoop Distributed File System (HDFS); minor and major compactions merge them. {#wild-hbase}
- **ScyllaDB** — Cassandra-compatible C++ database, generally available since 2016; shard-per-core, so each CPU core owns its memtables, SSTables and compactions. {#wild-scylladb}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Memtable size / flush threshold** — How large the memtable grows before it flushes to an SSTable. Bigger memtables mean fewer, larger sequential flushes. They also cut write amplification when keys are overwritten before the flush. They cost more memory and more write-ahead log to replay after a crash. Start near 64 MB, as in the explain example, then raise it while crash recovery stays inside your recovery-time target.
- **Compaction strategy** — Size-tiered, leveled, time-window or unified (Cassandra 5.0), or leveled, universal or FIFO (RocksDB). The lever that trades write amplification against read and space amplification — pick it for the workload's read/write mix.
- **Bloom filter bits per key** — More bits per key lower the false-positive rate and cut wasted SSTable reads. The cost is memory held per table. Around 10 bits per key gives roughly a 1% rate.
- **SSTable data block size** — The unit read from disk and covered by the sparse index. Larger blocks compress better and shrink the index, but read more bytes per point lookup.

### Signals to watch
<!--meta polarity=signal-->

- **Read amplification** — SSTables consulted per read; a rising count means compaction is behind or Bloom filters are undersized
- **Compaction backlog** — Pending compaction work: RocksDB pending-compaction bytes, Cassandra pending compactions; sustained growth precedes read degradation and write stalls. Alert when the backlog stays above a multiple of its healthy baseline, before the engine's own stall trigger fires.
- **Write stalls / throttling** — Time writes are slowed or paused because flush or compaction cannot keep up
- **Space amplification** — On-disk bytes versus live data bytes; spikes during compaction and with tombstone or overwrite buildup
- **p99 read latency** — Tail read latency, which climbs as SSTable count and compaction backlog grow

### Failure modes under load
<!--meta polarity=failure-->

- **Compaction cannot keep up** — Write bursts outpace compaction, SSTable count climbs and reads touch more files. The engine eventually throttles or stalls writes to let compaction catch up
- **Space blowup during compaction** — A merge holds its input files until its output is written, so it needs free space equal to the output. On a full volume, writes halt.
- **Tombstone buildup** — Many deletes or time to live (TTL) expiries leave tombstones that reads must scan past until compaction reclaims them. Range scans over a tombstone-heavy region slow sharply
- **Large un-flushed memtable** — A big memtable means more write-ahead log to replay, lengthening crash recovery

### Readiness checklist
<!--meta polarity=check-->

- Choose the compaction strategy for the actual read/write mix — write-heavy favours size-tiered/universal, read-heavy favours leveled
- Size Bloom filters (bits per key) for the point-read rate you need
- Monitor compaction backlog and write stalls, and alert before they saturate
- Plan disk headroom for compaction — keep enough free space for the largest merge to write its output
- Test crash recovery time given the memtable and write-ahead-log sizing. Choose the log sync mode too. A sync before each acknowledgement adds latency. With a later sync, a machine crash can lose the last writes

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Scaling Writes](../../../themes/scaling-writes.md) — Trade read cost for sequential write throughput {#fluency-scaling-writes}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Bloom Filter](./bloom-filter.md) — A per-SSTable Bloom filter skips files that can't hold the key, taming read amplification
- [Unique ID Generation](./unique-id-generation.md) — Insertion key order drives how much work compaction has to do
- [Inverted Index](./inverted-index.md) — The same segment-and-merge idea underlies the term-to-document lists of a search index

**Composed of**

- [Write-Ahead Log](./write-ahead-log.md) — Every write is appended to a write-ahead log (WAL) before the memtable. After a crash, every write whose log record was synced to disk can be replayed.

**Demonstrated by**

- [Metrics & Monitoring](../../../designs/metrics-monitoring.md) — a steady append-only metric workload suits a log-structured merge (LSM) engine

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Managed Cassandra is a log-structured merge (LSM) store: you size the cluster, and the engine runs flushes and compaction. Bigtable also keeps sorted immutable files and compacts them for you.

<!-- relationships:end -->
