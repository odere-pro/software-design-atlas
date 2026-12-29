---
title: Architecture Styles
description: "Choosing the shape of a whole system, and honouring the constraints that make its benefits appear"
area: themes-shaping
owner: Oleksandr Derechei
tags: [modularity, decoupling, maintainability]
status: stable
aliases: [architectural styles, architecture patterns, monolith vs microservices, how to structure a system, system architecture styles]
asks: ["How do I pick between layered, hexagonal, event-driven and microservices for a new application?", "Is there a catalogue of the main ways to organise an entire application, with what each one demands and gives?", "What are the main ways to lay out a big program, and which one fits a small team?", "Given domain complexity and team count, when does web-queue-worker or a modular monolith beat splitting into independently deployed services?"]
---

# Architecture Styles

An architecture style is a family of architectures sharing one set of constraints on which elements may appear and how they may relate. Honour the constraints and specific properties emerge; conform in name only and you can miss them. This theme compares ten styles, four of which usually divide the code inside one deployable. It covers what each style costs and how to choose for one subdomain at a time.

## The question
<!--meta block=description-->

Choosing the shape of a whole system means choosing constraints: which kinds of element may exist and how they may relate. This page covers ten styles: layered, hexagonal, vertical slice, request-endpoint-response, microkernel, web-queue-worker, microservices, event-driven, big data and big compute. Constraints buy properties, and relaxing a constraint can lose one. Decide which constraints your domain can honour, and name what you give up.

## Explained
<!--meta block=explain-->

An architecture style is a set of rules about which parts may exist and how they call each other. Each rule buys a property. If every service owns one capability and its own data, you can release one without the others while its interface stays compatible. A failure stays inside it unless other services wait on it. Let two services share a database, and you lose these properties but keep the network calls. Choose by how complicated your domain is and how many teams must release on their own. [Layers](../patterns/architecture/layered.md) in one program suit a plain business domain. A web front end, a queue and workers ([web-queue-worker](../patterns/architecture/web-queue-worker.md)) suit a simple domain with a few heavy jobs. A modular monolith, one deployable split into modules with enforced boundaries, is worth trying before services. It has no row below: each module inside can be layered, hexagonal or sliced. [Microservices](../patterns/architecture/microservices.md) suit a complicated domain that changes often, owned by several teams that must release alone. Data or computation beyond one machine can justify big data or big compute even in a simple domain.

- **Network hops.** A split into services turns function calls into network calls, so count the hops on your slowest path before you split.
- **Tooling bill.** Distributed styles need correlated logs, tracing and automated releases, or your first outage will be hard to diagnose.
- **Extra coordination.** A style more elaborate than your domain costs coordination nobody asked for, so keep the simplest style that meets your top goal.

**Example.** A 4-person team runs a shop with 2,000 orders a day. As one layered program it deploys in one step and checkout calls everything in-process. Split into 6 services, checkout calls 4 of them in a chain at 5 ms a hop, which adds 20 ms. It also needs 6 release pipelines. The real pain is the invoice PDF, which takes 30 s and blocks the web request. They move only that job behind a queue with one worker. The page answers at once. One worker carries about 17 hours of work a day, so invoices wait at busy hours. The queue can also deliver twice, so the worker records each order number it has invoiced and skips a repeat.

## The trade-space
<!--meta block=tradespace-->

Weigh a style for one subdomain and one [bounded context](../patterns/ddd/bounded-context.md), not the whole organization, on the four axes below. A distributed style can pay on all four. Layered, hexagonal, vertical slice and request-endpoint-response pay mainly on complexity while they stay inside one deployable. Microkernel does too, until its plug-ins run in their own processes and calls to them cost more.

- **Complexity.** Match the architecture's complexity to the domain's, or to data or computation that one machine cannot handle. Too simple, and dependencies go unmanaged until the structure decays into a [Big Ball of Mud](../hazards/big-ball-of-mud.md). Too elaborate, and you pay for coordination nobody asked for.
- **Asynchronous messaging and eventual consistency.** A broker between two components decouples their lifecycles and makes a failed message retryable, so neither has to be running when the other is. In exchange every consumer must tolerate duplicate delivery, and every reader must tolerate a view that is behind.
- **Interservice communication.** Chains of network calls add latency that a user feels, and can congest the network. Two services that call each other constantly are a sign that the boundary between them may be wrong.
- **Manageability.** Running N services is a different job from running one, not N times the work. You must monitor, deploy and update each one, and follow a request across them.

Before you pick, translate the business drivers into architecture characteristics, the qualities the system must have. When time to market is critical, a team may put maintainability, testability and reliability first, because they help it release quickly. When the budget is tight, feasibility and simplicity may come first. Rank them with the stakeholders who own the workload, not the architects alone.

Then treat the choice as revisable. Measure the characteristics you ranked, check the constraints still hold, and revise. A late change of direction is expensive, so spend enough effort on the first decision. You can also combine styles: many systems are mainly event-driven, with microservices, [pipes and filters](../patterns/architecture/pipe-filter.md) or [event sourcing](../patterns/architecture/event-sourcing.md) inside.

Roy Fielding's 2000 dissertation defined a style as a set of constraints that induce properties. The four axes and the ranking of characteristics follow Microsoft's Azure Architecture Center style guide.

```mermaid caption="Does the style's complexity match the need?"
flowchart LR
    D["Domain complexity, or data or computation beyond one machine"] --> |"what the business needs"| M{"Match?"}
    A["Architecture complexity"] --> |"what the style adds"| M
    M --> |"Architecture too simple"| S["Dependencies go unmanaged, structure decays"]
    M --> |"Matched"| K["Keep the constraints, and the properties appear"]
    M --> |"Architecture too elaborate"| E["Coordination cost that the need does not justify"]
```

## The ten styles
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Layered](../patterns/architecture/layered.md) {#tour-layered}

Divide the application into horizontal layers — presentation, business logic, data access — each with one responsibility, each calling only into the layer below. Most engineers already know this shape, so a new hire finds their way quickly. The price is agility: one feature often cuts across every layer, so a small change can edit all of them.

**Runs as:** Spring Framework stereotypes, Jakarta Enterprise Edition (EE), ArchUnit, Linux kernel network stack.

### [Hexagonal](../patterns/architecture/hexagonal.md) {#tour-hexagonal}

The core owns ports and adapters implement them. A driver upgrade then edits an adapter and not the business rules, as long as no port exposes the driver's types. Choose it over layered when database or framework changes keep forcing edits to business rules.

**Runs as:** Netflix Studio Workflows, jMolecules, ArchUnit.

### [Vertical Slice](../patterns/architecture/vertical-slice.md) {#tour-vertical-slice}

One request is owned end to end, so a change to one feature usually stays in one folder instead of spreading across five. You accept some duplication between slices to keep them independent. A rule that several slices need still belongs in shared domain code.

**Runs as:** MediatR, FastEndpoints, Wolverine.

### [REPR](../patterns/architecture/repr.md) {#tour-repr}

Request, endpoint and response sit in one place per operation, and the route lives with the endpoint, not in a central table. A vertical slice can use it as its web entry point. It avoids a controller that collects every action's dependencies.

**Runs as:** FastEndpoints, Ardalis.ApiEndpoints, ASP.NET Core minimal APIs, Next.js Route Handlers.

### [Microkernel / Plugin](../patterns/architecture/microkernel.md) {#tour-microkernel}

The core stays small enough to audit and should rarely change, while every feature arrives as a plug-in behind a contract. You can then unload a bad feature without editing the core. A crash stays out of the host only if you pay for sandboxing or process isolation.

**Runs as:** Visual Studio Code, Eclipse / OSGi, seL4.

### [Web-Queue-Worker](../patterns/architecture/web-queue-worker.md) {#tour-web-queue-worker}

A web front end takes requests, a queue holds the work, and a back-end worker does whatever is resource-intensive, long-running or batch. The two halves scale independently and the front end does not wait on the worker, which is the benefit. The queue can deliver a message twice, so the worker must tolerate a repeat, and a full queue still backs up the front end. Without care, each half can grow into a monolith of its own.

**Runs as:** Celery, Sidekiq, BullMQ, AWS Elastic Beanstalk worker environments.

### [Microservices](../patterns/architecture/microservices.md) {#tour-microservices}

Decompose by business capability instead of by layer. Each small service covers one capability inside one bounded context, owns its data and talks through application programming interfaces (APIs). Teams can then release on their own schedules while those APIs stay compatible. In return you take on service discovery, cross-service data consistency and distributed management as real, staffed work.

**Runs as:** Kubernetes, Spring Cloud, Dapr, Istio, Netflix.

### [Event-Driven](../patterns/architecture/eda.md) {#tour-eda}

Producers emit streams of events and consumers react in near real time, joined by a channel rather than by an address. You can add a consumer without editing a producer if the events already carry what it needs. A consumer that is down delays no producer while the channel has room, though the views it feeds fall behind. They catch up only if the channel still holds the missed events when the consumer returns. You must design for delivery and ordering, and accept eventual consistency in every view built from the stream.

**Runs as:** Apache Kafka, Amazon EventBridge, AWS EventBridge, Azure Event Grid, RabbitMQ.

### [Big Data](../patterns/architecture/big-data.md) {#tour-big-data}

Divide a dataset too large for one traditional database into chunks and process them in parallel. Batch paths cover history, stream paths give immediate insight, and analytical stores are shaped for the questions reporting asks. A batch view is only as fresh as its last run, and the engines need specialist skills.

**Runs as:** Apache Spark, Apache Kafka, Trino, Apache Iceberg, Apache Flink.

### [Big Compute](../patterns/architecture/big-compute.md) {#tour-big-compute}

Split one computationally intensive problem into discrete tasks, allocate thousands of cores to them, then release the cores when the run finishes. Simulation and rendering fit it, and the design questions are task granularity and how results are gathered. Tasks that exchange data stop gaining past some core count, and more cores then make the job slower.

**Runs as:** Slurm, AWS Batch, Azure Batch, HTCondor, BOINC (Berkeley Open Infrastructure for Network Computing).

<!-- tour:end -->

## How to decide
<!--meta block=decide-->

Read the table by its middle column, because a style is mostly a claim about how dependencies are managed. Four of the ten styles below usually live inside one deployable. They answer a different question from the rest: how you divide the code, not how many things you deploy. Layered divides by tier, [Hexagonal](../patterns/architecture/hexagonal.md) decides which way dependencies point, and [Vertical Slice](../patterns/architecture/vertical-slice.md) and [Request-Endpoint-Response (REPR)](../patterns/architecture/repr.md) divide by operation instead of by tier. [Microkernel](../patterns/architecture/microkernel.md) can answer either question: plug-ins loaded in-process are a code division, while plug-ins isolated in their own processes make it a deployment decision. If your teams can still release together, try a modular monolith before the Microservices row.

| Style | How it manages dependencies | Domain it suits |
| --- | --- | --- |
| [Layered](../patterns/architecture/layered.md) | Horizontal layers, each calling only the layer below, usually in one deployable | A traditional business domain where updates are infrequent |
| [Hexagonal](../patterns/architecture/hexagonal.md) | Every dependency points inward at the core, through ports the outside implements | A domain whose rules you want to test and reuse apart from the framework and the database |
| [Vertical Slice](../patterns/architecture/vertical-slice.md) | One request owned end to end, with no shared tiers between features | A domain built feature by feature, where shared layers add files and no value |
| [REPR](../patterns/architecture/repr.md) | Request, endpoint and response for one operation in one place | A web API of many small operations that several people edit at once |
| [Microkernel](../patterns/architecture/microkernel.md) | A minimal core plus plug-ins that carry every feature | A product that other teams or customers extend, and where one feature must not crash the rest, provided plug-ins can be isolated from the host |
| [Web-Queue-Worker](../patterns/architecture/web-queue-worker.md) | Front end and back-end jobs decoupled by asynchronous messaging | A relatively simple domain with some resource-intensive tasks |
| [Microservices](../patterns/architecture/microservices.md) | Vertically decomposed services calling each other through APIs | A complicated domain with frequent updates, owned by several teams that must release alone |
| [Event-Driven](../patterns/architecture/eda.md) | Producers and consumers joined by a channel; each subsystem keeps its own view of the data | Sensor fleets and real-time systems, or any domain where new consumers must join without editing the producers |
| [Big Data](../patterns/architecture/big-data.md) | Divide a huge dataset into chunks, process each in parallel | Batch and real-time analysis, and predictive work over history |
| [Big Compute](../patterns/architecture/big-compute.md) | Allocate one problem's data across thousands of cores | Compute-intensive domains such as simulation |

## Related areas
<!--meta block=siblings-->

- [Service Boundaries](./service-boundaries.md) — Where the vertical decomposition lines actually go, once you have chosen to draw them.
- [Microservices Design](./microservices-design.md) — What the microservices style leaves you to design: communication, the client edge, and data.
- [Scalability](./scalability.md) — How to add capacity once the load outgrows one machine, whichever style you chose.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Event Sourcing](../patterns/architecture/event-sourcing.md) — Can be used inside a mainly event-driven system
- [Pipe-and-Filter](../patterns/architecture/pipe-filter.md) — Can be used inside a mainly event-driven system

**Requires**

- [Bounded Context](../patterns/ddd/bounded-context.md) — Weigh each style per bounded context

<!-- relationships:end -->
