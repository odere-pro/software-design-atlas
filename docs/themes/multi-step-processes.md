---
title: Multi-Step Processes
description: Coordinating a process that spans several services without a distributed transaction
area: themes-data
owner: Oleksandr Derechei
tags: [transactions, error-handling, durability]
status: stable
aliases: [distributed transactions, sagas, saga pattern, long-running transaction, multi-service workflow, choreography vs orchestration]
asks: [How do I refund the card and release the stock when the shipping step of an order fails?, "Which approaches keep payment, inventory and delivery consistent when each has its own database and any of them can fail?", What should happen to the steps already done when a later step of an order goes wrong?, "Should a durable coordinator or event reactions drive our checkout across payment, stock and shipping, without two-phase commit?"]
---

# Multi-Step Processes

Coordinating one logical operation — charge, reserve, ship, notify — that spans several independently-failing services, where a single distributed transaction is impractical.

## The question
<!--meta block=description-->

Fulfilling an order charges a card, reserves stock, prints a label and waits for a warehouse worker. Each runs in a different service that can fail alone. No single database transaction covers them. The server driving the flow can crash between steps. A card provider's callback can reach another server that lacks the flow's state. This theme names what stands in for atomicity: sequence local commits, undo what already committed, and make every step safe to retry and resume.

## Explained
<!--meta block=explain-->

A multi-step process, such as fulfilling an order, touches several services that each have their own database. No local transaction can make all steps succeed or fail together. The usual answer is a [saga](../patterns/distributed/coordination/saga.md): each step commits on its own. If a later step fails for good, you run an undo step, called a [compensating transaction](../patterns/distributed/resilience/compensating-transaction.md), for each step already committed, such as a refund. Choose it over [two-phase commit](../patterns/distributed/coordination/two-phase-commit.md), where every service votes and keeps its locks until the decision. A lock held while a warehouse worker picks an item blocks every other order for that item. Then decide who runs the flow. Letting services react to one another's events is cheap for short flows and hard to follow when long. One [coordinator](../patterns/distributed/coordination/workflow-orchestration.md) that records its state after each step resumes from its last saved step after a crash.

- **Visible in-between states.** Customers see charged but not yet shipped. Show a pending status instead of hiding it.
- **Undo steps can fail.** Give each a unique key so a retry is safe, and after a per-step retry cap, route failures to a person.
- **A workflow engine adds a system.** If you want a coordinator for a few short flows, a progress row and a resuming job cost less.

**Example.** An order has 3 steps of 1 s each: charge the card, reserve stock, create the shipping label. The card is charged at 1 s. At 3 s the label step fails because the carrier rejects the address. The coordinator releases the stock, then refunds the card, 2 s in all. The order shows charged but pending for about 4 s. The refund has its own key, the order number plus "refund", so a retry cannot refund twice. If the refund fails 5 times, the case goes to a support queue. After a crash the coordinator resumes from its last saved step and repeats a step cut short, which is safe because each step is idempotent.

## The tradespace
<!--meta block=tradespace-->

The baseline to beat is a distributed transaction: [Two-Phase Commit](../patterns/distributed/coordination/two-phase-commit.md) asks every participant to prepare, then commits all or none. It fits when all databases or none must take the change, and each supports prepare, as with two ledgers in one data centre. It does not fit these flows. A payment gateway takes no part in your commit protocol, and a stalled coordinator leaves every prepared database holding its locks. Sagas, named in a 1987 paper by Garcia-Molina and Salem, make the opposite choice. They give up atomicity and isolation, so other requests can read or change half-done state. Mark the order pending while the flow runs, and make other requests check that mark before they change it. If a later step fails for good, a defined compensation undoes each committed step. Some steps have no undo, such as a sent email. Put them after every step that can fail for good, and retry them until they succeed. The [Payment System](../designs/payment-system.md) case study covers the charge step alone. After a timeout it asks the card network for the outcome, because the network may not recognise a repeat. Where the receiver checks a key, you can resend instead.

The axis of choice is **who holds the flow**. Choreography spreads it across the services. Each reacts to the previous step's event and emits the next, so no single place knows the whole sequence. That is cheap and loosely coupled for short flows, and hard to follow once the chain grows long. Orchestration puts one coordinator in charge of driving each step. It costs more infrastructure, but shows and controls a complex flow in one place. In either style the flow must survive a crash. Services in a choreography need the outbox and inbox, so that no event is lost and a repeat changes nothing. A coordinator must resume from its last saved step. Durable execution engines such as Temporal do that for you, so you write no state table, poller or lock. [Workflow orchestrators](../comparisons/workflow-orchestrators.md) compares them with cloud state machines such as AWS Step Functions.

```mermaid caption="What happens when the last step fails for good? Committed steps are undone in reverse while the order shows pending, and an undo that keeps failing goes to a person."
flowchart TB
    A["Charge card, commit"] -->|"Committed"| B["Reserve stock, commit"]
    B -->|"Committed"| C{"Create label"}
    C -->|"Succeeds"| OK["Order complete"]
    C -->|"Fails for good, order shows pending"| U["Undo in reverse: release stock, then refund card"]
    U -->|"Both undone"| X["Order cancelled"]
    U -->|"An undo fails"| R["Retry it with the same key"]
    R -->|"Succeeds"| U
    R -->|"Retry cap reached"| H["Support queue, a person resolves it"]
```

## Patterns that coordinate the steps
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Two-Phase Commit](../patterns/distributed/coordination/two-phase-commit.md) {#tour-two-phase-commit}

Every participant votes on whether it can commit, and the coordinator tells them all to commit only if every vote is yes. Nobody ends half done once the decision is delivered. Locks stay held until then. A coordinator that dies blocks the prepared participants until it, or a standby with its log, answers.

**Runs as:** PostgreSQL prepared transactions, MySQL XA transactions, Google Spanner, CockroachDB Parallel Commits.

### [Idempotency](../patterns/messaging/idempotency.md) {#tour-idempotency}

A coordinator recovering from a crash may re-run a step it isn't sure completed, and at-least-once delivery can redeliver events. Without idempotency those retries can charge the card twice or send the confirmation again. Give each logical operation its own idempotency key, and its undo another. A step may then run more than once, but its effect applies once, as long as the receiver still remembers the key.

**Runs as:** Stripe API, Powertools for AWS Lambda, Kafka idempotent producer.

### [Saga](../patterns/distributed/coordination/saga.md) {#tour-saga}

Model the process as a chain of small local transactions, each committing in its own service's database. Pair each step that can be undone with a compensating one. If a repeat is safe, retry a step that fails for a passing reason, such as a dropped connection. When a step fails for good, such as a declined card, run the compensations for everything already committed, in reverse. Retry a failing undo, then pass it to a person.

**Runs as:** Temporal, AWS Step Functions, Azure Durable Functions, MassTransit, Logic Apps.

### [Compensating Transaction](../patterns/distributed/resilience/compensating-transaction.md) {#tour-compensating-transaction}

Each saga step that can be reversed needs a defined undo: release the stock, refund the card, cancel the shipment. A step that times out on every retry may have committed. Run its undo too, and make it safe if the step never ran. An undo is a new action, not a rollback: a refund returns the money but leaves the charge on record. Deciding what each undo means is the real design work.

**Runs as:** Temporal, AWS Step Functions, Camunda 8, Azure Durable Functions, Logic Apps.

### [Workflow Orchestration](../patterns/distributed/coordination/workflow-orchestration.md) {#tour-workflow-orchestration}

When a flow is long, branches a lot or waits on people, run it on an engine that records each completed step. After a crash the engine continues from that record. Some engines replay your code, and others follow a state machine that you declare. The step in progress at the crash may run again, so keep it idempotent. The engine runs the retries, timers and compensations that you define.

**Runs as:** Temporal, AWS Step Functions, Azure Durable Functions, Logic Apps, Conductor OSS.

### [Outbox](../patterns/distributed/coordination/outbox.md) {#tour-outbox}

A service must change its own state and announce it, but its database and the message broker share no transaction. Write the event into an outbox table in the same local commit as the state change. A relay then publishes it, retrying until the broker accepts it. A crash delays the event instead of losing it. The relay can publish twice, so the receiver must recognise repeats.

**Runs as:** Debezium, DynamoDB, Spring Modulith, MassTransit, DotNetCore.CAP.

### [Inbox](../patterns/distributed/coordination/inbox.md) {#tour-inbox}

The inbox does the same on the receiving side. Record the incoming message's id in the same local commit as the effect it triggers, and acknowledge only after. A redelivered event then meets its own record and is skipped. A call to another service is outside that commit and still needs an idempotency key. A broker's dedup window stops repeated sends, not a redelivery after a crash.

**Runs as:** NServiceBus Outbox, MassTransit, Eventuate Tram.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Strategy | Reach for |
| --- | --- | --- |
| One short change to land in all or none of several databases that support prepare | Prepare, then commit together | [Two-Phase Commit](../patterns/distributed/coordination/two-phase-commit.md) |
| To complete a multi-service operation without a distributed transaction | Sequence local commits | [Saga](../patterns/distributed/coordination/saga.md) |
| To undo the steps already committed when a later one fails for good | A defined undo for each step that has one | [Compensating Transaction](../patterns/distributed/resilience/compensating-transaction.md) |
| A long or complex flow to survive crashes and resume where it stopped | Durable, replayable execution | [Workflow Orchestration](../patterns/distributed/coordination/workflow-orchestration.md) |
| A step's state change and its event to be all-or-nothing | Write the event in the same commit | [Outbox](../patterns/distributed/coordination/outbox.md) |
| A retried step, such as a charge, to take effect once | One key per operation, checked by the receiver | [Idempotency](../patterns/messaging/idempotency.md) |
| A redelivered event to change your own database once | Record its id in the same commit as the effect | [Inbox](../patterns/distributed/coordination/inbox.md) |
| To decide who drives the flow: services reacting to events, or one coordinator | Choreography for short flows; a coordinator for complex ones, on an engine when flows are many or long | [Saga](../patterns/distributed/coordination/saga.md), [Workflow Orchestration](../patterns/distributed/coordination/workflow-orchestration.md) |

## Related areas
<!--meta block=siblings-->

- [Consistency & Replication](./consistency-and-replication.md) — Start there for copies of the same data, and when a write to one copy reaches the others. Here, each service holds different data.
- [Resilience](./resilience.md) — Start there when one call meets a slow or failing dependency. Start here when earlier steps have already committed.
- [CAP Theorem](./cap-theorem.md) — Choosing local commits over a blocking two-phase commit echoes CAP's availability-over-consistency trade, though CAP itself is about replicated data during a network partition.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Workflow orchestrators](../comparisons/workflow-orchestrators.md) — Compares the durable execution engines and state machines that run these flows

<!-- relationships:end -->
