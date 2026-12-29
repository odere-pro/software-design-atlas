---
title: Compensating Transaction
description: Undoes completed steps when a later step fails
area: distributed-resilience
owner: Oleksandr Derechei
tags: [transactions, error-handling]
status: stable
aliases: [compensating action, undo step, semantic undo, compensation, rollback across services]
solves: [the payment went through but the order never got created and support fixes it by hand, my checkout died halfway and left inventory reserved forever, i cannot wrap three separate services in one database transaction, when step four fails i have no idea how to unwind steps one through three, we keep finding records stuck in a half-finished state after a crash]
asks: [How do I refund a card and release reserved stock automatically when booking the courier fails?, What is it called when every step in a multi-service operation has an opposite action that reverses its business effect?, "I booked a flight and a hotel, but the car failed. How does the program cancel the first two?", How should an orchestrator run idempotent reversal steps in reverse order when we cannot use two-phase commit across microservices?]
---

# Compensating Transaction

When a later step fails after earlier steps committed, run an explicit undo for each of them: a refund, a release, a cancellation. No distributed rollback will do it for you.

## What it is
<!--meta block=description-->

Once an operation spans independent services, no shared commit can roll it all back when a late step fails. A compensating transaction pairs each step with an undo, such as refund for charge. When a step fails, the orchestrator runs the undos in reverse, for each step that finished or may have finished. An undo reverses the business effect, so it corrects the state afterward instead of preventing it.

## Explained
<!--meta block=explain-->

A compensating transaction is an undo step that you write for each step of an operation that spans several services. You run the undos in reverse when a later step fails. Each service saves its own work for good, so no lock is held across services and none waits on the slowest. If you reserve stock and charge a card, and then the shipment fails, you refund the charge and release the stock. Without the undos, the failure leaves a charged customer with nothing shipped, and someone finds and fixes it by hand. Choose it over a single database transaction only when the steps live in different services. Choose it over [two-phase commit](../coordination/two-phase-commit.md), where every service locks its data until all agree, when you cannot hold locks that long. An undo means the opposite business effect, not erased history: a refund leaves the charge on record.

- **Hand-written undos.** You write every undo yourself, so write it together with its step.
- **Visible half-done state.** Customers can see it, so show it as pending.
- **Steps with no undo.** A sent email cannot be taken back, so run such steps last.
- **Undos can fail.** Make each one safe to repeat, retry it with backoff, and park it for a person if retries run out.

**Example.** An order has three steps: reserve the last unit of stock, charge 40 dollars, book a courier. The courier has no van and refuses, so there is no booking to undo. The orchestrator runs the undos in reverse: refund 40 dollars, then release the unit. The first refund call times out, so it is retried after 5 s with the same refund key. The key lets the payment service ignore a duplicate request. For those 5 s the customer sees a charge and another buyer sees zero stock. That window is the cost. A confirmation email sent before the courier step could not be taken back, so it belongs after it.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one operation across three services undo itself when the last step fails? The log records each step at 1, 3 and 5, before its call, so a step that timed out is compensated too. Shipping refuses outright at 6, so the figure leaves out its undo, which has nothing to cancel. At 7 to 9 the orchestrator walks the log backwards and runs each step's paired inverse — the money is refunded, not un-charged."
flowchart LR
    Orch["Orchestrator"]
    Log[("Saga log — which steps started")]
    subgraph Local["Each service commits locally — no shared transaction"]
        Inv["Inventory"]
        Pay["Payment"]
        Ship["Shipping"]
    end
    Orch -->|"1 record: reserve started"| Log
    Orch -->|"2 reserve stock"| Inv
    Orch -->|"3 record: charge started"| Log
    Orch -->|"4 charge card"| Pay
    Orch -->|"5 record: shipment started"| Log
    Orch -->|"6 create shipment — no capacity"| Ship
    Log -->|"7 read started steps, newest first"| Orch
    Orch -->|"8 refund the charge"| Pay
    Orch -->|"9 release the stock"| Inv
```

```mermaid caption="In what order do the calls run when the last step fails? The undos start only after shipping refuses, newest first: refund, then release."
sequenceDiagram
    autonumber
    participant O as Orchestrator
    participant Inv as Inventory
    participant Pay as Payment
    participant Ship as Shipping
    O->>Inv: reserve stock
    Inv-->>O: reserved
    O->>Pay: charge card
    Pay-->>O: charged
    O->>Ship: create shipment
    alt shipment created
        Ship-->>O: shipped
    else shipping fails
        Ship--xO: no carrier capacity
        O->>Pay: refund charge (compensate)
        Pay-->>O: refunded
        O->>Inv: release stock (compensate)
        Inv-->>O: released
    end
```

## Variations
<!--meta block=variations-->

- **Semantic or exact rollback** — Choose a semantic undo, a new transaction that offsets the old one, when a database rollback cannot span the services. An exact rollback restores the previous state, so it is safe only when nothing else has changed that state since.
- **Pivot transaction** — The step after which the saga, the chain of steps and undos, goes forward no matter what. If the pivot is refused, undo the earlier steps. If it times out, retry it with the same key until you know its result. Once the pivot succeeds, retry every later step until it succeeds. Order steps as compensable first, then the pivot, then retriable steps, so a failure after the pivot never needs an undo.
- **[Idempotency](../../messaging/idempotency.md)** — A compensation can fail and need a retry, so it must be safe to run twice. A retried refund must return the money only once.
- **Best-effort or guaranteed compensation** — Best-effort compensations run once from memory and are lost if the process crashes mid-undo. Durable ones persist each compensation as a queued task and retry it until confirmed.
- **Unknown outcome** — A step that fails by timeout may have committed, so run its undo too. The undo must do no harm if the step never ran. It also records the step's key as cancelled, so the service rejects the original request if that request arrives later.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Avoids holding locks or open transactions** across services for the life of a whole operation.
- **Lets each service commit locally** and keep its own consistency boundary intact.
- **Turns partial failure into an automatic recovery**, provided compensations are idempotent and durably retried.
- **Composable** — a saga is just a list of steps, each carrying its own undo.

### Cons
<!--meta polarity=con-->

- **Compensations are bespoke business logic for every step** — the platform cannot generate them for you.
- **The system passes through** a visibly inconsistent intermediate state; a customer may see a charge before the refund lands.
- **Not everything is compensable** — a sent email or a shipped package has no clean undo.
- **A failed compensation** leaves the saga half-undone; see failure modes under Operating it.
- **The half-done state is not isolated**; others can read or overwrite it, so an undo may find a different value than it wrote.
- **An undo cannot retract work** others already started from the half-done state they saw.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A single business operation spans multiple services** or databases with no shared transaction manager.
- **Every step of the multi-service operation** has a reasonable semantic undo: release, refund, cancel.
- **Availability over locks** — availability matters more than holding locks until the operation commits.

### Avoid when
<!--meta polarity=avoid-->

- **All the state lives in one database** — use a real ACID (atomicity, consistency, isolation, durability) transaction instead of building this by hand.
- **A step is genuinely irreversible** with no meaningful compensation — design a pivot point around it instead.
- **The operation is a single idempotent call** with no ordering dependency — plain retry already covers it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Undo in reverse when the courier booking fails** — An order reserves the last unit of stock, charges 40 dollars, then books a courier. The courier has no van and refuses, so the orchestrator refunds the 40 dollars and releases the unit. Register each undo before its step runs, because a charge or booking that times out may have committed. Each undo must do no harm if its step never ran. The customer is not left charged with nothing shipped.

  ```typescript
  const undos: Array<() => Promise<void>> = [];
  try {
    undos.push(() => releaseStock(order));      await reserveStock(order);
    undos.push(() => refund(order, refundKey)); await charge(order, 40);
    undos.push(() => cancelCourier(order));     await bookCourier(order);
  } catch (err) {
    for (const undo of undos.reverse()) {
      // tries again after 5 s, 10 s and 20 s, then throws
      try { await retryWithBackoff(undo); } catch (e) { await parkForPerson(order, e); }
    }
    throw err;
  }
  ```

- **Retry the refund with the same refund key** — The first refund call times out. Retry it after 5 s with the same refund key, so the payment service ignores the duplicate and refunds once. That key is what makes the undo [idempotent](../../messaging/idempotency.md). Space the retries with [backoff](retry-backoff.md) and park the undo for a person if they run out, so a stuck refund never fails silently.

- **Send the confirmation email after the courier booking** — A sent email cannot be taken back, so it has no undo. Run reserve, charge and courier booking first, since each can still be undone. Then send the email as a step that is only ever retried, with backoff, and parked for a person if retries run out. A failure there never needs an undo that nobody can write.

- **Show the half-done order as pending** — Between the charge and the refund, the customer can see the charge. Show the order as pending until every step has finished or been undone. The 5-second window then reads as work in progress, not as a lost payment.

### Bad
<!--meta polarity=bad-->

- **Hand-built undos inside one database** — All the state lives in one database, yet the team writes a refund and a release for every step. You now maintain bespoke undo logic and expose a half-done state that an ACID transaction would have hidden. Use the database transaction, which rolls the whole operation back with no code of yours.
- **An undo list held only in memory** — The orchestrator keeps the undos in memory and runs them once. The process crashes mid-undo, the refund is lost with it, and the order stays stuck half-undone. Persist each compensation as a queued task and retry it until confirmed, or let a durable [workflow engine](../coordination/workflow-orchestration.md) replay it after the crash.
- **Skipping the undo after a timeout** — The charge call times out, so the orchestrator treats it as never run and skips the refund. The charge may have committed, so the customer pays for a cancelled order. Run the undo for a timed-out step too. It must do no harm if the step never ran, and must block the charge if its request arrives late.
- **An undo that writes back the old value** — The release step sets stock back to the count it read before the reserve. The half-done state is not isolated, so another buyer reserved a unit in between, and the undo erases their reservation. Reverse the business effect instead: add the one unit back.

## Use cases
<!--meta block=usecases-->

- **One operation across services with no shared transaction manager** — An operation writes to two services, and the second write fails. An explicit undo of the first write restores a consistent state, so the failure does not leave a [dual write](../../../hazards/dual-write-inconsistency.md) split between them.
- **Operations too long to hold locks** — [Two-phase commit](../coordination/two-phase-commit.md) locks every service's data until all agree. When availability matters more than those locks, let each service commit locally and undo on failure. No service then waits on the slowest one.
- **An order flow that keeps gaining steps** — Each new step, such as a courier booking after the charge, needs its own undo. The platform cannot generate that undo for you. Write the compensation together with its step, so adding a step never leaves a gap in the rollback.
- **Rollbacks that must survive a worker crash** — Declare each step's undo in a durable [workflow engine](../coordination/workflow-orchestration.md). The Temporal Saga helper and the handlers of Business Process Model and Notation (BPMN) 2.0 work this way. The engine runs the compensations after a failure. Cap the undo retries with backoff to avoid a [retry storm](../../../hazards/retry-storm.md), then park the undo for a person.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a saga that undoes what it already did"
type Step = {
  action: () => Promise<void>;
  compensate: () => Promise<void>;
};

async function runSaga(steps: Step[]): Promise<void> {
  const started: Step[] = [];
  try {
    for (const step of steps) {
      started.push(step); // before the action: a timed-out step may have committed
      // compensate must be idempotent, do no harm if the step never ran,
      // and make the service reject this action if it arrives late
      await step.action();
    }
  } catch (err) {
    // best effort: `started` lives in memory, so a crash mid-undo loses it;
    // in production, persist it or run the saga on a durable workflow engine
    for (const step of started.reverse()) {
      // parkForRetry is yours: log the error and put the undo on a durable retry queue
      await step.compensate().catch((e) => parkForRetry(step, e));
    }
    throw err;
  }
}

await runSaga([
  { action: () => inventory.reserve(orderId), compensate: () => inventory.release(orderId) },
  { action: () => payment.charge(orderId),    compensate: () => payment.refund(orderId) },
  { action: () => shipping.create(orderId),   compensate: () => shipping.cancel(orderId) },
]);
```

## In the wild
<!--meta block=wild-->

- **Temporal** — current; Java has a `Saga` class with `addCompensation` and `compensate()`; in Go, Python and TypeScript you keep the undo list by hand. {#wild-temporal}
- **Camunda 8** — BPMN 2.0 compensation boundary and throw events since 8.5 (2024); the throw event runs the handlers of completed activities. {#wild-bpmn}
- **AWS Step Functions** — generally available since 2016; a `Catch` on each task routes a failure to states that undo the earlier steps. {#wild-step-functions}
- **MassTransit Courier** — C# routing slips, v8 open source, v9 commercial; when a later activity fails, `Compensate` undoes each that logged compensation data. {#wild-masstransit-courier}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Compensation retry policy** — How many times and with what backoff a failed compensation is retried before it is escalated. Compensations fail too, so one attempt is not enough.
- **Pivot point placement** — Which step marks the boundary past which the saga rolls forward (retry to success) instead of compensating backward.
- **Compensation durability** — Whether each pending compensation is persisted to a queue or journal so a crash mid-undo can resume, versus best-effort in-memory.
- **Idempotency key scope** — The key used to dedupe both actions and compensations so a retry cannot double-apply a refund or release.

### Signals to watch
<!--meta polarity=signal-->

- **Stuck / half-undone sagas** — Count of sagas that failed a compensation and are left partially rolled back awaiting intervention.
- **Time-to-consistency** — How long the system stays in the visibly inconsistent intermediate state before compensations complete.
- **Compensation dead-letter depth** — Compensations that exhausted their retries and were parked for manual handling.

### Failure modes under load
<!--meta polarity=failure-->

- **Compensation fails** — An undo step errors and, without retries and idempotency, the saga is stuck half-undone with no automatic path forward.
- **Non-idempotent double-apply** — A compensation that is not idempotent runs twice on retry after a partial success — refunding the same charge twice.
- **Irreversible step, no pivot** — A step that cannot be undone (email sent, package shipped) is reached without a pivot. The saga can then neither complete nor cleanly roll back.
- **Lost compensation on crash** — A crash mid-undo drops in-memory compensations; see the durability knob.

### Readiness checklist
<!--meta polarity=check-->

- Make every action and compensation idempotent, keyed so retries cannot double-apply.
- Persist pending compensations durably so a crash mid-undo can resume.
- Define a pivot point for any step that has no meaningful undo.
- Route compensations that exhaust retries to a dead-letter with an operator runbook.
- Alert on sagas stuck half-completed beyond a time bound.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Resilience](../../../themes/resilience.md) — Undo partial work on failure {#fluency-resilience}
- [Multi-Step Processes](../../../themes/multi-step-processes.md) — Undo a completed step when a later one fails {#fluency-multi-step-processes}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Workflow Orchestration](../coordination/workflow-orchestration.md) — A durable engine drives the undo steps and survives crashes mid-rollback
- [Retry with Backoff](./retry-backoff.md) — A failed compensation must be retried until the undo is confirmed
- [Dead Letter Channel](../../messaging/dead-letter-channel.md) — Parks compensations that exhausted their retries for a person, with a runbook
- [Service Layer](../../enterprise/service-layer.md) — A service layer runs it when a late step fails

**Requires**

- [Idempotency](../../messaging/idempotency.md) — An undo can fail and be retried, so each compensation must be safe to run again

**Part of**

- [Saga](../coordination/saga.md) — A saga undoes work with compensating transactions

**Often confused with**

- [Two-Phase Commit](../coordination/two-phase-commit.md) — Compensation undoes committed steps after a failure, where two-phase commit never lets them commit alone.

**Prevents**

- [Dual-Write Inconsistency](../../../hazards/dual-write-inconsistency.md) — When the second write fails, an explicit undo of the first restores a consistent state

**Exposed to**

- [Retry Storm](../../../hazards/retry-storm.md) — Retrying a failed undo against a service that is already down adds load; cap compensation retries and back them off.

**Implemented by**

- [Compute](../../../capabilities/compute.md) — Workflow engines run the compensations for you: each step declares its undo, and the engine replays them after a failure.
- [Workflow orchestrators](../../../comparisons/workflow-orchestrators.md) — Where each orchestrator lets you write the undo steps that it then runs.

<!-- relationships:end -->
