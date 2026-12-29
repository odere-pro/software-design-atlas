---
title: Big Data
description: "Two paths over the same data: batch for accuracy, stream for now"
area: architecture
owner: Oleksandr Derechei
tags: [scalability, throughput, batching, transformation]
status: stable
aliases: [lambda architecture, kappa architecture, data lake architecture, data lake, batch and stream processing, lakehouse]
solves: [the nightly report now takes longer than the night, our database cannot hold another year of clickstream and the queries have stopped returning, "we find out about a bad reading the next morning, from a report", most of what we collect is logs and JSON that will not fit a table, analysts running queries against production keep slowing down the application]
asks: [How do I keep raw click logs cheaply for months and still get both exact totals and live figures?, "What is the architecture called that keeps raw files and processes them twice, slowly for exactness and quickly for freshness?", What do I do when I have far too much information for one database to hold or count?, "Terabytes of events land in object storage daily; how do we partition, compact and reconcile streaming with nightly totals?"]
---

# Big Data

Lands raw data in a distributed file store, then runs a scheduled batch path over the history and a continuous stream path over new arrivals. Both feed stores that answer questions a single database can no longer hold.

## What it is
<!--meta block=description-->

Big data is a style built on a data lake. At high volume, a transactional database cannot absorb every log line or click cheaply and also answer an analyst in a second. Keep raw records as files and decide what they mean later. Use it when volume and variety outgrow one database. It costs you two paths, a lake to keep tidy and a team that knows the engines.

## Explained
<!--meta block=explain-->

Big data keeps every raw record as a file in a data lake (cheap shared storage) and works out what it means later. Its engines run on many machines, each reading its own slice. A batch path re-reads the files that have landed, counts each event ID once and gives exact totals. A stream path answers about the last few minutes from events as they arrive. Choose it over one database with a read replica (a copy used only for reports) when volume and variety have outgrown the database.

- **Two paths drift apart.** Both hold the same rule; build them from one definition and compare on a schedule, or replay one event log instead.
- **Wrong partition column.** Every query reads the whole lake, so partition (split files by a column) on what queries filter by and check bytes scanned.
- **Tiny files.** Millions of small files slow every read. Merge them through a table format such as Iceberg, so no reader sees a partial merge.
- **Retries double-count.** A job that appends on retry doubles any total that skips the event-ID check, so have each run overwrite only its partition.

**Example.** A site logs 2 terabytes (TB) of clicks a day and keeps 90 days, so 180 TB. Partitioned by date, a query for one day reads 2 TB. Partitioned by user ID, the same query reads all 180 TB, 90 times more, and nothing reports an error. Writing 1 megabyte (MB) files makes 2,000,000 files a day; merging them into 256 MB files leaves about 7,800. A retry that appends instead of overwriting the day's partition leaves 4 TB for that day. A query that counts rows without checking event IDs then doubles its total. The cost of the fixes is a compaction job to run and watch.

## How it works
<!--meta block=structure-->

```mermaid caption="Why two paths rather than one? The serving store holds a fast answer from the stream path and a right answer from the batch path."
flowchart LR
    Src["Sources — apps, files, devices"]
    Ing[("Ingest buffer")]
    Lake[("Data lake — raw files")]
    subgraph Two["Two paths over the same data"]
        Batch["Batch processing"]
        Stream["Stream processing"]
    end
    Serve[("Analytical store")]
    BI["Reports, notebooks, alerts"]
    Src -->|"1 land raw files"| Lake
    Src -->|"2 publish events"| Ing
    Ing -->|"3 archive a copy"| Lake
    Lake -->|"4 scheduled recompute"| Batch
    Ing -->|"5 transform in flight"| Stream
    Batch -->|"6 accurate views"| Serve
    Stream -->|"7 recent views"| Serve
    Serve -->|"8 query"| BI
```

```mermaid caption="What corrects the fast view after a late event? The event misses its window and the view under-counts. The batch path folders files by event time and recomputes the last few days each night, so it counts an event that arrives within them."
sequenceDiagram
    autonumber
    participant D as Source
    participant I as Ingest buffer
    participant S as Stream job
    participant L as Lake
    participant B as Batch job
    participant Q as Serving store
    D->>I: event timestamped 09:59, arrives 10:07
    I->>S: deliver
    alt still inside the window
        S->>Q: update the recent view
    else window already closed
        S--xQ: the stream path drops it
        Note over L,B: the archived copy is in the folder for its event day
        L->>B: nightly recompute of the last few days
        B->>Q: write the exact total, which readers now use
    end
```

## Variations
<!--meta block=variations-->

- **Lambda: two engines, one answer** — A batch layer holds the immutable master data and recomputes exact views slowly. A speed layer computes approximate views over recent data, and a serving layer merges them at query time. You get a fast answer now and an exact one after each batch run, at the cost of two implementations.
- **Kappa: one path, replayed** — Delete the batch layer and treat everything as a stream. To reprocess, replay the retained log from the start with new code. There is one implementation to keep correct, provided the log is long enough and the engine catches up fast enough.
- **Lakehouse: one table for both paths** — Spark or Flink commits events every few minutes to an open table format, Apache Iceberg or Delta Lake. Batch jobs and queries read that same table. Each commit is a snapshot, so readers never see a half-written load and can query the table as it stood earlier. It removes the second path when answers a few minutes old are fresh enough; alerting within seconds still needs a stream job.
- **Refinement tiers in the lake** — Keep three zones: the raw arrivals, a cleaned and conformed copy, and a business-ready copy. Each tier is reproducible from the one before it, so a logic bug costs a rerun, not a re-ingestion.
- **Load first, transform in place** — Land the files untouched and apply a schema when someone reads them, not on the way in. Ingestion stops being the bottleneck and stops rejecting data whose shape changed. The cost is that every reader must cope with what is actually there.
- **Move the work to the data** — Split the dataset into partitions and run the same computation on each node against its own partition. Then combine the results. This is [MapReduce](../distributed/coordination/mapreduce.md) and every engine descended from it. The work moves to the data only when storage and compute share machines; from shared storage, each node reads its part over the network. A large file must be splittable, as Parquet is, so several nodes read its chunks in parallel. A gzip file is not, so keep such files small enough that one task per file still spreads the work.
- **Precomputed serving views** — Publish the answers rather than the data by writing a [Materialized View](../distributed/coordination/materialized-view.md) per question the dashboard asks. Query cost drops to a lookup, and every new question needs a new pipeline.
- **Device telemetry as a specialization** — Connected-device systems are this style with the streaming half enlarged. A gateway at the boundary accepts device events over a low-latency protocol. A field gateway near the devices can filter, aggregate or translate before forwarding, which cuts the volume that leaves the site. Add a registry of provisioned devices, a provisioning interface, and a path for command messages back to the device.
- **Ingestion through one pipeline** — Give the recurring movement one owner: a scheduled workflow that loads the analytical store and refreshes what the dashboard reads. See [Workflow Orchestration](../distributed/coordination/workflow-orchestration.md).
- **A modelling layer over the lake** — Put a semantic model between the analytical store and the people querying it. It can be an OLAP (online analytical processing) cube or a tabular model. Define measures and hierarchies once, not in every report. Analysts then self-serve without writing the join. Notebook users still read the raw files when the model lacks a field.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Work is split across nodes** that each read their own partition, so volumes no single machine could hold finish in a usable time.
- **Storage and compute scale separately** — keep years of raw files cheaply, and pay for processing only while a job runs.
- **Data lands before anyone agrees on its schema**, so a source whose shape changes stops being an ingestion outage.
- **The same stored bytes serve reporting**, exploration and model training, instead of each team keeping its own copy.
- **Anomalies can be acted** on while the event is still in flight rather than found in tomorrow's report.

### Cons
<!--meta polarity=con-->

- **Big data tooling is a specialization**. The engines, languages and failure modes differ enough from application development that a team cannot absorb them alongside their normal work.
- **Concentrating every dataset in one store** makes access control the hard problem, because one grant now exposes far more than the source system ever did.
- **Answers are not current**. A batch view is as old as its schedule, and users have to be told which number they are looking at.
- **Two paths mean the same business rule** is implemented twice in two engines, and the two drift silently until someone compares them.
- **Schema-on-read moves the cost** rather than removing it: every reader now handles missing fields, changed types and mixed vintages of the same file.
- **Cost is driven by choices** with no obvious feedback. Partition on the wrong column and a query reads far more than it needs, while nothing reports an error.
- **Nothing in the style forces** ingestion through one path, so applications write into the lake directly. Soon no one can say where a dataset came from or when it last changed. The pipeline that fixes it is another system to schedule, monitor and back-fill.
- **Fields scrubbed before landing** cannot be recovered from the raw zone, so choose which to tokenise and which to keep.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The volume and the mix of shapes** have outgrown one store — clickstream, logs, telemetry, documents, images.
- **You need to act** on data as it is generated, not after the next reporting run.
- **Analysts and models need the raw history**, not the operational store's current row.
- **Several teams want different views** of the same arriving data and are each about to build their own copy of it.

### Avoid when
<!--meta polarity=avoid-->

- **One store is enough**. If one database holds the data and the reports finish in time, a read replica or a nightly summary table costs a fraction of this. If the data is all logs or events, a columnar store such as Azure Data Explorer can answer in seconds.
- **Nobody on the team** has run a distributed processing engine before and there is no time to learn one.
- **Every question needs the exact current value**. Fast answers here are approximate, so use the operational store.
- **The problem is compute-bound rather than data-bound** — thousands of cores against a small input is [Big Compute](./big-compute.md), and it is a different shape.

Answers the [Busy Database](../../hazards/busy-database.md) smell: an operational database turned into a warehouse, where one analyst query can take checkout down.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Partition the click lake by date** — Your site logs 2 TB of clicks a day and keeps 90 days, 180 TB in all. Analysts filter by day, so you partition by date and a one-day query reads 2 TB. Partitioned by user ID, the same query reads all 180 TB, 90 times more, with no error. Check bytes scanned after every layout change.
- **Each run overwrites its own day** — A nightly job loads the day's 2 TB of clicks, then fails before it reports success. The scheduler retries, and the retry replaces only that day's partition. The day still holds 2 TB and its totals do not change. Had it appended, the day would hold 4 TB and any total that skips the event-ID check would double.
- **Merge small files in a compaction step** — Your ingest writes 1 MB files, 2,000,000 a day, and every read slows down opening them. A compaction step merges them into 256 MB files, about 7,800 a day, so a one-day read opens 256 times fewer files. Commit the merge through a table format, so no query reads both copies. The cost is one more job to watch.
- **Keep raw, cleaned and business-ready zones** — Land arrivals in a raw zone, changed only by the fields you scrub. From it, compute a cleaned copy and then a business-ready copy. When a cleaning rule turns out wrong, rerun from the raw zone instead of re-ingesting from every source. Decide before landing which fields to tokenise, because a scrubbed field cannot be recovered.

### Bad
<!--meta polarity=bad-->

- **A lake for data that fits one database** — Your orders fit comfortably in one database and the nightly reports finish in time. A lake adds distributed engines, a storage layer and a skill nobody on the team has. A read replica or a nightly summary table answers the same reports at a fraction of the cost.
- **One revenue rule written in two engines** — The batch path and the stream path each compute daily revenue in their own code. A change lands in one and not the other, so the number shifts when the batch view replaces the fast one. Build both from one definition and compare on a schedule, or replay a retained log through one path.
- **Every application writes into the lake itself** — Each service drops files into the lake on its own schedule. Soon no one can say where a dataset came from or whether last night's load landed. Route the recurring movement through one owned pipeline, as [workflow orchestration](../distributed/coordination/workflow-orchestration.md) does.
- **A live limit read from a batch view** — A checkout service reads a customer's credit limit from last night's batch view. A limit lowered this morning goes unseen and the order goes through. A question that needs the exact current value belongs in the operational store.

## Use cases
<!--meta block=usecases-->

- **Analyst queries slow down checkout** — Your operational database doubles as the warehouse, and one long report can take checkout down. Move the analytical reads to the lake and its query stores, so reports stop competing with orders. See [busy database](../../hazards/busy-database.md).
- **Clicks and logs outgrow the database** — Log lines, clicks, telemetry, documents and images arrive in more volume or more shapes than one database holds. Keep them as raw files in cheap shared storage and pay for processing only while a job runs.
- **Anomalies surface a day late** — Tomorrow's report shows an anomaly after the moment to act on it has passed. Add a stream path that answers about the last few minutes from events as they arrive. The same rule now lives in two engines and must be compared on a schedule.
- **Analysis and models over the full history** — Analysts and model training need every past record, not the operational store's current row. The same stored bytes serve reporting, exploration and training.
- **Several teams want the same arriving data** — Three teams are each about to build their own copy of one feed. Land it once and give each team its own view, so there is one ingest to run. Access control gets harder, because one grant now exposes far more than the source did.
- **Telemetry from connected devices** — Devices send events to a gateway over a low-latency protocol. A field gateway near the devices filters or aggregates first, which cuts the volume that leaves the site.

## Code sketch
<!--meta block=sketch-->

```python summary="Python — the same total, computed twice"
# SPEED PATH — one event at a time, approximate, current. Times are UTC.
def on_event(event, watermark, serving, alerts):
    if event["amount"] > FRAUD_THRESHOLD:
        alerts.publish(event)                               # act now, not in tomorrow's report
    day = event["ts"][:10]
    if day >= watermark[:10]:                               # else its window closed: never counted
        serving.incr(f"revenue:recent:{day}", event["amount"])   # a redelivery counts twice


# BATCH PATH — exact, hours later. Each night, run it for the last few closed days.
# The archiver folders files by EVENT date, so a late event lands in its own day
# and a recompute reads one folder:  lake/events/dt=2026-08-01/part-*.parquet
def recompute(day, lake, serving):
    rows = lake.read(f"events/dt={day}/part-*.parquet")     # splittable format, parallel readers
    once = {r["id"]: r["amount"] for r in rows}             # a redelivery counts once
    serving.put(f"revenue:exact:{day}", sum(once.values()))  # overwrite: a rerun is safe


# READER — two keys, so a late increment can never land on top of the exact total.
def revenue(day, serving):
    exact = serving.get(f"revenue:exact:{day}")
    return serving.get(f"revenue:recent:{day}") if exact is None else exact
```

```sql summary="Trino SQL — schema-on-read, and the partition column that decides the bill"
-- Nothing was validated on the way in: payload is a JSON string, and its
-- columns are named here, when somebody asks a question.
SELECT
  CAST(json_extract_scalar(payload, '$.customer_id') AS BIGINT) AS customer_id,
  CAST(json_extract_scalar(payload, '$.amount') AS DECIMAL(18, 2)) AS amount
FROM raw_events
WHERE dt BETWEEN '2026-07-01' AND '2026-07-31'   -- partition column: 31 folders read, not 3 years
  AND json_extract_scalar(payload, '$.amount') IS NOT NULL;   -- rows without the field are skipped

-- Filter on anything that is NOT the partition column and the SQL reads the
-- same, but EXPLAIN shows no partition filter: all 3 years of folders are
-- read instead of 31, about 35 times more. Check bytes scanned.
```

## In the wild
<!--meta block=wild-->

- **Apache Spark** — Structured Streaming since 2.0 (2016); one DataFrame job runs in batch over the lake or as a stream over arrivals. {#wild-spark}
- **Apache Kafka** — open source since 2011; the ingest buffer, where retained events can be replayed from an earlier offset with new code. {#wild-kafka}
- **Trino** — renamed from PrestoSQL in 2020; queries lake files in place with SQL and skips the partitions a filter clause rules out. {#wild-trino}
- **Apache Iceberg** — top-level Apache project since 2020; a table format that tracks each table's files, so stream and batch jobs share one table. {#wild-iceberg}
- **Apache Flink** — 2.0 released 2025; a watermark decides when an event-time window closes, so lateness is an explicit policy. {#wild-flink}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Partition granularity** — The column and period the files are laid out by, usually a time period matching the processing schedule. It decides how much a query has to open before it can filter, so it is usually the largest lever on runtime and cost.
- **Target output file size** — How large each written file is. Too small and readers spend their time opening files rather than reading them. Too large, in a format that cannot be split, and one node reads the whole file. Pick the size where opening is a small share of one read.
- **Cluster size against runtime** — More nodes finish sooner, but scaling is rarely linear. Halving the nodes usually less than doubles the runtime and can cut the bill. Measure runtime and cost at two sizes before choosing.
- **Stream window and allowed lateness** — The width of the aggregation window and how long after it closes a late event is still accepted. This decides what the fast answer is permitted to miss. Measure how long events take to arrive. Allow the delay by which most have arrived, and leave the rest to a batch run that recomputes the last few days.
- **Raw-zone retention** — How far back the untransformed data is kept. It bounds what a reprocessing run can rebuild, so it is a correctness setting rather than only a storage bill.

### Signals to watch
<!--meta polarity=signal-->

- **Ingest lag** — The gap between an event happening and it being available to query. It is the number the stream path exists to keep small.
- **Job runtime against its schedule interval** — A job that takes longer than the gap between its runs will eventually overlap itself. Track the ratio, not the raw duration, and alert when your slowest recent run brings it near 1.
- **Bytes scanned per query** — What the engine actually read to answer a question. A query whose scanned bytes barely fall when its date filter narrows is telling you the partitioning is not being used.
- **File count per partition** — Rising file counts at a flat data volume mean the writers are fragmenting output. Read throughput falls long before anyone notices the cause.
- **Late-arrival rate** — The share of events the stream job drops because they arrive after the allowed lateness. It estimates how far the fast view under-counts.

### Failure modes under load
<!--meta polarity=failure-->

- **Small-file explosion** — A frequently-running writer leaves thousands of tiny files per partition, and readers spend more time listing and opening them than processing. Throughput collapses with no error.
- **Skewed partition** — One key holds most of the rows, so a single node does the work while the rest of the cluster idles. Compare the slowest task to the median; a large gap means skew.
- **Batch run overrunning its window** — A job that no longer fits between its runs starts while the previous one is still going. The two contend for the same resources and sometimes the same output partition.
- **Backlog older than retention** — An outage lasts longer than the ingest buffer keeps messages, so the unread data is deleted rather than delayed. Check that retention exceeds the longest outage you must survive plus the time to catch up.
- **Schema drift** — A source adds, renames or retypes a field, and ingestion accepts it because nothing validates on write. Readers that apply a schema then return nulls or fail casts.

### Readiness checklist
<!--meta polarity=check-->

- Files land in a splittable format, partitioned on the column the queries actually filter by
- Reruns are idempotent per partition — a job overwrites only its partition. In Spark set `spark.sql.sources.partitionOverwriteMode` to `dynamic`, or a plain overwrite can delete the others
- Sensitive fields are scrubbed or tokenised before the data lands, not after
- Raw-zone retention is long enough to rebuild every downstream view from scratch
- Each workload has its own compute, so an ad-hoc query cannot starve a scheduled pipeline
- A compaction step on a table format keeps file counts per partition bounded
- The stream view and the recomputed view are compared on a schedule, and a divergence raises an alert

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Architecture Styles](../../themes/architecture-styles.md) — Partition the dataset, process in batch and in stream {#fluency-architecture-styles}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [MapReduce](../distributed/coordination/mapreduce.md) — The batch path's execution model: partition, process each partition locally, then combine.
- [Change Data Capture](../distributed/coordination/change-data-capture.md) — Reads an operational database's log to feed the pipeline without asking the source system to change.
- [Materialized View](../distributed/coordination/materialized-view.md) — The serving layer is a precomputed view: queries hit a shaped result, not the lake.
- [Pipe-and-Filter](./pipe-filter.md) — Each processing stage takes a partition, transforms it, and passes it on, which is what makes stages independently scalable.
- [Workflow Orchestration](../distributed/coordination/workflow-orchestration.md) — Give the recurring movement one owner, so you can say what landed and when
- [Idempotency](../messaging/idempotency.md) — Overwrite per partition makes a retried job safe
- [Streaming](../../themes/streaming.md) — Its speed layer is processed as a stream

**Often confused with**

- [Big Compute](./big-compute.md) — Both fan work across many machines, but this one splits a stored dataset and gives each machine its own part to read.

**Prevents**

- [Busy Database](../../hazards/busy-database.md) — Moves analytical reads to a separate store, so an analyst's query stops competing with checkout.

**Implemented by**

- [Data & Analytics](../../capabilities/data-analytics.md) — The batch path and the streaming path are both sold here, which is what this architecture needs.

<!-- relationships:end -->
