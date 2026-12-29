---
title: Fan-In
description: Many parallel sources converge into one stream or one result
area: messaging
owner: Oleksandr Derechei
tags: [messaging, asynchrony]
status: stable
aliases: [fanin, fan in, gather, join results, await all]
solves: [ten services each emit events and I need them merged into one ordered stream, I fired off a dozen parallel calls and have to wait for all of them to come back, results from many workers need to be collected into a single response, logs from hundreds of instances have to funnel into one pipeline, one of my parallel calls never returns and the code waiting on all of them hangs forever]
asks: [How do I combine the outputs of many concurrent workers into one channel without a slow worker blocking everything?, What is it called when lots of separate producers all feed into one place that merges what they send?, How do I bring the answers from many helpers back together in one place when some are late?, "When aggregating shard responses, should we wait for all, a quorum of k, or return partial results at a deadline?"]
---

# Fan-In

Fan-in is the inverse of fan-out: multiple producers, branches, or parallel tasks feed a single consumer, channel, or aggregation point. That point either merges the streams or waits for the results and combines them.

## What it is
<!--meta block=description-->

**Fan-in** routes many parallel outputs into one convergence point: several producers, the branches of a split job, or a pool of workers. That point either merges them into one stream, as log records from many hosts join one pipeline, or waits for them and combines them. It is the gather half of [scatter-gather](./scatter-gather.md) without the scatter.

## Explained
<!--meta block=explain-->

Fan-in is the point where many parallel outputs converge into one. The outputs can be results from the shards of a split job, events from many services, or log lines from hundreds of hosts. You get this shape whenever you run work in parallel, so decide what the point does when a source is slow or missing. Choose waiting for k of n results (a quorum) over waiting for all when a late source costs you more than a missing one.

- **Slowest source.** Waiting for all lets the slowest set the delay, so set a deadline and decide what a missing answer means.
- **Bottleneck.** All traffic crosses the point, so keep its work light or split it by key.
- **Unbounded buffer.** Fast sources grow the buffer, so bound it and slow senders (backpressure) or drop the excess on purpose.

**Example.** A search query goes to 10 shards. Each answers in 40 ms, except that 1 call in 100 takes 2 s. The chance that at least one of 10 is slow is 1 - 0.99^10, about 9.6%. If you wait for all, roughly 1 query in 10 takes 2 s. With a 100 ms deadline and the answers collected so far, every query finishes within 100 ms. Most of the roughly 10% that lose a shard return results from 9 of 10 shards, marked partial. The cost is that those results can miss a matching document.

## How it works
<!--meta block=structure-->

```mermaid caption="Who decides the parallel work is finished? In a join, only the policy at step 2. A merge has no such test: each record flows from the buffer straight downstream. Worker 3 may never send anything, so an await-all policy with no deadline loops at 3a forever, holding n-1 results. The deadline frees it; the buffer bound guards a different failure, fast producers in a merge."
flowchart LR
    S1["Shard worker 1"]:::ext
    S2["Shard worker 2"]:::ext
    S3["Shard worker 3"]:::ext
    subgraph Conv["The convergence point: bounded buffer, one waiting policy"]
        Buf[("Bounded buffer")]
        Pol{"All in, quorum, or deadline?"}
    end
    Sink["Join: combine the results"]
    Down["Downstream"]:::ext
    S1 -->|"1 partial result"| Buf
    S2 -->|"1 partial result"| Buf
    S3 -->|"1 may never arrive"| Buf
    Buf -->|"2 test the policy"| Pol
    Pol -->|"3a not yet, keep buffering"| Buf
    Pol -->|"3b release"| Sink
    Sink -->|"4 one answer"| Down
    Buf -->|"merge: each record as it arrives"| Down
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Merge versus join** — A **merge** interleaves the sources into one unordered stream that flows on as records arrive and never says "done". A **join** waits for every source and releases one combined value. Streaming pipelines merge; a parallel-then-collect computation joins.
- **Await-all, first-wins and quorum** — **Await-all** blocks until every source returns, so the slowest sets the pace. **First-wins** races them and takes the earliest reply, discarding the rest. It sends the same call to several sources, so it shares the collector but not the join. **Quorum** settles for the first k of n and treats the stragglers as absent. It trades completeness for a shorter tail, but only while k sources answer. Without a deadline a quorum can hang like await-all.
- **Static and dynamic sources** — The set of sources can be fixed, such as a partitioned job whose shard count you chose. It can also be **dynamic**: producers join and leave at runtime as instances scale in and out behind a log pipeline. Dynamic fan-in cannot count on a known total, so "wait for all" stops being well defined.
- **Buffered fan-in** — The collector puts a queue in front of itself to absorb uneven producer rates. A burst from one fast source then does not overrun the sink, and a lull elsewhere does not starve it. The buffer costs memory and some latency, and you must bound it.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Gives parallel work one place to collect** or merge, instead of every downstream reinventing the collection.
- **Enables the parallel-then-join shape**: fan work out, run it concurrently, converge on the results.
- **A natural home for aggregation, deduplication, and ordering** — the reconciliation lives in one component. A merge of independent sources arrives unordered, so ordering is added deliberately, and deduplication needs a stable id from each source.

### Cons
<!--meta polarity=con-->

- **The collector is a bottleneck** — all the parallel output passes through one point, so its speed caps the whole convergence.
- **Slowest source sets latency** — when the collector waits for all, the slowest single source sets the latency of the whole convergence.
- **Producers that outrun the sink** need [backpressure](../concurrency/backpressure.md), or the collector's buffer grows without bound.
- **Partial failure must be handled explicitly** — a source that never returns hangs an await-all forever.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You fanned work out across shards** or workers and now must collect the results back into one place.
- **Many services or instances each emit output** that has to funnel into one pipeline or stream.
- **You must wait for, or merge, the outputs** of N parallel operations before proceeding.

### Avoid when
<!--meta polarity=avoid-->

- **A single producer already suffices** — there is nothing parallel to converge.
- **The sources are genuinely independent** and never need merging or a joint result.
- **One collector would be an unacceptable point** of contention — partition the convergence instead.
- **Messages of many groups interleave** on one channel and need a correlation id — use an [aggregator](./aggregator.md).
- **You need a keyed reduce** over a whole dataset — use [MapReduce](../distributed/coordination/mapreduce.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Gather shard answers under a deadline** — You send a search query to 10 shards. Waiting for all of them, about 1 query in 10 waits 2 s on one slow shard. With a 100 ms deadline you return what has arrived, marked partial. Every query finishes in 100 ms, and about 1 in 10 can miss a document.
- **Merge host logs into one bounded pipeline** — Log agents on many hosts forward records to one aggregator. You merge as records arrive instead of waiting for all, since hosts come and go at runtime. The buffer is bounded, so a burst slows senders (backpressure) instead of exhausting memory.

### Bad
<!--meta polarity=bad-->

- **Await every source with no deadline** — You gather N parallel calls with await-all and set no timeout. One source never returns, so the join hangs forever and the caller hangs with it. Even when all answer, the slowest one sets the latency. Set a deadline and decide what a missing answer means.
- **Put an unbounded queue in front of the collector** — Producers outrun the sink. You absorb the burst with a buffer that has no cap. The buffer grows until memory runs out, and every record waits behind it. Bound the queue, then slow the senders (backpressure) or drop the excess on purpose.

## Use cases
<!--meta block=usecases-->

- **Collecting a split job's results** — You split work across a fixed set of shards or workers and need their results in one place. With a known N you can tell when all are in, and a deadline stops one missing shard from hanging the job.
- **Many services feeding one pipeline** — Instances across your fleet emit logs or events that must reach one stream. Merge them as they arrive so downstream reads from one place. Bound the collector's buffer, because a burst from fast producers otherwise grows it without limit.
- **Parallel calls you must wait on before the next step** — Your code fires N parallel calls and needs their answers before it goes on. Wait for k of n when a late answer costs you more than a missing one. Put a deadline on the wait too, because a quorum with no deadline can hang like await-all.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — join N parallel tasks at one convergence point"
type Task<T> = () => Promise<T>;

// Join flavour: fan work out, then converge on all of it.
// Promise.all IS the fan-in — N parallel tasks, one collected result.
async function fanInJoin<T>(tasks: Task<T>[]): Promise<T[]> {
  // dispatch every source in parallel...
  const running = tasks.map((run) => run());
  // ...then wait for all of them at the single convergence point.
  // Fail-fast: the first rejection rejects the join while the rest keep running;
  // Promise.allSettled would wait for every source instead.
  // The slowest task sets the latency; one that never resolves hangs the join.
  return Promise.all(running);
}

// Quorum flavour: settle for the first k of n, treating stragglers as absent.
// The deadline and the failure count stop a missing source from hanging it.
// quorumMet is false when failures, the deadline or a k above n ended the wait before k results.
// partial only says that fewer than all n sources are in the result.
async function fanInQuorum<T>(
  tasks: Task<T>[], k: number, deadlineMs: number,
): Promise<{ values: T[]; quorumMet: boolean; partial: boolean }> {
  const collected: T[] = [];
  let failed = 0;
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return; // a late result is ignored
      settled = true;
      clearTimeout(timer);
      resolve({
        values: collected,
        quorumMet: collected.length >= k,
        partial: collected.length < tasks.length,
      });
    };
    const timer = setTimeout(finish, deadlineMs); // give up on the stragglers
    if (k > tasks.length) return finish(); // k can never be reached
    for (const run of tasks) {
      run().then((value) => {
        if (settled) return;
        collected.push(value);
        if (collected.length >= k) finish(); // enough have converged
      }).catch(() => {
        if (++failed > tasks.length - k) finish(); // k can no longer be reached
      });
    }
  });
}

// The other flavour is a streaming *merge*: rather than await a set,
// interleave many async iterables into one continuous output stream —
// no "done", just an unordered union that flows on as records arrive.
```

## In the wild
<!--meta block=wild-->

- **Go channels** — a `merge` function, from the Go blog's 2014 pipelines article, reads many channels into one; the canonical streaming fan-in. {#wild-go-merge}
- **JavaScript Promise.all** — ES2015; resolves once every input promise fulfils, with results in input order: the join inside one process. {#wild-promise-all}
- **Fluent Bit** — forward input, the protocol Fluentd also speaks; one aggregator receives records from agents on many hosts into one pipeline. {#wild-fluentbit}
- **Azure Durable Functions** — documented fan-out/fan-in pattern; the orchestrator awaits `Task.WhenAll` on parallel activities, checkpointed so a restart skips finished ones. {#wild-durable-functions}
- **LangGraph** — parallel branches or `Send` calls fan out to agent nodes; a state reducer merges their outputs into one shared state. {#wild-langgraph}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **wait strategy** — wait for all, a quorum of k-of-n, or first-wins
- **deadline** — one overall deadline on the wait, or a timeout per source. Start above the usual source latency and below the slow tail, within what the caller can wait. Raise it if too many results are partial
- **collector buffer size** — how much the convergence point queues when producers outrun it. Size it as the producer surplus rate times the longest burst you must absorb

### Signals to watch
<!--meta polarity=signal-->

- **slowest-source latency** — the tail that dictates await-all completion time
- **collector queue depth** — backlog building at the convergence point. Alert when it stays above a set share of the buffer cap, chosen so backpressure can still act
- **timed-out / dropped source count** — sources that did not return before the deadline. Alert on the share of requests in which more than n-k sources failed or timed out, because those miss the quorum

### Failure modes under load
<!--meta polarity=failure-->

- **a stuck source blocks await-all** — an overall deadline or a per-source timeout frees it. Drop results that arrive later, matched by request id, and tell the caller that the result is partial
- **collector saturation** — many fast producers overwhelm the single sink without backpressure

### Readiness checklist
<!--meta polarity=check-->

- bound the collector buffer
- set a deadline, overall or per source, and a quorum or partial-result policy
- apply backpressure to producers
- make the merge order-independent, or order it explicitly

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Gen AI at Scale](../../themes/genai-scale.md) — Gather the parallel results {#fluency-genai-scale}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [MapReduce](../distributed/coordination/mapreduce.md) — Reduce is a fan-in that gathers the map outputs by key
- [Fan-Out](./fan-out.md) — Fan-out splits one into many; fan-in converges many back into one
- [Future / Promise](../concurrency/future-promise.md) — Awaiting several futures together is fan-in inside one process
- [Big Compute](../architecture/big-compute.md) — A big compute run ends in a fan-in that gathers the results of its tasks.
- [Scatter-Gather](./scatter-gather.md) — Scatter-gather is fan-out plus fan-in, with a deadline and a correlation id added.
- [Backpressure](../concurrency/backpressure.md) — Backpressure keeps the collector's buffer bounded when producers outrun the sink
- [Fork-Join](../concurrency/fork-join.md) — Fork-join's join step is a fan-in, repeated at every level of the split

**Often confused with**

- [Aggregator](./aggregator.md) — Fan-in is the convergence topology; an aggregator is the mechanism that combines at it

**Exposed to**

- [Unbounded Queue](../../hazards/unbounded-queue.md) — Fast sources outrun the collector, so its buffer grows without a cap.

**Demonstrated by**

- [YouTube](../../designs/youtube.md) — The orchestrator waits until every expected video segment exists in storage, so it needs no completion counter

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — Step Functions and Durable Functions ship the parallel-then-join as a workflow step

<!-- relationships:end -->
