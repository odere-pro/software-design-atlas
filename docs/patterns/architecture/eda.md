---
title: Event-Driven Architecture
description: "Components react to events, not direct calls"
area: architecture
owner: Oleksandr Derechei
tags: [event-driven, decoupling, asynchrony]
status: stable
aliases: [EDA, event-driven]
solves: [every time somebody wants to react to a signup I have to edit the signup code, my checkout call blocks for eight seconds waiting on the email service, one team keeps asking us to add just one more call to their new service, a downstream service went down and took our order flow with it, the order function calls fourteen other services and I am scared to touch it]
asks: [How do I let other teams respond to a new order without my service knowing they exist?, What is the style of system where services announce facts that already happened and others subscribe and respond later?, How can one part of my program just say what happened and let other parts decide what to do?, "Should we replace synchronous REST calls between team-owned services with published domain facts, given eventual consistency and harder tracing?"]
---

# Event-Driven Architecture

Components communicate through events, which are facts about something that already happened, instead of calling each other directly. Publishers and subscribers can then be built, deployed and scaled independently.

## What it is
<!--meta block=description-->

A service that calls its collaborators directly must know their addresses and wait for their replies, so one slow dependent stalls it. Instead, a component announces that something happened, such as an order was placed, and carries on. Other components subscribe to the kinds of event they care about and react on their own time. The producer never calls a consumer.

## Explained
<!--meta block=explain-->

A producer announces a fact and carries on; consumers react on their own time. Choose it over direct calls between services that react to the same facts and belong to different teams. You add a reaction without editing the producer, and a slow or dead consumer cannot stall it. Inside one team's synchronous flow it mostly trades a readable call stack for distributed debugging. The decoupling buys little when one team owns both sides.

- **Write and publish can split.** Write the event in the same transaction and publish from there, as in an [outbox](../distributed/coordination/outbox.md).
- **Redelivery.** Record each event ID in the same commit as the change; for an outside call like email, pass it as the idempotency key.
- **No call stack.** Stamp one correlation ID on every event and trace on it.
- **Open payload.** Every subscriber can read it, so decide what goes in as a disclosure choice.

**Example.** An order service publishes OrderPlaced to three consumers: email, inventory and analytics. Email is down for 2 hours while 30 orders a minute arrive, so 3,600 events wait in the queue. Email sends them all when it returns. The order service never noticed. The broker redelivers one event because inventory took longer than its 30-second acknowledgement window, and stock drops by 2 instead of 1. The fix is a table of processed event IDs, written in the same commit as the stock change. The cost is that you now find an unsent email by searching the order service, the broker and the email consumer.

## How it works
<!--meta block=structure-->

```mermaid caption="What does the checkout thread wait for? Steps 1 and 2, its own commit and the broker's acknowledgement, and no consumer. A crash between the two steps loses the event. An outbox closes that gap: step 1 also stores the event, and a relay does step 2. Steps 3 to 5 run at each consumer's own pace, so a consumer that is down delays nobody and catches up later."
flowchart LR
    Checkout["Checkout service"]
    Orders[("Orders table")]
    subgraph Seam["The broker — neither side knows the other"]
        Topic[("orders topic, retained")]
        DLQ[("Dead-letter queue")]
    end
    Billing["Billing consumer"]
    Warehouse["Warehouse consumer"]
    Analytics["Analytics consumer"]:::ext
    Checkout -->|"1 commit order"| Orders
    Checkout -->|"2 publish OrderPlaced, lost on a crash after 1"| Topic
    Topic -->|"3 read at own offset"| Billing
    Topic -->|"4 read at own offset"| Warehouse
    Billing -->|"5 commit offset"| Topic
    Billing -.->|"after N failed retries"| DLQ
    Topic -.->|"subscribes later, replays"| Analytics
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Choreography or orchestration** — In choreography every service reacts to events on its own, with no central controller. In orchestration a coordinator — often a saga — tells each participant what to do next. Pure event-driven architecture (EDA) favors choreography; orchestration returns when a business process needs an explicit, auditable sequence.
- **Who owns a multi-step flow** — Choosing between choreography and orchestration also decides who holds the flow's state. Under choreography nobody does, so there is nothing to restart. Reconciliation, not an alert, finds a broken sequence, so data can stay inconsistent unnoticed. A correlation ID and a timeout watcher make stuck flows visible. A coordinator holds that state and can retry or compensate from it, but its own outage stops every flow passing through it.
- **Event notification or event-carried state transfer** — A thin event says only "this changed, go fetch details," forcing consumers to call back for the rest. A fat event carries the full new state so consumers never need to. Fatter events cut coupling further but risk staleness and duplicated data across services.
- **[Domain Event](../ddd/domain-event.md) vocabulary** — The events themselves are named and shaped as business facts, not technical deltas — `OrderPlaced`, not `RowUpdated`. This is the vocabulary EDA is built out of.
- **[Publish-Subscribe](../messaging/pubsub.md) transport** — The wiring mechanism underneath. Producers publish to a topic, consumers subscribe to it, and a broker handles [fan-out](../messaging/fan-out.md), buffering, and delivery. Examples are Kafka, SNS (Simple Notification Service) with SQS, RabbitMQ and EventBridge.
- **[Event Sourcing](./event-sourcing.md) persistence** — The event stream itself becomes the system of record, and current state is rebuilt by replaying it. A natural, but optional, pairing with EDA.
- **Push subscription or durable log** — A push broker tracks subscriptions and delivers each event to each subscriber. Whether a missed event survives depends on the queue behind the subscriber. A topic with no queue drops it, and a durable per-consumer queue keeps it until acknowledged. A durable log appends events in order and keeps them after reading, until retention ends. Log consumers hold their own read position and can rewind. A consumer can therefore resume after an outage, read history when it is new, or reprocess after a bug fix.
- **How much the consumer has to remember** — Consumers sit on a ladder of increasing state. The simplest reacts to one event and acts. The next correlates a few events by identifier and keeps what it learned from the earlier ones. Above that, a consumer looks for patterns across a series — a moving average over a time window crossing a threshold. At the top, a stream processor transforms the whole flow for a downstream subsystem. Each rung costs more state to hold and more care when an instance dies mid-window.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Producers and consumers** are decoupled: the producer does not wait for consumers or know who they are. You add a reaction without touching the source.
- **Consumers scale and deploy** independently of the producer and of each other. They also fail independently, as long as each has its own subscription or group and a dead-letter queue.
- **Survives partial outages**: a down consumer does not block the producer. It catches up later from the queued events, provided the outage is shorter than broker retention.
- **Models the domain** as a stream of things that happened, which often matches how the business actually thinks.

### Cons
<!--meta polarity=con-->

- **Hard to trace**: one business flow scatters across independently-deployed handlers with no single call stack.
- **Stale reads everywhere** — [eventual consistency](../../themes/consistency-and-replication.md) is pervasive: consumers see stale state, and races between events are subtle.
- **Debugging and testing require standing** up or simulating a broker; "where did this event come from" often means grepping logs across services.
- **Needs real operational discipline**: schema versioning, idempotent consumers, dead-letter queues, and a plan for duplicate or out-of-order delivery.
- **Open subscription exposes the payload**: every subscriber on the channel can read what a producer publishes, including handlers it was never written for. What goes into the payload is a disclosure decision and not only a schema one.
- **Ordering holds only per partition or key**, so an event can overtake its predecessor on another. Consumers that need A before B must share a key or tolerate B arriving first.
- **Event granularity has a cost** in both directions and no default. Too fine, and the volume saturates the system and hides the overall flow, which hurts most when a change has to be rolled back. Too coarse, and every consumer wakes up for events it does not care about. Calibrate by asking whether a consumer must open the payload to decide how to respond. If a compliance check publishes only `Compliant` and `NonCompliant`, subscribers filter by event type instead of by inspection.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Multiple, independently-owned parts of the system** need to react to the same fact without the producer knowing who they are.
- **Producers and consumers must be deployed**, scaled, and evolved on separate schedules.
- **The domain is naturally** a stream of things that happened — orders placed, payments captured, inventory changed.

### Avoid when
<!--meta polarity=avoid-->

- **A handful of services** run one synchronous business transaction and the caller needs an immediate, consistent answer.
- **The team cannot yet operate** and monitor a broker, retries, and dead-letter handling.
- **There is exactly one consumer** that will ever care — a direct call is simpler and easier to trace.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Order placed, fanned out to three teams' consumers** — Your order service publishes OrderPlaced to email, inventory and analytics. Email is down for 2 hours while 30 orders a minute arrive, so 3,600 events wait and email sends them when it returns. This works only if the outage is shorter than broker retention, so size retention to your longest outage. The cost: you now find an unsent email by searching the order service, the broker and the email consumer.

- **Inventory records each event ID in the stock commit** — The broker redelivers an event when inventory takes longer than its 30-second acknowledgement window. Without a guard, stock drops by 2 instead of 1. Write the event ID to a processed table in the same transaction as the stock change, so a redelivery becomes a no-op.

  ```typescript
  async function onOrderPlaced(evt: OrderPlaced) {
    await db.transaction(async (tx) => {
      const fresh = await tx.processed.insertIfAbsent(evt.eventId);
      if (!fresh) return; // redelivery: already applied
      await tx.stock.decrement(evt.sku, evt.qty);
    });
  }
  ```

- **The event is written in the order's own transaction** — Write OrderPlaced to an outbox table in the order's commit, and publish from there. A crash between the two calls can no longer leave an order with no event, which is the [dual-write gap](../../hazards/dual-write-inconsistency.md). You pay with a relay process, a short publish delay and an occasional duplicate publish, so consumers still record event IDs.

- **A compliance check publishes Compliant and NonCompliant** — Each subscriber filters by event type and never opens the payload to decide whether to act. A coarser ComplianceChecked event would wake every consumer for results it ignores. Calibrate granularity by asking whether a consumer must read the payload to decide how to respond.

### Bad
<!--meta polarity=bad-->

- **Events between services that run one synchronous transaction** — A handful of services must answer the caller at once with a consistent result. Routing the steps through events leaves the caller with no answer to wait on and consumers reading stale state. You traded a readable call stack for distributed debugging, and the decoupling buys little when the caller waits on every step anyway. Keep direct calls here.
- **A broker in front of the only consumer that will ever care** — One consumer reacts to one producer. One team owns both. The broker adds retries, dead-letter handling and schema versioning to run. A direct call does the job and shows up in one stack trace. Keep the broker only if the producer must keep going while that consumer is down.
- **Consumers that need A before B, keyed differently** — Ordering holds only per partition or key. Publish an account's Opened and Credited events under different keys, and Credited can arrive first, so the consumer credits an account it has never seen. Give both events the same key, or make the consumer tolerate B arriving first.
- **A full customer record in every event payload** — Every subscriber on the channel can read the payload. That includes handlers the event was never written for. Fields added for one consumer leak to all of them. Decide what goes in as a disclosure choice, and send only the fields the fact needs.

## Use cases
<!--meta block=usecases-->

- **Several teams react to one business fact** — Signup, payment or shipment triggers work in services owned by different teams. Each team adds its reaction by subscribing, so nobody edits the producer to ship a new one.
- **Producers and consumers ship on different schedules** — A reporting consumer and the service it listens to release, scale and evolve apart. Each scales and fails on its own, provided it has its own subscription and a dead-letter queue.
- **Alerts that replace a periodic full-table scan** — A nightly job scans every row to find what changed. React to each change event instead and look up who cares about it. An alert then waits on one event rather than the next scan, provided the consumer keeps up. [The price-tracker design](../../designs/camelcamelcamel.md) applies this to its price alerts.
- **A new consumer has to read past events** — A team joins late, or fixes a bug and must reprocess. Publish to a durable log, so the consumer holds its own read position and rewinds to any retained event.
- **The business already talks in past-tense facts** — Your stakeholders describe the work as orders placed, payments captured and inventory changed. Name each domain event that way, OrderPlaced not RowUpdated, so consumers subscribe to business meaning rather than table changes.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal in-process event bus, one queue per subscriber"
type Events = {
  OrderPlaced: { orderId: string; total: number };
};

// In memory, so a crash loses what is queued. A broker keeps it on disk.
class EventBus<E extends Record<string, unknown>> {
  private queues = new Map<keyof E, Set<(payload: any) => void>>();

  on<K extends keyof E>(type: K, handler: (payload: E[K]) => Promise<void>): () => void {
    let tail = Promise.resolve(); // this subscriber's own queue, in order
    const enqueue = (payload: E[K]) => {
      tail = tail.then(() => deliver(handler, payload));
    };
    const set = this.queues.get(type) ?? new Set();
    this.queues.set(type, set.add(enqueue));
    return () => set.delete(enqueue); // unsubscribe
  }

  emit<K extends keyof E>(type: K, payload: E[K]): void {
    // Only enqueues. The producer never learns who ran, how many, or who failed.
    for (const enqueue of this.queues.get(type) ?? []) enqueue(payload);
  }
}

const deadLetters: { payload: unknown; error: unknown }[] = []; // parked events

// One subscriber's failure stays its own: retry, then park the event.
async function deliver<P>(handler: (payload: P) => Promise<void>, payload: P) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await handler(payload); // may run twice, so handlers are idempotent
    } catch (error) {
      if (attempt === 3) deadLetters.push({ payload, error });
    }
  }
}

const bus = new EventBus<Events>();
bus.on("OrderPlaced", (e) => chargeCard(e.orderId, e.total));
bus.on("OrderPlaced", (e) => notifyWarehouse(e.orderId));

bus.emit("OrderPlaced", { orderId: "o-42", total: 4999 }); // returns at once
```

## In the wild
<!--meta block=wild-->

- **Apache Kafka** — Durable partitioned log; each consumer group reads the same events at its own pace and can rewind to any retained offset. {#wild-kafka}
- **AWS EventBridge** — Matches each event against rules on its content and sends it to the targets of every matching rule. {#wild-eventbridge}
- **RabbitMQ** — A fanout exchange copies each event to every bound queue; the broker redelivers an event if its consumer dies before acknowledging. {#wild-rabbitmq}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Partition / consumer-group parallelism** — Per-topic throughput is capped by partition count; add partitions and consumers to scale out. Ordering holds only within a partition, so key-to-partition mapping must stay stable. Raising the count later remaps keys, so size it up front from target throughput divided by per-consumer rate, with headroom.
- **Delivery semantics and ack mode** — At-least-once or at-most-once delivery, set by manual or automatic acknowledgement. The first risks duplicates and the second risks lost events.
- **Retry policy and dead-letter queue** — Max attempts, backoff schedule, and the queue that holds a message that keeps failing. Size the retry window from the longest transient outage you accept, then park the message with its error and original headers kept for replay.
- **Event retention** — How long the broker keeps events, as log retention or queue time to live (TTL). In a log it bounds how far a consumer can rewind and replay.
- **Consumer prefetch / max in-flight** — Number of unacknowledged messages a consumer buffers at once — the dial between throughput and memory pressure per consumer.

### Signals to watch
<!--meta polarity=signal-->

- **Consumer lag** — Offset gap between the latest produced event and the last one a consumer group has committed. Shows that consumers are falling behind. Watch it per partition, with the age of the oldest unprocessed event. A sum over the group can hide one partition that a poison message blocks.
- **Dead-letter queue depth** — Count of messages that exhausted their retries. A count above zero that keeps rising is a stuck workflow, not noise.
- **End-to-end latency** — Time from an event being produced to it being processed — what users feel through an event-driven flow.
- **Redelivery / duplicate rate** — How often the same message is delivered more than once, which tells you how hard your idempotency layer is working.

### Failure modes under load
<!--meta polarity=failure-->

- **Consumer lag grows unbounded** — Producers outpace consumers; the backlog climbs, latency stretches, and if it crosses the retention window unread events are silently dropped.
- **Poison message** — A message that always fails cycles through retries, either blocking its partition or flooding the dead-letter queue. Park it in the dead-letter queue after the retry limit with its error attached, then replay it once the consumer is fixed.
- **Duplicate processing** — At-least-once redelivery double-applies side effects — a second charge, a second email — whenever a consumer is not idempotent.
- **Out-of-order delivery** — Retries and cross-partition fan-out mean events arrive in a different order than they happened, breaking handlers that assumed sequence.

### Readiness checklist
<!--meta polarity=check-->

- Consumers are idempotent — a dedup key or processed-id table makes redelivery a no-op.
- Every subscription has a dead-letter queue with an alert on its depth.
- Consumer lag is monitored per group and partition, with a threshold that pages before retention is breached.
- Event schemas are versioned with a compatibility policy, and consumers tolerate unknown fields.
- Retention is set long enough to survive the longest expected consumer outage or replay.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Architecture Styles](../../themes/architecture-styles.md) — Producers assert facts, consumers react on their own clock {#fluency-architecture-styles}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Domain Event](../ddd/domain-event.md) — Domain events are the currency of event-driven architecture (EDA)
- [Event Sourcing](./event-sourcing.md) — Sourced events can also drive reactions
- [Design for Evolution](../../principles/design-for-evolution.md) — Events let new behaviour attach without editing what emits them
- [Change Data Capture](../distributed/coordination/change-data-capture.md) — A database's change log can be the event source when the writing service cannot publish
- [Outbox](../distributed/coordination/outbox.md) — Outbox makes the write and the publish one commit
- [Idempotency](../messaging/idempotency.md) — Redelivered events need idempotent consumers
- [Fan-Out](../messaging/fan-out.md) — Fan-out delivers one event to every subscriber
- [Saga](../distributed/coordination/saga.md) — A saga orchestrates a multi-step flow built on events

**Alternative to**

- [Web-Queue-Worker](./web-queue-worker.md) — A continuous stream handled as it arrives fits here; discrete slow jobs behind one queue are Web-Queue-Worker.

**Has variant**

- [Event-Carried State Transfer](../messaging/event-carried-state-transfer.md) — The fat-event form: events carry the state

**Specializes**

- [Observer](../gof/behavioral/observer.md) — The in-process form is Observer: a subject calling its own listeners

**Composed of**

- [Publish-Subscribe](../messaging/pubsub.md) — Event-driven systems are wired with pub/sub

**Exposed to**

- [Dual-Write Inconsistency](../../hazards/dual-write-inconsistency.md) — Publishing the event and writing the state are two calls, and one can fail

**Demonstrated by**

- [CamelCamelCamel](../../designs/camelcamelcamel.md) — the price tracker reacts to each stored price change; a timed scan of current prices would miss a fall that recovers between scans

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — Managed event buses give you the delivery and routing, and you write the producers and consumers.

<!-- relationships:end -->
