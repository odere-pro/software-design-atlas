---
title: Queue-Based Load Leveling
description: A queue absorbs bursts so consumers work at their own pace
area: distributed-resilience
owner: Oleksandr Derechei
tags: [messaging, decoupling, throughput, backpressure]
status: stable
aliases: [queue-based load leveling, load leveling, queue-based load levelling, load levelling, burst buffer]
solves: [traffic spikes for ten minutes and my service falls over even though it could handle the volume overall, a marketing email goes out and the whole site melts for an hour, my workers cannot keep up at peak but sit idle the rest of the day, the database only writes so fast but requests arrive in huge bursts, when the image processor is down every incoming upload is just lost]
asks: ["How do I accept every signup during a rush, hand back a receipt, and finish the work later?", What is the approach where sudden work waits in a line so the servers behind it see a steady flow?, Too many orders come in at once; can they wait in line until my system gets to them?, Ingress peaks at 100 writes a second but Postgres sustains 20; should a durable broker sit between them?]
favourite: true
---

# Queue-Based Load Leveling

A queue sits between producers and consumers, absorbing a sudden burst of requests so the consumer can keep draining it at a steady, sustainable pace instead of buckling under the spike.

## What it is
<!--meta block=description-->

A burst of ten minutes' traffic arriving in one minute exhausts threads and connections, though the database could finish the work if it were spread out. A durable queue between callers and workers lets the arrival rate and the processing rate differ, at the cost of an answer that comes later.

## Explained
<!--meta block=explain-->

Queue-based load leveling puts a durable waiting line between the callers who send work and the workers who do it, so a burst no longer has to be handled the moment it arrives. A caller writes its request to the queue and gets a receipt. Workers take the next one when free. The line changes when the work happens, never how much there is, so the workers' speed still sets total throughput. Order processing, webhook receivers and log ingestion all work this way. Choose it over a [rate limiter](rate-limiter.md) when you want to keep every request and the caller does not need the result now. A limiter drops the excess, and a queue holds it.

- **Receipt, not result.** Give callers a way to ask later how the work went.
- **Critical store.** The queue holds your work, so plan its capacity and durability.
- **Overload only delays.** Cap the queue depth and refuse above it.
- **Redelivery and order.** Make workers safe to repeat, and send related messages to one worker with a shared key.

**Example.** A campaign email sends 60,000 signups in 10 minutes, which is 100 a second. The database accepts 20 writes a second. Without a queue, 80 a second wait in held threads until the service runs out and fails. With a queue, all 60,000 are accepted and each caller gets a receipt at once. After the burst, 48,000 are still waiting and the workers need 40 more minutes to drain them, so the last customer's confirmation arrives about 50 minutes in. That wait is the cost. Add workers and a database that takes 100 writes a second, and the line stays near empty.

## How it works
<!--meta block=structure-->

```mermaid caption="How does ten minutes of traffic arriving in one reach a consumer whose ceiling does not move? Steps 1–3 are the whole happy path: the burst becomes queue depth rather than load, and a worker takes the next message only when it is free to. The dotted edges are the two ways out. At its bound the buffer refuses the producer instead of growing. A message that exhausts its redeliveries moves aside, so it cannot block the ones behind it."
flowchart LR
    Prod["Producer — API or webhook receiver"]
    Q[("Durable work buffer — bounded depth")]
    subgraph Level["Fixed capacity — drains only as fast as the ceiling allows"]
        Worker["Consumer workers"]
        Sink[("Rate-limited vendor or write-bound store")]:::ext
    end
    DLQ[("Dead-letter queue")]
    Prod -->|"1 enqueue, get a receipt back"| Q
    Q -->|"2 hand the next message to a free worker"| Worker
    Worker -->|"3 do the work inside the ceiling"| Sink
    Q -.->|"buffer at its bound: refuse, 429 + Retry-After"| Prod
    Worker -.->|"redelivery limit hit"| DLQ
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How does a burst reach a fixed-rate consumer without loss — and what happens when the buffer itself fills? The queue absorbs the backlog; a bounded queue sheds only once it is full."
sequenceDiagram
    autonumber
    participant P as Producer
    participant Q as Bounded Queue
    participant C as Consumer
    Note over P: burst arrives faster than C drains
    alt backlog below capacity
        P->>Q: enqueue message
        Q-->>P: accepted
    else queue full
        P--xQ: enqueue rejected
        Q-->>P: backpressure / 429
    end
    loop drain at a sustainable pace
        C->>Q: dequeue next
        Q-->>C: message
    end
```

## Variations
<!--meta block=variations-->

- **Bounded queue** — Cap the depth and refuse once full, so an [unbounded backlog](../../../hazards/unbounded-queue.md) cannot become the outage.
- **[Competing Consumers](../../messaging/competing-consumers.md)** — Run several consumer instances draining the same queue in parallel. The producer side does not change.
- **[Autoscaling](../routing/autoscaling.md)** — Scale the number of consumers on backlog per consumer or on the age of the oldest message, so the backlog itself drives added capacity. Cap the fleet at the downstream limit.
- **[Priority queue](../../messaging/priority-queue.md)** — Give latency-sensitive messages a lane that skips the backlog, while bulk or best-effort work waits behind it.
- **[Dead-letter queue](../../messaging/dead-letter-channel.md)** — Move a message aside after repeated failures, so one poison message cannot block the rest.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Smooths bursty, unpredictable traffic** into a steady load the consumer can actually sustain.
- **Producers and consumers scale, deploy, and fail independently** — the queue is the only coupling.
- **A durable queue survives a consumer outage**, so work waits instead of being dropped, for as long as retention and storage allow.
- **Simple to reason about** — one component does all of the leveling.

### Cons
<!--meta polarity=con-->

- **Introduces asynchrony** — a caller can no longer assume an immediate result.
- **The queue becomes a critical, stateful dependency** that needs its own capacity and durability planning.
- **Under sustained overload** an unbounded backlog just delays the failure instead of preventing it — bound the depth and shed above it with a [rate limiter](./rate-limiter.md), or push the refusal upstream as [backpressure](../../concurrency/backpressure.md).
- **Consumers must tolerate redelivery** — they must be [idempotent](../../messaging/idempotency.md), since most queues redeliver a message on a failed or timed-out ack.
- **Ordering is not free**: several consumers draining one queue finish out of order, so work that depends on sequence needs a partition key that pins related messages to one consumer. That key caps how far you can parallelize.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Arrival rate spikes far above the average**, while consumer capacity is comparatively fixed.
- **The work can be processed asynchronously** — the caller does not need the result inline.
- **You would rather buffer legitimate traffic** through a spike than shed or reject it.

### Avoid when
<!--meta polarity=avoid-->

- **Callers need a synchronous response** and cannot tolerate queueing delay. Call directly with a timeout, or use [Rate Limiter](./rate-limiter.md) or [Backpressure](../../concurrency/backpressure.md) to refuse overload at the edge.
- **Load is steady and predictable** — a queue adds a component for no leveling benefit.
- **Average load exceeds capacity** — a queue cannot fix arrivals that outrun the workers all day; it only delays the failure. Add throughput instead, with [Autoscaling](../routing/autoscaling.md), up to what the downstream store accepts.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A webhook receiver that answers with a receipt** — Your receiver writes each incoming event to a durable queue and returns a receipt at once. Workers drain it at the pace the database accepts, so a burst waits in line. The queue redelivers on a failed ack, so the worker records each event id in the same transaction as the work, keyed unique, and two racing copies apply once.

  ```typescript
  async function handle(msg: Message): Promise<void> {
    if (await processed.has(msg.eventId)) {
      await msg.ack(); // redelivered: already applied
      return;
    }
    await db.transaction(async (tx) => {
      await applyEvent(tx, msg.body);
      await tx.insert("processed", { id: msg.eventId });
    });
    await msg.ack();
  }
  ```

- **A bounded queue that refuses above its cap** — You set the cap at the drain rate times the longest wait a caller accepts, and refuse new work once full. Sustained overload turns into fast refusals at the edge, through a [rate limiter](rate-limiter.md) or [backpressure](../../concurrency/backpressure.md).

- **Order processing keyed by customer** — Several [competing consumers](../../messaging/competing-consumers.md) drain one order queue, so throughput rises with each worker. Orders for one customer must apply in sequence, so you route them by a customer key to one consumer. Different customers still run in parallel, up to the key count.

- **Consumers that scale on backlog age, with a ceiling** — You [autoscale](../routing/autoscaling.md) the worker fleet on the age of the oldest message, so a growing backlog adds capacity. You cap the fleet at the write rate the downstream store accepts and add a cooldown.

### Bad
<!--meta polarity=bad-->

- **Queueing a call the user is waiting on** — A search request needs its result in the same response. Putting a queue in front of it adds a wait the caller cannot use, and the caller still holds the connection. You gain no leveling and lose latency. Call the service directly with a timeout, or refuse overload at the edge with a [rate limiter](rate-limiter.md).
- **An unbounded queue under sustained overload** — Arrivals stay above what the workers can finish, hour after hour. The queue accepts everything, so the backlog grows until memory or retention runs out, and the oldest work is lost or hours late. A queue changes when work happens, never how much there is. This is the [unbounded queue](../../../hazards/unbounded-queue.md) hazard: cap the depth, refuse above it, and add capacity.
- **A worker that is not safe to repeat** — A payment worker charges the card, then times out before its ack. The queue redelivers the message to another worker, and the customer is charged twice. Most queues redeliver on a failed or timed-out ack, so this is the normal path, not a rare one. Send the message id as the charge's [idempotency](../../messaging/idempotency.md) key, so the provider applies a repeat once.
- **One poison message at the head of the line** — A malformed message fails every time a worker takes it. The queue keeps redelivering it, and every message behind it waits. One bad record stops the whole queue. Move a message aside after repeated failures to a [dead-letter channel](../../messaging/dead-letter-channel.md), so the rest keeps draining.

## Use cases
<!--meta block=usecases-->

- **Signup or order bursts from a campaign** — An email or a sale sends ten minutes' traffic in one minute, while the database takes a fixed write rate. A queue keeps every request and drains the burst after it ends.
- **Webhook and event receivers** — Events arrive from another system in bursts. You accept each event, queue it and return a receipt at once, so the sender is not held while your workers process at their own pace.
- **Log and metrics ingestion** — Ingest traffic spikes far above its average while the storage backend writes at a steady rate. A durable queue in front of it absorbs the spike, as in the [metrics monitoring](../../../designs/metrics-monitoring.md) design.
- **Calls to a vendor with a fixed rate limit** — A third-party API, not your own capacity, sets the throughput ceiling. You queue requests ahead of it and drain at the vendor's allowed rate, so a burst never trips its limit. The [persona identification](../../../designs/persona-identification.md) design works this way.
- **Heavy work on the request-answering tier** — Video transcoding, report builds or image resizing slow the web tier that answers users. You hand that work to a queue and a worker fleet sized to the mean, so the front end stays fast. See [busy front end](../../../hazards/busy-front-end.md).
- **Bidding or booking at a deadline** — Every user acts in the final seconds of an auction or a ticket sale. A queue turns that spike into a steady flow the booking path can survive. Each caller gets a receipt and learns the outcome later, so it fits only if a short wait is acceptable. See the [online auction](../../../designs/online-auction.md) design.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a bounded queue ahead of a rate-limited vendor"
interface Task { id: string; flowId: string; personaId: string; type: "verify_id"; }

class LevelingQueue {
  // in-memory for illustration; use a durable broker with acks in production
  private buffer: Task[] = [];
  constructor(private readonly maxDepth = 10_000) {}

  enqueue(task: Task): void {
    if (this.buffer.length >= this.maxDepth) throw new Error("queue full — shed this request");
    this.buffer.push(task); // absorbs the burst, doesn't process it
  }
  dequeue(): Task | undefined { return this.buffer.shift(); }
}

// Producer: a client onboards a batch of personas. Accept, enqueue, answer now.
async function startVerification(queue: LevelingQueue, personaId: string) {
  const flowId = crypto.randomUUID();
  queue.enqueue({ id: crypto.randomUUID(), flowId, personaId, type: "verify_id" });
  return { flowId, state: "pending" }; // the vendor call happens later
}

// Consumer: the ceiling is idVendor's rate limit, not this system's capacity.
const deadLetter: Task[] = []; // parked tasks, outside the bounded buffer
async function idWorker(queue: LevelingQueue, permitsPerSecond: number, maxAttempts = 3) {
  const intervalMs = 1000 / permitsPerSecond;
  while (true) {
    const task = queue.dequeue();
    if (!task) { await sleep(50); continue; }
    for (let attempt = 1; ; attempt++) {
      try { await idVendor.verify(task.flowId, task.personaId); break; }
      catch {
        // retry in place, then park: re-enqueueing into a full buffer would throw and drop the task
        if (attempt === maxAttempts) { deadLetter.push(task); break; }
        await sleep(intervalMs);
      }
    }
    // steady pace, independent of arrival rate; the real rate is a little below
    // permitsPerSecond by the call latency
    await sleep(intervalMs);
  }
}
```

## In the wild
<!--meta block=wild-->

- **Amazon Simple Queue Service (SQS)** — generally available since 2006; producers enqueue and return at once, and consumers poll at their own rate. {#wild-amazon-sqs}
- **Apache Kafka** — open-sourced 2011; a replayable partitioned log absorbs ingest bursts while each consumer group reads at its own pace. {#wild-kafka}
- **Celery** — 1.0 in 2010; a Python web request hands a task to a Redis or RabbitMQ broker and returns, and workers run it later. {#wild-celery}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Queue depth bound** — The backlog after which the producer sheds or redirects, so the buffer cannot itself become the outage. Set it to the wait callers accept times the drain rate: callers who accept 40 minutes at 20 a second allow 48,000, the backlog in the example.
- **Consumer concurrency** — How many consumers drain the queue in parallel, the main dial on sustained throughput until the downstream store or the partition-key count caps it.
- **Visibility / ack timeout** — How long a dequeued message stays hidden from other consumers before it is redelivered (SQS VisibilityTimeout, ack deadline). Start at a high percentile (p99) of measured processing time plus margin, and extend it by heartbeat for long tasks. SQS defaults to 30 s, allows up to 12 hours and extends with `ChangeMessageVisibility`. A Kafka classic consumer group has no visibility timeout: a consumer that exceeds `max.poll.interval.ms` (default 300,000 ms) leaves the group and its partitions move. Kafka share groups, production-ready since 4.2, lock each record for `share.record.lock.duration.ms` (default 30 s) and redeliver it when the lock expires. Celery on a Redis broker redelivers after a `visibility_timeout` of 1 hour by default. Its `acks_late` alone still acks a task whose worker process was killed; `task_reject_on_worker_lost` redelivers it, and `task_time_limit` caps one run. Watch redelivery after each deploy.
- **Batch / prefetch size** — How many messages a consumer takes per fetch (SQS max messages, Kafka max.poll.records, Celery prefetch multiplier). Bigger batches raise throughput and put more work at risk on a crash.
- **Dead-letter policy** — How many failed deliveries a message gets before it is moved aside (maxReceiveCount, redrive), so one poison message cannot hold up the queue behind it.
- **Retention and storage** — How long the broker keeps a message and how much it will hold — the real limit on how long consumers may be down before work is lost.
- **Consumer rate cap** — A pace or permit limit per consumer or fleet, set to the downstream ceiling, so extra consumers cannot move the overload to the store the queue protects.
- **Message expiry (TTL)** — How old a message may get before it is dropped or parked, so the drain is not spent on requests nobody still wants.

### Signals to watch
<!--meta polarity=signal-->

- **Backlog depth** — Messages waiting, per queue (Kafka consumer lag: log-end offset minus committed offset). Rising depth means consumers are behind arrivals right now.
- **Age of oldest message** — How long the head of the queue has waited (ApproximateAgeOfOldestMessage, consumer lag in time). This, not depth, is the latency a caller feels. Alert when it passes a set fraction of the wait callers tolerate.
- **Enqueue rate against dequeue rate** — Sustained divergence is overload the buffer is only postponing.
- **Dead-letter depth** — Messages that exhausted their deliveries. A rising count is a poison message or a broken consumer path, never routine.
- **Redelivery rate** — How often messages come back for another attempt — the load consumers are re-doing, and the pressure on their idempotency.

### Failure modes under load
<!--meta polarity=failure-->

- **Backlog only delays the failure** — Under sustained overload an unbounded queue grows, adds latency to everything behind it, and can exhaust broker storage instead of preventing the outage.
- **Redelivery double-processing** — A failed or timed-out ack redelivers, so a consumer that is not idempotent does the same work twice — a second charge, a second email.
- **Visibility timeout mistuned** — Set below real processing time it hands a live message to a second consumer; set far above it, a crashed consumer leaves its message untouched for that whole window.
- **Poison message with no dead-letter** — A message that always fails retries forever and, on an ordered partition, blocks everything behind it.
- **Recovery slower than the outage** — A backlog built over an hour needs consumer headroom above arrival rate to clear. At exactly arrival rate it never drains, and the queue stays full long after the spike has passed. Drain time is backlog ÷ (consumer rate − arrival rate): with arrivals stopped, 48,000 ÷ 20 a second is 2,400 s, the example's 40 minutes. Size consumers so this fits the recovery time the business expects.
- **Autoscale past the downstream ceiling** — Consumers added on queue depth overload the store the queue was protecting. The consumer rate cap and a cooldown prevent it.

### Readiness checklist
<!--meta polarity=check-->

- Consumers were tested by delivering the same message twice on purpose, and the second delivery changed nothing
- The full-queue path has an answer a caller can act on — a rejection with a retry hint, not a timeout
- Alerts fire on the age of the oldest message as well as depth; depth alone is normal at peak and fatal when consumers are stopped
- The dead-letter queue has an owner and a route back into processing, so parked messages are read rather than counted
- Broker retention and storage were sized for the longest consumer outage the team is prepared to survive
- A drill filled the queue to its bound and drained it, and the drain rate cleared the backlog inside the time the business expects
- Every caller has a documented route to the outcome — a status record, a callback or a poll — because the API is no longer synchronous

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Handling Spikes](../../../themes/spike-handling.md) — Absorb the burst in a queue, so consumers meet it at their own pace instead of falling over in it. {#fluency-spike-handling}
- [Scaling Writes](../../../themes/scaling-writes.md) — Buffer write bursts in a queue to smooth load, so the store sees a steady rate rather than a spike. {#fluency-scaling-writes}
- [Long-Running Tasks](../../../themes/long-running-tasks.md) — Absorb bursts so workers aren't overwhelmed — what grows under pressure is the backlog, not the failure count. {#fluency-long-running-tasks}
- [Workload Composition](../../../themes/workload-composition.md) — Return to the caller before the write lands {#fluency-workload-composition}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Autoscaling](../routing/autoscaling.md) — Level with a queue while capacity catches up
- [Competing Consumers](../../messaging/competing-consumers.md) — Many consumers drain the leveling queue
- [Batching](../../concurrency/batching.md) — The buffered work drains in batches to cut per-item overhead
- [Asynchronous Request-Reply](../routing/async-request-reply.md) — A 202 with a status resource is how the caller is told its request is buffered rather than done
- [Web-Queue-Worker](../../architecture/web-queue-worker.md) — The web-queue-worker shape is load levelling promoted to the architecture of the whole application.
- [Priority Queue](../../messaging/priority-queue.md) — Add priority classes when the buffered work is not all worth the same
- [Polling Consumer](../../messaging/polling-consumer.md) — The steady drain rate of a polling consumer is what levels the load
- [Dead Letter Channel](../../messaging/dead-letter-channel.md) — Parks a message that keeps failing so it cannot block the queue behind it.
- [Thread Pool](../../concurrency/thread-pool.md) — A thread pool is a common in-process consumer of the leveled queue
- [Scheduling](../../concurrency/scheduling.md) — A scheduler releases queued work at a steady rate
- [Fan-Out](../../messaging/fan-out.md) — Fan-out puts one levelling queue in front of each consumer.

**Alternative to**

- [Backpressure](../../concurrency/backpressure.md) — Absorb the burst vs. signal senders to slow down
- [Rate Limiter](./rate-limiter.md) — Shed excess vs. buffer it
- [Load Shedding](./load-shedding.md) — Absorb the burst when the work is deferrable, rather than refusing it outright
- [Token Bucket](./token-bucket.md) — Queues bursts instead of refusing them at a token bucket

**Has variant**

- [Leaky Bucket](./leaky-bucket.md) — Leaky bucket adds a fixed output rate and a bounded queue to the idea of a queue between sender and worker.

**Specializes**

- [Producer-Consumer](../../concurrency/producer-consumer.md) — Producer-consumer with a durable buffer to absorb bursts

**Requires**

- [Idempotency](../../messaging/idempotency.md) — At-least-once redelivery makes consumer idempotency mandatory

**Composed of**

- [Message Queue](../../messaging/message-queue.md) — A queue is what levels the load

**Prevents**

- [Noisy Neighbour](../../../hazards/noisy-neighbour.md) — Bursts hit the shared resource directly when nothing absorbs them
- [Thundering Herd](../../../hazards/thundering-herd.md) — Buffers a concurrency spike the consumer cannot take at once
- [Busy Front End](../../../hazards/busy-front-end.md) — Moves resource-hungry work off the tier answering requests, and flattens the spike on the way

**Exposed to**

- [Unbounded Queue](../../../hazards/unbounded-queue.md) — Its buffer absorbs bursts, so with no depth cap it can grow until memory runs out.
- [Poison Message](../../../hazards/poison-message.md) — Without an attempt limit and a dead-letter queue, one bad message blocks an ordered queue or keeps taking a worker

**Demonstrated by**

- [Ad Click Aggregator](../../../designs/ad-click-aggregator.md) — a durable queue between producer and consumer absorbs bursts and decouples ingest from processing
- [Metrics & Monitoring](../../../designs/metrics-monitoring.md) — it is textbook queue-based load leveling shielding a backend from ingest spikes
- [Facebook Post Search](../../../designs/fb-post-search.md) — the design uses a queue to level a spiky 19,700-post/s peak write load against finite ingestion capacity
- [Uber](../../../designs/uber.md) — putting a buffer between a spiky producer and a fixed-capacity consumer is precisely queue-based load leveling
- [LeetCode](../../../designs/leetcode.md) — a queue between the application programming interface (API) and the workers smooths a traffic burst into steady downstream throughput
- [ChatGPT](../../../designs/chatgpt.md) — a spiky producer feeding a scarce, steady-throughput consumer through a buffer is the textbook case for queue-based load leveling
- [Ticketmaster](../../../designs/ticketmaster.md) — the waiting queue turns a traffic frenzy into a steady trickle the booking path can survive — queue-based load levelling
- [YouTube](../../../designs/youtube.md) — A transcode fleet capped at half its peak is what the levelling queue buys
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — a queue that absorbs bursts, drawn together with the admission control that handles the overload it cannot

**Implemented by**

- [Messaging & Eventing](../../../capabilities/messaging.md) — The canonical reason to put a managed queue in the path.
- [Message brokers & streams](../../../comparisons/message-brokers.md) — Which buffer product to put between producer and consumer.

<!-- relationships:end -->
