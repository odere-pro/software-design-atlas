---
title: Change Data Capture
description: Stream a database's row-level changes from its log to other systems
area: distributed-data
owner: Oleksandr Derechei
tags: [event-driven, decoupling, asynchrony]
status: stable
aliases: [CDC, log tailing, change stream, binlog streaming]
solves: [my search index and cache keep drifting out of sync with the database, I need to react to every row change without dual-writing from the application, I want a stream of database changes without adding extra tables and code to every service, our nightly export means every other system is a day behind, "the service crashed after saving the row but before updating the search index, and they disagree now"]
asks: ["How do I feed every committed insert, update and delete from Postgres into Elasticsearch without modifying the application?", What is the technique of reading a database's transaction log to keep other data stores up to date?, "When something changes in my database, how can my other systems hear about it right away without changing my app?", Our logical replication slot retains WAL whenever the connector stops; how should we run log-based replication into a warehouse safely?]
---

# Change Data Capture

Tails a database's own replication log and streams every row-level insert, update, and delete, in commit order, to search indexes, caches, warehouses, and other services — so downstreams stay in sync without the application dual-writing.

## What it is
<!--meta block=description-->

Updating a database and then a search index, a cache and a broker from application code leaves them disagreeing after any crash between the writes. Change data capture reads the database's own durable log of committed row changes and delivers each one, in commit order, to downstream systems. The application only writes to its database. Delivery is at least once, so consumers must tolerate repeats.

## Explained
<!--meta block=explain-->

Change data capture reads a database's own log of committed row changes and delivers each one, in commit order, to other systems such as a search index, a cache or a warehouse. The application only writes to its database, so you do not wire updates to several stores into the write path, where a crash between two writes leaves them disagreeing. Choose it over a [transactional outbox](outbox.md) (an events table your code fills inside each transaction) when you would rather change no application code. The log already records every committed write, so none is missed while the consumer stays within log retention.

- **Raw events** Events are before-and-after row values, not business events; each consumer rebuilds the meaning, and an upstream column change can break them.
- **Repeats** Delivery is at least once, so a restart can repeat an event; make every consumer safe to run twice.
- **Pinned or lost log** A stopped consumer's Postgres slot keeps unread write-ahead log; alert on its size. Binlog and oplog expire instead, forcing a re-snapshot.

**Example.** A Postgres orders table takes 500 writes a second, and each change event is about 1 kilobyte, so the write-ahead log grows 0.5 megabytes a second. The search-index consumer crashes at 02:00, and its replication slot keeps all the log it has not read. After one hour that is 1.8 gigabytes, after two hours 3.6. The primary has 20 gigabytes of free disk, so it fills in about 11 hours, and the page arrives as a database outage, not a stale search index. An alert on 2 gigabytes of retained log fires at about 03:07, in time to restart the consumer or drop its slot. A MySQL binlog would expire on schedule instead, and the consumer would lose its place.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a search index learn about a row that changed, without the application telling it? The connector reads the replication log the database already keeps, so it misses no committed change while it stays within log retention, and republishes each change in commit order."
flowchart LR
    App["Application"]
    subgraph Src["One database — the log the primary already keeps"]
        Rows[("Rows")]
        Log[("Replication log: WAL / binlog / oplog")]
    end
    C["CDC connector"]
    Q[("Stream / broker")]
    Idx["Search index"]:::ext
    Cache["Cache"]:::ext
    App -->|"1 insert, update, delete"| Rows
    Rows -->|"2 record the committed change"| Log
    C -->|"3 snapshot existing rows"| Rows
    C -->|"4 tail from the snapshot's log position"| Log
    C -->|"5 publish change events in commit order"| Q
    Q -->|"6 upsert document"| Idx
    Q -->|"7 invalidate key"| Cache
    C -->|"8 acknowledge position, so a Postgres slot frees WAL"| Log
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Log-based or query-based** — Log-based capture tails the database's replication log (Postgres's write-ahead log, MySQL's binlog, MongoDB's oplog). It captures every committed change, deletes included, in order, with no polling queries against the primary. Query-based capture instead polls for rows whose `updated_at` changed since last time: simpler and needing no log access, but it misses deletes, misses intermediate states between polls, and adds query load. Prefer log-based when the source database supports it.
- **Trigger-based capture** — Database triggers fire on insert/update/delete and write change rows to an audit or event table that a consumer then reads. It works without log access and captures deletes, but the triggers run inside every write transaction, adding latency and coupling to the schema.
- **Snapshot then stream** — For an initial load, take a consistent snapshot of existing rows, record the log position it corresponds to, then switch to tailing the log from there. A new consumer gets the full current state before it receives live changes, and no change is lost at the handoff; a change near the switch may arrive twice, so consumers stay idempotent.
- **Change data capture or the [transactional outbox](./outbox.md)** — The [outbox](./outbox.md) has the application write an explicit events table in the same transaction as the business change. It gives full control over event shape, at the cost of a table and relay to maintain. Capture reads the log the database already keeps and needs neither, but its events mirror raw row changes rather than domain intent. Debezium's outbox router blends the two: capture that reads an outbox table.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **No dual writes**: the application only touches its database, so downstream stores cannot silently diverge from a half-completed multi-system write.
- **Log-based capture sees every committed change** while the consumer stays within log retention, and sends the primary no polling queries.
- **Changes arrive in commit order**, and when the source is set to record before and after images, they carry enough to rebuild indexes, caches and warehouses.
- **New consumers attach** to the existing stream without any change to the application or its write path.

### Cons
<!--meta polarity=con-->

- **Delivery is at-least-once** — a restart can redeliver a change — so every consumer must be idempotent.
- **A stalled or slow consumer** pins its replication slot (the database's marker of the last change that consumer read). The database cannot recycle the write-ahead log (WAL) past that point, so the disk fills.
- **Source schema changes** (a dropped column, a type change) can break the stream or downstream consumers if not handled deliberately.
- **Events mirror raw row changes, not domain intent**; consumers must reconstruct meaning, and the pipeline is one more thing to run and monitor.
- **How much prior state** an event carries depends on how the source table is configured. By default an update or delete may show only its key columns, and widening that costs extra write-side overhead on the primary.
- **Order holds on a single stream**; once events are partitioned by key it holds per key only, and one transaction's changes can arrive separately, so consumers must not assume cross-row atomicity.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A search index**, cache, or read replica must stay in sync with a source database and keeps drifting when kept in sync by hand.
- **Other systems need to react** to every row change, and you want that decoupled from the application's write path.
- **You want an ordered event** stream of changes but would rather not add and maintain an outbox table and relay.

### Avoid when
<!--meta polarity=avoid-->

- **You need full control over event shape** and semantics — the outbox emits domain events, log capture emits raw row diffs.
- **The database offers no accessible** replication log and query- or trigger-based capture would cost more than it is worth.
- **Only one consumer needs the change** and a direct synchronous update is simpler than standing up a streaming pipeline.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Keep a search index in step with the orders table.** — The application writes only to its database, and a consumer applies each change to the index in commit order. Key every write on the row's primary key, so a change repeated after a restart lands on the same document and changes nothing.

  ```typescript
  async function onChange(ev: ChangeEvent): Promise<void> {
    if (ev.op === "delete") {
      await index.remove(ev.key); // removing twice is harmless
    } else {
      await index.put(ev.key, ev.after!); // same row, same result on repeat
    }
  }
  ```

- **Load a new consumer with a snapshot, then stream.** — Take a consistent snapshot of the existing rows, record the log position it matches, and tail the log from that position. A change near the switch can arrive twice, so the consumer stays safe to run twice.

- **Alert on retained log size before the disk fills.** — When the search consumer stops, its replication slot keeps every unread byte, and 20 gigabytes of free disk fills in about 11 hours. An alert at 2 gigabytes fires about an hour in. Restart the consumer, or drop its slot and re-snapshot; you pay with a stale index, not a database outage.

- **Attach a warehouse loader to the stream you already run.** — A new consumer reads the existing change stream, so the application and its write path stay untouched. The cost is one more consumer whose lag and retained log you watch.

### Bad
<!--meta polarity=bad-->

- **Read row diffs as business events.** — A billing consumer treats every new orders row as "order placed" and rebuilds the rest from column values. The events are before-and-after row values, not intent, so each consumer recomputes the meaning on its own. A dropped column or a type change upstream then breaks it. When you need control over the event's shape, write an outbox table instead.
- **Count events in a consumer that is not idempotent.** — A consumer adds one to a sales total for each change it reads. Delivery is at least once, so a restart redelivers a batch and the total counts those sales twice. Store each sale keyed on its row and compute the total from those, so a repeated change overwrites instead of adding.
- **Assume one transaction arrives as one unit.** — A connector publishes each table to its own topic, partitioned by key, so an order and its line items travel separately. Order holds per key only, and the consumer can read the order before its items arrive. A downstream view then shows an order with no items. Route both tables to one topic keyed on the order id, or build the view to accept a transaction arriving in parts.
- **Poll for changed rows when downstream must see deletes.** — A nightly job selects rows whose updated_at moved since its last run. A deleted row has nothing left to select, so the copy keeps it forever. Tail the database log when the source exposes one.

## Use cases
<!--meta block=usecases-->

- **A cache or read replica keeps drifting from its source.** — Code that updates the cache by hand misses a write when it crashes between the database write and the cache write. Feeding the cache from the committed-change log carries every write the database accepted, as long as the consumer stays within log retention.
- **An analytics pipeline needs every change from an operational database.** — A consumer reads the change stream and loads the warehouse, which receives inserts, updates and deletes in commit order. The primary takes no polling queries, and deletes arrive too, which an updated_at poll cannot see.
- **Hand-built secondary index tables must follow the data.** — A worker reads the change stream and rewrites each index row when its source row changes. The application's write path stays one write to one table.
- **An embedding pipeline must re-embed documents when they change.** — Each row change triggers a re-embed of that one document. The vector store follows edits and deletes without a periodic full rebuild.
- **A legacy database must publish events and you cannot change its code.** — The log already records every committed write, so capture needs no change to the old application, only access to its replication log. A bridge can then drain those changes into the messaging system.
- **New rows must trigger alerts, such as a price drop.** — Inserts into a prices table stream to a topic that drives the alert check. The writer never calls the alerting service, so an outage there does not fail a write.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an idempotent CDC consumer that keeps an index in sync"
type Op = "insert" | "update" | "delete";

interface ChangeEvent {
  lsn: string;   // log position — monotonic; doubles as the consumer offset
  op: Op;
  key: string;
  after: Record<string, unknown> | null; // null on a delete
}

// Tail the ordered change stream, apply each event to a downstream store,
// then commit the log position. Consumers must survive redelivery.
async function consume(
  stream: AsyncIterable<ChangeEvent>,
  index: SearchIndex,
  offsets: OffsetStore,
) {
  for await (const e of stream) {
    // At-least-once: the same event may arrive twice after a restart.
    // Upsert-by-key and delete-by-key are idempotent, so a replay is a no-op.
    if (e.op === "delete") {
      await index.remove(e.key);
    } else {
      await index.upsert(e.key, e.after!);
    }
    // Commit the offset only AFTER the apply succeeds, so a crash resumes
    // from the last durably-applied change rather than skipping one.
    await offsets.commit(e.lsn);
  }
}

```

## In the wild
<!--meta block=wild-->

- **Debezium** — Open source, active; Kafka Connect connectors tail Postgres logical decoding (pgoutput, decoderbufs), the MySQL binlog and MongoDB change streams into before-and-after events. {#wild-debezium}
- **Amazon DynamoDB Streams** — Built in, current; per-item ordered change records carrying keys only, new image, old image or both, read by Lambda or the Kinesis adapter. {#wild-dynamodb-streams}
- **PostgreSQL logical replication** — Built in since PostgreSQL 10 (2017); a replication slot streams committed row changes in commit order through an output plugin such as pgoutput or wal2json. {#wild-postgres-logical-replication}
- **MySQL binary log (binlog)** — Built in, current; the row-based log behind native replication, which change readers tail from a saved file position or global transaction identifier (GTID). {#wild-mysql-binlog}
- **Google Cloud Datastream** — Managed, current; serverless change capture that reads MySQL, PostgreSQL, Oracle and SQL Server change logs into BigQuery or Cloud Storage. {#wild-google-cloud-datastream}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Snapshot or streaming mode** — Whether the connector takes an initial consistent snapshot of existing rows before it starts tailing the log, or begins from the current position. Snapshotting a large table is expensive but gives a new downstream the full current state before live changes arrive.
- **Replication slot / log retention** — How much log the database keeps for the consumer. A Postgres slot pins WAL until acknowledged, capped by `max_slot_wal_keep_size`. MySQL purges binlog after `binlog_expire_logs_seconds`; DynamoDB Streams retains records for 24 hours. Too little and a lagging consumer loses its position and must re-snapshot.
- **Batch / fetch size** — How many change events the connector fetches and the consumer applies per round. Larger batches raise throughput but enlarge the redelivery window on a crash and hold more in memory.
- **Consumer offset commit** — How often, and after which step, the consumer commits its log position. For at-least-once safety, commit only after the change is applied downstream; the interval sets how much is re-read on restart.

### Signals to watch
<!--meta polarity=signal-->

- **Replication slot lag / retained log bytes** — How far behind the slowest consumer is and, on a Postgres slot, how much WAL the database holds for it. That number predicts disk exhaustion on the primary. On an expiring log, compare lag with retention instead
- **End-to-end capture lag** — Time from a database commit to the change landing downstream — the freshness other systems actually see
- **Consumer offset lag** — Events between the log head and the consumer's committed position; sustained growth means the consumer cannot keep up with write volume
- **Connector error / restart rate** — Failed or restarting connectors — often the first sign of an incompatible schema change or a downstream outage

### Failure modes under load
<!--meta polarity=failure-->

- **Stalled consumer pins a Postgres slot** — A down or slow consumer stops acknowledging, so Postgres cannot recycle WAL past its slot. The retained log grows until the disk fills and the primary is at risk
- **Consumer falls off an expiring log** — The MySQL binlog, the MongoDB oplog and DynamoDB Streams purge on their own schedule; a consumer down longer than retention loses its position and must re-snapshot
- **Schema change breaks the stream** — An incompatible data definition language (DDL) change, such as a dropped column or a type change, breaks event parsing or the downstream mapping and halts the pipeline
- **Duplicate delivery on redelivery** — After a crash the connector re-reads from its last committed offset and re-emits changes; a non-idempotent consumer double-applies them
- **Snapshot storm** — An initial snapshot of a huge table floods the stream and downstream all at once, and it can hold locks on the source. Incremental snapshots (Debezium signal-table snapshots, Netflix DBLog) read it in chunks instead

### Readiness checklist
<!--meta polarity=check-->

- Make every consumer idempotent — upsert by key, or dedupe on a change id / log position — because delivery is at-least-once
- Alert on replication-slot lag and retained-log bytes before they can fill the database disk
- Plan schema-change handling (a schema registry or compatibility rules) so DDL does not silently break the stream
- Size log retention for the slowest consumer's worst-case downtime: cap Postgres slots with `max_slot_wal_keep_size` (past the cap the slot is invalidated) and set `binlog_expire_logs_seconds` on MySQL
- Have a re-snapshot / reseed procedure to rebuild a downstream from scratch after corruption or a long outage

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Consistency & Replication](../../../themes/consistency-and-replication.md) — Stream committed row changes from the database log to the copies that must follow. {#fluency-consistency-and-replication}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Big Data](../../architecture/big-data.md) — Streaming a database's changes is a common front door into the ingestion path.
- [Data & Analytics](../../../capabilities/data-analytics.md) — The usual entry point into an analytics pipeline.
- [Messaging Bridge](../../messaging/messaging-bridge.md) — Turns a legacy database into a producer the bridge can drain
- [Index Table](./index-table.md) — Feeds the worker that keeps hand-built secondary indexes in step with the data
- [Retrieval-Augmented Generation](../../ml/rag.md) — Feeding an embedding pipeline is a common consumer of the change stream
- [Materialized View](./materialized-view.md) — A change stream keeps a precomputed view continuously in sync with its source
- [Inverted Index](./inverted-index.md) — Streams row changes to a search index kept as a second copy of the data
- [Event-Driven Architecture](../../architecture/eda.md) — Change events feed event-driven consumers without the writer calling them
- [Cache-Aside](../../caching/cache-aside.md) — Invalidates cache keys from committed changes, so no write path has to
- [Inbox](./inbox.md) — Can feed an inbox's processing step without a polling job
- [CQRS](../../architecture/cqrs.md) — Feeds read-side projections without touching the write path
- [Event-Carried State Transfer](../../messaging/event-carried-state-transfer.md) — Capturing an outbox table feeds curated full-state events to consumers' local copies

**Alternative to**

- [Outbox](./outbox.md) — Tail the database (DB)'s own log instead of writing an events table in the same transaction

**Requires**

- [Write-Ahead Log](./write-ahead-log.md) — Log-based capture reads the database's own write-ahead log to publish every committed change
- [Idempotency](../../messaging/idempotency.md) — At-least-once delivery means every consumer must survive the same change twice

**Often confused with**

- [Event Sourcing](../../architecture/event-sourcing.md) — Builds events after the fact from state the database already committed

**Prevents**

- [Dual-Write Inconsistency](../../../hazards/dual-write-inconsistency.md) — One authority: events are a projection of committed rows

**Demonstrated by**

- [Tinder](../../../designs/tinder.md) — the profile-store-to-search-index sync is a change data capture (CDC) pipeline trading a small lag for decoupled writes
- [Payment System](../../../designs/payment-system.md) — the design's whole durability guarantee rests on capturing changes below the application, exactly what change data capture (CDC) provides

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Managed stores expose the log directly rather than making you tail it.
- [Messaging & Eventing](../../../capabilities/messaging.md) — Managed change-data-capture services such as Datastream and DynamoDB Streams

<!-- relationships:end -->
