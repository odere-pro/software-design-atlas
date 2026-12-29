---
title: Pipe-and-Filter
description: Data flows through independent processing stages
area: architecture
owner: Oleksandr Derechei
tags: [modularity, composition, decoupling, transformation]
status: stable
aliases: [pipes-and-filters, pipeline, pipe and filter, filter chain, unix pipes]
solves: ["one function parses, validates, transforms and formats and it is nine hundred lines", I need the same cleanup step in three different jobs and it is copy-pasted, adding a new processing step means rewriting the whole transformation, I load the entire file into memory before I can process any of it, reordering two steps in this job requires untangling them from each other first]
asks: [How do I split a log-processing job into separate stages that can each run on their own machine?, "Which architecture style chains small single-purpose programs, each reading a stream and writing a stream for the next?", "How can I break one big data job into small steps in a row, like a factory line?", Our masking stage is slower than parsing; how do we buffer records and scale only that stage of the stream?]
---

# Pipe-and-Filter

Data streams through a chain of independent filters. Each one reads records, transforms or drops them, and passes the result down the pipe to the next stage.

## What it is
<!--meta block=description-->

One function that parses, validates, transforms and formats cannot be changed without re-reading and re-testing all of it, and its cleanup step cannot be reused. Pipe and filter splits the job into small filters, each doing one transformation. Pipes carry each filter's output into the next one's input, and a filter knows only the shape of the data it reads and writes.

## Explained
<!--meta block=explain-->

Pipe and filter splits a job into a line of small steps, called filters. The pipe is the only channel between steps, so you can replace or reuse them. You can reorder them only where each step still gets the data it needs. You can also run them in one process, in separate threads or on separate machines without changing the filter logic. Across machines, records must be serializable between stages. The Unix shell and stream engines such as Apache Flink are built this way. Choose it over one long function when steps change independently or other jobs need the same cleanup step. For a small fixed job that must succeed or fail as one unit, a single function is clearer.

- **The slowest filter caps the line.** Buffer before it and run [competing consumers](../messaging/competing-consumers.md); they finish out of order, so number records to keep order.
- **Restarts repeat records.** Make filters safe to repeat and have the pipe drop repeats by record ID. An outside effect needs its own idempotency key.
- **Hand-offs add delay.** Keep tiny steps together in one stage.

**Example.** A log line passes through four filters. Parse takes 1 ms a record. The second filter drops health checks. Masking emails takes 4 ms, and format comes last. 900 lines a second arrive; one parse copy keeps up at 1,000. Dropping 100 health checks leaves 800 a second for masking. One masking copy handles 250 a second, as 1,000 ms divided by 4 ms, so its buffer grows without end. Four copies share the buffer and handle 1,000 a second, 80% busy, so a burst drains. A crashed copy restarts and replays 500 records, so the pipe drops any record ID already seen. The cost is the buffer, the 4 copies, and an ID store that must expire old IDs.

## How it works
<!--meta block=structure-->

```mermaid caption="What lets you add or replace a stage without editing its neighbours? No filter in the box names another one. Each is written against the record it receives and the record it emits. So you can insert a new filter at any numbered arrow if it keeps that record's shape."
flowchart LR
    Src[("Log file")]
    subgraph Pipe["Each filter knows only the shape it takes in and the shape it emits"]
        Parse["Parse"]
        Drop["Drop bad lines"]
        Enrich["Look up customer"]
        Format["Format row"]
    end
    Sink[("Report store")]
    Src -->|"1 raw line"| Parse
    Parse -->|"2 record"| Drop
    Drop -->|"3 valid record"| Enrich
    Enrich -->|"4 named record"| Format
    Format -->|"5 report row"| Sink
```

```mermaid caption="What stops a fast stage from filling memory ahead of a slow one? A bounded queue between the two, when each stage has its own thread. Once Q1 is full, Parse blocks on the hand-off, and the pipeline settles at the speed of the lookup."
flowchart LR
    Parse["Parse — fast"]
    Q1[("bounded queue")]
    Enrich["Look up customer — slow"]
    Q2[("bounded queue")]
    Format["Format row"]
    Parse -->|"1 emit"| Q1
    Q1 -->|"2 take"| Enrich
    Enrich -->|"3 emit"| Q2
    Q2 -->|"4 take"| Format
    Q1 -.->|"5 full: Parse blocks"| Parse
```

## Variations
<!--meta block=variations-->

- **Pull (lazy) pipelines** — Each filter is an iterator that only computes its next value when downstream asks for one. Memory use stays low, and results start flowing before the whole input is read.
- **Batch pipelines** — Each filter runs to completion over its whole input before handing off the full output. Simpler to reason about, but no result until every stage finishes.
- **[Producer-Consumer staging](../concurrency/producer-consumer.md)** — Adjacent filters run in separate threads or processes, connected by a bounded queue instead of a direct call. Each stage runs at its own pace until the queue is full or empty.
- **[Backpressure-aware filters](../concurrency/backpressure.md)** — A slow filter signals upstream to slow down production instead of letting an [unbounded queue](../../hazards/unbounded-queue.md) build up between stages.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Filters are small**, single-purpose, and independently testable.
- **Pipelines are recomposable** — insert, drop or reorder a stage without rewriting the rest. This holds only while every stage still gets the record shape and data it needs.
- **Independent stages can run concurrently**, on separate threads or machines.
- **New behavior often means adding a filter**, not editing existing ones.

### Cons
<!--meta polarity=con-->

- **Moving data between stages** adds latency and overhead, and across process or machine seams it also costs serialization.
- **An error deep in the pipeline** is harder to trace back to its source stage.
- **State that spans the whole** request does not fit a model of stateless, local filters.
- **Overall throughput is capped** by the slowest filter until you run copies of it. A buffer only absorbs a burst.
- **A stage that dies** usually takes the whole run with it. A record that always fails needs a [dead-letter channel](../messaging/dead-letter-channel.md) on the side, or the restart loop replays it forever.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Processing naturally decomposes** into a sequence of independent transformations.
- **You want stages that can be replaced**, reused, or, where their data allows it, reordered without touching the others.
- **Stages can usefully run concurrently**, or scale independently under load.

### Avoid when
<!--meta polarity=avoid-->

- **The steps share complex state** or must run as one atomic unit.
- **A single straightforward function** is clearer than a pipeline of tiny stages.
- **The overhead of pipes** and buffering outweighs the benefit for a small, fixed job.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Scale the slowest filter, not the whole line** — A log line passes parse, drop health checks, mask emails and format. Masking takes 4 ms a record, so one copy handles 250 a second while 800 arrive. Buffer before masking and run four copies: 1,000 a second, 80% busy, so a burst drains. At 100% busy it never would. Number each record after the drop step. Copies finish out of order, so the format step must restore the order.

- **Add a step as a new filter** — A new rule says phone numbers must be masked too. You insert one filter after the email mask and leave parse, drop and format untouched. You test the new filter alone, because it only knows the record shape it reads and writes. While it writes the same shape it reads, the rest of the line needs no retest.

- **Pull records lazily through generators** — Each filter is an iterator that computes its next record only when the next filter asks. When readLines also yields one line at a time, the first masked line prints before the whole file is read. Memory holds one record per stage.

  ```typescript
  function* parse(lines: Iterable<string>) {
    for (const l of lines) yield JSON.parse(l); // a bad line throws and ends the run
  }
  function* dropHealth(recs: Iterable<any>) {
    for (const r of recs) if (r.path !== "/health") yield r;
  }
  function* maskEmail(recs: Iterable<any>) {
    for (const r of recs)
      yield { ...r, user: r.user?.replace(/.+@.+/, "[email]") };
  }
  for (const r of maskEmail(dropHealth(parse(readLines()))))
    console.log(r);
  ```

- **Let a full pipe slow the writer** — A Unix shell pipe joins two programs through a kernel buffer, 64 KB by default on Linux. When the reader falls behind, the buffer fills and the writer blocks. The slow stage sets the pace, so memory stays flat instead of growing.

### Bad
<!--meta polarity=bad-->

- **Split one atomic job into filters** — A checkout reserves stock, charges the card and writes the order as three filters. The charge stage fails after stock is reserved, and no filter owns the whole request to undo it. The steps share state and must succeed or fail as one unit. One function that owns the request and releases the stock on failure fits them better.
- **Put every tiny step in its own process** — A small fixed job trims, lowercases and splits a string, each step in a separate process. Every hand-off serializes the record and adds delay, so the pipes cost more than the work they carry. Keep tiny steps together in one stage, and split only where a step changes or scales on its own.
- **Leave the queue between filters unbounded** — A fast parse feeds a slow mask step through a queue with no limit. Under a burst the queue grows until the process runs out of memory, and every buffered record is lost. Bound the queue so the slow filter pushes back on the fast one.
- **Restart a stage with no repeat guard** — A crashed copy restarts and replays 500 sent records, so the next stage writes them twice. A record that always fails crashes the copy again, and the restart loop replays it forever. Make filters safe to repeat, drop repeats by record ID, and give the write its own idempotency key. Send a record that always fails to a dead-letter channel.

## Use cases
<!--meta block=usecases-->

- **Log and event cleanup** — You parse, drop noise, mask personal data and format each line. Each step is a filter you can test alone, replace or reuse in another job.
- **Media transcoding chains** — A video upload passes through a fixed series of conversion steps, each handing its output file to the next. Each step scales on its own, so the slowest one gets more copies.
- **Web crawling stages** — Fetch, parse and extract links run as stages joined by queues. A stage that sends a failing page to a dead-letter channel keeps one bad URL from stopping the run. Each stage scales apart from the others.
- **Batch data loads** — A nightly job extracts, transforms and loads records, one stage per transformation. A new business rule replaces one transform without touching extract or load, and the slowest stage gets more copies.
- **Shell text processing** — You chain small programs that each read text and write text. A new question needs a new chain of existing tools, not a new program.
- **Messages that need different steps** — Most messages take the same stages, but some need an extra one. Attach a routing slip to each message, so its own list of filters decides its path.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a pipeline of async generator filters"
type Filter<In, Out> = (input: AsyncIterable<In>) => AsyncIterable<Out>;

async function* source(): AsyncIterable<number> {
  for (let i = 1; i <= 5; i++) yield i;
}

const double: Filter<number, number> = async function* (input) {
  for await (const n of input) yield n * 2;
};

const format: Filter<number, string> = async function* (input) {
  for await (const n of input) yield `value=${n}`;
};

// Filters compose: each only knows its own input/output shape.
// Pull-based: a slow consumer delays the next pull, so no unbounded buffer builds.
async function run() {
  const pipeline = format(double(source()));
  for await (const line of pipeline) console.log(line);
}

run();
```

## In the wild
<!--meta block=wild-->

- **Unix shell pipes** — since Version 3 Unix, 1973; all programs in a pipeline run at once, and a full pipe blocks the writer. {#wild-unix-pipes}
- **java.util.stream** — Java 8, 2014; lazy `map` and `filter` stages run only when a terminal operation pulls, and `parallelStream` splits the source across `ForkJoinPool.commonPool`. {#wild-java-streams}
- **GStreamer** — 1.0 since 2012; elements link through typed pads, and a `queue` element gives the downstream segment its own thread. {#wild-gstreamer}
- **Apache Flink** — 2.0 since 2025; chains adjacent operators into one task and slows upstream tasks through credit-based flow control when buffers fill. {#wild-apache-flink}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Inter-stage queue bound** — Capacity of the bounded buffer between adjacent filters. Too small and a fast downstream stage sits idle; too large and it hides backpressure while memory grows. Start at the downstream rate times the delay you will tolerate (Little's law). Raise it if the slowest stage runs out of work between bursts, and lower it if the wait breaks your latency budget. If it stays near full, add copies of the slowest stage, not a larger bound.
- **Batch / chunk size** — How many records a filter reads or emits per hand-off. Larger batches amortize per-item and serialization overhead; smaller batches cut end-to-end latency. Raise it until throughput stops improving, and stop before latency breaks your budget.
- **Per-stage parallelism** — Number of worker threads or instances running one filter, so a slow stage can be scaled independently. Workers needed are about its per-record time times the target records a second, plus headroom. Aim for about 80% busy, because at 100% a burst never drains. Stop when another stage becomes the slowest. Copies can emit out of order, so decide whether to resequence.

### Signals to watch
<!--meta polarity=signal-->

- **Per-stage queue depth** — Fill level of each inter-stage buffer. The bottleneck is the stage just after the last queue that stays near full, because a blocked stage also fills the queues before it. Alert when depth stays above a set fraction of the bound across several sampling intervals, not on one spike.
- **Per-stage throughput** — Records per second each filter completes. The slowest stage sets the ceiling for the whole pipeline.
- **End-to-end latency** — Time for one record to traverse every stage; it rises by the wait in each backed-up queue.

### Failure modes under load
<!--meta polarity=failure-->

- **Slowest stage caps throughput** — The pipeline runs no faster than its slowest filter. Buffers before that filter fill, and earlier stages stall on the hand-off.
- **Unbounded queue exhausts memory** — The buffer between a fast producer and a slower filter grows until the process runs out of memory.
- **Head-of-line blocking** — In an ordered stage, one slow or stuck record blocks every record behind it, including records that could already run. Mitigate with a per-record timeout routing to a dead-letter or skip path, or with unordered workers when order does not matter.

### Readiness checklist
<!--meta polarity=check-->

- Every inter-stage queue is bounded, with a defined full policy: block, drop, or spill to disk.
- The slowest stage is identified and can be parallelized or scaled on its own.
- Backpressure propagates from the slowest consumer back to the source.
- A stage failure has a defined outcome (retry, skip, or halt) and the failing record is traceable to its stage.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Streaming](../../themes/streaming.md) — Compose stages into a processing pipeline {#fluency-streaming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Producer-Consumer](../concurrency/producer-consumer.md) — Stages are producers and consumers in series
- [Backpressure](../concurrency/backpressure.md) — Slow filters must push back upstream
- [Big Data](./big-data.md) — Data pipelines are the pattern at scale, one stage per transformation.
- [Content Enricher](../messaging/content-enricher.md) — Each filter in a pipeline can be an enricher that adds one piece of data
- [Routing Slip](../messaging/routing-slip.md) — A fixed pipeline can be made per-message by attaching a routing slip
- [Dead Letter Channel](../messaging/dead-letter-channel.md) — A record that always fails goes to a dead-letter channel, so a restart loop does not replay it forever
- [Competing Consumers](../messaging/competing-consumers.md) — Copies of the slowest filter pull from one shared input queue
- [Architecture Styles](../../themes/architecture-styles.md) — Runs as a stage style inside a larger architecture
- [Channels](../concurrency/channels.md) — Stages in one process can link through bounded channels

**Often confused with**

- [Pipeline / Composition](../functional/pipeline.md) — Pipe-and-filter stages can run on separate threads or machines; a composition pipeline is only function calls.
- [Chain of Responsibility](../gof/behavioral/chain-of-responsibility.md) — A filter transforms or drops data and never decides who handles it; each handler decides whether to handle a request or pass it on.

**Exposed to**

- [Unbounded Queue](../../hazards/unbounded-queue.md) — A queue between two filters with no bound lets a slow stage grow memory instead of pushing back.

**Demonstrated by**

- [Web Crawler](../../designs/web-crawler.md) — each stage is a filter passing work through queues, so a failure is isolated to one URL and stages scale apart
- [YouTube](../../designs/youtube.md) — the transcoding chain is a textbook sequence of independent filters passing artifacts downstream

**Implemented by**

- [Data & Analytics](../../capabilities/data-analytics.md) — Managed extract, transform, load (ETL) services are this, with the stages configured rather than coded.

<!-- relationships:end -->
