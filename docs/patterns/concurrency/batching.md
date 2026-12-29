---
title: Batching
description: Accumulate many items and process them together to amortize fixed per-item cost
area: concurrency
owner: Oleksandr Derechei
tags: [performance, batching, throughput, latency]
status: stable
aliases: [request batching, micro-batching, group commit, bulk insert, write coalescing]
solves: [every insert opens its own round-trip to the database and the writes crawl, we call the same API a thousand times in a loop and keep getting rate-limited, the GPU sits idle between single requests and inference throughput is terrible, per-message overhead dominates and the system cannot keep up with the incoming rate, committing each record one at a time is hammering the disk with fsyncs]
asks: [How do I save thousands of rows faster by sending them in groups rather than one by one?, What is the technique called where you collect small jobs and send them all in one go?, Is it quicker to send a hundred things together than to send each one alone?, How do I choose a maximum group size and linger time to trade latency for write throughput?]
---

# Batching

Batching collects items and processes them as a group. You pay the fixed cost of an operation once per group, not once per item. Examples are a network round trip, a disk sync or a graphics processing unit (GPU) kernel launch.

## What it is
<!--meta block=description-->

Many operations cost about the same whether they carry one item or a hundred. Examples are a network round trip, a disk flush and an API call. Batching collects items in a buffer and sends them as one group when it holds enough items or enough time has passed. You pay each fixed cost once per group, and each item waits a little longer.

## Explained
<!--meta block=explain-->

Batching holds items in a buffer and ships them as one call. The group goes out when it reaches a size limit or when a short timer, the linger time, runs out, whichever comes first. Choose it over one call per item when the fixed cost of a call is larger than the cost of the data itself. That is usual for database writes, network calls and disk flushes. The gain is capped near the ratio of fixed cost to per-item cost; the example below gives about 29 times. At low traffic the trade flips, because items wait for a group that fills slowly. If your load spans both ranges, flush at once when idle, or shrink the linger time as arrivals slow.

- **Items wait.** Keep the linger time within a delay you can defend; under load the size limit fires first.
- **Buffer memory.** Cap the buffer in bytes and make producers wait when it is full.
- **Half-failed groups.** Record a result per item and make operations safe to repeat, so a retry redoes only the failures.

**Example.** You insert 10,000 rows, and each call costs a 2 ms round trip plus 0.05 ms of work per row. One call per row takes 10,000 x 2.05 ms = 20.5 s. In groups of 100, each call takes 2 + 100 x 0.05 = 7 ms, and 100 calls take 0.7 s, about 29 times faster. With a 10 ms linger time, the first row of each group waits up to 10 ms. At 10 rows a second the timer fires with one row in the group, so you gain nothing and add 10 ms. A failed group means 100 rows to retry, so track results per row.

## How it works
<!--meta block=structure-->

```mermaid caption="Why does one trip beat ten? The flush pays the round-trip, the fsync or the starting of a GPU job once for the whole group, and the linger timer is what stops an item waiting forever for that group to fill."
flowchart LR
    P["Producers"]:::ext
    subgraph Batcher["One flush pays the fixed cost once"]
        B[("Accumulator buffer")]
        T["Trigger: N items or T ms"]
    end
    D["Downstream: database, broker, GPU"]:::ext
    P -->|"1 submit an item"| B
    B -->|"2 hold it, count items, start the timer"| T
    T -->|"3 whichever fires first, flush"| B
    B -->|"4 one call carries the whole group"| D
    D -->|"5 per-item results back to each caller"| P
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Size-triggered or time-triggered (linger)** — Flush when the buffer reaches N items, or after a maximum wait has elapsed — usually whichever comes first. Size alone stalls forever when items trickle in; a linger timer bounds how long any item can wait.
- **Micro-batching** — Form very small groups on a tight timer, so latency stays bounded. A handful of items still shares the fixed cost. It is the middle ground between one-at-a-time and large batches, common in stream processing.
- **Client-side or server-side** — The caller groups its own requests and sends them to a bulk endpoint. Or the server groups incoming requests from many callers before it does the work. Client-side needs no server change; server-side batches across independent clients that cannot cooperate.
- **Dynamic / adaptive batching** — Grow the batch size as load rises and shrink it when the system is idle. You amortize hard under pressure and add no latency when idle.
- **Opportunistic (group commit)** — Send whatever arrived while the previous call was running, with no timer. Batches grow only under load, and an idle system adds no wait.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Higher throughput** — the fixed per-operation cost is amortized across the whole group.
- **Fewer round-trips**, syscalls, and commits for the same amount of work.
- **Uses bulk-efficient resources well** — DB bulk inserts, GPU kernels, vectorized paths.
- **Absorbs bursts** — a spike of items leaves as a few large calls, not one call per item.

### Cons
<!--meta polarity=con-->

- **Added latency**: each item waits up to the linger time. At low arrival rates the timer fires on near-empty groups, so you pay that wait for no throughput gain.
- **Bigger blast radius** — a single failed group can affect many items at once.
- **Costs memory** to hold in-flight items until the flush.
- **Partial-failure handling is harder** — which items in the group succeeded, and which must be retried?
- **Buffered items are lost** if the process dies before the flush; acknowledge callers only after the flush when loss is unacceptable.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The per-item fixed cost dominates** — most of the work is overhead, not payload.
- **Throughput matters more than the latency** of any single item.
- **The downstream is far more efficient in bulk** (bulk insert, GPU, vectorized ops).
- **You are rate-limited by request count** and want fewer, larger requests.

### Avoid when
<!--meta polarity=avoid-->

- **Each item needs an immediate response** on an interactive path.
- **Items are large or memory-bound** and buffering them is costly.
- **Items must stay isolated** — one bad item can fail its whole group. Strict order needs care too: it can break when groups run in parallel or a failed item is retried later.
- **Volume is low** — you add latency for a saving that never materializes.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Bulk inserts in groups of 100** — You load 10,000 rows, and each call costs a 2 ms round trip plus 0.05 ms per row. One call per row takes 20.5 s. Groups of 100 take 0.7 s, about 29 times faster. Record a result per row, so a failed group retries only the rows that failed.

- **Size limit or linger timer, whichever fires first** — Flush when the buffer reaches maxItems or the timer runs out. Under load the size limit fires first; at a trickle the timer caps each wait. In the Go loop below, a closed input channel flushes the remainder and returns.

  ```go
  for {
  	select {
  	case it, ok := <-in:
  		if !ok {
  			flush(buf) // drain the remainder before exit
  			return
  		}
  		buf = append(buf, it)
  		if len(buf) >= maxItems {
  			buf = flush(buf)
  		}
  	case <-tick.C:
  		buf = flush(buf) // sends a non-empty buf, returns buf[:0]
  	}
  }
  ```

- **One keyed query instead of one per row** — A list page fetches each row's owner with its own query. That costs one round trip per row. Gather the keys and fetch them all in one batched, keyed query. The page makes one call instead of N, which removes the [N+1 query](../../hazards/n-plus-1-query.md).

- **Hot counters summed before they reach the store** — A few hot keys take most of the updates. Sum the counts in memory and send one sum per key on a timer. In [Top-K](../../designs/top-k.md), each log reader sums views per video for 5 seconds. A viral video then costs each reader one update per 5 seconds, not one per view. The gain depends on repeated keys, so plan capacity for the case where no key repeats.

### Bad
<!--meta polarity=bad-->

- **A fixed linger time on a quiet path** — You set a 10 ms linger time, and traffic drops to 10 rows a second. The timer fires with one row in the group, so each row waits 10 ms and saves nothing. Flush at once when idle, or shrink the linger time as arrivals slow.
- **Acknowledging before the flush** — The service tells callers an item is saved as soon as it enters the buffer. If the process dies before the flush, every buffered item is lost, and the callers believe it is stored. Acknowledge only after the flush when loss is unacceptable.
- **A buffer with no cap** — Nothing limits the buffer, so it grows with every burst. When the downstream slows, held items pile up until the process runs out of memory. Cap the buffer in bytes and make producers wait when it is full, which is [backpressure](backpressure.md).
- **Batching live location pings** — A ride app holds driver location pings and sends them in groups. Each ping waits in the buffer, so riders see positions stale by up to the linger time. The [Uber case study](../../designs/uber.md) rejects this: send each ping at once when the reader needs the current value.

## Use cases
<!--meta block=usecases-->

- **Metrics ingestion at the edge** — Your collectors accept millions of points a second, and each point carries the same per-request overhead. Group points at the edge before you send them on. In [metrics monitoring](../../designs/metrics-monitoring.md) this makes 5M points a second affordable to accept.
- **A phone syncing recorded points** — A phone records hundreds of points during one activity. Send them in one bulk sync instead of one write per point. The [Strava case study](../../designs/strava.md) uploads a ~600-point trace as one request this way.
- **A vendor API capped by request count** — Your vendor limits requests, not items. Packing items into each request carries more work under the same limit. Commit each member separately, so one bad member does not fail the group, as the sanctions re-screen in [persona identification](../../designs/persona-identification.md) does.
- **Model inference on a GPU** — Each pass streams the whole weight set out of memory, however many sequences it serves. Run many sequences per pass so they share that fixed cost, as the [ChatGPT case study](../../designs/chatgpt.md) does.
- **Cache writes deferred to a slower store** — A cache takes writes faster than the store behind it commits them. Defer the store writes and flush them as one group, which is [write-behind](../caching/write-behind.md).
- **A worker draining a queue** — A queue absorbs a burst of jobs, and one worker drains it. When each job pays a fixed call cost, pull jobs in groups and process each group in one call, so the backlog clears faster. Pair it with [load leveling](../distributed/resilience/load-leveling.md).

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — buffer calls, flush on size or a linger timeout"
class Batcher<In, Out> {
  private buffer: { item: In; resolve: (o: Out) => void; reject: (e: unknown) => void }[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private held = 0; // items buffered or in a flush that has not settled
  constructor(
    private readonly run: (items: In[]) => Promise<Out[]>,
    private readonly maxSize = 100,
    private readonly lingerMs = 10,
    private readonly maxHeld = 1000,
  ) {}
  submit(item: In): Promise<Out> {
    if (this.held >= this.maxHeld) // bounds memory while the downstream is slow
      return Promise.reject(new Error("batcher full")); // reject here, or await capacity
    this.held++;
    return new Promise<Out>((resolve, reject) => {
      this.buffer.push({ item, resolve, reject });
      if (this.buffer.length >= this.maxSize) this.flush();      // size trigger
      else this.timer ??= setTimeout(() => this.flush(), this.lingerMs); // time trigger
    });
  }
  private async flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const group = this.buffer;
    this.buffer = [];
    if (group.length === 0) return;
    try {
      const results = await this.run(group.map((g) => g.item));
      if (results.length !== group.length) throw new Error("result count mismatch");
      group.forEach((g, i) => g.resolve(results[i])); // hand each caller its result
    } catch (e) {
      group.forEach((g) => g.reject(e)); // per-item isolation or retry would go here
    } finally {
      this.held -= group.length; // capacity returns only when the flush settles
    }
  }
}

```

## In the wild
<!--meta block=wild-->

- **Java Database Connectivity (JDBC) addBatch/executeBatch** — submits many statements in one call; MySQL's driver merges inserts only with `rewriteBatchedStatements=true`, which is off by default. {#wild-jdbc-batch}
- **Apache Kafka producer** — `linger.ms` waits 5 ms by default since 4.0 (2025) so more records join each per-partition batch, capped by `batch.size`. {#wild-kafka-producer}
- **Nagle's algorithm in Transmission Control Protocol (TCP)** — 1984; holds small segments until an ack returns or a full one fills; `TCP_NODELAY` disables it. {#wild-nagle}
- **OpenAI Batch API and Anthropic Message Batches API** — both 2024; requests run asynchronously within 24 hours at half the synchronous price. {#wild-llm-batch-apis}
- **vLLM continuous batching** — large language model (LLM) serving engine, 2023; swaps requests at each decoding step, so the GPU batch stays full. {#wild-vllm}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **max batch size** — the item or byte ceiling that forces a flush. Raise it until throughput per item stops improving or the downstream per-call limit is reached
- **linger / flush interval** — the maximum time an item waits before the group ships, even under-filled. Keep it within the latency headroom left after the downstream call time
- **buffer bound** — cap on in-flight items or bytes held in memory

### Signals to watch
<!--meta polarity=signal-->

- **batch fill ratio** — average items per flush — low means linger is dominating and you are paying latency for little gain
- **items waiting / queue depth** — how much work is buffered ahead of the next flush
- **added p99 latency** — the tail latency the wait introduces
- **flush reason ratio** — share of flushes fired by size versus the linger timer, plus downstream time per batch. The ratio shows whether to raise size or linger

### Failure modes under load
<!--meta polarity=failure-->

- **under-fill at low load** — batches ship half-empty on the linger timer, so you pay latency without the throughput win
- **memory pressure under bursts** — an unbounded buffer grows without limit when producers outrun the flush
- **poison item** — one bad record can fail the whole group unless failures are isolated. For example, split a failed group in half and retry each half, or retry members singly

### Readiness checklist
<!--meta polarity=check-->

- bound the buffer by size or memory, never unbounded
- set linger to a latency budget you can defend
- handle partial failure: retry only the items that did not succeed, and set aside an item that keeps failing
- load-test at both low and high arrival rates

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Scaling Writes](../../themes/scaling-writes.md) — Coalesce many small writes into fewer larger ones {#fluency-scaling-writes}
- [Gen AI at Scale](../../themes/genai-scale.md) — Keep the graphics processing unit (GPU) busy {#fluency-genai-scale}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) — Level the arrival rate with a queue, then drain it in amortized groups
- [Backpressure](./backpressure.md) — An unbounded batch buffer needs backpressure so producers can't overrun it
- [Write-Behind](../caching/write-behind.md) — Write-behind coalesces deferred store writes into one flush
- [Request Coalescing](../distributed/resilience/request-coalescing.md) — Batching groups different keys; coalescing collapses identical ones — they stack
- [Write-Ahead Log](../distributed/coordination/write-ahead-log.md) — Group commit in a write-ahead log is batching applied to the fsync
- [Producer-Consumer](./producer-consumer.md) — A worker drains a queue in groups

**Prevents**

- [N+1 Query](../../hazards/n-plus-1-query.md) — Merge the per-item fetches into one batched, keyed query, as the DataLoader library does for GraphQL servers
- [Chatty I/O](../../hazards/chatty-io.md) — Collapses an operation that crosses the boundary once per item into a single round-trip
- [Hot Key](../../hazards/hot-key.md) — Merges a write-hot key's updates into one write per process per interval, to cut the load on the owner node
- [Hot Partition](../../hazards/hot-partition.md) — Grouped writes to one key cut a hot partition's request rate

**Exposed to**

- [Unbounded Queue](../../hazards/unbounded-queue.md) — An uncapped batch buffer grows until memory runs out

**Demonstrated by**

- [Distributed Cache](../../designs/design-distributed-cache.md) — demonstrates batching cutting per-request network chatter on multi-key reads
- [Top-K](../../designs/top-k.md) — each log reader sums views per video for 5 seconds and sends one sum per video; the gain depends on repeated videos, so capacity is planned without it
- [Metrics & Monitoring](../../designs/metrics-monitoring.md) — amortising per-point overhead at the edge is what makes 5M points/second affordable to accept
- [Facebook Post Search](../../designs/fb-post-search.md) — batching is one defence against a 197,000-likes/s peak firehose, beside milestone scores
- [Strava](../../designs/strava.md) — coalescing hundreds of per-point writes into a single bulk sync is batching: one request per activity, not 3.3M requests/s
- [ChatGPT](../../designs/chatgpt.md) — amortizing a fixed per-pass cost — streaming the whole weight set out of high-bandwidth memory (HBM) — across many sequences is the payoff batching exists to capture
- [Bitly](../../designs/bitly.md) — Link service instances claim counter values in blocks of 1000, cutting store round-trips 1000x
- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — the screening vendor limits calls per second; when use reaches 70% of that limit, one call carries 500 persons, so fewer calls do the same checks
- [Uber](../../designs/uber.md) — a design that tried batching location pings and rejected it for stale positions

**Implemented by**

- [Data & Analytics](../../capabilities/data-analytics.md) — The managed pipeline decides the batch boundary for you.
- [Messaging & Eventing](../../capabilities/messaging.md) — Managed Kafka batches producer records per partition (linger.ms, batch.size)

<!-- relationships:end -->
