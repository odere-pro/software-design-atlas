---
title: Event Modeling
description: "Laying a system out as a timeline of screens, commands, events and read models — one blueprint you can build from"
area: themes-starting
owner: Oleksandr Derechei
tags: [event-driven, testability]
status: stable
aliases: [event modelling, event model]
asks: ["How do I map a workflow from user interface to stored facts before coding, so missing information shows up early?", "Which workshop method draws screens on top, facts in swimlanes below, and the requests and views between them?", "How can my team draw what the user sees and what gets saved, step by step, before we start building?", We finished event storming; how do we turn the sticky notes into estimable slices with given-when-then specs per command?]
---

# Event Modeling

Draws the whole system as one timeline of screens, commands, events and read models. Each stored value on a screen traces to the event behind it, and each event traces to what caused it.

## The question
<!--meta block=description-->

Where event storming asks what happens in the business, event modeling, published by Adam Dymitruk in 2019, asks what to build. It brainstorms events, or takes them from event storming, and lays them on one timeline with screens, commands, events and read models. Two spec shapes turn the drawing into estimable work: given-when-then (past events, a command, the result) for commands, and given-then for read models. It does not require event sourcing.

## Explained
<!--meta block=explain-->

Event modeling lays out a system on one timeline. Screens run across the top and events (recorded facts) sit in swimlanes at the bottom. Between them sit commands (requests to do something) and read models (data shaped for a screen or an automated process). It uses four patterns. State change runs from command to event, and state view from events to read model. In automation, a process works through a to-do list built from events and sends commands. In translation, another system's events become yours. Every item must connect to its neighbours. An event with no command or outside system behind it is a hole, and you see it before anyone writes code. Choose it over plain iterative delivery when the flow is known, complex and stable, such as a payment lifecycle. Do not choose it for a product still finding its shape, where you redraw faster than you build. It also tempts you toward [event sourcing](../patterns/architecture/event-sourcing.md), storing events as the source of truth, a much larger commitment. Choose that when you must rebuild past state.

- **Up-front time.** Modeling takes time before any code, so model one flow at a time.
- **Ageing drawing.** It goes stale. Before cutting slices (work items of one command or read model), re-trace screens to events and redraw broken flows.

**Example.** A payments team models the refund flow in half a day. The drawing has 4 screens, 6 commands, 9 events and 4 read models. Tracing the Refund status screen back, they find no event records the date a refund was paid, a gap found before any code. Each command becomes a spec in given-when-then form: given PaymentCaptured of 50, when RequestRefund of 60 arrives, then RefundRejected follows. With about 3 such cases per command, that is 18 command specs to test and estimate, plus the read-model specs. No one must rebuild past balances, so they keep ordinary tables with an audit table, not event sourcing.

## The trade-space
<!--meta block=tradespace-->

The technique finds missing parts, but it takes effort before you write code. Drawing every screen, command, event and read model can take about a day for one new service and several days for a large system. The drawing is only correct while the system matches it. Either keep it current, or accept it as a snapshot and do not use it as documentation.

The sharper trade is against ordinary iterative delivery. A complete model before implementation is a plan, and plans assume that the requirements do not change. When they do, each change to a drawn flow means redrawing that part. A large change wastes days you have already paid for.

The third trade is the pull toward event sourcing. The drawing is already shaped like an event-sourced system, so building one looks like the obvious next step. The notation should not decide how you store data.

```mermaid caption="How does a user's request reach a later screen? Arrows 1 and 2 are a state change, and arrows 3 and 4 are a state view. A read model with no events feeding it, or an event with no command or outside system behind it, is a hole in the design."
flowchart LR
    subgraph L["Two slices of the timeline"]
        UI["Screen, top row — what the user sees"]
        CMD["Command, middle row — what they ask for"]
        EVT["Event, bottom swimlane — what happened"]
        RM["Read model, middle row — what is shown back"]
        UI2["Later screen, top row — what the user sees next"]
    end
    UI -->|"1 user acts"| CMD
    CMD -->|"2 given past events, when this, then"| EVT
    EVT -->|"3 given these events, then"| RM
    RM -->|"4 renders into"| UI2
```

## What each part of the drawing becomes
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Command](../patterns/gof/behavioral/command.md) {#tour-command}

Commands sit in the middle row, under the screen or automated process that issues them. This pattern captures the request as an object, separate from the code that accepts or rejects it. Here the object holds only a name and data, and a handler acts on it; the classic form has its own `execute()`. Naming it gives a given-when-then spec its "when".

**Runs as:** java.lang.Runnable and java.util.concurrent.Callable, Visual Studio Code commands API, Qt undo framework, Axon Framework.

### [Domain Event](../patterns/ddd/domain-event.md) {#tour-domain-event}

Events sit in the swimlanes at the bottom. Each is a past-tense fact, and each needs a cause: a command, or an outside system whose event you translate. That rule stops the model containing effects that nothing causes.

**Runs as:** Axon Framework, Spring Data @DomainEvents, Microsoft eShop.

### [Materialized View](../patterns/distributed/coordination/materialized-view.md) {#tour-materialized-view}

A read model sits in the middle row beside the commands. Drawing each one shows how many read shapes the system needs, so you count them instead of guessing. A plain query can serve a read model. Store the result as a view when the query is costly and read often, and the screen can show slightly old data.

**Runs as:** PostgreSQL, Amazon Redshift, ClickHouse, Azure Synapse, Oracle Database.

### [CQRS](../patterns/architecture/cqrs.md) {#tour-cqrs}

The drawing separates the two sides before you decide anything: commands lead to events, and read models lead back to screens. That split commits you to nothing in code. Build two models when reads and writes need different shapes or scale.

**Runs as:** Axon Framework, Marten, KurrentDB, eShopOnContainers.

### [Saga](../patterns/distributed/coordination/saga.md) {#tour-saga}

An automation that sends one command often needs only a safe retry. A saga fits when the automation runs several steps in different services, and one can fail after others have committed. It tracks how far the process got and undoes the finished steps. Add those undo commands to the drawing.

**Runs as:** Temporal, AWS Step Functions, Azure Durable Functions, MassTransit, Logic Apps.

### [Event Sourcing](../patterns/architecture/event-sourcing.md) {#tour-event-sourcing}

Adopt event sourcing if you must rebuild past state. A model drawn in events is no reason to store them. For an audit alone, an audit table may be enough. Otherwise keep the timeline and store ordinary rows.

**Runs as:** KurrentDB, Marten, Axon Framework.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Signal | Reach for |
| --- | --- | --- |
| To agree what the domain even is, before designing anything | Vocabulary disputed | [Event Storming](./event-storming.md) |
| A blueprint complete enough to estimate and slice into work | Flow known, complex and stable, design not yet drawn | A full event model |
| To name each user intent so a given-when-then spec has its "when" | Behaviour argued over, no testable rule | [Command](../patterns/gof/behavioral/command.md) |
| To record a fact that other parts react to | Past-tense fact, unknown listeners | [Domain Event](../patterns/ddd/domain-event.md) |
| To answer a screen in one read rather than assembling it | Costly query, read often, slightly old data accepted | [Materialized View](../patterns/distributed/coordination/materialized-view.md) |
| To give reads and writes separate models | Their shapes or loads differ | [CQRS](../patterns/architecture/cqrs.md) |
| To run an automation that takes several steps across services | A step can fail after earlier ones committed | [Saga](../patterns/distributed/coordination/saga.md) |
| To reconstruct any past state | An audit table is not enough | [Event Sourcing](../patterns/architecture/event-sourcing.md) |

## Related areas
<!--meta block=siblings-->

- [Event Storming](./event-storming.md) — Often run first: agree what happens in the domain before laying it out as a design.
- [Multi-Step Processes](./multi-step-processes.md) — How to finish or undo a drawn automation when one of its steps fails.
- [Scaling Reads](./scaling-reads.md) — How to serve the read models when one database can no longer carry the reads.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Event Storming](./event-storming.md) — Event storming agrees the domain events this timeline starts from

<!-- relationships:end -->
