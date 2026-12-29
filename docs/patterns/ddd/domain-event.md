---
title: Domain Event
description: Something meaningful that happened in the domain
area: ddd
owner: Oleksandr Derechei
tags: [domain-modeling, decoupling, immutability]
status: stable
aliases: [business event, aggregate event, domain events]
solves: [every time we add a notification I have to edit the checkout code again, "my save method now sends email, updates search, and calls three APIs before returning", the transaction times out because committing also has to wait on a third-party call, the business asked what happened to this order last month and all I have is its current state, two teams both need to know when a payment clears and I call each one by hand]
asks: [How do I let other modules react when an order ships without the order class knowing about them?, "What do you call an immutable past-tense fact, like OrderShipped, that an object announces to whoever is interested?", "How can one part of my program say \"this just happened\" so other parts can act on it?", "Should our aggregate record facts like InvoicePaid and publish them after commit, so new subscribers never touch its code?"]
---

# Domain Event

A fact the domain has already produced — past tense, immutable once raised, and readable by whichever services or contexts care that it happened.

## What it is
<!--meta block=description-->

If an aggregate calls the logger, the cache and every other interested part itself, its transaction swells and each new listener means editing it again. A domain event is a fact that already happened, named in the past tense, such as OrderShipped. The owner records it and publishes it without knowing who listens. Once raised it never changes, and it carries enough data to be understood alone (a thin event trades that for a callback).

## Explained
<!--meta block=explain-->

The owner of a change records the event, and a relay delivers it to every listener, so a new listener never means editing the owner. Choose it when a change should cause work the owner has no business knowing about. Skip it when a listener in another process must succeed or fail together with the change, because you cannot add that all-or-nothing guarantee afterwards.

- **Delivery** Publish before commit and a rollback leaves a false fact; after, a crash loses it. An outbox (a table in the transaction) closes both.
- **Repeat handling** Delivery is at least once, so each handler must give the same result for a repeat, usually by remembering event ids.
- **Contract** A published shape is a contract: add fields, never change them, and let readers ignore unknown fields.

**Example.** Orders marks order 4417 shipped and, in the same transaction, saves an outbox row holding event e-91, OrderShipped for order 4417. A relay that polls once a second publishes it, then crashes before marking the row sent, so it publishes e-91 again. The email handler stores the ids it has seen and skips the second copy, so the customer gets one email. Without the outbox, a crash between the commit and the publish would leave a shipped order with no email and no record. The cost is delay: the email lags the change by about 1 s, longer after a relay crash.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does a raised event wait between the aggregate's change and its subscribers? In an outbox row committed with the change, so a rollback drops it and a crash cannot lose it; the relay then delivers at least once."
flowchart LR
    Cmd["Command"] -->|"1 handled by"| Agg["Aggregate"]
    subgraph Tx["One transaction"]
        State[("Aggregate state")]
        Outbox[("Outbox: raised events")]
    end
    Agg -->|"2 records event, pulled at save"| Repo["Repository"]
    Repo -->|"3 saves the change"| State
    Repo -->|"4 saves the event"| Outbox
    Relay["Relay"] -->|"5 reads after commit"| Outbox
    Relay -->|"6 publishes, at least once"| Sub["Subscribers"]
```

## Variations
<!--meta block=variations-->

- **Notification event (thin)** — Carries only an id and an event type; subscribers call back for the details. Cheap to version, at the cost of a round trip.
- **Event-carried state transfer (fat)** — Carries the full data a subscriber needs to act, so it never calls the source back. This decouples the two at runtime, but the payload duplicates state and has its own schema to maintain.
- **[Event Sourcing](../architecture/event-sourcing.md)** — Make the event the system of record, not a side notification. The aggregate's current state is then computed by replaying its own event history.
- **Domain event or integration event** — Publish a separate versioned integration event built from the domain event. Renaming an internal field then never breaks another team.
- **Dispatch timing** — Hand the collected events to in-process handlers just ahead of the commit and their work joins the same transaction. A handler that throws then takes the change down with it, so you gain atomicity and lose the decoupling. An event that leaves the process cannot do that: it waits for the commit, and its reaction lands afterwards or not at all.
- **In-process by default** — Inside one bounded context a domain event can be a plain value object. It becomes an integration event, with a stable versioned public shape, once it crosses to another team's context.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Names the fact that occurred**, so behavior is modeled around what happened rather than requests.
- **Decouples the aggregate** that raises the event from every consumer that reacts to it.
- **New reactions plug in as new subscribers** — the code that raised the event never changes.
- **A persisted stream of them** doubles as an audit trail of what happened and when.

### Cons
<!--meta polarity=con-->

- **Easy to leak persistence-model shape into the event**, coupling subscribers to internals.
- **Delivery and ordering need extra work** once events leave the process. The publisher needs an outbox and an ordering key, and each consumer must handle repeats.
- **Consumers outside the transaction react after the commit**, so the system is [eventually consistent](../../themes/consistency-and-replication.md), unless an in-process handler runs just before commit.
- **A published event's shape is a contract forever**; schema evolution has to be versioned, not edited.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **An aggregate's state change should trigger side effects** that aggregate should not know about.
- **Multiple parts of the system**, or multiple bounded contexts, need to react to the same occurrence.
- **You want a durable, replayable record** of what happened, not just the current state.

### Avoid when
<!--meta polarity=avoid-->

- **The reaction is purely local and synchronous** — a direct method call is simpler and easier to trace.
- **A subscriber in another process must react** inside the same transaction as the change — once the event leaves the process that atomicity is gone.
- **The "event" is an internal** implementation detail nobody outside needs to know about.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A new listener without touching the owner** — Your order aggregate raises OrderShipped, and a cache refresh and a logger already subscribe to it. Another team wants to start a loyalty job on the same fact. They add a subscriber, and the code that raised the event never changes. Without the event, each new listener means editing the aggregate again and swelling its transaction.

- **Handlers that remember event ids** — You write the change and the event in one transaction through an [outbox](../distributed/coordination/outbox.md), so a crash cannot lose it. The relay delivers at least once. Each handler checks the event id first, so a repeat after it finished changes nothing. A crash between the send and recording the id still emails twice, because the two cannot commit together.

  ```typescript
  async function onOrderShipped(e: OrderShipped, processed: ProcessedIds) {
    if (await processed.has(e.eventId)) return; // a repeat: do nothing
    await sendShippedEmail(e.orderId);
    await processed.add(e.eventId);
  }
  ```

- **A separate public event at the context edge** — Inside one [bounded context](bounded-context.md) OrderShipped is a plain value object you rename freely. When another team's context needs it, you publish a separate versioned integration event built from it. Renaming an internal field then breaks nobody outside. You pay with a second shape to maintain, and you only add fields to it.

- **A thin event while the shape still churns** — Your event carries only the order id and the event type. Subscribers call back for the details. The shape stays tiny, so versioning it costs almost nothing. Each subscriber pays one round trip to the source per event.

### Bad
<!--meta polarity=bad-->

- **Counting on a remote subscriber inside the transaction** — You publish OrderPlaced to a stock service in another process. You expect it to reserve stock inside the order's transaction. Once the event leaves the process, that atomicity is gone. The order commits, the reservation fails later, and nothing rolls the order back. When both must succeed or fail together, keep both writes in one process and transaction.
- **Publishing before the commit** — You publish OrderShipped, then the transaction rolls back. Subscribers act on a fact that never happened and email a customer about an order that did not ship. Moving the publish after the commit loses the event when a crash lands between the two. Write the event in the same transaction through an [outbox](../distributed/coordination/outbox.md).
- **The table row shipped as the event** — Your event is the order table row, with its column names and internal flags. Every subscriber now reads your persistence model. Renaming a column breaks consumers you have never met, because a published shape is a contract forever. Name the fact in the past tense and carry only the data that explains it.
- **An event for a local detail** — You raise CartRecalculated so a method in the same module can update a total. Nobody outside needs the fact, and the reaction is local and synchronous. The event hides the call from anyone tracing the flow. Call the method directly.

## Use cases
<!--meta block=usecases-->

- **Side effects the owner should not know about** — An [aggregate](aggregate.md)'s change should start work such as a cache refresh or an audit entry. Raise one event and make each reaction a subscriber, so the aggregate's transaction stays small and its code stays closed to new listeners.
- **Several contexts react to one occurrence** — Shipping, billing and notifications each need to know an order was placed. Publish one versioned integration event built from the domain event, so all three react without being wired into the order code.
- **A record of what happened, not only the current state** — You need an audit trail of what changed and when. Persist the events as they occur, and the stream answers questions the current row cannot. Make them the system of record and you have [event sourcing](../architecture/event-sourcing.md).
- **A workflow across services with no coordinator** — Each step of a multi-service workflow starts when the previous step's fact is published. A choreographed [saga](../distributed/coordination/saga.md) reacts to domain events, so no central service calls every step. Each step lands after the last one commits, so you own delivery, ordering and the in-between state.
- **Local copies in other services** — A consumer keeps its own copy of order data so it never calls the order service at request time. Publish fat events that carry the full data, as in [event-carried state transfer](../messaging/event-carried-state-transfer.md), and accept that the payload duplicates state.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an aggregate recording an event"
import { randomUUID } from "node:crypto";

interface DomainEvent {
  readonly eventId: string; // handlers skip an id they have seen
  readonly type: string;
  readonly occurredAt: Date;
}

class OrderShipped implements DomainEvent {
  readonly eventId = randomUUID();
  readonly type = "OrderShipped";
  readonly occurredAt = new Date();
  constructor(readonly orderId: string, readonly trackingCode: string) {}
}

class Order {
  private events: DomainEvent[] = [];
  private status: "pending" | "shipped" = "pending";

  constructor(private readonly id: string) {}

  ship(trackingCode: string): void {
    if (this.status === "shipped") return; // no double-shipping
    this.status = "shipped";
    this.events.push(new OrderShipped(this.id, trackingCode));
  }

  // The repository saves the aggregate and these events to an outbox table in one transaction; a relay publishes them.
  pullEvents(): DomainEvent[] {
    const pending = this.events;
    this.events = [];
    return pending;
  }
}
```

## In the wild
<!--meta block=wild-->

- **Axon Framework** — 5.0 released 2025; command handlers publish domain events, `@EventHandler` methods react, and event-sourced models rebuild state by replaying them. {#wild-axon-framework}
- **Spring Data @DomainEvents** — Since 1.13 (2017); `AbstractAggregateRoot.registerEvent()` collects events, and the repository's `save()` publishes them through Spring's `ApplicationEventPublisher`. {#wild-spring-data-domain-events}
- **Microsoft eShop** — C# reference application. Aggregates collect MediatR `INotification` domain events. The database context publishes them just before saving, so handlers share its transaction. {#wild-microsoft-eshop}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Payload strategy: thin or fat** — A thin event carries an id and type, so subscribers call back. A fat event carries the data they need, which saves the round trip but leaves a larger schema to maintain.
- **Dispatch timing** — Whether handlers run inside the raising transaction, right after it commits, or from an outbox written in that transaction. The choice decides whether handler side effects roll back with the aggregate. It also decides whether a rollback can leave a phantom event or a crash can lose one.
- **Event schema version** — An explicit version on the published shape so consumers tolerate change. An unversioned public event cannot evolve without breaking subscribers.
- **Partition or ordering key** — The key that assigns each event to a partition when the transport between processes is partitioned. It decides what ordering guarantee consumers receive.

### Signals to watch
<!--meta polarity=signal-->

- **Dispatch lag** — Time between the commit and the event reaching subscribers — the width of the eventual-consistency window.
- **Failed-handler and dead-letter count** — Events whose handlers threw and were parked or retried. A rising count means a handler cannot parse the shape, has a bug, or calls a dependency that is failing.
- **Consumer backlog** — Undelivered or unprocessed events queued for a subscriber, showing whether reactions are keeping pace with emissions.

### Failure modes under load
<!--meta polarity=failure-->

- **Phantom or lost event** — Dispatch is not tied to the commit. After a rollback, subscribers act on something that never happened. After a crash, they never hear of a change that did.
- **Schema break** — An edited or removed field silently breaks every subscriber still deserializing the old shape.
- **Non-idempotent consumer under redelivery** — At-least-once delivery redelivers on failure or timeout, and a handler that is not idempotent double-applies its effect. Fix: record the event id with the effect in one transaction and skip an id already seen.

### Readiness checklist
<!--meta polarity=check-->

- Choose the dispatch timing deliberately (see the knob above).
- Send anything that must survive the commit or leave the process through an outbox.
- Version the public event shape and keep changes additive; treat a field change as a new version.
- Make every consumer idempotent, because at-least-once delivery will redeliver.
- Carry the domain fact, not persistence-model fields, so subscribers do not couple to internals.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Event Storming](../../themes/event-storming.md) — The note on the wall, in the past tense {#fluency-event-storming}
- [Event Modeling](../../themes/event-modeling.md) — The fact recorded once the command is accepted {#fluency-event-modeling}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Event-Driven Architecture](../architecture/eda.md) — Domain events are the facts that services publish and react to in an event-driven architecture (EDA)
- [Saga](../distributed/coordination/saga.md) — Choreographed sagas react to domain events
- [Aggregate](./aggregate.md) — Aggregates emit domain events on change
- [Event Sourcing](../architecture/event-sourcing.md) — Persist the events the domain emits
- [Publish-Subscribe](../messaging/pubsub.md) — Publish domain events to interested parties
- [Bounded Context](./bounded-context.md) — Crossing a context boundary makes it an integration event
- [Outbox](../distributed/coordination/outbox.md) — Write the event in the same transaction as the state change, so a crash cannot lose it and a rollback cannot leave it.
- [Idempotency](../messaging/idempotency.md) — Handlers must be repeat-safe, because the relay delivers at least once
- [Inbox](../distributed/coordination/inbox.md) — Consumer side: store the event id with the effect and skip repeats

**Part of**

- [Event Sourcing](../architecture/event-sourcing.md) — The log is a sequence of domain events

**Often confused with**

- [Event-Carried State Transfer](../messaging/event-carried-state-transfer.md) — When an event carries enough data for consumers to keep a local copy, it is Event-Carried State Transfer.

**Exposed to**

- [Dual-Write Inconsistency](../../hazards/dual-write-inconsistency.md) — Publishing beside the commit is two writes that can disagree; the outbox closes it

<!-- relationships:end -->
