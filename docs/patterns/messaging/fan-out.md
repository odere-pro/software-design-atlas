---
title: Fan-Out
description: "One message in, an independent copy to every consumer"
area: messaging
owner: Oleksandr Derechei
tags: [messaging, decoupling, asynchrony]
status: stable
aliases: [fanout, broadcast, one-to-many messaging, topic fan-out, SNS SQS fanout]
solves: [one slow downstream holds up delivering the same event to everything else, "shipping, email, and analytics all need the same order event at once and must not block each other", a consumer that was down loses every message published while it was offline, each service should handle the event at its own speed and retry on its own without touching the others, "I do not want every service to receive every message, only the ones of a certain type"]
asks: [How do I publish once to a topic and have a separate queue filled for each subscribing service?, What is the messaging setup where a broker duplicates each published item into a private queue for every subscriber?, How do I send the same note to many programs so that each gets its own to work on?, "Five subscriber queues hang off one topic; how do I plan for multiplied deliveries, per-branch dead-letter queues and backlog limits?"]
---

# Fan-Out

Fan-out delivers a single message as a separate, independent copy to every interested consumer, so each one processes it in parallel at its own pace.

## What it is
<!--meta block=description-->

**Fan-out** replicates one published message into an independent copy for every consumer. Each consumer processes its own copy in parallel, one way, with no reply. The producer emits once and a topic or broker does the multiplying. Direct calls would tie the producer to every consumer's speed and availability, and the slowest would stall the rest. Plain [publish-subscribe](./pubsub.md) decouples the sender; fan-out usually keeps each copy buffered, retried and consumed separately, with a queue per consumer.

## Explained
<!--meta block=explain-->

Fan-out sends one published message to many consumers, each receiving its own copy and acting on it independently. The producer publishes once and does not know who listens. When each copy sits in its own queue, a slow or broken consumer cannot stall the others. Choose it over calling each consumer directly when the consumers are unrelated. The producer then waits on none of them and keeps working when one is down. You add a consumer without touching the producer. Use a queue with [competing consumers](./competing-consumers.md) instead when a message must reach exactly one worker, and [scatter-gather](./scatter-gather.md) when you need the answers back.

- **Load multiplied.** One message becomes N deliveries, so size each branch for the extra load.
- **Per-branch care.** Each branch needs its own retries, [dead-letter queue](./dead-letter-channel.md) and duplicate protection.
- **Backlog.** A lagging consumer piles up unread copies, so set a backlog limit or expiry and filter at the subscription.

**Example.** An order-placed event has 5 consumers: email takes 200 ms, inventory 50 ms, analytics 20 ms, fraud 300 ms and loyalty 100 ms. Called one after another they cost 670 ms. Fanned out, the producer publishes once and the last branch finishes about 300 ms later, the slowest branch. At 100 orders a second that is 500 deliveries a second. If analytics is down for an hour, its branch alone holds 100 x 3,600 = 360,000 unread copies. Your backlog limit decides when they are dropped.

## How it works
<!--meta block=structure-->

```mermaid caption="What stops a broken consumer from touching the others? The queue in front of it. Billing's copy is its own message from step 2 onward, so it can back up at step 3 and dead-letter at step 4 while search drains normally. No arrow ever runs back to the publisher."
flowchart LR
    Pub["Order Service"]:::ext
    T(["Topic"])
    subgraph Br["One branch, one buffer: its own retries and dead letters"]
        QA[("Billing queue")]
        DLQ[("Billing dead-letter queue")]
    end
    CA["Billing"]
    QS[("Search queue")]
    CS["Search"]
    Pub -->|"1 publish once"| T
    T -->|"2 copy, filter applied"| QA
    T -->|"2 copy, filter applied"| QS
    QA -->|"3 drain at its own pace"| CA
    QA -->|"4 redelivery limit reached"| DLQ
    QS -->|"3 drain at its own pace"| CS
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Pure broadcast or filtered fan-out** — Every consumer receives every message. Or each subscription carries a filter, by attribute or by content, so a branch only sees messages it cares about.
- **Direct fan-out or queue-per-consumer hybrid** — The topic pushes straight to each consumer, or a durable queue sits in front of each one. The queue absorbs bursts and lets a slow branch fall behind without holding up the fast ones.
- **Push or poll delivery** — The broker pushes each copy to a consumer's endpoint. Or each consumer polls its own queue and pulls at the rate it can handle.
- **Ordered or unordered fan-out** — Delivery is best-effort parallel with no order across messages. Or order is kept per key, at the cost of some of the parallelism.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Consumers process in parallel**, each at its own pace, so total time tracks the slowest single branch, not the sum of them.
- **A durable queue per consumer** isolates one slow or failed branch from all the others.
- **New consumers attach to the topic** without touching or redeploying the producer.
- **Filtering keeps each branch's volume relevant instead** of forcing every consumer to see everything.

### Cons
<!--meta polarity=con-->

- **One logical message becomes N physical deliveries** — load and cost that grow with the number of consumers.
- **Each branch needs its own** [idempotency](./idempotency.md), retry, and dead-lettering; delivery is at-least-once per copy.
- **There is no built-in "did everyone get it"** — completion and failure are per-branch, not global.
- **A misconfigured filter silently drops** messages a consumer needed, and the publish call returns no error.
- **Per-branch isolation stops at the broker.** Where a broker stores a copy per subscription against one topic quota, a consumer that never catches up can fill it. Publishes are then rejected for every branch. On a log such as Kafka, retention instead deletes what that consumer has not read.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several independent consumers must each act** on the same event, in parallel and without coordinating.
- **Consumers run at different speeds** and one must be free to fall behind without stalling the others.
- **You want to add or remove consumers** without redeploying or even informing the producer.

### Avoid when
<!--meta polarity=avoid-->

- **Each message must go** to exactly one of several workers, not all of them — that is a [message queue](./message-queue.md), not a broadcast.
- **You need the combined result** of asking many parties — that is [Scatter-Gather](./scatter-gather.md), which adds a correlated gather.
- **A strict synchronous response** is required before the producer can continue.

Without a limit, a single publish can also become a [thundering herd](../../hazards/thundering-herd.md), which hits every consumer at once. Size the branches for that burst.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **An order-placed event fans out to five consumers, each with its own queue.** — Each consumer drains its queue at its own pace. The five are email, inventory, analytics, fraud and loyalty. The producer publishes once, and the last branch finishes about 300 ms later instead of 670 ms in sequence. When analytics is down for an hour, its queue holds the copies and the other four branches keep running.
- **A new consumer subscribes to an existing topic with no producer deploy.** — You attach a queue for a loyalty service to the order topic. The producer code does not change, and no other consumer notices the new branch. Removing it later is the same one-step change.
- **Each subscription carries a filter, so a branch sees only what it acts on.** — A fraud branch takes only high-value orders. Its filter matches a message attribute. Its volume and cost drop to the messages it needs. Test each filter against sample messages, because a wrong filter drops copies the consumer needed and raises no error. Watch the count of filtered copies where the broker reports one, such as NumberOfNotificationsFilteredOut in Amazon SNS.
- **Each branch handles repeats and failures on its own.** — Each copy can arrive more than once. The inventory branch therefore records processed message ids and skips a repeat. Without that record, a redelivered copy takes stock twice. A copy that keeps failing goes to that branch's dead-letter queue, and no other branch waits on it.

### Bad
<!--meta polarity=bad-->

- **A job queue built as a broadcast.** — You fan out each image-resize job to four workers, and all four resize the same image. The work quadruples and the output is written four times. A job that must reach exactly one worker needs a queue with competing consumers, not a copy per consumer.
- **Fan-out used where the caller needs the answers back.** — A pricing request fans out to three suppliers. The producer then waits for replies it has no way to collect. Fan-out is one way, with no reply. Use scatter-gather, which adds a correlated gather step that merges the answers.
- **A checkout that blocks until every consumer confirms.** — The checkout service publishes order-placed and then waits for all branches to finish. Fan-out gives no global completion signal, only per-branch success, so the checkout hangs on the slowest branch or guesses. Keep the step the response depends on as a direct call, and fan out only the rest.
- **Branches share one topic with no backlog limit.** — Some brokers keep a copy per subscription. A consumer that never catches up then fills the topic's shared size quota. At 100 orders a second, one hour of a dead analytics branch is 360,000 copies. Once the quota is full, the broker rejects new publishes for every branch. Set a backlog limit or expiry per subscription, knowing the limit decides when that branch's copies are dropped.

## Use cases
<!--meta block=usecases-->

- **Several unrelated services react to one business event.** — An order, a signup or a payment triggers email, analytics and audit work. These tasks do not depend on each other. You publish once, and each service handles its own copy in parallel.
- **Consumers run at very different speeds.** — A 20 ms analytics writer and a 300 ms fraud check read the same event. A queue per consumer lets the slow branch fall behind without holding up the fast one.
- **The set of consumers changes often.** — Teams add and retire consumers over time. Each team attaches its own subscription, so no change needs a producer release.
- **One post goes into every follower's feed.** — A social feed writes each new post into every follower's feed at publish time. A read is then one lookup per feed. The write cost grows with the follower count, so for very large accounts use the hybrid shown in the news-feed design.
- **One live event reaches every connected client.** — A comment, a bid or a price change goes to every open connection at once. Size the branches for the burst, because one publish hits every consumer at the same instant.
- **An agent runs independent tool calls in parallel.** — An orchestrator sends one request to several models, tools or sub-agents at once. None waits on the others. Fan-out is only the send half here; collecting the answers is a fan-in step, and the two together make scatter-gather.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — fan one message into isolated per-consumer branches"
type Message = { type: string; body: unknown };

interface Consumer {
  name: string;
  wants(m: Message): boolean;        // per-subscription filter
  handle(m: Message): Promise<void>;
}

// The producer publishes once; each consumer gets its own independent copy.
async function fanOut(consumers: Consumer[], message: Message): Promise<void> {
  // each branch is its own promise, so any throw (clone, filter, handler) rejects that branch only
  const deliveries = consumers.map(async (c) => {
    const copy = structuredClone(message);           // taken before fanOut returns, so a later change by the caller reaches no branch
    await null;                                      // let the publisher continue before any filter or handler runs
    if (!c.wants(copy)) return;                      // trim the branch to what it cares about
    await c.handle(copy);
  });

  // every branch starts at once and one failure never cancels another; this awaits the slowest, so do not await fanOut on the publish path
  const results = await Promise.allSettled(deliveries);

  results.forEach((r, i) => {
    if (r.status === "rejected") {
      // this sketch only logs, so the failed copy is lost; with a queue per branch, retry or dead-letter that copy alone
      console.error(`branch ${consumers[i].name} failed:`, r.reason);
    }
  });
}

```

## In the wild
<!--meta block=wild-->

- **Amazon SNS → SQS fanout** — Since 2010. Every SQS queue subscribed to an SNS topic gets its own copy of each publish. {#wild-sns-sqs}
- **Azure Service Bus topics** — Since 2011; each subscription is a durable queue of its own that holds a copy of every matching message. {#wild-azure-sb-topics}
- **RabbitMQ fanout exchange** — Since 2007; ignores the routing key and puts a copy of every message into each bound queue. {#wild-rabbitmq-fanout}
- **Google Cloud Pub/Sub subscriptions** — Generally available 2015; each subscription on a topic receives every message, so give each consumer its own subscription. {#wild-gcp-pubsub}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Fan-out per-subscription filter** — Which messages a branch receives. Examples are an SNS filter policy and a Service Bus SQL or correlation filter.
- **Fan-out in-flight / visibility timeout** — How long a delivered copy is hidden from redelivery while a consumer works on it. Too short redelivers a copy still in work; too long slows recovery from a crash. Set it above the slowest normal handling time of that branch.
- **Fan-out redelivery limit before dead-lettering** — How many times one branch can receive a copy before the copy moves to that branch's dead-letter queue. SQS calls this maxReceiveCount.
- **Fan-out delivery retry / backoff policy** — How the broker spaces retries to a failing branch so a struggling consumer is not hammered.
- **Fan-out per-consumer batch size** — How many copies a consumer pulls and processes per fetch, trading latency against throughput on that branch.

### Signals to watch
<!--meta polarity=signal-->

- **Fan-out per-queue backlog** — Pending copies on a single branch; the core per-consumer saturation signal, such as SQS ApproximateNumberOfMessagesVisible.
- **Fan-out oldest unprocessed copy age** — How long the oldest unprocessed copy on a branch has waited, such as SQS ApproximateAgeOfOldestMessage.
- **Fan-out dead-letter-queue depth** — Copies a branch gave up on after exhausting retries — poison messages or a broken consumer.
- **Fan-out delivery-failure / throttle rate** — How often the broker fails or is throttled delivering to a branch endpoint.

### Failure modes under load
<!--meta polarity=failure-->

- **Fan-out: one branch backs up in isolation** — The queue of a slow or failed branch grows while the others stay healthy. One climbing backlog shows that the isolation works.
- **Fan-out: poison message redelivery loop** — A copy that always fails redelivers on its branch until the redelivery limit moves it to the dead-letter queue.
- **Fan-out: silent filter drop** — A wrong filter drops copies and raises no error. Watch for a branch whose intake falls or whose count of filtered copies rises.
- **Fan-out: publish-burst amplification** — A burst on the topic multiplies into a simultaneous copy on every branch, hitting all consumers at once.

### Readiness checklist
<!--meta polarity=check-->

- Every consumer is idempotent — delivery is at-least-once per copy
- Each branch has its own dead-letter queue and someone watches its depth
- Filter rules are tested — a wrong filter drops messages with no error
- Per-queue backlog and oldest-message age are monitored per branch
- Fan-out breadth is sized for the N-fold amplification of a publish burst

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Real-Time Updates](../../themes/realtime-updates.md) — Push one event to many subscribers at once {#fluency-realtime-updates}
- [Gen AI at Scale](../../themes/genai-scale.md) — Dispatch parallel calls {#fluency-genai-scale}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Competing Consumers](./competing-consumers.md) — Put a durable queue per consumer, each drained by a worker pool at its own pace.
- [Content-Based Router](./content-based-router.md) — Filter each branch so a consumer only gets the messages it cares about.
- [Fan-In](./fan-in.md) — The parallel branches fan-out creates are gathered by a fan-in
- [WebSocket](./websocket.md) — Fan-out to clients ends in open connections such as WebSockets.
- [Idempotency](./idempotency.md) — Each copy is delivered at least once, so every branch must tolerate a repeat.
- [Event-Driven Architecture](../architecture/eda.md) — Event-driven systems use fan-out to deliver one event to every subscriber
- [Correlation Identifier](./correlation-identifier.md) — When fan-out is the send half of scatter-gather, each reply carries the request's correlation id
- [Server-Sent Events](./server-sent-events.md) — A held SSE stream is one way to deliver each subscriber's copy to a browser.
- [Dead Letter Channel](./dead-letter-channel.md) — Each branch dead-letters its own failed copies.
- [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) — A queue per branch absorbs bursts for that consumer.
- [In-Process Cache](../caching/in-process-cache.md) — Fan-out can carry cache invalidations to each instance

**Part of**

- [Scatter-Gather](./scatter-gather.md) — Fan-out is the send half of scatter-gather, which then adds a collect and merge step

**Often confused with**

- [Publish-Subscribe](./pubsub.md) — Fan-out is the delivery topology — one copy per consumer, in parallel; pub/sub is the decoupling contract that usually carries it.
- [Message Router](./message-router.md) — Fan-out delivers a copy to all; a router chooses one destination
- [Wire Tap](./wire-tap.md) — Fan-out copies are real deliveries every consumer is expected to process
- [Recipient List](./recipient-list.md) — A recipient list narrows delivery to a per-message set instead of everyone subscribed
- [Message Queue](./message-queue.md) — Fan-out copies to all; a queue gives each message to one.

**Exposed to**

- [Thundering Herd](../../hazards/thundering-herd.md) — Can fall into thundering herd when one publish hits every consumer at the same instant.

**Demonstrated by**

- [Facebook News Feed](../../designs/fb-news-feed.md) — the news feed is the archetypal fan-out-on-write system, and its hybrid twist shows exactly where fan-out stops paying off
- [Instagram](../../designs/instagram.md) — the feed design is the canonical fan-out-on-write: one post replicated across up to 100,000 follower feeds
- [WhatsApp](../../designs/whatsapp.md) — a single input producing delivery to many recipients is the fan-out shape at work
- [Facebook Live Comments](../../designs/fb-live-comments.md) — one shown comment is delivered to every viewer of the video, up to 10M, which is fan-out at very large scale
- [Google Docs](../../designs/google-docs.md) — a single recorded event is delivered to all currently-connected consumers at once
- [Online Auction](../../designs/online-auction.md) — delivering one bid to every watcher across up to 10M live connections is fan-out at scale
- [Robinhood](../../designs/robinhood.md) — one inbound message multiplies to millions of connected recipients — the classic fan-out shape
- [Logging Service](../../designs/logging-service.md) — An in-process fan-out where one failing destination must not stop the later ones

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — A topic delivers one publish to every subscriber, which is this pattern as a hosted primitive.
- [Message brokers & streams](../../comparisons/message-brokers.md) — RabbitMQ's fanout exchange and the cloud topics ship this pattern ready-made.

<!-- relationships:end -->
