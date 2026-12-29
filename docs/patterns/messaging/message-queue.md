---
title: Message Queue
description: "Point-to-point channel, each message handled by one consumer at a time"
area: messaging
owner: Oleksandr Derechei
tags: [messaging, decoupling, asynchrony, durability]
status: stable
aliases: [queue, MQ, work queue, task queue, job queue, point-to-point queue]
solves: [my API call blocks for 30 seconds waiting on work that could happen later, when the worker box is down the requests that came in are just gone, a traffic spike overwhelmed my processing service and it fell over, work that was accepted right before a crash vanished without a trace, the thing producing work is way faster than the thing doing it]
asks: [How do I let my web request return right away and have a background worker finish the job later?, What do you call a durable buffer between services where each item is picked up by just one worker?, How can I save up jobs in a waiting line so my program does them when it has time?, Signups spike to 100 per second but email handles 40; how do we buffer them durably with acknowledgements and redelivery?]
---

# Message Queue

A point-to-point channel that holds each message until one consumer has processed it — decoupling producer from consumer in both time and pace.

## What it is
<!--meta block=description-->

Without a queue, a producer that calls a slow or down consumer blocks, and a burst becomes failures. A **message queue** is a durable channel between them. The producer adds a message and moves on, and the queue holds it until a consumer takes it. Each message goes to one consumer at a time, and is redelivered until a consumer acknowledges it.

## Explained
<!--meta block=explain-->

Use a message queue when the caller does not need the answer now. The producer no longer waits for the consumer to be up or fast. A burst becomes a backlog that drains instead of a failure. A crash loses nothing once the queue's server (the broker) has stored the message, until its retention period (how long it keeps unconsumed messages) ends. Choose a [publish-subscribe](./pubsub.md) topic instead when every interested party needs the message, not just one.

- **Duplicates.** Delivery is at-least-once, so make each handler safe to repeat.
- **Waiting.** Messages wait, so alert on the age of the oldest waiting message.
- **Harder tracing.** The path is indirect, so stamp each message with a correlation id (one token shared by a whole operation).
- **Broker upkeep.** You must run the broker and keep it available.

**Example.** A launch sends 100 signups a second for 60 s, and the email service sends 40 a second. A direct call fails 60 requests a second at once. With a queue, the form answers in milliseconds and the backlog grows by 60 a second: 3,600 messages after the minute. When arrivals fall to 20 a second, the queue drains at 40 - 20 = 20 a second, which takes 180 s. The cost is delay. The last signup of the burst waits behind 3,600 messages at 40 a second, so its email arrives 90 s late.

## How it works
<!--meta block=structure-->

```mermaid caption="How does the work survive a worker that dies mid-job? Step 1 returns as soon as the broker has stored the message; between 2 and 3 the message is hidden from every other consumer, so exactly one worker holds it. If the ack never comes the lease expires and the message goes out again. Step 4 can therefore run the same work twice. Step 5 catches the message that fails every time."
flowchart LR
    P["Checkout service"]
    subgraph Lease["One in-flight visibility window"]
        Q[("Order queue")]
        C["Fulfilment worker"]
    end
    C2["Second worker"]
    DLQ[("Dead-letter queue")]:::ext
    P -->|"1 enqueue, returns on broker ack"| Q
    Q -->|"2 deliver, hide from others"| C
    C -->|"3 ack, message deleted"| Q
    Q -->|"4 lease expired, no ack"| C2
    Q -->|"5 after N failed attempts"| DLQ
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens to a message when the consumer holding it crashes? The producer never waits on the consumer. Delivery is typically at-least-once: a dequeued message stays hidden while a consumer works it, and if it's never acknowledged, the next consumer to poll gets it again."
sequenceDiagram
    autonumber
    participant P as Producer
    participant Q as Queue
    participant C as Consumer A
    participant C2 as Consumer B
    P->>Q: enqueue message
    Q-->>P: stored, ack
    C->>Q: poll for next message
    Q->>C: deliver, mark invisible
    alt processed successfully
        C->>Q: ack
        Q->>Q: delete message
    else consumer crashes before ack
        C--xQ: ack never arrives
        Note over Q: visibility timeout expires
        C2->>Q: poll for next message
        Q->>C2: redeliver message
    end
```

## Variations
<!--meta block=variations-->

- **[Competing Consumers](./competing-consumers.md)** — Run a pool of consumer instances against the same queue to raise throughput. The queue hands any one message to only one of them at a time.
- **Visibility timeout / lease-based redelivery** — A dequeued message is hidden, not deleted, until the consumer acknowledges it. If the lease expires without an ack, another consumer picks it up. This is the basis of at-least-once delivery.
- **[Dead Letter Channel](./dead-letter-channel.md)** — A message that fails past a retry limit moves to a separate channel. It no longer blocks the queue or returns forever.
- **First-in-first-out (FIFO) or standard queues** — FIFO queues keep strict order within a group and drop duplicate sends inside a time window. They cost throughput, and consumers still need idempotency. Standard queues favor throughput and tolerate occasional reordering or duplicates.
- **[Claim Check](./claim-check.md)** — Store a large payload externally and put only a reference in the message. The message then stays under the broker's size limit, and the broker moves no bulk data.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Decouples producer and consumer lifecycles** — either can be down without losing submitted work, until the queue's retention ends.
- **Absorbs bursts**, turning spiky arrival rates into a steady, sustainable consumer load.
- **Consumers scale horizontally against one queue** without any change to producers.
- **Durable persistence protects in-flight work across crashes** and restarts.

### Cons
<!--meta polarity=con-->

- **Introduces a broker as new infrastructure** to run, monitor, and keep highly available.
- **Adds end-to-end latency versus a direct call** — a message waits in the backlog until a consumer is free. Under a burst, that wait is most of the delay.
- **At-least-once delivery pushes** [idempotency](./idempotency.md) onto every consumer, or duplicates cause real damage.
- **Flow becomes indirect**: tracing a message's path is harder than following a synchronous call stack.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Producer and consumer run at different speeds**, or should not need to be online at the same time.
- **You need to absorb bursts** and let consumers process at a controlled, sustainable rate.
- **Submitted work must survive** a crash between being accepted and being processed.

### Avoid when
<!--meta polarity=avoid-->

- **The caller needs an immediate, synchronous response** — a queue adds latency instead of removing it.
- **Every interested party must see every message** — that is broadcast, reach for [Publish-Subscribe](./pubsub.md) instead.
- **Producer and consumer are in the same process** — a plain function call or in-memory channel is simpler.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Acknowledge only after the work is done** — Your email consumer takes a signup message, sends the email, then acknowledges it. If the consumer crashes or runs past its lease, another consumer picks the message up. The signup is not lost while the broker still holds it. Record each processed message id and skip a repeat, as [idempotency](idempotency.md) describes. One email still repeats after a crash between send and record, or when the lease ends during the send.

  ```typescript
  async function handle(msg: Message): Promise<void> {
    if (await processed.has(msg.id)) {
      await queue.ack(msg); // a repeat: do nothing twice
      return;
    }
    await sendWelcomeEmail(msg.body.userId);
    await processed.add(msg.id);
    await queue.ack(msg); // ack last, so a crash means redelivery
  }
  ```

- **A pool of workers on one queue** — Signups arrive at 100 a second, and one email worker sends 40 a second. Start three workers against the same queue and the pool sends 120 a second, so the backlog stops growing. The queue hands each message to one worker at a time, and the producers change nothing. This is [competing consumers](competing-consumers.md).

- **An attempt limit and a dead-letter route** — One malformed message makes the handler throw on every delivery. Without a limit, it returns to the queue forever and burns consumer time on each pass. Set an attempt limit and move the message to a [dead letter channel](dead-letter-channel.md) once it is reached. The main queue keeps flowing. Alert when the dead letter channel holds a message.

- **Alerting on the age of the oldest message** — For one minute, 100 signups a second arrive and 40 emails a second go out. Depth alone does not show how late an email is; the age of the oldest message does. It is 36 s when the burst ends, and 90 s when the last signup reaches the front. Alert on that age against the delay your users accept, so a slow drain pages you before retention expires the work.

### Bad
<!--meta polarity=bad-->

- **A queue in front of a call the user waits on** — A checkout page needs a price before it can show the total. You route the price lookup through a queue. The page now waits for the message to reach a consumer and for a reply to come back. Under a burst, that wait grows with the backlog. A queue adds latency to a caller that needs the answer now, so make a direct call instead.
- **A queue where every service needs every event** — Billing and analytics both read order events from one queue. The queue hands each message to one consumer, so each service sees only part of the orders, and both totals are wrong. Use a [publish-subscribe topic](pubsub.md) when every interested party must see every message.
- **A consumer that charges a card on every delivery** — A payment consumer charges the card, then crashes before it acknowledges. The lease expires, the message goes out again, and a second consumer charges the card again. Delivery is at-least-once, so a handler that is not safe to repeat turns a crash into a double charge. Send the message id as the charge's idempotency key, so the payment side refuses the repeat.
- **A broker between two parts of one process** — One module hands work to another module in the same process through a networked broker. You now run and monitor a broker for a hop a function call already made. Use a function call or an [in-memory channel](../concurrency/channels.md), and keep the queue for work that crosses processes.

## Use cases
<!--meta block=usecases-->

- **Fan-out after a post is written** — A post write must return fast, but pushing the post into every follower's feed is slow and bursty. Put a post-created job on a queue and let fan-out workers consume it, as in [Facebook news feed](../../designs/fb-news-feed.md) and [Instagram](../../designs/instagram.md).
- **Separate stages of a crawler** — Fetching pages and parsing them slow down and fail for different reasons. Two queues, one per stage, as in the [web crawler](../../designs/web-crawler.md) design, let each stage retry and scale without stalling the other.
- **A spiky producer and a fixed-rate consumer** — Requests arrive in bursts, but the consumer handles a fixed number per second. A queue between them, as in the [ChatGPT](../../designs/chatgpt.md) design, turns the burst into a backlog. You pay for it in wait time, so size the consumers against the delay users accept.
- **Work that must run at a set time** — A [job scheduler](../../designs/job-scheduler.md) stores each run in a database. It queues the run a few minutes early, and the queue hides the message until the exact time. Do not queue a run far ahead, because a broker can cap the delay: Amazon SQS allows 15 minutes at most.
- **Bids that must not be lost or reordered** — An [online auction](../../designs/online-auction.md) takes bids through a durable queue. The auction id is the order group. A bid accepted before a crash is still processed after it, and bids on one auction keep arrival order. Strict order costs throughput, and the consumer still needs idempotency.
- **A metrics write path** — Agents send metrics faster than storage can write them at peak. In [metrics monitoring](../../designs/metrics-monitoring.md) the write path feeds a durable log read by one consumer group, so it acts as a queue. Storage drains it at its own pace, so a slow storage tier loses no data points unless the backlog outlasts the log's retention.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal queue with visibility timeout"
interface Message<T> { id: string; body: T; visibleAt: number } // 0 means visible now

class MessageQueue<T> {
  private messages: Message<T>[] = [];
  private inFlight = new Map<string, Message<T>>();

  enqueue(body: T): void {
    this.messages.push({ id: crypto.randomUUID(), body, visibleAt: 0 });
  }

  dequeue(visibilityMs = 30_000): Message<T> | undefined {
    const now = Date.now();
    for (const [id, m] of this.inFlight) {
      if (m.visibleAt <= now) { // lease expired with no ack: redeliver
        this.inFlight.delete(id);
        this.messages.push(m);
      }
    }
    const msg = this.messages.find((m) => m.visibleAt <= now);
    if (!msg) return undefined;
    this.messages = this.messages.filter((m) => m !== msg);
    msg.visibleAt = now + visibilityMs; // hidden until ack or lease expiry
    this.inFlight.set(msg.id, msg);
    return msg;
  }

  ack(id: string): void {
    this.inFlight.delete(id); // processed successfully, gone for good
  }

  nack(id: string): void {
    const msg = this.inFlight.get(id);
    if (msg) { msg.visibleAt = 0; this.messages.push(msg); } // visible again now
    this.inFlight.delete(id);
  }
}
```

## In the wild
<!--meta block=wild-->

- **RabbitMQ** — Open-source broker since 2007; holds each message until the consumer sends `basic.ack`, and a dead-letter exchange catches rejected ones. {#wild-rabbitmq}
- **Amazon SQS** — A received message stays hidden for a visibility timeout. FIFO queues order per message group and drop duplicates sent within 5 minutes. {#wild-amazon-sqs}
- **Apache Artemis** — Java Message Service (JMS) broker, split from ActiveMQ in 2025. Redelivery delay can grow, and a dead-letter address takes messages that keep failing. {#wild-artemis}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Visibility timeout (message lease)** — How long a dequeued message stays hidden before redelivery (`VisibilityTimeout` in SQS). Set it above the slowest processing time, or extend it with a heartbeat (a periodic call that renews the lease). Too long delays recovery after a crash.
- **Consumer prefetch / concurrency** — How many unacknowledged messages one consumer holds in flight (`basic.qos` in RabbitMQ); caps memory and spreads load across the pool.
- **Max receive count before dead-lettering** — Failed delivery attempts before a message moves to a dead-letter channel (`maxReceiveCount` in an SQS redrive policy). Pick a count whose total retry delay outlasts a typical transient fault.
- **Message retention / time to live (TTL)** — How long an unconsumed message survives before the broker discards it. SQS `MessageRetentionPeriod` allows at most 14 days.
- **Consumer pool size** — Number of competing consumers draining one queue.

### Signals to watch
<!--meta polarity=signal-->

- **Queue depth (backlog)** — Messages waiting to be consumed; the primary saturation signal. Depth divided by dequeue rate is how long the newest message waits; depth divided by dequeue minus enqueue rate is the time to drain.
- **Age of oldest waiting message** — How long the front of the queue has waited to be picked up. Set the alert from the latency target of the work.
- **Dead-letter and redelivery rate** — Messages diverted or redelivered per interval; a rise flags poison messages or failing consumers.
- **Enqueue against dequeue rate** — Whether consumers are keeping pace with producers.

### Failure modes under load
<!--meta polarity=failure-->

- **Poison message** — A message that always fails is redelivered each cycle and ties up a consumer until it hits the dead-letter threshold.
- **Lease shorter than processing time** — The visibility timeout expires mid-work, a second consumer takes the same message, and it runs twice.
- **Backlog runaway** — Sustained enqueue above consumer capacity grows depth and latency. Retention or broker limits then discard messages unprocessed. Cap depth or age and slow producers.
- **Duplicate delivery** — At-least-once redelivery double-applies non-idempotent side effects.

### Readiness checklist
<!--meta polarity=check-->

- Consumers are idempotent — dedupe on message id or a key from the work itself, such as an order id
- A dead-letter channel is configured with a bounded retry count
- Visibility timeout exceeds worst-case processing, or the consumer extends the lease with a heartbeat
- Queue depth and oldest-message age are alerted, not just graphed
- Load test confirms consumers drain faster than sustained peak enqueue rate

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [System Design Interview](../../themes/system-design-interview.md) — Decouple services and absorb bursts {#fluency-system-design-interview}
- [Streaming](../../themes/streaming.md) — Buffer and decouple stream stages {#fluency-streaming}
- [Long-Running Tasks](../../themes/long-running-tasks.md) — Hand the work off to a durable queue {#fluency-long-running-tasks}
- [Data Platform](../../themes/data-platform.md) — Work in flight, as distinct from state at rest {#fluency-data-platform}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Outbox](../distributed/coordination/outbox.md) — A relay drains the outbox to the broker
- [Inbox](../distributed/coordination/inbox.md) — Source of messages; broker must support acknowledgement
- [Producer-Consumer](../concurrency/producer-consumer.md) — The queue is the buffer between them
- [Actor Model](../concurrency/actor-model.md) — Each actor has a mailbox queue
- [Asynchronous Request-Reply](../distributed/routing/async-request-reply.md) — A queued job reports back to its caller through a status resource
- [Claim Check](./claim-check.md) — Keep large payloads out of the queue
- [Message Router](./message-router.md) — Queues are the channels a router reads from and writes to
- [Prefer Managed Services](../../principles/managed-services.md) — A hosted broker is queueing without the operational commitment
- [Polling Consumer](./polling-consumer.md) — A queue holds messages until a polling consumer asks for them
- [Fallback](../distributed/resilience/fallback.md) — A queue holds a failed write until it can be tried again, within the queue's retention.
- [Idempotency](./idempotency.md) — Delivery is at least once, so every consumer must be safe to run twice on one message.
- [Scheduling](../concurrency/scheduling.md) — Per-message delay lets a queue schedule work, up to the broker's delay limit
- [Backpressure](../concurrency/backpressure.md) — A bounded queue pushes back on producers when the backlog grows
- [Sequential Convoy](./sequential-convoy.md) — FIFO message groups keep order inside a group
- [Retry with Backoff](../distributed/resilience/retry-backoff.md) — Redelivery retries with a growing delay before dead-lettering

**Alternative to**

- [Channels](../concurrency/channels.md) — A message queue survives restarts and spans machines
- [Workflow Orchestration](../distributed/coordination/workflow-orchestration.md) — Add an engine once steps must resume and unwind

**Has variant**

- [Priority Queue](./priority-queue.md) — Order by a priority value instead of first-in-first-out

**Enables**

- [Competing Consumers](./competing-consumers.md) — Gives the workers one place to pull from, so capacity grows by starting more copies
- [Dead Letter Channel](./dead-letter-channel.md) — The main queue is what a failed message is moved out of, so it can keep flowing

**Part of**

- [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) — A queue is what levels the load
- [Web-Queue-Worker](../architecture/web-queue-worker.md) — Web-queue-worker is the architecture built around one such channel.

**Often confused with**

- [Publish-Subscribe](./pubsub.md) — Broadcast to many vs. one consumer per message
- [Fan-Out](./fan-out.md) — A queue gives each message to one consumer; fan-out delivers a copy to every consumer.

**Prevents**

- [Head-of-Line Blocking](../../hazards/head-of-line-blocking.md) — Competing consumers keep one slow message from stalling the rest.

**Exposed to**

- [Poison Message](../../hazards/poison-message.md) — A queue needs an attempt limit and a dead letter route to survive one.
- [Unbounded Queue](../../hazards/unbounded-queue.md) — Can fall into unbounded queue when a broker queue with no depth or age limit keeps accepting work no one will finish
- [Metastable Failure](../../hazards/metastable-failure.md) — Can fall into metastable failure when a backlog of requests whose callers gave up keeps the consumers busy with worthless work

**Demonstrated by**

- [Metrics & Monitoring](../../designs/metrics-monitoring.md) — the entire write path is a producer feeding a durable log that storage drains at its own pace
- [Facebook News Feed](../../designs/fb-news-feed.md) — the queue decouples a fast post-write from a slow, bursty fan-out, letting the two scale independently
- [Instagram](../../designs/instagram.md) — the async fan-out worker consumes post-created jobs from a queue, decoupling posting from feed propagation
- [Uber](../../designs/uber.md) — a durable queue decouples arrival rate from processing rate and gives at-least-once handoff with no lost work
- [Online Auction](../../designs/online-auction.md) — durable, per-auction-ordered queueing of bids shows a message queue used for both loss-proofing and fair ordering
- [Job Scheduler](../../designs/job-scheduler.md) — jobs run on time because the queue hides each message until its scheduled instant
- [Facebook Post Search](../../designs/fb-post-search.md) — a durable log between posting and indexing lets the write return before a single keyword entry is appended
- [Web Crawler](../../designs/web-crawler.md) — two queues separate fetching from parsing, so each stage fails, retries and scales on its own
- [ChatGPT](../../designs/chatgpt.md) — The queue decouples a spiky producer from a fixed-rate consumer, and the design shows what that costs in added latency

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — Every cloud sells this outright.
- [Message brokers & streams](../../comparisons/message-brokers.md) — Which broker to actually run — managed queues against Kafka, RabbitMQ, NATS, Pulsar and Redpanda.

<!-- relationships:end -->
