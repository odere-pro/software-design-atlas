---
title: Routing Slip
description: Carries the list of processing steps inside the message itself
area: messaging
owner: Oleksandr Derechei
tags: [messaging, decoupling, extensibility]
status: stable
aliases: [itinerary, message itinerary, source routing]
solves: [Every new kind of message means editing the central router that all other kinds share, Different messages need different steps in different orders and a fixed pipeline needs a branch for each mix, "I want each processing step to know only its own work, not what comes before or after", Teams add steps to the flow but must ask the owner of one big routing table first]
asks: [How do I let each document bring along its own ordered checklist of services to visit?, What is it called when a request travels with a to-do list and each service forwards it to the next?, "Can a package of data carry its own list of stops, so nobody in the middle has to direct it?", Loan applications need per-type sequences of queue consumers; can the producer put the ordered endpoints in a header?]
---

# Routing Slip

Attaches the ordered list of processing steps to the message itself. Each step does its work and passes the message to the next address on the list.

## What it is
<!--meta block=description-->

Different messages often need different sequences of steps, such as validate, enrich, score and notify, chosen by the message type. Hard-coding those sequences in a central router means every new route changes the router that every other route shares. A **routing slip** attaches the ordered list of steps to the message. Each processor performs its step, then forwards the message to the next address on the slip. The route travels with the data, so steps stay independent.

## Explained
<!--meta block=explain-->

A routing slip is a list of steps attached to the message itself. The creator writes the route once, and no central component holds it. Choose it over a [content-based router](./content-based-router.md) when each message needs its own sequence, because a router would need a branch per combination. Choose a central orchestrator instead when you need one place to see progress or to undo earlier steps.

- **No central view.** Nothing holds progress, so you rebuild it from traces.
- **The route is fixed once sent.** A step cannot react to a distant result unless it edits the slip; allow that only under named rules.
- **You handle failure and undo.** A failed step strands the message, so use a dead-letter channel (a queue for failed messages) and write undo yourself.

**Example.** A lender handles 10,000 applications a day, 7,000 standard and 3,000 premium. A standard slip is validate, credit-score, fraud-check, notify. A premium slip swaps fraud-check for manual-review. Each automated step takes about 120 ms, so a standard application finishes in about 500 ms with queue hops. Adding a new route, such as a fast-track with two steps, means changing only the creator. The cost shows when credit-score is down for 5 minutes: at about 7 applications a minute, about 35 messages wait in its queue. An operator finds them by correlation id (a shared id each hop logs), since no component holds the route.

## How it works
<!--meta block=structure-->

```mermaid caption="Where is the route stored? In the message. At steps 3 and 5 each processor drops its own entry from the head of the slip and forwards to the new head. No component but the creator knows the whole sequence. An empty slip at step 7 means the message is done."
flowchart LR
    Cre["Creator"]:::ext
    QA[("Queue A")]
    PA["Step A"]
    QB[("Queue B")]
    PB["Step B"]
    QC[("Queue C")]
    PC["Step C"]
    Done["Finished"]:::ext
    Cre -->|"1 message with slip A, B, C"| QA
    QA -->|"2 receive"| PA
    PA -->|"3 do work, forward with slip B, C"| QB
    QB -->|"4 receive"| PB
    PB -->|"5 do work, forward with slip C"| QC
    QC -->|"6 receive"| PC
    PC -->|"7 slip empty, hand on"| Done
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens when a step fails? The message stays at the failed step with the rest of the slip intact, so a retry resumes there. A message that keeps failing goes to the dead-letter channel."
sequenceDiagram
    autonumber
    participant A as Step A
    participant B as Step B
    participant D as Dead-letter channel
    participant C as Step C
    A->>B: message, slip B, C
    B->>B: attempt 1 fails
    B->>B: attempt 2 fails
    B->>D: message, slip B, C, reason
    Note over D: an operator fixes the cause and resends to B
    D->>B: resend, slip B, C
    B->>C: message, slip C
```

The slip is data: a list of destination addresses, often with a position marker that says which entry is next. A processor reads the next entry, does its work and sends the message there. It adds no routing logic of its own, which is what lets steps be written, deployed and scaled separately.

The creator decides the route, so it needs to know the available steps and which sequence fits the message. That can be a fixed table or rules over the content, and it is the one place a new route is added. A processor may edit the slip, for example to insert a manual review after a risky score. Allow that only under agreed rules, because an edit makes the route harder to predict.

## Variations
<!--meta block=variations-->

- **Static slip** — The creator sets the full route once and no step changes it. The route is easy to read off a message, and it cannot react to what a step finds.
- **Dynamic slip** — A step may insert, skip or reorder later entries based on its result. An example is a manual review added after a high fraud score. It lets the route adapt, and it makes the path harder to predict and test.
- **Conditional entries** — Each entry carries a condition and is skipped when the condition fails. One slip then serves several message types, with the logic in the data.
- **Slip with undo** — Each entry pairs a step with the step that reverses it. The slip keeps its finished entries, so a failure can walk back through them. This form moves toward a [saga](../distributed/coordination/saga.md) and carries its cost: every step needs a working undo.
- **Central orchestrator instead** — One component holds the route and calls each step in turn, as in [workflow orchestration](../distributed/coordination/workflow-orchestration.md). It gives one place to see progress and to undo, and it becomes a component every route depends on.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **No central router to change** — a new route is a new slip, and existing steps and routes stay untouched.
- **Steps stay independent** — each one knows its work and the message format, never the order around it.
- **Per-message routes** — the sequence can differ for every message, which a fixed pipeline would need many branches to express.
- **Steps are reusable** — the same step appears in many routes, so it is built and scaled once.

### Cons
<!--meta polarity=con-->

- **No single view of progress.** The route lives in flight, so add a correlation id to each hop and trace it with [distributed tracing](../distributed/resilience/distributed-tracing.md).
- **The slip couples steps to addresses.** Renaming a queue breaks messages already in flight, so use stable logical names and map them to queues at the edge.
- **You must handle failure and undo.** A failing step strands the message, so send it to a [dead-letter channel](./dead-letter-channel.md) and keep any undo steps explicit.
- **A dynamic slip is hard to test.** A step that edits the route makes the path depend on data, so restrict edits to a few named rules.
- **The message grows** with the length of the slip, which matters for routes of dozens of steps.
- **Redelivery repeats a step.** Consume, pop the entry and forward is not one atomic action, so under at-least-once delivery a step can run twice. Make every step [idempotent](./idempotency.md), and acknowledge the input only after the forward succeeds.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The sequence of steps differs per message**, and a fixed pipeline would need a branch for every combination.
- **Steps are owned by different teams** and should be deployable without a change to a shared router.
- **New routes appear often**, and each one should be a data change at the creator and not a code change in the middle.

### Avoid when
<!--meta polarity=avoid-->

- **Every message follows the same fixed sequence**, so a plain pipeline is simpler and easier to see.
- **You need one place to show progress or to undo steps**, which a central orchestrator provides directly.
- **A step must react to what a distant step found**, so the route is really a decision tree that belongs in one component.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Loan routes set per tier at the creator** — A lender gives a standard application the slip validate, credit-score, fraud-check, notify. A premium one swaps fraud-check for manual-review. The steps never see each other, so a new route is a new slip. Each hop logs a correlation id, so when credit-score is down for 5 minutes and about 35 messages wait, an operator finds them by id.

- **A step that survives redelivery** — Save each step's result and its mark in one transaction, keyed by message id and hop number. A redelivery then forwards the saved result and does not repeat the work. Acknowledge the input only after the forward. A crash between the two costs a duplicate that the next step ignores, never a lost message. An effect outside the database, such as an email, needs the same key sent with the call.

  ```typescript
  async function handle(msg: Msg, work: (tx: Tx, body: Body) => Promise<Body>) {
    const key = `${msg.id}:${msg.hop}`; // hop goes up at each forward, so a step listed twice gets two keys
    const body = await db.tx(async (tx) => {
      // unique key: a second run waits here, then reads the saved result
      if (!(await done.claim(tx, key))) return done.result(tx, key);
      const result = await work(tx, msg.body);
      await done.save(tx, key, result);
      return result;
    });
    const rest = msg.slip.slice(1); // head is this step: drop it
    if (rest.length > 0) await send(rest[0], { ...msg, hop: msg.hop + 1, slip: rest, body });
    await ack(msg); // only after the forward succeeds
  }
  ```

- **Logical step names on the slip** — Write \`credit-score\` on the slip, not a queue address, and map names to queues at the edge. You can then rename or move a queue without breaking the messages already in flight, because none of them carries the old address.

- **Stranded messages go to a dead-letter channel** — When a step exhausts its retries, send the message with its remaining slip to a [dead-letter channel](dead-letter-channel.md). The message no longer vanishes between hops, and an operator can fix the step and replay it from where it stopped.

### Bad
<!--meta polarity=bad-->

- **A slip on a route that never changes** — Every message passes the same four steps in order, yet each carries a slip. The route now hides in every message instead of one place, and each step pops and forwards for no gain. A plain [pipeline](../architecture/pipe-filter.md) states the same order once and is easier to read.
- **Steps that rewrite the route on distant results** — A late step edits the slip after an early step's result, and others do the same. The path now depends on data, so no test covers every route. Restrict edits to a few named rules, such as adding manual-review after a high fraud score. Past that, the route is a decision tree for one component or a [central orchestrator](../distributed/coordination/workflow-orchestration.md).
- **Hand-rolled undo on an order flow** — An order flow must refund a charge when a later step fails. The team adds undo entries to the slip. Every step now needs a working reverse, and no central place shows which steps completed. When you need progress and undo in one place, a [central orchestrator](../distributed/coordination/workflow-orchestration.md) gives both directly.
- **A slip where every step could run at once** — Three independent checks sit on one slip. One copy walks them in order, so the wait is the sum of all three. When no step needs another's result, a [recipient list](recipient-list.md) sends a copy to each at once.

## Use cases
<!--meta block=usecases-->

- **Message types that need different step combinations** — Each message type passes a different subset of validate, enrich, score and notify. A fixed pipeline would need a branch for every combination, while a slip lets the creator write each sequence as data.
- **Steps owned by different teams** — Each team ships its step on its own schedule. No shared router lists every sequence, so a team's deploy never touches another team's route.
- **Routes that change often** — You keep adding routes, such as a two-step fast-track beside the standard and premium ones. Each is a data change at the creator, not a code change in a router every route depends on, so existing routes stay untouched.
- **One step reused across many routes** — The same scoring or notify step appears in many sequences. You build and scale it once, and it never needs to know which steps come before or after it.
- **Some messages skip one step** — Some message types need an extra step, such as manual-review, and share the rest of the route. Give that entry a condition so one slip serves both. Keep conditions to a few named rules, because each one adds a path to test.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — one wrapper serves every step"
interface Envelope<T> {
  correlationId: string;
  slip: string[];        // head is the step now running, then the steps still to visit
  body: T;
}

// The same wrapper serves every step: do the work, drop its own entry, follow the slip.
function step<T>(work: (body: T) => Promise<T>) {
  return async (msg: Envelope<T>) => {
    const body = await work(msg.body);
    const rest = msg.slip.slice(1);                               // drop this step's entry
    if (rest.length === 0) return done(msg.correlationId, body);  // slip empty: finished
    await send(rest[0], { ...msg, slip: rest, body });            // forward to the new head
  };
}

// The creator is the only place that knows a route.
const slip = ["validate", "credit-score", "fraud-check", "notify"];
await send(slip[0], { correlationId: "app-4411", slip, body: application });
```

## In the wild
<!--meta block=wild-->

- **Apache Camel routingSlip** — in Camel 4 core; computes the list of endpoint URIs once, often from a header, and calls each in turn. {#wild-camel-routing-slip}
- **Spring Integration routing slip** — since 4.1; an endpoint with no output channel takes the next from the `routingSlip` header. {#wild-spring-integration-routing-slip}
- **MassTransit Courier** — commercial from v9; Apache 2.0 v8 loses official maintenance after 2026; runs activities in turn, compensates completed ones on failure. {#wild-masstransit-courier}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Retry count per step** — How many times a step retries, with backoff, before the message goes to the dead-letter channel. Start from how long the dependency's typical outage lasts. Too many retries hide a persistent fault. Too few send messages to the dead-letter channel during a short outage.
- **Maximum slip length** — A cap on entries, set at the longest legitimate route plus a margin and enforced at creation and at each edit. It also stops a dynamic slip from growing without end.
- **Slip edit rules** — Which steps may insert or skip entries and where. Fewer rules make the route predictable.
- **Address naming** — Logical step names mapped to queues at the edge, so renaming a queue does not break messages in flight.
- **Maximum hops per message** — A hop counter in the envelope. A message that passes the slip's original length plus the inserts you allow goes to the dead-letter channel, which ends a route loop.

### Signals to watch
<!--meta polarity=signal-->

- **Queue depth per step** — Where messages wait. A growing queue at one step marks the slow or failing step.
- **End-to-end latency per route** — Time from creation to an empty slip, split by route. A rise on one route points at one of its steps.
- **Dead-letter rate per step** — Messages that exhausted retries at each step, which locates a persistent fault.
- **Age of the oldest message in flight** — Time since the envelope's creation timestamp, for the oldest message in any step queue. It shows stuck messages before any step reports an error. Alert when it passes a multiple of that route's slowest normal end-to-end latency (signal 2).

### Failure modes under load
<!--meta polarity=failure-->

- **Stranded message** — A step fails for good and nothing else knows the message exists, so the work silently never finishes.
- **Route loop** — A dynamic slip that re-inserts an earlier step sends the message round forever.
- **Stale address** — A queue is renamed or removed while messages carrying its old name are in flight.
- **Slow step backs up the route** — Messages arrive at one step faster than its instances finish them. The queue before that step grows without bound.
- **Duplicate step run** — A retry or redelivery repeats a step's side effect, such as sending a notification twice.

### Readiness checklist
<!--meta polarity=check-->

- Every message carries a correlation id that each hop logs
- Addresses in the slip are stable logical names
- A message that exhausts its retries lands in a dead-letter channel someone watches
- Slip length is capped and edit rules are written down
- Every step can run twice on the same message without harm

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Message Flow](../../themes/message-flow.md) — Attach the list of steps to a message so each processor forwards it to the next. {#fluency-message-flow}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Pipe-and-Filter](../architecture/pipe-filter.md) — The slip chooses which filters a message passes through, and in what order
- [Dead Letter Channel](./dead-letter-channel.md) — A step that exhausts its retries sends the stranded message here
- [Idempotency](./idempotency.md) — Redelivery runs a step twice, so every step must be idempotent
- [Distributed Tracing](../distributed/resilience/distributed-tracing.md) — Tracing by correlation id restores the progress view the slip lacks

**Alternative to**

- [Content-Based Router](./content-based-router.md) — The route travels with the message as an ordered list, so no central router has to know every sequence
- [Workflow Orchestration](../distributed/coordination/workflow-orchestration.md) — Each processor reads the next address off the slip, so there is no coordinator to run

**Often confused with**

- [Recipient List](./recipient-list.md) — One copy walks the steps in order, each forwarding to the next; a recipient list sends a copy to every recipient at once.
- [Saga](../distributed/coordination/saga.md) — A slip with undo entries nears a saga and needs a working undo per step
- [Message Router](./message-router.md) — A slip carries the route in the message; a router decides it centrally

**Exposed to**

- [Unbounded Queue](../../hazards/unbounded-queue.md) — A slow step's queue grows without bound while the slip keeps feeding it

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — Integration libraries such as Camel and Spring Integration carry the route on the message; a managed workflow keeps it in its definition.

<!-- relationships:end -->
