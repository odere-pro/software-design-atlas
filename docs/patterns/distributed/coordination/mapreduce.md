---
title: MapReduce
description: "Split a dataset, map over the pieces in parallel, then reduce the results into an answer"
area: distributed-data
owner: Oleksandr Derechei
tags: [partitioning, throughput, batching]
status: stable
aliases: [map-reduce, map reduce, Hadoop, shuffle and sort]
solves: [counting something across billions of records takes hours on one machine, the dataset is far too big to fit or process on a single node, I need to run the same computation over a huge corpus and merge the answers, aggregating logs from thousands of files one after another never finishes, a batch job that runs for hours dies halfway through and I have to start over]
asks: [How do I count words across terabytes of files using a hundred cheap machines?, "What is the batch approach called where workers process chunks, group results by key, then combine each group?", How can many computers share one giant counting job and then add up their answers?, One reducer is stuck on a skewed key during the shuffle; should I add a combiner or salt the key?]
---

# MapReduce

MapReduce processes data too big for one machine. A map function runs in parallel over input splits, and the shuffle groups the outputs by key. A reduce function then folds each key's values into a result. The framework handles distribution and re-runs failed tasks.

## What it is
<!--meta block=description-->

One machine cannot hold or crunch a dataset of billions of records in reasonable time. MapReduce spreads the work as a parallel map, a group-by-key shuffle and a reduce. You write two functions and the framework reruns tasks whose machine died. It is batch, minutes to hours.

## Explained
<!--meta block=explain-->

MapReduce splits a big dataset across many machines and runs your map function on each piece in parallel. It then groups the results by key and runs your reduce function on each group to produce the answer. You write only the two functions. The framework spreads the data, moves it, and reruns any task whose machine died. Choose it when one machine cannot store the data, or cannot finish one pass over it in the time you have. The answer must also be able to wait for a batch job. The same shape fits summarizing long documents. Generating embeddings needs only the map.

- **Costly shuffle.** Grouping by key moves data over the network and disk. For a sum or count, run a combiner inside each map task first.
- **Skewed keys.** One common key floods one reducer. Salt it, adding a random suffix to spread it, then merge.
- **Repeated passes.** An iterative algorithm reads the whole dataset again on each pass. Use an engine that caches the dataset in memory.

**Example.** You count words in 1 terabyte (TB) of logs. One machine reading 100 megabytes (MB) per second needs 10,000 s, about 2.8 hours. On 100 machines the read takes 100 s. The map tasks send 200 gigabytes (GB) of pairs to 20 reducers, which work at the same speed. An even split gives each reducer 10 GB, or 100 s. If the word the is 40% of the pairs, its reducer receives 80 GB plus 6 GB of other keys and needs 860 s. The job takes 960 s, not 200 s. A combiner sums the counts inside each map task. With one task per machine, that key sends about 100 pairs, and its reducer handles 6 GB at most.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a count over billions of records finish in an hour? Each split is counted in parallel, then the shuffle brings every value for a key to one reducer, which folds it into the answer."
flowchart LR
    IN[("Input dataset")]
    M1["Map task 1"]
    M2["Map task 2"]
    subgraph Bar["Shuffle barrier — every value for a key arrives before its reducer runs"]
        SH{{"Group by key"}}
    end
    R1["Reduce task A"]
    R2["Reduce task B"]
    OUT[("Output")]
    IN -->|"1 hand each split to a map task"| M1
    IN -->|"1 hand each split to a map task"| M2
    M1 -->|"2 emit key/value pairs"| SH
    M2 -->|"2 emit key/value pairs"| SH
    SH -->|"3 route each key to one reducer"| R1
    SH -->|"3 route each key to one reducer"| R2
    R1 -->|"4 fold the key's values, write"| OUT
    R2 -->|"4 fold the key's values, write"| OUT
```

## Variations
<!--meta block=variations-->

- **Classic batch versus in-memory graph** — The classic model is Google's 2004 MapReduce and its open-source copy, Hadoop. It writes each job's output to replicated storage, and the next job reads it back. Engines built on a directed acyclic graph (DAG), such as Spark, run many stages as one job and skip that write. Spark still writes shuffle files to local disk, so leave room for them. It keeps a dataset in memory between passes when you cache it. That speeds up iterative work while the dataset fits in RAM.
- **Combiner** — A map-side pre-aggregation run on each map task's output before the shuffle. The reduce must be associative and commutative, because the framework may run the combiner zero, one or many times. A sum or count works. An average needs (sum, count) pairs. A hot key then sends about one pair per map task instead of millions.
- **Map-only jobs** — Embarrassingly-parallel transforms — filtering, format conversion, enrichment — that need no grouping. Drop the reduce stage entirely and each map task writes its output directly.
- **Multi-stage pipelines** — Real work rarely fits one pass. Chain several jobs, or express the whole computation as a DAG, so the output of one stage feeds the next without a manual hand-off.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Scales horizontally to enormous datasets** — add machines and the work spreads onto them, as long as no single key dominates.
- **Fault tolerance is automatic** — a task that fails is re-run on another machine, provided tasks are idempotent. Parallelism needs no code from you.
- **A simple mental model** — write two functions and let the framework handle the hard parts.
- **Moving computation to the data** — most reads stay local where storage and compute share machines, as on the Hadoop Distributed File System (HDFS). On an object store such as S3, every read crosses the network.

### Cons
<!--meta polarity=con-->

- **High latency** — it is a batch model, not interactive; jobs run in minutes to hours.
- **The shuffle is expensive** — it is the usual bottleneck, so watch shuffle bytes.
- **Awkward for iterative algorithms** — each pass re-reads and re-writes the whole dataset.
- **Skewed keys overload one reducer** — a hot key sends most values to a single reducer, and the whole job runs at its pace.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **One machine cannot keep up** — it cannot store the data or finish one pass in the time you have. The data must split into independent pieces.
- **You need aggregations**, counts, or joins at a scale one machine cannot handle.
- **The work is a one-** or few-pass transform where end-to-end latency does not matter.

### Avoid when
<!--meta polarity=avoid-->

- **You need low-latency or interactive** query response.
- **The algorithm is heavily iterative** — instead, use a DAG engine that caches the dataset in memory.
- **One machine is enough** — it stores the data and finishes the pass in the time you have, so the overhead is not worth it.
- **You need strong per-record transactions**, not one pass over all the data.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Count words over terabytes of logs with a combiner** — Sum each word inside every map task before the shuffle. Across 100 map tasks, a hot key like the sends its reducer about 100 pairs, not 80 GB.

  ```typescript
  const map = (line: string) =>
    line.split(/\s+/).filter(Boolean).map((w) => [w, 1] as const);

  // combiner and reducer share one fold: sum is safe to run 0..n times
  const sum = (word: string, counts: number[]) =>
    [word, counts.reduce((a, b) => a + b, 0)] as const;
  ```

- **Drop the reduce for a format conversion** — Filtering, format conversion and enrichment need no grouping by key. Run a map-only job and let each map task write its output directly. You skip the shuffle.

- **Recompute exact totals from the full event log** — Take an [ad click aggregator](../../../designs/ad-click-aggregator.md). A batch job over the whole click log recomputes exact totals as the source of truth. A task whose machine dies reruns elsewhere, and the job still finishes with the right totals.

- **Summarize a document longer than the context window** — Split the document into chunks and summarize each chunk in parallel as the map. Combine those summaries as the reduce, in several rounds when they do not fit in one call. No single model call has to hold the whole text, and a failed chunk reruns alone.

### Bad
<!--meta polarity=bad-->

- **Backing an interactive dashboard with a batch job** — A user clicks a filter and waits for a job that runs in minutes to hours. The page times out long before the reducers finish. Serve interactive queries from a store built for low-latency reads, and keep the batch job behind it.
- **Running an iterative algorithm as chained jobs** — Each pass re-reads and re-writes the whole dataset to disk. Use a DAG engine and cache the dataset, so later passes read it from memory while it fits in RAM.
- **Averaging inside the combiner** — The framework may run the combiner zero, one or many times. An average of averages is wrong when tasks hold different numbers of values, or when the combiner runs on only some outputs. Emit (sum, count) pairs from the combiner and divide once in the reducer.
- **Writing side effects from a task that is not idempotent** — The framework reruns a failed task on another machine. A task that sends an email or increments an external counter does that work twice. Make each task's output a pure function of its input.

## Use cases
<!--meta block=usecases-->

- **Building a search index over a web crawl** — Map each page to its terms. Reduce each term to the list of pages that hold it. The crawl is far too big for one machine, and you rebuild the index in batch.
- **Nightly counts and aggregations over sharded logs** — Run one map task per shard. Where storage and compute share machines, as on the Hadoop Distributed File System (HDFS), each task runs beside its shard and most reads stay local. Reduce by key to get the daily totals by morning.
- **Joining two datasets too big for one machine** — Map both sides to the join key. The shuffle brings matching records to the same reducer. Check the key distribution first, because one hot join key overloads a single reducer.
- **Counting distinct users across billions of events** — Map each event to its user id. The shuffle groups equal ids, so each reducer counts the different ids it receives. Add those counts in a last step. No machine holds every id. If an approximate count will do, merge a [HyperLogLog](hyperloglog.md) sketch per map task instead.
- **Generating embeddings for a large corpus** — Map each document chunk to its embedding in parallel across many machines. Run it as a map-only job, because nothing groups by key, so you skip the shuffle.
- **Rebuilding a computed table after a logic fix** — A bug in last month's aggregation rule means every stored total is wrong. Rerun the job over the full history so the output replaces them, as the batch half of a [big data platform](../../architecture/big-data.md).

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — single-process word count, showing the shape"
type Pair<K, V> = [K, V];

// MAP: turn each input into zero or more key/value pairs.
const map = (doc: string): Pair<string, number>[] =>
  (doc.toLowerCase().match(/[a-z]+/g) ?? []).map((w) => [w, 1]);

// REDUCE: fold all values for one key into a single result.
const reduce = (word: string, counts: number[]): Pair<string, number> =>
  [word, counts.reduce((a, b) => a + b, 0)];

function mapReduce(docs: string[]): Map<string, number> {
  // map over every input (a real system runs this in parallel across nodes)
  const mapped = docs.flatMap(map);

  // shuffle: group every value by its key
  const grouped = new Map<string, number[]>();
  for (const [word, count] of mapped) {
    (grouped.get(word) ?? grouped.set(word, []).get(word)!).push(count);
  }

  // reduce each group
  const out = new Map<string, number>();
  for (const [word, counts] of grouped) {
    const [k, v] = reduce(word, counts);
    out.set(k, v);
  }
  return out;
}

mapReduce(["the cat sat", "the dog sat"]); // { the: 2, sat: 2, cat: 1, dog: 1 }
```

## In the wild
<!--meta block=wild-->

- **Google Cloud Dataflow** — Google's managed successor to MapReduce, announced 2014; Apache Beam's `GroupByKey` and `Combine` shuffle by key in the service backend. {#wild-dataflow}
- **Apache Hadoop MapReduce** — Legacy, still ships in Hadoop 3.x; reruns failed map and reduce tasks over HDFS, largely displaced by Spark. {#wild-hadoop}
- **Apache Spark** — 4.x since 2025; DAG engine that keeps the map, shuffle and reduce model; caching data in memory speeds up iterative jobs. {#wild-spark}
- **LangGraph map-reduce** — Replaces MapReduceDocumentsChain, deprecated in LangChain 0.3.1; `Send` summarizes each chunk in parallel, then one node combines the summaries. {#wild-langgraph-mapreduce}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **number of partitions / splits** — start at one split per storage block, often 128 MB. Make splits larger when most map tasks finish in under a minute, because task startup then costs too much
- **number of reducers** — in Hadoop, start at 0.95 times the reduce containers the cluster can run at once. Spark SQL starts at 200 shuffle partitions and merges small ones at run time. Raise the number when all reducers run out of memory or spill heavily. It does not split one hot key
- **combiner** — turn it on for sums and counts. Turn it off when it emits almost as many records as it reads, because it then costs CPU and cuts no shuffle bytes

### Signals to watch
<!--meta polarity=signal-->

- **task skew** — slowest reducer against the median, in time and in input bytes. More input points to a hot key; equal input points to a slow machine
- **shuffle bytes** — data moved between map and reduce; the usual bottleneck
- **failed / retried task count** — how much work is being re-run
- **job wall-clock** — end-to-end time, set by the slowest task of each stage

### Failure modes under load
<!--meta polarity=failure-->

- **data skew** — one hot key overloads a single reducer
- **shuffle saturation** — the all-to-all data movement overwhelms network or disk
- **stragglers** — a few slow tasks hold up the whole job
- **out-of-memory on a hot key** — a reduce function that holds all values for one key in memory fails, and so does its retry

### Readiness checklist
<!--meta polarity=check-->

- partition to balance keys and avoid skew
- use a combiner to shrink the shuffle where the reduce is associative and commutative
- start the reducer count from the cluster's reduce containers, then raise it when the shuffle bytes per reducer cause heavy spills or out-of-memory failures
- keep tasks idempotent — the framework re-runs them
- Split a hot key with salting when a combiner cannot shrink it. Find the key from the task-skew signal and add a random suffix, so its values spread over several reducers. Merge the partial results in a second pass. In a join, copy the other side's rows to every suffix instead.
- Re-run stragglers speculatively: start a duplicate of a slow task and keep whichever copy finishes first. This is safe only because tasks are idempotent.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Gen AI at Scale](../../../themes/genai-scale.md) — Process a corpus no machine can hold {#fluency-genai-scale}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Sharding](../routing/sharding.md) — Map runs where the data lives — one task per shard
- [Fan-In](../../messaging/fan-in.md) — The reduce stage is a keyed fan-in: many map outputs converge per key
- [HyperLogLog](./hyperloglog.md) — Reduce can merge sketches instead of exact sets, in kilobytes
- [Big Data](../../architecture/big-data.md) — Map-reduce is the engine the batch half of a big data architecture usually runs on.
- [Barrier](../../concurrency/barrier.md) — The shuffle between the map and reduce phases is a barrier across the cluster
- [Fork-Join](../../concurrency/fork-join.md) — Applies the same split-and-merge idea across the machines of a cluster
- [Hedged Request](../resilience/hedged-request.md) — Speculative re-runs of stragglers are the same hedge at task level

**Often confused with**

- [Scatter-Gather](../../messaging/scatter-gather.md) — Both split then combine, but map-reduce is data-parallel batch, not request/reply
- [Big Compute](../../architecture/big-compute.md) — Both split work across many machines; this one splits a dataset and moves work to the data, big compute splits one computation over cores.

**Exposed to**

- [Hot Partition](../../../hazards/hot-partition.md) — Falls into it when one hot key sends most values to a single reducer.

**Implemented by**

- [Data & Analytics](../../../capabilities/data-analytics.md) — Available as a managed service rather than a cluster you run.

<!-- relationships:end -->
