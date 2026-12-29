---
title: Backpressure
description: A slow consumer signals upstream to slow down
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, backpressure, resource-management]
status: stable
aliases: [flow control]
solves: [my consumer falls further behind every minute and the queue never drains, the process gets OOM killed hours after the traffic spike that actually caused it, a fast stage drowns the slow one behind it and the whole pipeline falls over, latency climbs into minutes because items sit in a backlog that keeps growing, I keep raising the queue size and it just delays the crash instead of fixing it]
asks: [How do I make a fast producer wait when the worker reading from it cannot keep up?, What is it called when an overwhelmed receiver tells the sender to ease off?, One part of my program makes work faster than the next part can do it; how do I slow it?, Should a bounded channel block the writer at a high watermark and resume it at a lower one?]
---

# Backpressure

A slow consumer signals its own saturation back upstream, so the producer slows down instead of sending more than the consumer can handle.

## What it is
<!--meta block=description-->

A fast stage can send a slower one more work than it can handle, and the extra items must wait somewhere. Backpressure is a signal that travels against the data flow: the slow consumer tells its feeder to slow down. A bounded buffer between them absorbs short gaps. Dropping items is the fallback when the feeder cannot wait. It only works end to end, because one hop that ignores the signal becomes the new place the queue grows.

## Explained
<!--meta block=explain-->

Backpressure makes a fast sender slow down to the speed of a slow receiver. The receiver, or the buffer between them, signals when it is full, and the sender waits or is refused instead of pushing more. Without it, the buffer grows without limit, memory fills over hours, and the process dies of an out-of-memory crash long after the mismatch began. With it, overload shows up as slowness and memory stays bounded. Choose it over a [load-leveling](../distributed/resilience/load-leveling.md) buffer when the load is sustained and you control the sender, because a buffer only absorbs a short spike. For outside clients, enforce the limit yourself and refuse traffic over their quota, because they can ignore an application-level request to slow down. Transmission Control Protocol (TCP) windows limit the bytes an outside client has in flight, but not how many requests it sends.

- **Delay moves to the sender.** Give each request a deadline and shed work that misses it.
- **One slow stage slows all before it.** The last full buffer feeds the slow stage. Add capacity to that stage, not to the buffer.
- **Flapping.** A badly tuned loop swings between stopped and flooded; resume at a lower fill level than the one that stopped you.

**Example.** A log reader produces 5,000 events a second and the indexer writes 2,000. An unbounded queue between them grows by 3,000 events a second. At 1 kilobyte each that is about 10.8 gigabytes an hour, and the process dies. A channel bounded at 10,000 events fills in about 3.3 s. The reader then waits and averages 2,000 a second, so memory stays near 10 megabytes. The queue adds up to 10,000 / 2,000 = 5 s of delay. The unread events stay in the log file. While the log gains 5,000 a second, the reader falls 3,000 events further behind each second. The reader resumes at 5,000 queued events, so it does not flap on every slot.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the speed mismatch between two stages go? Step 4 turns a full buffer into a signal that travels backwards, so the pipeline runs at the pace of step 3 — its slowest stage — instead of growing a queue until the process runs out of memory."
flowchart LR
    Src["Upstream source"]:::ext
    P["Producer stage"]
    subgraph Bnd["Bounded buffer: the limit is the signal"]
        Q[("Queue of fixed capacity")]
    end
    C["Consumer stage"]
    Src -->|"1 work arrives"| P
    P -->|"2 hand each item to the buffer"| Q
    Q -->|"3 consumer takes only what it can process"| C
    Q -->|"4 full: no free slot for the next item"| P
    P -->|"5 wait, drop, or pass the signal further back"| Src
    C -->|"6 a slot frees as work completes"| Q
    Q -->|"7 producer resumes, at the consumer's pace"| P
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How does a slow consumer's saturation propagate back through the buffer to throttle the producer instead of overflowing?"
sequenceDiagram
    autonumber
    participant P as Producer
    participant B as Bounded buffer
    participant C as Consumer
    P->>B: push item
    alt buffer has room
        B-->>P: accepted, even if the consumer is busy
        C->>B: ready for next
        B->>C: deliver item
    else buffer at capacity
        B-->>P: buffer full, slow down
        Note over P: production waits
        C->>B: ready for next
        B->>C: deliver item
        B-->>P: once drained to the resume level, send again
    end
```

## Variations
<!--meta block=variations-->

- **[Producer-Consumer with a bounded queue](./producer-consumer.md)** — The simplest form: the producer waits once the queue hits capacity. Draining the queue is the signal to resume.
- **Credit / window-based flow control** — The receiver advertises how much it can accept, and the sender never exceeds that budget. Examples are TCP's window and the flow-control credits of HTTP/2 and gRPC.
- **Reactive pull (`request(n)`)** — The consumer explicitly asks for `n` items before the producer emits them. Push becomes a demand-driven pull, as in Reactive Streams.
- **[Load shedding](../distributed/resilience/load-shedding.md) as fallback** — When the sender cannot wait, drop the oldest or newest items instead of blocking. This is not backpressure itself, since the sender is never told; it trades completeness for a bounded queue.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Keeps memory bounded** — the producer slows instead of a queue growing without limit.
- **Surfaces the pipeline's real throughput** instead of hiding it behind a swelling buffer.
- **Degrades gracefully under sustained load** when every hop propagates the signal and the loop is tuned; see the cons otherwise.
- **Matches the whole pipeline's pace** to its slowest stage instead of its fastest.

### Cons
<!--meta polarity=con-->

- **Only works if every stage** between producer and consumer honors the signal.
- **Pushing a slowdown upstream** can turn one stage's short delay into a system-wide one. Each blocked stage holds threads, connections or memory while it waits.
- **Adds latency** — producers now wait or throttle instead of firing and forgetting.
- **Badly tuned feedback loops oscillate** between stopped and flooded, and a cycle of full bounded buffers between stages can [deadlock](../../hazards/deadlock.md).

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Pipeline stages run at inherently different**, variable speeds and the fast one can outrun the slow one.
- **You need bounded memory** and predictable behavior under sustained load, not just short bursts.
- **You control (or can influence) the producer**, so it can actually act on a slow-down signal.

### Avoid when
<!--meta polarity=avoid-->

- **The producer is outside your control**, like external clients — an application-level request to slow down only works if they honor it. Refuse over-quota traffic with a [Rate Limiter](../distributed/resilience/rate-limiter.md) instead.
- **The load is a short, bursty spike** you would rather absorb — a [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) buffer can be simpler.
- **The consumer is too slow for normal load**, not only for peaks — add capacity to it first. Flow control alone holds the whole pipeline at its pace.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Bound the channel between a log reader and an indexer** — The reader produces 5,000 events a second and the indexer writes 2,000. A 10,000-event bound fills in about 3.3 s, then the reader averages 2,000 a second. Memory stays near 10 megabytes instead of growing 10.8 gigabytes an hour. An event can wait up to 5 s in the queue. Unread events stay in the log, so watch the reader's lag: it grows while input stays above 2,000 a second.

- **Stop at full, resume at a lower fill level** — A reader that resumes on the first free slot toggles on every item. Pause it at 10,000 queued events and resume only once the queue drains to 5,000. The gap between the two marks keeps the loop from swinging between stopped and flooded.

  ```typescript
  const HIGH = 10_000;
  const LOW = 5_000;
  let paused = false;

  function afterEnqueue(size: number) {
    if (!paused && size >= HIGH) { paused = true; reader.pause(); }
  }

  function afterDequeue(size: number) {
    if (paused && size <= LOW) { paused = false; reader.resume(); }
  }
  ```

- **Give each stream its own window on a shared connection** — HTTP/2, which carries gRPC, gives credit per stream and per connection in WINDOW_UPDATE frames. A slow reader stops granting credit on its stream, so that sender pauses while the other streams keep flowing. This holds only while the connection window has credit, because unread data on any stream uses it up. Restore connection credit as data arrives, or make that window larger than all the slow streams' windows together.

- **Let the consumer ask for n items** — In Reactive Streams the consumer calls request(n). The publisher emits no more than it was asked for. The consumer sets the pace by how much it requests. While every stage honors that demand, no buffer between them grows past it.

### Bad
<!--meta polarity=bad-->

- **Asking outside clients to slow down** — A public API sends an application-level slow-down message to callers it does not control. Those callers keep sending at their own rate, so the message changes nothing and the queue still grows. Refuse traffic over each client's quota with a rate limiter instead.
- **One hop that ignores the signal** — The consumer pushes back, but a relay stage in the middle keeps accepting into an unbounded buffer. The producer never slows, and that relay becomes the new place the queue grows until it runs out of memory. Every stage between producer and consumer has to honor the signal.
- **A cycle of full bounded buffers** — Two stages feed each other through bounded buffers. Under load both buffers fill, and each stage waits for the other to drain. Neither ever does, so the pipeline deadlocks with no error raised. Break the cycle, or let one edge drop or refuse instead of blocking.
- **Flow control around a consumer that is the real bottleneck** — The consumer is too slow for normal load, not just for peaks. Backpressure then holds the whole pipeline at that consumer's pace, and every blocked stage holds threads and connections while it waits. Fix the consumer first, then add flow control for the gaps that remain.

## Use cases
<!--meta block=usecases-->

- **A batch job sharing a pool with live traffic** — A nightly job submits work faster than the shared pool can run it. Without a slow-down signal it floods the pool, and live requests queue behind it. Make the job wait when the pool's queue is full.
- **Load rising faster than new capacity starts** — New instances take minutes to come up while internal producers keep sending more. Make those upstream stages wait until the capacity arrives, so memory stays bounded during the gap. Refuse outside callers over quota instead, because they can ignore a request to slow down.
- **A thread pool whose work queue fills** — Callers submit tasks faster than the workers finish them, and the queue reaches its bound. Make the submitter wait or refuse the task, so the backlog shows at the caller instead of as memory growth.
- **A server writing to many sockets** — One client reads slowly while the server keeps writing to it. The client's output buffer shows the lag first. Bound each client's buffer. When it fills, stop writing to that client, then drop its messages or disconnect it, so one slow reader cannot fill the server's memory.
- **A stage that splits one message into many** — Each incoming order fans out into dozens of line-item messages. The split turns a steady input into bursts downstream. Bound the output so the stages after it set the pace.
- **Intake for long-running tasks** — Jobs take minutes each and arrive faster than workers finish them. Slow intake when the queue backs up, so a caller learns about the delay at submit time instead of hours later.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a bounded channel that pushes back"
class BoundedChannel<T> {
  private readonly buffer: T[] = [];
  private readonly consumers: Array<(item: T) => void> = [];
  private readonly producerWaiters: Array<() => void> = [];

  constructor(private readonly capacity: number) {}

  // Producer blocks once the buffer is full — this IS the backpressure.
  // Sketch only: no close, cancel or timeout on the wait.
  async send(item: T): Promise<void> {
    while (this.buffer.length >= this.capacity) {
      await new Promise<void>((resolve) => this.producerWaiters.push(resolve));
    }
    this.buffer.push(item);
    this.drain();
  }

  // Consumer pulls when ready, never faster than it can process.
  receive(): Promise<T> {
    return new Promise<T>((resolve) => { this.consumers.push(resolve); this.drain(); });
  }

  private drain(): void {
    while (this.buffer.length > 0 && this.consumers.length > 0) {
      this.consumers.shift()!(this.buffer.shift()!);
      this.producerWaiters.shift()?.(); // freed a slot, unblock a producer: resumes at capacity-1, no hysteresis (the explain example resumes lower)
    }
  }
}
```

## In the wild
<!--meta block=wild-->

- **TCP receive window** — since 1981, now Request for Comments (RFC) 9293. A full receiver advertises a zero window; the sender pauses until a window update. {#wild-tcp-window}
- **Reactive Streams** — 1.0 in 2015, java.util.concurrent.Flow since Java 9; Project Reactor, RxJava and Apache Pekko Streams emit no more than request(n) asks. {#wild-reactive-streams}
- **HTTP/2 and gRPC flow control** — since 2015, now RFC 9113. Per-stream WINDOW_UPDATE credit pauses one slow stream; the others flow while connection credit remains. {#wild-http2-flow-control}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Buffer capacity** — The bound on each in-flight queue. Smaller engages backpressure sooner and keeps memory low; larger absorbs more burst before the producer must slow.
- **Overflow policy** — What a full buffer does: block the producer, drop the oldest, or drop the newest. Reactor onBackpressureBuffer/Drop/Latest and RxJava BackpressureStrategy are named forms of this choice.
- **Demand batch (request(n))** — In pull-based flow control, how many items the consumer requests at once. The low-water mark sets when it asks for more. Larger batches amortize signaling; smaller keep latency tight.
- **Receive window / socket buffer** — SO_RCVBUF sizes the TCP receive buffer, and window scaling (RFC 7323) lifts the 64 KB window ceiling. HTTP/2 SETTINGS_INITIAL_WINDOW_SIZE (default 65,535 bytes) sets each stream's window; the connection window grows only through WINDOW_UPDATE frames.

### Signals to watch
<!--meta polarity=signal-->

- **Buffer occupancy** — How full each stage buffer runs. Sustained near-capacity means the consumer is the bottleneck.
- **Producer wait time** — Time producers spend blocked or throttled. Rising values mean the slow-down signal is propagating upstream.
- **Consumer lag** — Backlog between what has been produced and what has been consumed, such as Kafka consumer lag.
- **Drop rate** — Under a load-shedding policy, items discarded per second: the work lost to keep the queue bounded.

### Failure modes under load
<!--meta polarity=failure-->

- **The hop that ignores the signal** — A stage with an unbounded buffer that passes no signal back is where the queue grows without limit. The growth ends in an out-of-memory crash.
- **Oscillation or stall** — A badly tuned or laggy feedback loop makes throughput swing between full speed and stalled. Two stages that each wait on the other deadlock.
- **Head-of-line blocking** — Without per-stream flow control, one slow consumer sharing a channel stalls every other stream on it.

### Readiness checklist
<!--meta polarity=check-->

- Bound every buffer upstream of the slowest stage; an unbounded queue there is where memory grows.
- Verify the signal propagates end to end: pause the consumer in a load test and confirm producer wait time rises at every upstream stage.
- Choose an explicit overflow policy (block, drop-oldest, or drop-newest) for when waiting is unacceptable.
- Instrument queue depth and producer wait time to see backpressure engage before it becomes an out-of-memory crash.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Streaming](../../themes/streaming.md) — Keep a fast producer from drowning a slow consumer {#fluency-streaming}
- [Handling Spikes](../../themes/spike-handling.md) — Signal upstream to slow down {#fluency-spike-handling}
- [Long-Running Tasks](../../themes/long-running-tasks.md) — Slow intake when the queue backs up {#fluency-long-running-tasks}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Pipe-and-Filter](../architecture/pipe-filter.md) — Slow filters must push back upstream
- [Autoscaling](../distributed/routing/autoscaling.md) — Push back while new capacity spins up
- [Producer-Consumer](./producer-consumer.md) — A full buffer must slow the producer
- [Actor Model](./actor-model.md) — Bounded mailboxes push back
- [Batching](./batching.md) — Batching buffers in-flight items; backpressure is what bounds that buffer
- [Reactor](./reactor.md) — An event loop pushes back by unregistering interest, not by blocking
- [Load Shedding](../distributed/resilience/load-shedding.md) — When the upstream cannot be slowed, refusing at admission is the remaining lever
- [Leaky Bucket](../distributed/resilience/leaky-bucket.md) — A refusal from a bounded queue is one way to signal a sender to slow down.
- [Channels](./channels.md) — A bounded channel is one way to apply it
- [Ring Buffer](./ring-buffer.md) — A bounded ring gives backpressure a visible place to act
- [Polling Consumer](../messaging/polling-consumer.md) — A consumer that pulls at its own pace is the simplest form of backpressure
- [Bulkhead](../distributed/resilience/bulkhead.md) — A bounded compartment is where refusal happens
- [Thread Pool](./thread-pool.md) — A pool's full queue is where the slow-down signal fires
- [WebSocket](../messaging/websocket.md) — A socket's output buffer is where a slow client's lag shows first.
- [Splitter](../messaging/splitter.md) — A splitter is a burst source that needs the bound.
- [Competing Consumers](../messaging/competing-consumers.md) — Feeds the pool a bounded stream.
- [Secure Logger](../security/secure-logger.md) — A secure logger's audit events must not be the records dropped when the sink is saturated.
- [Messaging & Eventing](../../capabilities/messaging.md) — A managed queue's depth and oldest-message age are the signal to apply it.
- [Fan-In](../messaging/fan-in.md) — Fan-in is where many producers outrun one sink
- [Message Queue](../messaging/message-queue.md) — A queue absorbs the burst until pushback is needed
- [Token Bucket](../distributed/resilience/token-bucket.md) — A limiter's Retry-After is one backpressure signal

**Alternative to**

- [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) — Absorb the burst vs. signal senders to slow down

**Often confused with**

- [Rate Limiter](../distributed/resilience/rate-limiter.md) — Reject over-rate vs. ask upstream to slow

**Prevents**

- [Unbounded Queue](../../hazards/unbounded-queue.md) — Signal the producer to slow down before the buffer overflows
- [Noisy Neighbour](../../hazards/noisy-neighbour.md) — Without a slow-down signal a batch job floods a shared pool

**Exposed to**

- [Deadlock](../../hazards/deadlock.md) — Can fall into deadlock when stages joined by full bounded buffers form a cycle and each waits on the other to drain

**Demonstrated by**

- [ChatGPT](../../designs/chatgpt.md) — rejecting overload rather than letting latency and queue depth grow without limit is backpressure applied at system scale
- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — refusal published as a contract term, on the argument that an accepted flow buried in a backlog is a worse failure than a rejected one
- [Metrics & Monitoring](../../designs/metrics-monitoring.md) — Ingestion answers 429 with Retry-After, and each host agent keeps its batch on disk until it can send again.

<!-- relationships:end -->
