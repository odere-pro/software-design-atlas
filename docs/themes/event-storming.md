---
title: Event Storming
description: "Discovering the domain by putting every business event on a wall, in order, with the people who know"
area: themes-starting
owner: Oleksandr Derechei
tags: [domain-modeling, boundaries]
status: stable
asks: [How do I run a workshop with business experts to find where our system should be split?, What is the workshop called where everyone sticks orange notes in time order to show what happens in the company?, How can a group use sticky notes to understand how the whole company works before writing any code?, "Should we run a big-picture, process-level or design-level session to uncover bounded contexts, commands, policies and aggregates?"]
---

# Event Storming

A workshop that puts everyone who knows the domain in one room. They write down what happens, in the past tense, on a timeline. Then you read the structure of the system off the wall.

## The question
<!--meta block=description-->

Most domain-driven design patterns assume you already know where the boundaries are, and event storming is how you find them. Alberto Brandolini published it in 2013. Everyone who knows part of the domain writes past-tense events on sticky notes along a wall, leaving hot spots unresolved. Sessions run at three scales: big picture, process, design-level. Finer scales add commands and policies (whenever this, then that), then aggregates. The main output is a shared vocabulary rather than a document.

## Explained
<!--meta block=explain-->

Event storming is a workshop for everyone who knows part of a business. They write what happens, one fact per sticky note in the past tense, such as order placed. They arrange the notes on a wall by time. You run it to find where one part of the business ends and another begins, and to agree on words, before anyone designs code. A word that changes meaning along the wall often marks a boundary. After the events, any session can add actors (who asks). A process session adds commands (requests) and policies (whenever this, then that). A design-level session adds [aggregates](../patterns/ddd/aggregate.md), the data that must change together. Pick the scale by what is unclear. Run a big-picture session of the whole business, usually once, when boundaries are unclear or two teams use the same word differently. Run a process session on one flow when the steps are unclear. Run a design-level session on one agreed flow when a team cannot decide what a transaction covers. Write unresolved arguments on a hot-spot note and move on.

- **Expensive day.** A big-picture session costs many people a day, so invite only those whose knowledge the wall needs.
- **Absent people.** Shared understanding does not reach anyone absent, so brief affected others afterwards.
- **Open hot spots.** Hot-spot arguments usually need data or someone not in the room, so assign each an owner before you leave.

**Example.** A retailer finds sales and the warehouse both say order, so it runs a big-picture session. Eight people spend a day, 64 person-hours, and write about 120 notes. On the wall, order means what the customer asked for in sales, and a picking list in the warehouse. The two become separate parts of the system. A question about refunds on a half-shipped order needs finance, so it goes on a hot-spot note, one of 3 left open. Resolving it in the room would likely have produced a confident wrong answer. A later design-level session on the picking flow finds its aggregates.

## The trade-space
<!--meta block=tradespace-->

The cost is the room. A big-picture session needs a day from people whose time is expensive and who do not normally sit together. The output is not a specification. It is a wall of notes plus the understanding the people in the room now share. That understanding does not transfer by itself to anyone absent, which is why a photograph of the wall is nearly worthless to a newcomer.

The other trade is when to stop. Resolving the last hard disagreements in the room is tempting and usually wrong. The questions that survive an event storm usually need data, a customer, or a decision from someone not present. Forcing an answer produces a confident wrong model rather than a known gap.

Event storming runs at three scales (big picture, process, design-level), named in Brandolini's book Introducing EventStorming, and picking the wrong scale wastes the most. A big-picture session over a domain nobody disputes produces a wall everybody nods at and little information. A design-level session before the boundaries are agreed risks a detailed model of the wrong aggregate.

```mermaid caption="Which session scale fits what is unclear, and what each one produces?"
flowchart TB
    Q{"What is actually unclear?"}
    Q -->|"Boundaries are unclear, or two teams use one word differently"| BIG["Big picture — whole domain, one day"]
    Q -->|"The steps of one flow are unclear"| PROC["Process modelling — one flow, commands and policies"]
    Q -->|"We cannot agree what one transaction covers"| DESIGN["Design level — one agreed flow, find its aggregates"]
    BIG -->|"produces"| OUT1["Boundaries, shared language, hot spots"]
    PROC -->|"produces"| OUT2["The flow's commands, policies and hot spots"]
    DESIGN -->|"produces"| OUT3["Aggregates and the rules they guard"]
```

## What the wall turns into
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Domain Event](../patterns/ddd/domain-event.md) {#tour-domain-event}

A domain event is the orange note. The workshop asks people to write a past-tense statement of something the business considers to have happened. So the technique produces domain events rather than requirements. The names usually survive into the code.

**Runs as:** Axon Framework, Spring Data @DomainEvents, Microsoft eShop.

### [Aggregate](../patterns/ddd/aggregate.md) {#tour-aggregate}

Aggregates come last, in a design-level session. Each is a group of data that must change together, guarded by the same rule, accepting the same commands. Adding them late is deliberate, because a boundary proposed before the events are on the wall is a guess. Some guides now call this note a constraint.

**Runs as:** Axon Framework, Spring Data, Marten.

### [Bounded Context](../patterns/ddd/bounded-context.md) {#tour-bounded-context}

A word that changes meaning partway along the wall often marks a context boundary, one that up-front modelling alone rarely shows. An "order" in fulfilment is not the "order" in billing.

**Runs as:** Context Mapper, Spring Modulith, SoundCloud.

### [Anti-Corruption Layer](../patterns/ddd/acl.md) {#tour-acl}

Once the boundary is on the wall, the notes crossing it are the integration. Add a translation layer where events arrive from a system you do not control, whose model does not fit yours. The workshop names the traffic; this pattern translates it.

**Runs as:** Azure API Management and Functions, AWS anti-corruption layer sample, Apache Camel.

### [Event Sourcing](../patterns/architecture/event-sourcing.md) {#tour-event-sourcing}

A session that produces a good event model makes this look inevitable, but that is a trap. Discovering the domain in events does not oblige you to store it in events. The technique is a modelling tool, and the storage decision is separate and costlier.

**Runs as:** KurrentDB, Marten, Axon Framework.

### [CQRS](../patterns/architecture/cqrs.md) {#tour-cqrs}

The questions people ask during a session — "how would you know that?", "where do you look that up?" — point to read models. They rarely line up with the aggregates beside them, which is the observation that makes separating the two sides worth considering. A read model is a view built to answer one question; the aggregate is the side that accepts changes.

**Runs as:** Axon Framework, Marten, KurrentDB, eShopOnContainers.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Signal | Reach for |
| --- | --- | --- |
| A shared vocabulary before anyone writes a line of code | Same word, two meanings | A big-picture session with domain experts present |
| To name what happened in a way the business recognises | Past-tense facts | [Domain Event](../patterns/ddd/domain-event.md) |
| To decide what one transaction is allowed to cover | Consistency boundary | [Aggregate](../patterns/ddd/aggregate.md) |
| To split a system between teams along a real boundary | Language changes | [Bounded Context](../patterns/ddd/bounded-context.md) |
| To integrate with a system you do not control, whose model does not fit yours | Foreign vocabulary | [Anti-Corruption Layer](../patterns/ddd/acl.md) |
| To turn the timeline into an implementation design | Events agreed, design next | [Event Modeling](./event-modeling.md) |
| To keep or replay every past state | History is a requirement | [Event Sourcing](../patterns/architecture/event-sourcing.md) |
| To answer the questions the wall raised in one read | Read differs from write | [CQRS](../patterns/architecture/cqrs.md) |
| To pick the finer session | Steps unclear, or one transaction undecided | A process-level session for the steps, a design-level session for the transaction |

## Related areas
<!--meta block=siblings-->

- [Event Modeling](./event-modeling.md) — The sequel: once the events are agreed, this lays them out as a buildable design.
- [Service Boundaries](./service-boundaries.md) — The wall shows you where the boundaries are; this is what to do once you can see them.
- [Multi-Step Processes](./multi-step-processes.md) — The policies discovered on the wall — whenever this, then that — are what these patterns implement.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Event Modeling](./event-modeling.md) — Event modeling turns the agreed events into a buildable design

**Enables**

- [Service Boundaries](./service-boundaries.md) — Words that change meaning mark boundaries

<!-- relationships:end -->
