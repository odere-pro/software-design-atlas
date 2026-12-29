---
title: Write-Ahead Log
description: Records the intent durably before applying the change
area: distributed-data
owner: Oleksandr Derechei
tags: [persistence, durability, batching]
status: stable
aliases: [WAL, redo log, journal, commit log, write-ahead logging, transaction log]
solves: [the process was killed halfway through a write and now the data file is corrupt, we lost the last few minutes of writes when the machine lost power, flushing every changed page to disk on each commit makes writes crawl, after a crash I have no reliable way to tell which changes actually made it to disk, I need followers to catch up continuously but copying full snapshots is far too heavy]
asks: [How do I make my own storage engine survive a power cut without losing confirmed writes?, What is the database technique of appending each change to a sequential file first and updating the tables later?, How does a database get its data back after someone pulls the plug in the middle of saving?, "How do group commit, fsync, checkpoints and torn page protection work together to give durable transactions and bounded recovery time?"]
---

# Write-Ahead Log

Appends every change to a durable, sequential log before the change reaches the data files. After a crash, the system replays that log to rebuild every change it had confirmed.

## What it is
<!--meta block=description-->

Updating a data structure in place means scattered disk writes, and a crash mid-write can leave a corrupt page. A write-ahead log appends each change to a durable file before applying it, as one cheap sequential write. After a crash, the system replays the log to rebuild any change it had not yet applied. Change records alone cannot repair a half-written page, so many engines also keep a full page copy. Most relational databases get their durability this way.

## Explained
<!--meta block=explain-->

A write-ahead log is a file you only append to. Each change is flushed to that file before you confirm it or write it to the data files. Once the record is safely on disk, you can apply the change lazily, or lose it from memory, because the log can rebuild it. A crash during an in-place page write can leave a half-written page, which change records alone cannot repair. PostgreSQL therefore logs full page images, and InnoDB keeps a page copy in its doublewrite buffer. Appending is one cheap sequential write, though a crash can still tear the last record, so each record carries a checksum. A checkpoint flushes the applied state to the data file so the log before it can be cut. Choose it when a crash must not lose or corrupt committed data and the main structure is too costly to update in place.

- **Flush on every commit.** Batch many commits per flush, or accept that acknowledging early loses recent writes in a power cut.
- **Torn log writes.** The log itself must survive a partial write, so use checksums and length prefixes.
- **Unbounded growth.** An untrimmed log slows recovery and eats disk, so checkpoint and truncate on a schedule.

**Example.** A database commits 10,000 transactions a second, each logging 100 bytes, so the log grows 1 megabyte (MB) a second. At 1 ms a flush, flushing each commit alone caps you near 1,000 a second. Flushing 50 commits together lifts that to 50,000. A checkpoint every 5 minutes covers about 300 MB of log. Recovery starts where the last completed checkpoint began. A crash late in a slow checkpoint can therefore replay about 600 MB, or 6 s at 100 MB/s. After a day without checkpoints, the log is 86.4 gigabytes (GB) and replay takes 14 minutes. Group commit can cost latency. If a flush waits for 50 commits, the first waits 5 ms, plus the flush.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a crash never lose a write the client was told succeeded? Step 2 makes the record durable before step 3 confirms the write and before step 6 writes the page to disk, so the log always holds at least as much as the data files. Many engines change the page in memory before the flush."
flowchart LR
    Client["Client"]:::ext
    Engine["Database engine"]
    subgraph Durable["Durable before it is applied"]
        WAL[("Write-ahead log")]
    end
    Buffer["Pages / memtable in memory"]
    Store[("Data files on disk")]
    Ckpt["Checkpointer"]
    Client -->|"1 write balance = 100"| Engine
    Engine -->|"2 append record, fsync"| WAL
    Engine -->|"3 ack the write"| Client
    Engine -->|"4 apply the change in memory"| Buffer
    Buffer -->|"5 dirty pages"| Ckpt
    Ckpt -->|"6 flush them to disk"| Store
    Ckpt -->|"7 truncate the log before the checkpoint"| WAL
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What does recovery do when a crash leaves the pages behind the log? The ack depends only on the fsync, not on the page write, so recovery replays from the last completed checkpoint until the pages catch up. The checkpoint interval therefore sets the restart time."
sequenceDiagram
    autonumber
    participant C as Client
    participant E as Engine
    participant W as Write-ahead log
    participant S as Data pages
    C->>E: write
    E->>W: append record, fsync
    W-->>E: durable
    E-->>C: ack
    alt normal running
        E->>S: apply lazily, batched
    else crash before the apply
        Note over E,S: pages are behind the log
        E->>W: read forward from the last completed checkpoint
        W-->>E: committed records
        E->>S: reapply until the pages catch up
    end
```

## Variations
<!--meta block=variations-->

- **Physical or logical logging** — Physical records capture the exact bytes changed on a page, redone by copying; logical records capture the operation performed. Physical is simple to replay; logical is more compact. Either can be replayed after partial application, so replay must be idempotent.
- **Redo-only or redo/undo** — A redo-only log lets recovery replay forward to the last durable state. A redo/undo log also records the before-image, so an in-flight transaction can be rolled back as cleanly as a committed one is replayed.
- **Checkpointing** — Periodically flush the state the log implies into the data files, then truncate everything before that point. This limits how much log recovery has to replay.
- **[Group commit](../../concurrency/batching.md)** — Batch several concurrent appends into one fsync instead of one per writer. Commits that queue during one flush can share the next. A deliberate delay makes larger batches but adds latency to each write.
- **[Log shipping](./replication.md)** — Ship the write-ahead log itself to follower nodes and have them replay it. The followers then stay current without repeated snapshot copies.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Turns random**, in-place writes into a single sequential append — close to the best case for any disk.
- **Durability is bounded to one fsync per commit**, not one per touched page.
- **Recovery is deterministic**: replay the log and the data structure converges to a known state.
- **The log doubles as a natural feed** for replication, auditing, and point-in-time recovery.

### Cons
<!--meta polarity=con-->

- **Damage inside the log** makes every committed record after it unusable. A torn last record is less serious: its checksum fails, replay drops it, and no client was told that it succeeded.
- **Log segments pile up** until a checkpoint lets you delete them, so disk use and restart time grow with the gap.
- **A durable commit waits on an fsync**, and batching only amortises it. Acknowledging before the flush removes that wait, but a power cut then erases the most recent commits.
- **Every change is written twice**, once to the log and again to the pages. Full page copies, which protect against half-written pages, add more writes.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need durability across a crash**, but writing directly to the primary structure would be slow or unsafe.
- **Recovery as deterministic replay** — you want one replay path instead of separate recovery code for each structure.
- **The log itself is useful downstream** — for replication, replay, or audit — not just for recovery.

### Avoid when
<!--meta polarity=avoid-->

- **The data is disposable** or fully rebuildable from another durable source, so write-time durability is not worth the overhead.
- **Writes are already atomic and durable** — you write each version to a new file, fsync it and rename it over the old one. You then fsync the directory. A crash then leaves one whole version.
- **Sub-microsecond latency matters more than survivability** and losing recent writes is acceptable.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Group commit on a busy database** — Your database commits 10,000 transactions a second, and one flush takes 1 ms. Flushing each commit alone caps you near 1,000 commits a second. Commits that queue during one flush can share the next, so about 10 share each flush at this load. A delay that waits for 50 commits lifts the ceiling to 50,000. The first commit of each batch then waits about 5 ms, plus the 1 ms flush.

- **Checkpoints that bound recovery time** — Your log grows 1 MB a second, and replay reads about 100 MB/s. Checkpoint every 5 minutes and truncate behind it. Recovery starts where the last completed checkpoint began, so a crash late in a slow checkpoint replays up to 600 MB, about 6 s. Skip checkpoints for a day and the log reaches 86.4 GB, about 14 minutes of replay before the database serves again. The un-checkpointed log size tells your restart time.

- **Length-prefixed, checksummed records** — A crash can tear the last record halfway through its append. Prefix each record with its length and a checksum that covers both the length and the body. Replay then stops cleanly at the first record that fails the check, so it discards the torn tail and keeps every record before it.

  ```typescript
  declare function crc32(b: Buffer): number;

  function replay(log: Buffer, apply: (rec: Buffer) => void) {
    let off = 0;
    while (off + 8 <= log.length) {
      const sum = log.readUInt32LE(off);
      const end = off + 8 + log.readUInt32LE(off + 4); // header, then the body
      if (end > log.length) break; // torn tail
      // The sum covers the length too, so a tail of zeros also fails the check.
      if (crc32(log.subarray(off + 4, end)) !== sum) break;
      apply(log.subarray(off + 8, end));
      off = end;
    }
  }
  ```

- **Shipping the log to followers** — Your primary already writes every change to its log for durability. Ship that same log to followers and have them replay it, rather than copying snapshots. Keep enough log for your slowest follower: recycle segments too early and a lagging replica breaks.

### Bad
<!--meta polarity=bad-->

- **Logging a cache you can rebuild** — A cache that refills from the primary database on restart gains nothing from a log. Every write now waits on a flush to protect data you could rebuild anyway.
- **Acknowledging before the flush** — You return success before the log record reaches disk, to cut commit latency. A power cut then erases every commit in that window, though each client was told it succeeded.
- **Replay that is not safe to repeat** — A crash can strike after some changes reached the data files. Recovery then replays records whose effects are already there. If a logical record such as "add 10 to the balance" applies twice, the balance is wrong. A physical record copies exact bytes, so a second replay leaves the same page. Log physically, or make each logical record safe to apply twice.

## Use cases
<!--meta block=usecases-->

- **Pages too costly to rewrite in place** — Your data lives in pages scattered across disk. Log each change as one sequential append, then apply it to the pages lazily. Keep a full copy of each page too, in the log or a doublewrite buffer, because change records alone cannot repair a half-written page.
- **In-memory state that must survive a restart** — You keep recent writes in memory for speed. The memtable of a log-structured merge (LSM) tree is one example. Append each write to the log before the memory update. After a restart, replay rebuilds whatever had not yet reached disk.
- **A success reply that must survive a crash** — A client was told its change succeeded, so a crash must not forget it. Flush the log record to disk before you send that reply. After a restart, replay rebuilds every change the client saw confirmed.
- **A change feed for downstream consumers** — The database already writes every change to its log. Read that log as the feed for audit, reconciliation or webhooks. Consumers then see changes in commit order.
- **Point-in-time recovery after a bad write** — Keep the log segments written since your last backup. Restore the backup, then replay the log up to the moment before the bad write. You recover the state as it stood then, not only the latest state.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — append, fsync, replay"
import * as fs from "node:fs";
import { dirname } from "node:path";

interface LogEntry { seq: number; key: string; value: string; }

class WriteAheadLog {
  private seq = 0;
  // Call replay() before the first append: it resumes seq from the last good entry
  // and cuts any torn tail. Real logs also give each entry a checksum and length
  // prefix, omitted here.
  private readonly fd: number;
  private failed = false;
  constructor(private readonly path: string) {
    this.fd = fs.openSync(path, "a");
    // A new file survives a power cut only when its directory entry is flushed too.
    const dir = fs.openSync(dirname(path), "r");
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  }

  // Durable before the caller is told the write succeeded. One fsync per commit
  // is the latency floor; group commit batches many commits per fsync.
  append(key: string, value: string): number {
    if (this.failed) throw new Error("log failed: restart and replay");
    const entry: LogEntry = { seq: this.seq + 1, key, value };
    try {
      fs.writeFileSync(this.fd, JSON.stringify(entry) + "\n"); // writes every byte or throws
      fs.fsyncSync(this.fd);
    } catch (err) {
      this.failed = true;              // the tail is unknown: accept no more appends
      throw err;
    }
    return (this.seq = entry.seq);
  }

  *replay(): Generator<LogEntry> {
    const lines = fs.readFileSync(this.path, "utf8").split("\n");
    lines.pop();                       // bytes after the last "\n" are a torn tail
    let good = 0;                      // byte offset just past the last good entry
    for (const [i, line] of lines.entries()) {
      let entry: LogEntry;
      try { entry = JSON.parse(line) as LogEntry; }
      catch {
        // Committed entries follow the damage, so do not cut them off.
        if (i < lines.length - 1) throw new Error("log damaged before its last entry");
        break;                         // torn last entry: stop here
      }
      good += Buffer.byteLength(line) + 1;
      this.seq = entry.seq;
      yield entry;
    }
    // Cut the torn tail, or the next append is glued onto it and lost on replay.
    fs.truncateSync(this.path, good);
  }
}

const store = new Map<string, string>();
const wal = new WriteAheadLog("./wal.log");

// On restart, the store is rebuilt purely from the log.
for (const entry of wal.replay()) store.set(entry.key, entry.value);

wal.append("balance:42", "100");
store.set("balance:42", "100"); // safe: the log is already durable
```

## In the wild
<!--meta block=wild-->

- **PostgreSQL write-ahead log (WAL)** — since 7.1 (2001); records reach disk before their dirty pages and the commit ack. The log also feeds replication. {#wild-postgresql-wal}
- **SQLite WAL mode** — since 3.7.0 (2010); `journal_mode=WAL` appends to a -wal file, so readers keep a snapshot while a writer appends. {#wild-sqlite-wal}
- **MySQL InnoDB redo log** — default engine since MySQL 5.5 (2010); commits land in the redo log first, and dirty buffer-pool pages flush lazily. {#wild-innodb-redo-log}
- **RocksDB** — open source since 2013; each write goes to the WAL before the memtable, so a restart rebuilds an unflushed memtable. {#wild-rocksdb}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Commit durability / fsync policy** — Whether each commit fsyncs before the ack (durable) or defers the flush. The settings are synchronous_commit in PostgreSQL, WriteOptions.sync in RocksDB and innodb_flush_log_at_trx_commit in InnoDB, where 0 and 2 fsync about once a second. Deferring the flush lowers latency but can lose recent commits.
- **Group commit delay** — How long a committer waits to batch its fsync with others (such as PostgreSQL commit_delay). A small delay lets many writers share one fsync, which lifts durable throughput but adds latency to each commit.
- **Checkpoint interval** — How often applied changes are flushed to the data files, so that the log before them can be truncated. The settings are checkpoint_timeout and max_wal_size in PostgreSQL, and wal_autocheckpoint in SQLite (1000 pages by default). Longer intervals cut steady write amplification but lengthen crash recovery.
- **WAL retention / segment sizing** — How much log is kept before recycling, for replication and point-in-time recovery. In PostgreSQL, wal_keep_size sets the log kept for replicas, and a segment is 16 MB by default. Too little breaks a lagging replica; too much risks filling the disk.

### Signals to watch
<!--meta polarity=signal-->

- **Un-checkpointed WAL size** — Bytes of log written since the last completed checkpoint began. Recovery has to replay all of them, so this size predicts how long a restart takes.
- **Commit latency p99** — The 99th percentile of commit time, which includes the wait for the fsync. Commit latency rises early when the log device is overloaded, and batching does not remove the wait.
- **Checkpoint duration and frequency** — How long a checkpoint takes and how often it runs. Frequent or slow checkpoints signal the WAL is filling faster than the data structure absorbs it.
- **Replication lag (log shipping)** — How many bytes or seconds a follower trails the primary's log position. Growing lag means followers replay slower than the primary appends.

### Failure modes under load
<!--meta polarity=failure-->

- **WAL fills the disk** — The engine writes log faster than checkpoints recycle it or archiving copies it away. The volume fills, and the database stops writes rather than lose durability. Watch the free space on the log device.
- **Checkpoint I/O storm** — A checkpoint flushes many dirty pages at once, so disk I/O spikes and foreground commits stall. The stalls repeat at each checkpoint when the flush is not spread over time. Checkpoints that run too rarely make each backlog larger.
- **fsync latency spike** — The log device slows down. Every commit waits for an fsync on that device, so commit latency rises across the whole system.
- **Slow recovery after crash** — A large un-checkpointed log means a long replay before the system accepts traffic again. In-flight transactions can add undo work.

### Readiness checklist
<!--meta polarity=check-->

- Log entries are checksummed and length-prefixed so a torn write is detected, not replayed as truth
- Checkpointing and truncation are configured, so the log cannot grow without bound
- The log lives on storage whose fsync is honored, not a write-back cache that lies about durability
- Recovery time has been measured with a real crash and replay, with the crash just before a checkpoint completes
- WAL disk free space and replication lag are monitored with alerts before the volume fills

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [CAP Theorem](../../../themes/cap-theorem.md) — Durable ordering behind replicated state {#fluency-cap-theorem}
- [Consistency & Replication](../../../themes/consistency-and-replication.md) — Order and ship changes durably {#fluency-consistency-and-replication}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Quorum & Consensus](./quorum-consensus.md) — Replicate the log, commit on a quorum
- [Unique ID Generation](./unique-id-generation.md) — Random keys touch more pages and split them, so the engine writes more log
- [Databases](../../../capabilities/databases.md) — Managed point-in-time restore archives and replays this log for you.
- [Outbox](./outbox.md) — Tailing the log can publish outbox rows
- [Batching](../../concurrency/batching.md) — Group commit batches concurrent appends into one fsync

**Enables**

- [Replication](./replication.md) — Ship the log to bring replicas up to date
- [Change Data Capture](./change-data-capture.md) — The log the engine already writes for durability doubles as the feed for downstream consumers

**Part of**

- [LSM Tree](./lsm-tree.md) — The commit log that a log-structured merge (LSM) engine writes before its memtable is a write-ahead log

**Often confused with**

- [Event Sourcing](../../architecture/event-sourcing.md) — Durability journal vs. domain source of truth

**Demonstrated by**

- [Online Chess](../../../designs/online-chess.md) — persist-before-broadcast is the write-ahead invariant — the log is the truth and the in-memory board is only its fast projection
- [Payment System](../../../designs/payment-system.md) — The log the database already writes becomes the durable feed for the event stream and the audit archive

**Implemented by**

- [Relational databases](../../../comparisons/relational-databases.md) — PostgreSQL's write-ahead log (WAL), InnoDB's redo log and SQLite's WAL mode are three shapes of one mechanism, and each exposes its own durability-versus-latency knob.

<!-- relationships:end -->
