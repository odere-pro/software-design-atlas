---
title: CQRS
description: Separate models for reading and for writing
area: architecture
owner: Oleksandr Derechei
tags: [data-modeling, read-optimization]
status: stable
aliases: [command-query-responsibility-segregation, command query responsibility segregation, separate read and write models]
solves: [the dashboard query joins nine tables and times out, my entity class has grown thirty read-only helper fields for one report screen, reads are ninety-nine percent of my traffic but I have to scale the write database to keep up, every new report forces me to reshape the model that guards my business rules, the ORM mapping that keeps writes safe makes every list page painfully slow]
asks: ["How do I keep strict business rules on updates while serving screens from flat, denormalized tables built for display?", What is the architecture where updates go through one set of classes and screens are served from another?, Can I save data in one shape and show it on screen from another copy with a different shape?, "Should we project domain events into denormalized views for lists, accepting eventual consistency, instead of querying normalized aggregates?"]
---

# CQRS

Splits the model that handles writes from the model that serves reads. Each side can then be shaped, scaled, and evolved to fit what it does.

## What it is
<!--meta block=description-->

CQRS (Command Query Responsibility Segregation) splits the model that changes state from the model that answers questions about it. One class asked to guard your rules and also serve every screen does both badly. The two models need not share a schema or a database, only a way for a change on one side to reach the other. Greg Young named it, extending the older rule that a method either changes state or reports it.

## Explained
<!--meta block=explain-->

CQRS gives changes and questions separate models. A command model changes state and enforces your rules. One or more query models are built from those changes, each shaped for a screen or report. A simpler choice is one model plus a read replica (a copy used only for reads). Choose CQRS instead when the write side has real rules and heavy reads need very different shapes. On a plain create-read-update-delete app it is only extra work.

- **The query side lags.** A user can read the old value, so show a pending state or read their own write from the command model.
- **Unrebuildable read model.** Make its builder replayable from the event log, or from current state if no history exists.
- **Lost events.** A lost event leaves the query model wrong until rebuilt, so publish through an [outbox](../distributed/coordination/outbox.md) (events saved with the write) and watch lag.

**Example.** A shop takes 50 orders a second and serves 2,000 order-list views a second, a 40-to-1 skew. The command side keeps orders normalised across 5 tables to guard stock. The query side keeps one flat row per order, so a list view is a single lookup instead of a 5-table join. The row appears about 200 ms after the order, so a customer redirected to the list at 50 ms would not see it. A full rebuild from 20 million events at 10,000 a second takes 2,000 seconds, about 33 minutes.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does stale data come from? Step 2 has committed before step 4 has run, so a step 5 query arriving in that window returns the old row. The lag you have to budget for runs from step 2 to step 4: the feed's delay plus the apply."
flowchart LR
    C["Client"]
    Proj["Projector"]
    subgraph W["Write side — guards the invariants"]
        CH["Command handler"]
        WM[("Write store")]
    end
    subgraph R["Read side — one model per query shape"]
        RM[("Read model")]
        QH["Query handler"]
    end
    C -->|"1 command"| CH
    CH -->|"2 validate, commit"| WM
    WM -->|"3 event or change feed"| Proj
    Proj -->|"4 apply, denormalised"| RM
    C -->|"5 query"| QH
    QH -->|"6 single lookup"| RM
```

## Variations
<!--meta block=variations-->

- **Single-store CQRS** — Separate command and query model classes over one shared database. It is the simplest form. It avoids [eventual consistency](../../themes/consistency-and-replication.md) if queries read the write tables, or if a separate read table updates in the write transaction. An asynchronous projection brings the lag back.
- **[Materialized View](../distributed/coordination/materialized-view.md)** — The read side is a precomputed, denormalized projection. Its store is shaped for its query, such as a dedicated read database or a search index.
- **[Event Sourcing](./event-sourcing.md)** — The write side persists a stream of domain events rather than current state; read models are projections built by replaying that stream. A common pairing, not a requirement.
- **Task-based commands** — Commands are named for user intent (`ApproveOrder`, not `UpdateOrder`), keeping the write model's invariants explicit instead of exposing raw field setters.
- **Synchronous or asynchronous projection** — Update the read model in the write transaction, so a user reads their own write. Or publish the change and project it later, so each side scales independently at the cost of lag.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Read and write sides scale** and are optimized independently — vital when reads vastly outnumber writes.
- **Query models are shaped** for the screen or report they serve, without compromise joins or ORM (object-relational mapper) workarounds.
- **The write model stays focused on protecting invariants**, not on shaping output for consumers.
- **New read views can be added**, or rebuilt from the write side's events or current state, without touching write-side logic.

### Cons
<!--meta polarity=con-->

- **Two models**, sometimes two stores, to build, deploy and keep in sync.
- **Sync between write** and read side is often eventually consistent, so a read right after a write can be stale.
- **Debugging spans two models** instead of one, making it harder to trace a value back to what wrote it.
- **Two models for no gain** on a small create, read, update, delete (CRUD) app, where you run both and nothing improves.
- **Rebuilding or reshaping a read model** replays the full history when the write side keeps events or a retained log. A state-based write side rebuilds from current state and cannot build a view that needs history it never kept.
- **Projections must tolerate duplicate and out-of-order events**, so each handler needs idempotency and per-aggregate ordering.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Read and write workloads have very different shapes**, volumes, or scaling needs.
- **Queries do not fit the write model**: dashboards, search and reports do not map onto the write model's structure.
- **You want to add new read views** without destabilizing the code that enforces write-side invariants.

### Avoid when
<!--meta polarity=avoid-->

- **The domain is simple CRUD** with no real divergence between how it is written and how it is read.
- **The team cannot absorb** the operational cost of a second model, or of eventual consistency.
- **A single well-designed model plus** a couple of read-only projections already covers the need.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Flat order rows for a 40-to-1 read skew** — A shop takes 50 orders a second and serves 2,000 list views a second. Keep 5 normalised tables on the command side to guard stock. Keep one flat row per order on the query side, so a list view is one lookup. The checkout response carries the new order, so the page shows it as pending through the 200 ms lag.
- **Commands named for intent** — Name the command ApproveOrder, not UpdateOrder. The write model then states the rule each change must pass, instead of exposing raw field setters that any caller can misuse.
- **A new report as a new projection** — A report needs a shape the write model lacks. Build a new query model by replaying the change stream, if the stream keeps full history. Make the projection safe to replay.
- **Ingestion kept apart from expensive queries** — A metrics system takes constant writes and sporadic expensive reads. Put the two on separate models and stores, so a storm of dashboard queries no longer competes with ingestion. Each side scales on its own load.

### Bad
<!--meta polarity=bad-->

- **Two models for a plain settings form** — A settings page saves a form and shows the same form back. Writes and reads have the same shape. Splitting it gives you two models to keep in sync, and a read right after a save can be stale. One model covers it.
- **Redirecting straight to the lagging list** — The customer lands on the list view at 50 ms, but the row appears at about 200 ms. The order looks lost, and the customer may order again. Carry the new order in the command response, or send reads that must see the user's own write to the command model.
- **Publishing the change after the commit** — If the write commits but the publish fails, the query model never learns of the change. Nothing reports the loss. Save the event to an outbox in the same transaction, so it is stored only if the write commits. A relay then publishes it.
- **A projection that adds on every delivery** — Projections receive duplicate and out-of-order events. A handler that adds to a total on each delivery counts a redelivered event twice, so the read model drifts from the write side. Make each handler idempotent, and keep ordering per aggregate.

## Use cases
<!--meta block=usecases-->

- **Heavy reads of a different shape** — Your read traffic runs many times your write traffic, and reads need a shape the rule-enforcing model lacks. A read replica only copies the write shape. A separate read side is tuned on its own.
- **Dashboards, search and reports over the same orders** — A team builds a sales dashboard, a search box and a monthly report. All three read one order model. Each needs a shape the write model lacks, and forcing them through it costs compromise joins on every screen.
- **Bursty writes beside heavy queries** — An ad-click stream arrives in bursts while analysts query the totals. Keeping the write model and the query-optimised read model fully apart lets each scale on its own terms.
- **A write side that already stores events** — Your write side persists a stream of domain events instead of current state. You need current-state views, and replaying that stream into read models gives them to you.
- **Many screens loading whole domain objects** — Each screen loads a full domain object to show three fields. A couple of read-only projections no longer cover all the screens. A read model shaped per screen returns only the fields it shows.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — split command and query paths"
// Write side: a command mutates state and enforces invariants
interface PlaceOrder { customerId: string; items: string[]; }

class OrderCommandHandler {
  constructor(private readonly db: Database) {}

  async handle(cmd: PlaceOrder): Promise<{ orderId: string; status: "pending" }> {
    const order = Order.create(cmd.customerId, cmd.items); // enforces invariants
    // One transaction: the order and its event commit together or not at all.
    // A relay (not shown) reads unsent outbox rows and publishes them to the bus.
    await this.db.transaction(async (tx) => {
      await tx.orders.save(order);
      await tx.outbox.insert({ type: "OrderPlaced", orderId: order.id, items: cmd.items });
    });
    // The caller shows this as pending until the projection has the order
    return { orderId: order.id, status: "pending" };
  }
}

// Read side: a denormalized projection kept up to date by events
class OrderSummaryProjector {
  constructor(private readonly view: OrderSummaryStore) {}

  async on(event: { type: "OrderPlaced"; orderId: string; items: string[] }) {
    await this.view.upsert(event.orderId, { itemCount: event.items.length, status: "placed" });
  }
}

// Query side: reads the shaped view directly, no write model involved
async function getOrderSummary(orderId: string, view: OrderSummaryStore) {
  return view.findById(orderId);
}
```

## In the wild
<!--meta block=wild-->

- **Axon Framework** — Java, 5.x current; command handlers on event-sourced entities append events, and pooled streaming event processors build the query projections. {#wild-axon}
- **Marten** — C# library over PostgreSQL, active; projections update read models inline in the write transaction or asynchronously in a background daemon. {#wild-marten}
- **KurrentDB** — formerly EventStoreDB, renamed 2025; an event store whose subscriptions stream each committed event to the projectors that build read models. {#wild-kurrentdb}
- **eShopOnContainers** — Microsoft's reference application, archived; its ordering service splits query and command models over one database, without event sourcing. {#wild-eshoponcontainers}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Projection batch size and poll interval** — How many events a projector applies per pass and how often it wakes to look for more. Larger batches cut lag under a backlog, but each pass takes longer and uses more memory. With no backlog, polling adds at most one poll interval of lag. Size the batch so one pass finishes inside the staleness budget at the peak event rate.
- **Read-model rebuild** — The ability to drop a projection and replay it from the write store or event log. Rebuild cost grows with history volume, so it must be planned, not discovered during an incident.
- **Staleness budget** — The maximum read-after-write lag a query is allowed to show before it must block, retry, or fall back to the write model. Set it from the shortest gap between a write and the read that follows it, then compare the p99 projection lag with it.
- **Read-side replicas and indexing** — The number of read replicas and the indexes on the query store. Scale and shape them independently of the write store, to match the read workload.
- **Command idempotency key** — The dedup key that lets a retried command be recognized and applied once. Stale reads after a write provoke retries.

### Signals to watch
<!--meta polarity=signal-->

- **Projection lag** — Gap between the latest committed write and what the read model reflects — measured as events pending or seconds behind.
- **Projection backlog depth** — Count of events queued for a projector but not yet applied; a rising backlog predicts lag.
- **Command-handler p99 latency** — Tail latency of the write path, watched separately from read latency since the two scale under different pressure.
- **Rebuild duration** — Wall-clock time to replay and rebuild a projection from scratch. This number decides whether a rebuild is routine or an outage. A rebuild longer than the staleness budget needs a parallel build and a swap, not an in-place drop.

### Failure modes under load
<!--meta polarity=failure-->

- **Projection lag blows out** — Lag grows for as long as the write rate exceeds projector throughput. Read models fall behind and users see stale data, so alert on the lag.
- **Poison event stalls the projector** — One event that cannot be applied blocks every event behind it in an ordered stream. Dead-letter it with the event id and error, park later events of the same aggregate, and alert on any entry. After a fix, replay the dead-lettered and parked events in order, or rebuild that aggregate's row.
- **Read-after-write anomaly** — A user writes, immediately reads, and does not see their own change — driving confused retries and duplicate submits.
- **Lasting write/read divergence** — A crash can hit after the write commits but before its event is saved. The read model then stays wrong until a rebuild, not just late.

### Readiness checklist
<!--meta polarity=check-->

- Staleness budget is documented, and eventual consistency is made visible in the UI (a processing state) rather than hidden.
- Every projection is rebuildable from the write side, and the rebuild has been run and timed against production-scale history.
- Projectors are idempotent — applying the same event twice leaves the read model identical.
- Command-to-event persistence is atomic (single transaction or an outbox) so no committed change is missing from the read model.
- Projection lag is monitored with an alert threshold, and poison events dead-letter instead of halting the stream. Later events of the same aggregate are parked with them.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Scalability](../../themes/scalability.md) — Scale reads and writes independently {#fluency-scalability}
- [Scaling Writes](../../themes/scaling-writes.md) — Give writes their own model and store {#fluency-scaling-writes}
- [Event Storming](../../themes/event-storming.md) — Read models answer the questions found in an event-storming workshop {#fluency-event-storming}
- [Event Modeling](../../themes/event-modeling.md) — Why the write side and the read side differ {#fluency-event-modeling}

<!-- fluency:end -->

## Check yourself
<!--meta block=selfcheck-->

> **What does a reader see right after a write?**
>
> Often a stale value, because the read side catches up eventually, see [con 2](cqrs.md#tradeoffs-con-2).

> **Why is CQRS overkill for a small CRUD app?**
>
> Two models cost more to build and keep in sync than the asymmetry between reads and writes repays, see [con 4](cqrs.md#tradeoffs-con-4).

> **What does the split buy on the read side?**
>
> Query models shaped for the screen they serve, added or rebuilt without touching write logic, see [pro 4](cqrs.md#tradeoffs-pro-4).

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Event Sourcing](./event-sourcing.md) — Often paired: write events, project read models
- [Materialized View](../distributed/coordination/materialized-view.md) — The read side is a materialized projection
- [Saga](../distributed/coordination/saga.md) — A saga reacts to the write side's events and sends it the next command
- [Minimize Coordination](../../principles/minimize-coordination.md) — Splitting the two paths removes the contention between them
- [Vertical Slice](./vertical-slice.md) — A slice layout makes separate read and write models the cheap default
- [Outbox](../distributed/coordination/outbox.md) — Stores each change's event in an outbox in the write transaction; a relay publishes it later, so the query model never misses an event
- [Repository](../enterprise/repository.md) — The write side of CQRS keeps a repository to load aggregates
- [Databases](../../capabilities/databases.md) — Managed caches and read replicas are the cheaper steps to try before splitting the models.
- [Data & Analytics](../../capabilities/data-analytics.md) — Managed analytics services can run the read side's pipeline and store, but you still design the two models.
- [Idempotency](../messaging/idempotency.md) — Projection handlers must apply a redelivered event once
- [Change Data Capture](../distributed/coordination/change-data-capture.md) — A change feed from the write store's log drives the projector
- [Consistency & Replication](../../themes/consistency-and-replication.md) — An async projection brings back replication lag; read-your-writes rules come from here.
- [Service Layer](../enterprise/service-layer.md) — A service layer can split into command and query services

**Composed of**

- [Materialized View](../distributed/coordination/materialized-view.md) — The read model is a materialized view

**Often confused with**

- [Event Sourcing](./event-sourcing.md) — Separate read/write models vs. store events — distinct ideas
- [Command-Query Separation](../../principles/command-query-separation.md) — Command query responsibility segregation (CQRS) lifts command-query separation from methods to models and services.

**Prevents**

- [Monolithic Persistence](../../hazards/monolithic-persistence.md) — Separates the read model from the write store, so one engine no longer serves both shapes
- [Partial Object](../../hazards/partial-object.md) — A read shaped for a screen stops being the domain type, so the domain type keeps its invariants
- [Extraneous Fetching](../../hazards/extraneous-fetching.md) — Prevents each screen from reading the full shared model's columns

**Exposed to**

- [Golden Hammer](../../hazards/golden-hammer.md) — Can fall into golden hammer when the read and write split gets adopted by habit in simple create-read-update-delete apps
- [Dual-Write Inconsistency](../../hazards/dual-write-inconsistency.md) — Commit then publish as two calls can lose an event

**Demonstrated by**

- [Ad Click Aggregator](../../designs/ad-click-aggregator.md) — a bursty write model and a query-optimised read model are kept fully apart, scaled on their own terms
- [Metrics & Monitoring](../../designs/metrics-monitoring.md) — constant writes and sporadic expensive reads are physically separated so a query storm can't stall ingestion

<!-- relationships:end -->
