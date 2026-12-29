---
title: Producer-Consumer
description: Decouples generating work from processing it
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, decoupling, backpressure]
status: stable
aliases: [bounded buffer, producer/consumer, work queue, bounded queue, producer consumer queue]
solves: [a burst of uploads floods my database and writes start timing out, my list of pending work keeps growing until the process runs out of memory, the fast part of my code spends all its time waiting on the slow part, I want to keep accepting work while the slow processing catches up, two threads writing to the same list keep corrupting it or losing items]
asks: [How do I hand tasks from threads that create them to a pool of workers running at a different speed?, What is the setup where some threads put items in a shared limited queue and other threads take them out?, "One part of my program makes jobs faster than another part can do them, so what goes in between?", "Should put block, drop or reject when my in-process blocking queue is full, and how do I size it?"]
---

# Producer-Consumer

Decouples generating work from processing it — producers append items to a shared, bounded buffer and consumers drain it independently, so each side runs at its own pace without ever calling the other directly.

## What it is
<!--meta block=description-->

Producers and consumers rarely run at the same speed, so work must wait somewhere between them. Producer-consumer puts a shared buffer there: producers add items, consumers take them, and neither calls the other. The buffer is usually bounded. A producer waits when it is full and a consumer waits when it is empty, so each side runs at its own pace.

## Explained
<!--meta block=explain-->

Put a queue between the code that creates work and the code that handles it. The creator does not wait for the handler while the queue has room. When a bounded queue is full, it blocks, drops or rejects the insert. Choose it over calling the handler directly when work arrives in bursts, when creating is faster than handling, or when several workers should share one stream.

- **Shared queue** Many threads change it; use a ready-made thread-safe blocking queue instead of writing the locks yourself.
- **Full-queue decision** A queue with a size limit must block the producer, drop the item or reject it; pick one on purpose.
- **Hidden growth** A queue without a limit hides growth until memory runs out; set a limit and watch its depth.

**Example.** Uploads normally arrive at 100 a second and each takes a consumer 50 ms, so one consumer does 20 a second. Eight consumers handle 160 a second, so the normal load fits. A burst of 300 a second for 10 s leaves a backlog of (300 - 160) x 10 = 1,400 items, which fits a queue limit of 2,000. After the burst, the 60 a second of spare capacity clears it in about 23 s. The cost is delay: the last item in the burst waits about 1,400 / 160 = 8.75 s. With five consumers, capacity equals the normal load, so the backlog would never clear.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a fast producer avoid swamping a slow consumer? Neither side ever calls the other — step 2 makes a producer wait while the buffer is full, and step 3 makes a consumer wait while it is empty, so each runs at its own speed."
flowchart LR
    P1["Producer A"]
    P2["Producer B"]
    subgraph Shared["The only thing both sides touch"]
        Q[("Bounded buffer")]
    end
    C1["Consumer A"]
    C2["Consumer B"]
    Sink["Database or downstream call"]:::ext
    P1 -->|"1 enqueue an item"| Q
    P2 -->|"2 enqueue, or wait while full"| Q
    Q -->|"3 take an item, or wait while empty"| C1
    Q -->|"4 take the next item"| C2
    C1 -->|"5 process it"| Sink
    C2 -->|"6 process it"| Sink
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Bounded or [unbounded](../../hazards/unbounded-queue.md) buffer** — A bounded buffer caps memory use and forces a policy for what happens when it fills; an unbounded one defers that decision until the process runs out of memory. Dijkstra solved the bounded form with semaphores in 1965, which is why the literature calls it the bounded-buffer problem.
- **Multiple producers, multiple consumers** — Any number of producers and consumers can share one buffer if access is synchronized; it scales until contention on the buffer's lock or the consumers' downstream dependency becomes the limit.
- **[Backpressure](./backpressure.md)** — When the buffer is full, block the producer or reject the insert, which pushes the slowdown back to it; dropping the newest or oldest item is load shedding instead. This choice is the pattern's central design decision.
- **[Message Queue](../messaging/message-queue.md)** — Swap the in-process buffer for a durable, out-of-process queue and the same shape survives a crash and spans separate services.
- **The shape inside other patterns** — A thread pool's work queue, an actor's mailbox, an OS pipe and a streaming pipeline's internal channel are all this shape. You will meet it inside many more specific patterns.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Decouples producer and consumer rates** — each runs at its own pace.
- **Smooths bursts**: spikes queue up instead of being dropped or blocked, as long as the backlog stays under the queue limit and consumers catch up afterwards.
- **Scales each side independently**: add consumers to drain faster, add producers without touching consumers.
- **A bounded buffer's fullness is a built-in backpressure signal**; an unbounded one gives none until memory runs out.

### Cons
<!--meta polarity=con-->

- **The buffer is shared mutable state** — wrong synchronization causes races, lost wakeups, or deadlock.
- **A bounded buffer forces a full-policy decision** (block, drop, reject) which is easy to get wrong or skip entirely.
- **An unbounded one hides unchecked memory growth** until the process crashes.
- **Adds a moving part** — buffer size, wakeups, queue depth — that must be sized and monitored.
- **Queueing adds delay under load** — as the 8.75 s wait in the example shows; watch queue depth and the age of the oldest item.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Producers and consumers naturally run at different**, variable rates.
- **Work should keep being generated** even while processing catches up, or vice versa.
- **You need to smooth bursty input** before it overwhelms downstream processing.

### Avoid when
<!--meta polarity=avoid-->

- **Work is a one-off**, synchronous call — invoking the consumer directly is simpler and clearer.
- **Strict per-item ordering across producers** is required and the buffer cannot preserve it.
- **Producer and consumer speeds are already matched**, so a buffer only adds cost.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Size the consumers from the arrival rate, then bound the queue.** — Uploads arrive at 100 a second and take 50 ms each, so you run eight consumers for 160 a second. A 10 s burst at 300 a second leaves 1,400 items, under a limit of 2,000, and the spare 60 a second clears it in about 23 s.
- **Use a ready-made blocking queue instead of writing the locks.** — A Go buffered channel or a Java ArrayBlockingQueue blocks a send when full and a receive when empty. Hand-written synchronization on a shared buffer is where races, lost wakeups and deadlock come from.
- **Choose the full-queue policy per stream, on purpose.** — Block or reject when the producer can slow down, as each stage of a shell pipeline does when its pipe buffer fills. Drop the newest or oldest item only when losing data is acceptable, because dropping is load shedding, not backpressure.
- **Add consumers to drain one shared stream faster.** — Several consumers take from the same buffer, so you scale the handling side without touching any producer. Growth stops paying once the buffer's lock or the consumers' downstream dependency becomes the limit, so check that queue depth falls after each consumer you add.

### Bad
<!--meta polarity=bad-->

- **An unbounded queue in front of a slower consumer.** — The producer never waits, so nothing signals that consumers are falling behind. The queue grows until memory runs out. Set a limit, choose whether a full queue blocks, drops or rejects, and watch its depth.
- **Consumers sized to exactly the normal load.** — Five consumers at 20 items a second handle 100 a second, the same as the normal arrival rate. Any burst leaves a backlog that never clears, and every later item waits behind it. Size consumers above the arrival rate, as eight consumers giving 160 a second do for 100.
- **A queue in front of a one-off synchronous call.** — The caller needs the result now, and both sides already run at the same pace. The buffer adds a size to tune, wakeups and depth monitoring, and buys nothing. Call the handler directly.
- **A shared buffer used to broadcast an event to every listener.** — Each item goes to exactly one consumer, so the other listeners never see it. Code that expects every listener to react silently misses work. Use publish-subscribe when each subscriber must receive every event.

## Use cases
<!--meta block=usecases-->

- **Bursty input ahead of slower processing.** — Uploads or requests arrive in spikes faster than you can handle them. A bounded queue absorbs the spike, and consumers catch up afterwards, as long as the backlog stays under the limit.
- **Pipeline stages that run at different speeds.** — Each stage produces for the next one. A buffer between stages lets a fast stage keep working while a slow one catches up, and a full buffer stalls the fast stage instead of losing data.
- **A pool of workers sharing one stream of jobs.** — A thread pool's work queue is this shape. Producers submit jobs without knowing which worker runs them, and you size the pool from the arrival rate.
- **Many request sources feeding one decision-maker.** — In an elevator controller, many callers add requests to a queue and a single consumer advances the cars. Only that consumer touches the request set, so callers no longer fight over it, only briefly over the queue's lock.
- **Accepted work that must survive a crash of its handler.** — Swap the in-process buffer for a durable message queue. An auction can acknowledge a bid once it is queued, and the bid outlives a crash of whatever judges it.
- **Timed work released into a shared queue.** — A scheduler acts as the producer and puts each job on the queue when it falls due. Consumers pull jobs at their own pace, so a slow job does not delay the scheduler while the queue has room. Once it fills, the full-queue policy decides whether the scheduler waits.

## Code sketch
<!--meta block=sketch-->

```go summary="Go — producers and consumers around a bounded channel"

func main() {
	// The buffer is the whole interface: a channel with room for 4 items.
	queue := make(chan int, 4)
	// Producer: the send waits while the buffer is full. That wait is the backpressure.
	var producers sync.WaitGroup
	for p := 0; p < 2; p++ {
		producers.Add(1)
		go func() {
			defer producers.Done()
			for i := 0; i < 50; i++ {
				queue <- i
			}
		}()
	}
	// Close once every producer is finished, so consumers can stop.
	go func() { producers.Wait(); close(queue) }()
	// Consumers: the receive waits while the buffer is empty; the loop ends on close.
	results := make(chan int)
	for c := 0; c < 3; c++ {
		go func() {
			sum := 0
			for item := range queue {
				sum += item
			}
			results <- sum
		}()
	}
	fmt.Println(<-results + <-results + <-results) // 2 x (0+...+49) = 2450
}
```

## In the wild
<!--meta block=wild-->

- **Go channels** — Built in since Go 1.0, 2012; `make(chan T, n)` is a bounded buffer whose sends block when full and receives when empty. {#wild-go-channels}
- **java.util.concurrent.BlockingQueue** — Java 5, 2004; `ArrayBlockingQueue` is bounded, `put` and `take` block, and `offer` and `poll` accept timeouts. {#wild-java-blockingqueue}
- **Unix pipes** — Version 3 Unix, 1973; a kernel buffer, 64 KB on Linux by default, stalls the writer when full and the reader when empty. {#wild-unix-pipes}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Queue capacity** — The bound on the shared buffer. It sets how far producers may run ahead before they block and caps the memory the backlog can consume. Size it to the backlog a burst creates, (burst rate - service rate) x burst duration, within the memory the items can use; start small and watch depth.
- **Consumer pool size** — Number of consumer threads or workers draining the queue. Too few and the queue backs up; too many and they contend or sit idle for work. Start from arrival rate x seconds per item, plus headroom, and confirm against consumer idle time.
- **Full-queue policy** — What an insert does when the buffer is full: block (ArrayBlockingQueue.put), time out (offer with a timeout), or reject the item.
- **Batch / prefetch size** — How many items a consumer takes per wakeup. Batching amortizes lock and wakeup cost against added latency.

### Signals to watch
<!--meta polarity=signal-->

- **Queue depth** — Sustained near-full means consumers are the bottleneck; sustained near-empty means producers are.
- **Producer block time** — Time producers spend blocked on a full queue.
- **Throughput against consumer idle time** — Items processed per second against the time consumers wait on an empty queue.

### Failure modes under load
<!--meta polarity=failure-->

- **Unbounded queue exhausts memory** — A LinkedBlockingQueue with no capacity grows as fast as the producer.
- **Deadlock on shutdown** — Consumers blocked on take() never learn that producers are done unless a shutdown or poison-pill protocol wakes them. With N consumers send N pills or close the channel, and drain pending items first.
- **Consumers stalled downstream** — If every consumer blocks on a downstream dependency, nothing drains the queue; it fills and the producers stall with it. Time-box downstream calls so a stalled dependency frees the consumer.

### Readiness checklist
<!--meta polarity=check-->

- Bound the queue; an unbounded buffer only defers the failure to an out-of-memory (OOM) crash.
- Size the pool so consumer capacity exceeds the normal arrival rate, with headroom; equal capacity never clears a backlog.
- Define an explicit shutdown or drain protocol (poison pills or channel close) so blocked consumers exit.
- Instrument queue depth to see which side is the bottleneck.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Streaming](../../themes/streaming.md) — The basic shape of a stream stage {#fluency-streaming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Pipe-and-Filter](../architecture/pipe-filter.md) — Stages are producers and consumers in series
- [Message Queue](../messaging/message-queue.md) — The queue is the buffer between them
- [Thread Pool](./thread-pool.md) — A pool of consumers drains the queue
- [Polling Consumer](../messaging/polling-consumer.md) — A consumer can pull from the buffer at its own pace instead of being handed items
- [Backpressure](./backpressure.md) — A full buffer must slow the producer
- [Scheduling](./scheduling.md) — A scheduler feeds timed work into the queue the consumers pull from
- [Monitor Object](./monitor-object.md) — In one process the shared buffer is usually a monitor whose conditions gate full and empty
- [Channels](./channels.md) — The pattern is what a channel implements for in-process use
- [Competing Consumers](../messaging/competing-consumers.md) — Many consumers draining one buffer is this pattern scaled out.
- [Actor Model](./actor-model.md) — An actor's mailbox is this shape
- [Batching](./batching.md) — The consumer can pull and process jobs in groups

**Generalizes**

- [Ring Buffer](./ring-buffer.md) — The pattern allows any queue, and a ring buffer is the allocation-free one
- [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) — Load leveling is its burst-absorbing form

**Often confused with**

- [Publish-Subscribe](../messaging/pubsub.md) — One-to-one hand-off vs. broadcast

**Prevents**

- [Unbounded Queue](../../hazards/unbounded-queue.md) — A bounded blocking queue makes a fast producer wait instead of growing without limit

**Demonstrated by**

- [Elevator](../../designs/elevator.md) — a queue decouples the many request producers from the single consumer that advances the cars, removing shared-set contention
- [Online Auction](../../designs/online-auction.md) — splitting bid acceptance from bid adjudication is what lets an acknowledged bid outlive a crash of whatever judges it

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — A managed queue replaces the in-process buffer when producers and consumers run as separate services.

<!-- relationships:end -->
