---
title: Saga
description: Coordinates a multi-step transaction across services
area: distributed-coordination
owner: Oleksandr Derechei
tags: [transactions, error-handling]
status: stable
aliases: [choreography, orchestration saga, saga pattern, long-running transaction, distributed transaction without two-phase commit]
solves: [my payment went through but the order never got created and nothing rolled it back, I need a transaction across three services and there is no shared database to roll back, half of my multi-step workflow ran and now the data is inconsistent, locking every service's data until the slowest one answers makes my cross-service transaction time out, a later step failed and I have no way to undo the work the earlier steps already committed]
asks: [How do I refund a card automatically when the stock reservation in another service fails afterwards?, What is the approach where each service commits locally and compensating actions run in reverse after a failure?, "If I book a flight and then the hotel is full, how does the system cancel the flight?", "How should I order compensatable, pivot and retriable steps when each microservice commits to its own database?"]
favourite: true
---

# Saga

Breaks a business transaction that spans several services into a chain of local transactions. If a later step fails, compensating actions undo the earlier ones.

## What it is
<!--meta block=description-->

A business process that spans several services has no single transaction to roll back: the card is charged and the stock reservation then fails. A saga splits it into small local transactions, each committed on its own. Each step you can reverse has an undo; steps after an irreversible one are retried until they succeed. If an earlier step fails for good, the undos run in reverse, for each step that may have finished. You give up isolation meanwhile.

## Explained
<!--meta block=explain-->

Each step commits in its own service, and services coordinate either by reacting to each other's events or through a coordinator that commands each step. If a later step fails for a real reason, you run the undos in reverse order, for each step that finished or may have finished. Nobody then stays charged for an order that will never ship. Choose it over a single cross-service transaction, which would hold locks until the slowest service answers, when you cannot couple their availability. You pay with isolation: while the saga runs, other readers see half-done state.

- **Undo is a business decision.** A refund is not an un-charge. Agree each reversal with its owner; place the irreversible step as late as possible.
- **Replays.** Key steps and undos by saga id and make them safe to repeat.
- **Two writes per step.** Saving and announcing can fail apart. Announce through an [outbox](outbox.md), an event row saved in the same local transaction.
- **Readers see the middle.** Mark the order provisional until the saga finishes.

**Example.** Checkout runs three steps for order o-31. It charges 60 at 0 s and reserves stock at 0.4 s, which fails because the last item sold. The saga runs the undo for the charge, a refund of 60 keyed by saga id o-31, so a replayed refund pays only once. While the charge stands, the order shows as pending so no other screen reads it as paid. The customer's statement shows a charge and a refund rather than nothing, which is the cost.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one checkout cross three services when no database can lock them all? Each step commits in its own service's data before the next is issued, so no service holds locks while another one works."
flowchart LR
    Coord["Saga coordinator"]
    subgraph S1["One local transaction"]
        Pay["Payment Service"]
        PayDB[("Payments table")]
    end
    subgraph S2["One local transaction"]
        Stk["Stock Service"]
        StkDB[("Stock table")]
    end
    Ship["Shipping Service"]
    Coord -->|"1 charge card"| Pay
    Pay -->|"2 commit"| PayDB
    Coord -->|"3 reserve stock"| Stk
    Stk -->|"4 commit"| StkDB
    Coord -->|"5 book shipment"| Ship
```

```mermaid caption="How does the same checkout run with no coordinator? Each service commits its step, publishes an event, and the next service reacts to it; a failure event makes the earlier services undo their own steps."
flowchart LR
    Pay["Payment Service"]
    Stk["Stock Service"]
    Ship["Shipping Service"]
    Bus[("Event bus")]
    Pay -->|"1 publish ChargeCommitted"| Bus
    Bus -->|"2 deliver ChargeCommitted"| Stk
    Stk -->|"3 publish StockReserved"| Bus
    Bus -->|"4 deliver StockReserved"| Ship
    Stk -.->|"publish StockFailed"| Bus
    Bus -.->|"deliver StockFailed, Payment refunds"| Pay
```

```mermaid caption="What does a failure at each step undo? It enters the reverse chain at the last committed step, so every committed step is undone, latest first. The figure shows clear refusals; a step that still times out after its last retry is undone too."
flowchart LR
    A["Order created"] -->|"charge"| B["Payment charged"]
    B -->|"reserve"| C["Stock reserved"]
    C -->|"book"| D["Shipment booked, saga complete"]
    C -.->|"booking fails"| R["Undo: release stock"]
    B -.->|"reserve fails"| P["Undo: refund payment"]
    R -.->|"then"| P
    A -.->|"charge fails"| F["Saga failed, committed steps undone"]
    P -.->|"all undone"| F
```

## Variations
<!--meta block=variations-->

- **[Orchestration](./workflow-orchestration.md)** — A saga execution coordinator issues each step as a command and persists the saga's progress as a state machine. The transaction logic lives in one visible place instead of scattered across services. It suits many participants and keeps them loosely coupled. The price is a coordinator that must itself be durable and highly available, or the whole flow stalls.
- **Choreography** — Each service publishes a [Domain Event](../../ddd/domain-event.md) when its step completes, and downstream services subscribe and react on their own. It has no central coordinator and no single point of failure, which suits a few participants. With more, the dependencies between them are hard to trace, because the flow is spread over every participant's code.
- **Forward versus backward recovery** — A failed step does not automatically mean undo. A platform-level failure — a timeout, a dropped connection, an instance that died — takes forward recovery: retry the local transaction and continue the sequence. An application-level failure — the payment was declined, the item is out of stock — takes backward recovery: compensate the steps that already committed. Classify the failure before choosing a direction, or a short outage reverses a saga that needed only a retry.
- **[Compensating Transaction](../resilience/compensating-transaction.md)** — The undo for one step. It runs for a step that committed and must be reversed in business terms. It also runs for a step whose outcome is unknown after its last retry. That undo must do no harm if the step never ran, and must block the step's request if it arrives late. Idempotent retries absorb transient errors and need no compensation.
- **Semantic lock** — Mark an entity provisional or pending while its saga runs. Concurrent readers and writers then see that the state is not final.
- **Pivot step** — Choose the place of the one step that cannot be undone. Every step before it can still be compensated. Every step after it is retried, idempotently, until it succeeds. Once the pivot commits, the saga can only go forward to completion.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Avoids distributed locks and two-phase commit** — each service stays autonomous and available.
- **Scales horizontally**, since no participant blocks waiting on the others' votes.
- **An orchestrated saga documents the process** — the coordinator's state machine lists every step and its compensation in one place.
- **Works across heterogeneous datastores**; each service keeps its own transaction technology.

### Cons
<!--meta polarity=con-->

- **No isolation**: partial saga state is visible to other transactions mid-flight, unless masked by a semantic lock.
- **Every step before the pivot needs a compensation** designed for it; the pivot and the steps after it need idempotent forward retry instead.
- **A failure now spans several services** — tracing and debugging needs distributed context.
- **Compensations must themselves be idempotent and retry-safe**, and nothing compensates a compensation. Send the ones that exhaust their retries to a dead-letter queue that an operator watches.
- **Choreography hides the whole flow** — the flow exists only as the sum of every participant's subscriptions, so nobody can say where an order is. Thread a [Correlation Identifier](../../messaging/correlation-identifier.md) through every step, or move the sequence into an orchestrator that persists it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A business transaction spans multiple** services or databases with no shared transaction manager.
- **Two-phase commit is off the table**, or coupling every participant's availability is unacceptable.
- **Steps are naturally reversible, or an approximate rollback** — refund, cancel, release — is good enough.

### Avoid when
<!--meta polarity=avoid-->

- **The whole operation stays inside one service**, where a local transaction already gives you atomicity, consistency, isolation and durability (ACID).
- **A business refusal can follow an irreversible step**, and the flow has no failure state that the business can record and accept. An irreversible step alone is no reason to drop the saga. Make it the [pivot](saga.md#variations-item-6), and retry each later step until it succeeds.
- **You need strict isolation** or a single consistent view mid-transaction — sagas only give you eventual consistency.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Refund keyed by saga id when stock runs out** — Payment and stock live in separate services, so no single transaction covers checkout. The charge of 60 stands when the last item sells, and the saga refunds keyed by saga id o-31, so a replay pays once. A pending mark, a semantic lock, keeps the order from reading as paid.
- **Retry a timeout, compensate a decline** — Classify each failure before you pick a direction. A timeout or a dropped connection gets a retry of the same local transaction, and the saga carries on. A declined payment or an empty shelf gets the undos of the committed steps, in reverse. Without the split, a short outage reverses an order that needed only a second try.
- **The irreversible step as late as possible** — Place the one step you cannot undo, the pivot, after every step that the business can refuse. If one of those steps is refused, the undos of the earlier ones still work. Every step after the pivot is retried idempotently until it succeeds, because the saga can no longer go back.
- **Each step announced through an outbox** — A step saves its change and announces it, and the two writes can fail apart. Write the event to an [outbox](outbox.md) in the same local transaction as the change. The next step then never misses an event for work that committed, and never hears about work that rolled back.

### Bad
<!--meta polarity=bad-->

- **A saga inside one service** — You split an order update into steps with undos, but every table lives in one database. A local transaction already gives you all-or-nothing and isolation for free. The saga trades that away for half-done states that readers can see and undos you must write and test.
- **Showing the half-done order as final** — The charge commits and the order screen reads paid while stock is still being reserved. The reservation fails and the refund runs, but a customer or a report has already acted on a paid order. Mark the order pending, a semantic lock, until the saga finishes.
- **A refund that is not safe to repeat** — The refund call times out after it succeeded. The retry pays the customer a second time. Nothing compensates a compensation, so the double refund stands. Key every undo by saga id so a repeat does nothing, as [idempotency](../../messaging/idempotency.md) describes. Send undos that exhaust their retries to a dead-letter queue that an operator watches.
- **Choreography with no thread through it** — Many services each react to the last one's event, and none carries a shared id. The flow exists only as the sum of their subscriptions, so nobody can say where a stuck order is. Thread a [correlation identifier](../../messaging/correlation-identifier.md) through every step, or move the sequence into an orchestrator that persists it.

## Use cases
<!--meta block=usecases-->

- **Checkout across services that own their data** — Payment, stock and shipping each keep their own database, and no transaction manager spans them. A saga turns the order into one local transaction per service, so each stays available on its own.
- **Two-phase commit is off the table** — The whole flow must not wait on the slowest participant. Or one store does not support a shared commit. A saga drops the global lock and the votes, so no service blocks on another.
- **Bookings with a business undo** — Reserving a seat, booking a courier and charging a card each have a plain reversal: release, cancel, refund. A saga fits when that approximate rollback is good enough for the business.
- **Long flows through outside vendors** — You run an identity check and a sanctions screen at outside vendors. You cannot roll either back, and a failed flow must still end somewhere. Make each step a local transaction with an explicit failure state. A failed flow then ends in a recorded terminal state, with no rollback across vendors.
- **A write that crosses a data split** — You split data by function, and one user action now touches two areas whose stores share nothing. The cross-area write becomes a saga, because no single transaction reaches both stores.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — three steps, each carrying the undo that takes it back"
interface Step {
  run: (orderId: string) => Promise<void>;
  undo: (orderId: string) => Promise<void>;   // how this step is taken back
}

const steps: Step[] = [
  { run: (o) => payments.charge(o),  undo: (o) => payments.refund(o) },
  { run: (o) => stock.reserve(o),    undo: (o) => stock.release(o) },
  { run: (o) => shipping.book(o),    undo: (o) => shipping.cancel(o) },
];

async function runSaga(orderId: string): Promise<void> {
  const started: Step[] = [];
  for (const step of steps) {
    try {
      started.push(step);            // before the call: a timed-out step may have committed
      await step.run(orderId);       // one service, one local transaction
    } catch (err) {
      // Toy: in-memory list, no retry, no saga-id key, no dead-letter. Production needs
      // a durable step log and per-undo retry (see tradeoffs, con 4).
      // Each undo must be safe when its step never ran.
      for (const s of [...started].reverse()) await s.undo(orderId);
      throw err;
    }
  }
}
```

```typescript summary="TypeScript — a forward-only KYC saga with terminal failure states"
type FlowState =
  | "pending" | "verifying" | "screening"
  | "cleared" | "rejected" | "dead";

interface Step {
  running: FlowState;                        // state held while the step runs
  run: (flowId: string, personaId: string) => Promise<void>;
}

const steps: Step[] = [   // each vendor call is keyed by flowId, so a retry is safe
  { running: "verifying", run: (f, p) => idVendor.submit(f, p) },
  { running: "screening", run: (f, p) => sanctionsVendor.screen(f, p) },
];

async function withRetry(call: () => Promise<void>, attempts = 3): Promise<void> {
  for (let i = 1; ; i++) {
    try { return await call(); }
    catch (err) {
      if (err instanceof Refused || i === attempts) throw err;  // a rejection is final
      await sleep(2 ** i * 1000);                                // a short outage gets another try
    }
  }
}

// Toy: after a crash nothing resumes the flow. Production needs a worker that finds
// flows left in a running state and continues each from its saved step.
async function runFlow(flowId: string, personaId: string): Promise<void> {
  for (const step of steps) {
    await flows.setState(flowId, step.running);
    try {
      await withRetry(() => step.run(flowId, personaId));
    } catch (err) {
      // No compensation: a submitted ID check cannot be un-submitted.
      // A failure ends in a terminal state, not in an undo.
      await flows.setState(flowId, err instanceof Refused ? "rejected" : "dead");
      return;
    }
  }
  await db.transaction(async (tx) => {       // state and event commit together
    await tx.flows.setState(flowId, "cleared");
    await tx.outbox.enqueue(flowId, "flow.cleared");
  });
}
```

## In the wild
<!--meta block=wild-->

- **Temporal** — 1.0 in 2020; workflow code registers a compensation before each activity and runs them in reverse, and the workflow survives worker crashes. {#wild-temporal}
- **AWS Step Functions** — since 2016; a Catch on each task state routes a failure to compensating states, as AWS Prescriptive Guidance documents. {#wild-step-functions}
- **MassTransit** — v9 commercial, open-source v8 maintained through 2026; a state machine correlates events by id and persists each saga. {#wild-masstransit}
- **NServiceBus** — current; a saga is a message-driven state machine persisted between correlated messages, and its timeouts are messages it schedules itself. {#wild-nservicebus}
- **Wolverine** — current; a saga persists its state in the same transaction and outbox as the messages it sends, so the two cannot disagree. {#wild-wolverine}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Step retry policy** — Max attempts and backoff before a transient step failure is treated as fatal and turns the saga around. Let the retries span the participant's usual recovery time. If they end earlier, you undo sagas that a later retry would have completed.
- **Step and saga timeouts** — How long one step, and the whole flow, may stay open before it is abandoned. The saga timeout only starts the undos. Provisional state stays visible to everyone else until the last undo ends.
- **Failure classification** — Which error codes count as a business rejection (undo the saga) and which as a platform failure (retry the step). The mapping decides whether a failed step is retried or the saga is undone, so keep it where a domain expert can change it.
- **Compensation retry and escalation** — How many times a failed compensation is retried, and where it lands when the retries run out. Nothing compensates a compensation, so the landing spot has to be explicit.
- **In-flight saga concurrency** — A cap on how many sagas run at once. It limits the load on the participants, and how much half-applied state the rest of the system can see.

### Signals to watch
<!--meta polarity=signal-->

- **Open saga count and age** — How many sagas are in flight and how old the oldest is. A growing tail of long-lived sagas often means steps are stalling or compensations are not firing; check per-step failure rate to tell which. Alert when the oldest saga's age passes the saga timeout.
- **Compensation / rollback rate** — Fraction of sagas that end in compensation rather than completion. A spike points at a specific failing step dragging whole transactions into rollback.
- **Per-step failure rate** — Failures attributed to each participant. It shows which service makes sagas roll back.
- **Saga duration p99** — End-to-end time from the first step to the final commit or compensation. During this time everyone else can see partial state.

### Failure modes under load
<!--meta polarity=failure-->

- **Compensation fails** — A step committed but its compensation cannot complete; the saga is stuck half-applied and no automatic path exists to fix it. It must be alerted and routed to manual repair.
- **Non-idempotent replay** — A retried or redelivered step applies twice, such as a double charge. The step or its compensation was not keyed by saga id.
- **Stuck saga holds a semantic lock** — A step neither completes nor times out, so the entity stays marked provisional. Readers that respect the lock then wait, or show a pending state that never ends.
- **Dirty reads of partial state** — A saga gives no isolation, so other transactions see intermediate state and act on it before the saga ends. An example is an order that exists but is not yet paid.
- **A short outage read as a rejection** — Under load the participants time out, and the classifier files those timeouts as business failures. Sagas that needed one retry are undone instead, and the compensations add load to services that are already slow.

### Readiness checklist
<!--meta polarity=check-->

- Every step before the pivot has a compensation (see Trade-offs)
- Steps and compensations are idempotent and keyed by saga id so replays are safe
- The pivot step is named
- Somebody is on the other end of the dead-letter path, and they have been shown what a stuck compensation looks like before it happens
- A correlation id threads through every step for distributed tracing of a failure
- The classifier was exercised against a participant that hangs, not only one that declines — that is the case it gets wrong

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [CAP Theorem](../../../themes/cap-theorem.md) — Choose availability, then reconcile with eventual consistency {#fluency-cap-theorem}
- [Consistency & Replication](../../../themes/consistency-and-replication.md) — Eventual consistency across services {#fluency-consistency-and-replication}
- [Multi-Step Processes](../../../themes/multi-step-processes.md) — Sequence local transactions, compensating on failure {#fluency-multi-step-processes}
- [Event Modeling](../../../themes/event-modeling.md) — A policy on the wall becomes a coordinated process {#fluency-event-modeling}

<!-- fluency:end -->

## Check yourself
<!--meta block=selfcheck-->

> **Why can another transaction see a half-finished saga?**
>
> A saga has no isolation, so partial state is visible mid-flight unless a semantic lock masks it, see [con 1](saga.md#tradeoffs-con-1).

> **What do you do with a compensation that keeps failing?**
>
> Nothing compensates a compensation, so route it to a dead-letter queue with an operator behind it, see [con 4](saga.md#tradeoffs-con-4).

> **When is a saga the wrong tool?**
>
> When one service owns the whole operation, a local transaction already gives you ACID, see [avoid 1](saga.md#usage-avoid-1).

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Outbox](./outbox.md) — Publish each saga step reliably via the outbox
- [Inbox](./inbox.md) — Receive saga steps reliably via the inbox
- [Domain Event](../../ddd/domain-event.md) — Choreographed sagas react to domain events
- [CQRS](../../architecture/cqrs.md) — A saga reacts to events from the write side and sends it the next command
- [Correlation Identifier](../../messaging/correlation-identifier.md) — Correlate the steps of one saga
- [Workflow Orchestration](./workflow-orchestration.md) — A saga's steps can be driven by a durable orchestration engine rather than choreographed by events
- [Sweeper](./sweeper.md) — A step that neither completes nor times out emits no event — a sweep is what expires it and starts the compensation
- [Minimize Coordination](../../../principles/minimize-coordination.md) — A saga is what multi-step work looks like once the global lock is gone
- [Functional Partitioning](../routing/functional-partitioning.md) — It is what a cross-area write becomes once data is split by function, because no store spans the boundary
- [Microservices](../../architecture/microservices.md) — The saga exists because services own their data separately.
- [Aggregate](../../ddd/aggregate.md) — Each saga step is one transaction on one aggregate.
- [Event-Driven Architecture](../../architecture/eda.md) — Sagas run on events between services
- [Retry with Backoff](../resilience/retry-backoff.md) — Retries a transient step failure before the saga unwinds
- [Timeout / Deadline](../resilience/timeout-deadline.md) — A step or saga timeout decides when a stalled saga starts to undo
- [Microservices Design](../../../themes/microservices-design.md) — Needed once each service owns its own database
- [Actor Model](../../concurrency/actor-model.md) — Actors give each step an isolated owner

**Alternative to**

- [Two-Phase Commit](./two-phase-commit.md) — A saga gives up the single atomic commit and the isolation of two-phase commit, so no participant waits on the slowest.
- [Pessimistic Locking](./pessimistic-locking.md) — A saga coordinates steps across services; a row lock covers one transaction.

**Requires**

- [Idempotency](../../messaging/idempotency.md) — Steps and compensations must be replay-safe

**Composed of**

- [Compensating Transaction](../resilience/compensating-transaction.md) — A saga undoes work with compensating transactions

**Part of**

- [Resilience](../../../themes/resilience.md) — Resilience's answer to a multi-service change that fails partway, with no distributed transaction

**Often confused with**

- [Routing Slip](../../messaging/routing-slip.md) — A routing slip carries its route in the message; a slip with undo entries is the choreographed cousin

**Prevents**

- [Dual-Write Inconsistency](../../../hazards/dual-write-inconsistency.md) — Replaces the distributed transaction the dual write silently assumed
- [Distributed Monolith](../../../hazards/distributed-monolith.md) — Insisting on atomic cross-service transactions is one of the ways services end up welded together.

**Exposed to**

- [Retry Storm](../../../hazards/retry-storm.md) — Can fall into retry storm when each step's retries and its compensations multiply load on a service that is already failing

**Demonstrated by**

- [Robinhood](../../../designs/robinhood.md) — consistency across services with no shared transaction is held by ordered steps plus a reconciler, not an atomic commit
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — a long-running flow whose compensation is a recorded terminal rather than a rollback across third parties

**Implemented by**

- [Workflow orchestrators](../../../comparisons/workflow-orchestrators.md) — Which engine runs your sagas: Temporal, Azure Durable Functions or a cloud state machine. The batch schedulers serve another job first.
- [Compute](../../../capabilities/compute.md) — A managed workflow engine runs the orchestrated saga and survives a crash mid-way.
- [Messaging & Eventing](../../../capabilities/messaging.md) — Managed workflow orchestration hosts the saga as a definition instead of retry code.

<!-- relationships:end -->
