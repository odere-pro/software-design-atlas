---
title: Microservices
description: "One business capability per service, each owning its own data"
area: architecture
owner: Oleksandr Derechei
tags: [modularity, boundaries, decoupling]
status: stable
aliases: [microservice architecture, MSA, microservice, micro-services, microservices architecture]
solves: [one team's release is blocked waiting for four other teams to finish, a bug in the reporting code forces us to redeploy the entire application, we cannot scale checkout without also scaling everything bolted to it, changing one table breaks three unrelated parts of the codebase, the codebase is too big for anyone to change it safely]
asks: [How do I split our application so each team can deploy its own part whenever it wants?, What is the architecture called where an app is many small independently deployed programs with private databases?, Should I build my app as one big program or as many little ones that talk to each other?, Is independent deployability worth losing cross-module ACID transactions and adding network hops for eight teams sharing one deployable?]
---

# Microservices

Splits an application into small autonomous services, each owning one business capability and its own data. A team can then ship its service without waiting for anyone else's release.

## What it is
<!--meta block=description-->

In one deployable, every change queues behind every other. A half-finished migration holds up the shared release for all teams, and one module's leak restarts everything. Microservices split the application into services that each cover one business capability, with their own data store and their own release. No other service compiles against its code or reads its tables, so a team ships on its own schedule.

## Explained
<!--meta block=explain-->

A team changes and ships its service without waiting for any other team, because no other service reads its tables or compiles against its code. Choose it over one deployable program when several teams keep blocking each other at release time. Choose it also when one capability needs to scale far apart from the rest. For one or two teams on a simple domain, a [layered](layered.md) program costs far less. Keep all three rules: one responsibility, independent deployment, private data. Share a database and you pay for distribution and get none of the independence, which is a distributed monolith. Sizing the services is a modelling question first. The usual answer is one service per [bounded context](../ddd/bounded-context.md), a boundary inside which each word has one meaning.

- **No shared transaction.** Design an undo step for each failure.
- **Network waits add up.** Cap how many calls a request makes one after another.
- **Logs scatter.** Set up tracing before the first outage.

**Example.** A shop splits into orders, payments and inventory. Placing an order calls payments, which charges 60.00, then inventory, which finds no stock. There is no shared transaction to roll back, so orders runs a refund of 60.00 as the undo step. Suppose orders called pricing, then tax, then payments one after another, each with a 1 s timeout. A slow day could hold the customer 3 s before the request fails. So the team caps each request at two sequential calls. A support agent tracing one order finds it in 3 services' logs by one order ID. The cost is that this refund path and the tracing setup had to exist before launch.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a request cross two services when neither may read the other's database? The gateway routes it to exactly one owner, which writes only its own store and states a fact; shipping learns from the fact rather than from a join."
flowchart LR
    Client["Client"]
    GW["API gateway"]
    subgraph Ord["Orders service — private data"]
        OrderSvc["Order logic"]
        OrderDB[("Orders store + outbox")]
        Relay["Outbox relay"]
    end
    Broker[("Event broker")]
    subgraph Shp["Shipping service — private data"]
        ShipSvc["Shipping logic"]
        ShipDB[("Shipments store")]
    end
    Client -->|"1 one request"| GW
    GW -->|"2 route to the owner"| OrderSvc
    OrderSvc -->|"3 commit order + outbox row"| OrderDB
    OrderDB -->|"4 relay reads outbox"| Relay
    Relay -->|"5 publish OrderPlaced"| Broker
    Broker -->|"6 deliver"| ShipSvc
    ShipSvc -->|"7 write own store"| ShipDB
```

```mermaid caption="Does the customer's answer wait for shipping? No: the order and its outbox row commit and return in steps 3 to 5, and a relay publishes the event after that. A shipping outage delays the parcel rather than the sale, and shipping processes the queued event when it comes back."
sequenceDiagram
    autonumber
    participant C as Client
    participant GW as API gateway
    participant O as Order service
    participant D as Orders store + outbox
    participant R as Outbox relay
    participant B as Broker
    participant S as Shipping service
    C->>GW: POST /orders
    GW->>O: route
    O->>D: commit order row + outbox row
    O-->>GW: 201 Created
    GW-->>C: 201 Created
    R->>D: poll outbox table
    D-->>R: OrderPlaced row
    R->>B: publish OrderPlaced
    alt shipping healthy
        B->>S: OrderPlaced
        S-->>B: ack, shipment created
    else shipping down
        B--xS: delivery fails
        Note over B,S: event stays queued, and the order still exists
    end
```

## Variations
<!--meta block=variations-->

- **Service per [Bounded Context](../ddd/bounded-context.md)** — Size each service to a boundary the business already has. The words inside it then mean one thing, and a feature usually lands in one place. Cut finer than that and ordinary changes turn into cross-team negotiations.
- **[API Gateway](../distributed/routing/api-gateway.md) at the edge** — One entry point routes external traffic to the owning service. It also carries the cross-cutting work: authentication of external callers, rate limits, request logging. Keep domain knowledge out of it: a gateway that understands orders becomes a second place every order change has to be made.
- **[Backend-for-Frontend](../distributed/routing/bff.md) per client** — Give each client type its own aggregating façade instead of one gateway serving all of them. A mobile screen that needs four services gets one call shaped for it, and the web team stops blocking the mobile team's payload changes.
- **[Service Mesh](../distributed/routing/service-mesh.md) for internal traffic** — Move retries, timeouts, mutual Transport Layer Security (TLS) and traffic splitting out of each service's code. The mesh runs a proxy beside each service. Istio's ambient mode instead runs a per-node proxy for mutual TLS, and needs a waypoint proxy for the other three. Policy then changes without a redeploy, at the cost of one more layer in the request path and in the on-call rotation.
- **Choreography or orchestration** — Both run a [Saga](../distributed/coordination/saga.md). In choreography each service reacts to events on its own, runs its compensation when a failure event arrives, and no component knows the whole flow. In orchestration a coordinator drives the steps and compensates the failed ones. Choreography keeps services from calling each other, but they still share event contracts and the flow is only visible by tracing. Orchestration gives you one place to answer "where did this order stop".
- **Extraction by [Strangler Fig](../distributed/coordination/strangler-fig.md)** — Many systems are carved out of a monolith rather than designed from nothing. Route one capability at a time through a façade to a new service, keep the old path running until traffic has moved, then delete it.
- **Modular monolith first** — Enforce the module boundaries and the private data inside one deployable. Split only once the boundaries have survived repeated changes without cross-module edits. Moving a boundary is a refactor while it is in-process and a migration once it is a network call. In this order, a wrong boundary costs less to correct. A boundary that is only a folder name is not a boundary. Enforce it with a compile-time module system, an architecture test that fails the build on a forbidden import, or separate schemas with no cross-schema joins.
- **Service-oriented architecture, minus the bus** — Service-oriented architecture argued for autonomous services a decade earlier. It mostly delivered them through a shared enterprise service bus that carried routing, transformation and orchestration for everyone. Microservices reject that central bus: the logic moves into the services, and the network only carries messages. Data is likewise private to its owner rather than a shared canonical schema. A distributed monolith is what you get when the bus is deleted but the coupling it carried is not.
- **Transactional outbox for events** — Write the state change and the event row in one local transaction, and let a relay publish the row. Delivery is then at least once, so consumers dedupe by event ID.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Independent deploys and rollbacks** — a team deploys and rolls back one service without a release train. Shipping speed stops depending on the slowest team, provided contracts stay compatible and deployment is automated.
- **Scale the subsystem under pressure** instead of the whole application — one busy capability no longer sets the replica count for everything.
- **A schema change touches the one service** that owns the data, so migrations stop being cross-team events, provided no other service reads that store.
- **Failures stay local when callers handle them** — a down service degrades one capability, not the application, provided callers use timeouts and a [Circuit Breaker](../distributed/resilience/circuit-breaker.md).
- **Each service can pick the language** and the store that fit its work, which pays off where one capability's needs genuinely differ from the rest.

### Cons
<!--meta polarity=con-->

- **Each service is simpler** and the system is harder: discovery, versioning and consistency across services become your problem rather than the language's.
- **A change spanning two services** is not one transaction, so you get eventual consistency and have to design the reconciliation yourself.
- **Calls become network hops** — a call between capabilities was a function call and now crosses the network. Latency adds up hop by hop along a chain. Each inner timeout must fit inside its caller's, or the caller gives up while the deeper hops keep working.
- **One user action spans many services**, so debugging needs correlated logs and distributed tracing in place before the first incident, not after it.
- **Decentralised choice with no standards** produces a fleet nobody can operate. Agree platform-wide rules for logging, metrics and deployment, even while service internals stay free.
- **The style assumes automated deployment, per-service monitoring** and teams that own their services in production. Without those, splitting the deployable multiplies the operational surface and buys none of the autonomy.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several teams work on one application** and keep blocking each other at release time.
- **The domain is complicated enough** to have real internal boundaries, and updates are frequent.
- **One capability's load or storage** needs differ enough from the rest that scaling them together wastes money.
- **You are carving capabilities out** of a large legacy system and want to replace it a piece at a time.

### Avoid when
<!--meta polarity=avoid-->

- **The domain is simple** and one or two teams own all of it — [Layered / N-Tier](./layered.md) or [Web-Queue-Worker](./web-queue-worker.md) costs far less.
- **You do not yet know** where the boundaries are. Splitting on a guess freezes the guess behind a network call.
- **Automated deployment, per-service monitoring** and end-to-end tracing are not in place — those are the entry fee, not a later improvement.
- **The work is one tightly coupled transaction** that must commit or not at all, and no compensating path is acceptable.
- **The team shares domain code** between services as a library and treats it as normal. Every service must then release on the library owner's timing.

It answers a codebase where every change touches everything. Split on the wrong boundaries, it keeps the dependencies of a [Big Ball of Mud](../../hazards/big-ball-of-mud.md). It also turns them into slow network calls, which is [Chatty I/O](../../hazards/chatty-io.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A refund as the undo step across orders, payments and inventory** — A shop has three services, each with its own data store. Payments charges 60.00, then inventory finds no stock. No shared transaction exists to roll back, so orders runs a refund of 60.00 as a [saga](../distributed/coordination/saga.md) compensation. You pay for this by building and testing the refund path before launch.
- **One service per bounded context** — In a shop, "product" means a price and a description to the catalogue. To the warehouse it means a weight and a shelf. Each of the two is a [bounded context](../ddd/bounded-context.md), so each gets its own service and its own product record. A new description field then lands in one service, and one team ships it. Cut finer, with prices in a third service, and an ordinary catalogue change can need two teams.
- **Tracing in place before the first outage** — Set up correlated logs and distributed tracing before launch. A support agent then finds one order in 3 services' logs by its order ID. Without it, one user action is scattered across many logs, and the first incident is spent stitching them together by hand.
- **Modular monolith first, split later** — Keep the module boundaries and private data inside one deployable. Enforce them with an architecture test that fails the build on a forbidden import. Split a module out only once its boundary has survived repeated changes. Moving a boundary is a refactor while it is in-process and a migration once it is a network call.

### Bad
<!--meta polarity=bad-->

- **Separate deploys over one shared database** — Each service deploys on its own, but payments reads the orders tables. A schema change in orders now breaks payments, so migrations become cross-team events again. You pay for the network hops and get none of the independence, which is a [distributed monolith](../../hazards/distributed-monolith.md).
- **One request chained three services deep** — Cut on the wrong boundaries, and placing an order waits on pricing, which waits on tax. Latency adds up at every hop. With a 1 s timeout on each call, orders gives up at 1 s. Pricing and tax keep working on a request nobody will read. This is [chatty I/O](../../hazards/chatty-io.md): the dependencies of one deployable, now with network latency added.
- **Shared domain code as a library** — Teams put shared domain code in a library that every service imports. Every consumer then upgrades on the owner's schedule, so one change waits for every team again. That is the shared release back, hidden inside a library.
- **Splitting before deployment and monitoring are automated** — A team splits orders, payments and inventory while releases are manual and nobody watches each service. Three services now ship by hand, and a failed refund is found by stitching three services' logs together. Automated deployment, per-service monitoring and tracing are the entry fee, not a later improvement.

## Use cases
<!--meta block=usecases-->

- **Teams blocking each other at release** — Four teams work on one shop application. A half-finished migration in the payments module holds the release train for all of them. Split by capability, with automated deployment and compatible contracts, and each team ships its service on its own schedule.
- **One capability with very different load** — In a shop, product search takes 50 times the traffic of checkout. In one deployable, each replica added for search also runs checkout, which wastes money. As its own service, search gets its own replica count and its own index, so its load no longer sizes checkout.
- **Replacing a large legacy system** — Carve one capability at a time out of the old system with a [Strangler Fig](../distributed/coordination/strangler-fig.md) façade. The old path keeps running until traffic moves, so you avoid a rewrite that must reproduce every behaviour in one release.
- **A complicated domain with frequent updates** — An insurer has policies, claims and billing, each with its own rules, and the rules change every month. If each service keeps its data private, a schema change touches only the owning service, so migrations stop being cross-team events. Let another service read that store and they become cross-team again.
- **Mobile and web clients needing different payloads** — Give each client type its own aggregating façade over the services. A mobile screen that needs four services gets one call shaped for it, and the web team stops blocking the mobile team's payload changes.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a service that owns its data and learns the rest from events"
// Shipping service. It owns shipments and nothing else, and it never opens
// a connection to the order service's database.
type OrderPlaced = { orderId: string; address: Address; weight: number; price: number };

const shipments = new ShipmentStore();   // its own schema; no other service has credentials

// Inbound: react to a fact another service published, keeping a local copy of
// only the fields shipping needs. Duplicating them buys autonomy.
broker.subscribe("OrderPlaced", async (e: OrderPlaced) => {
  // A unique key on orderId makes redelivery safe: a concurrent duplicate hits the constraint.
  try {
    const { orderId, address, weight, price } = e;
    await shipments.create({ orderId, address, weight, price, state: "pending" });
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;   // a duplicate means the parcel exists; redelivery must not create a second one
  }
});

// Outbound: a contract shaped like the domain, not like the table behind it.
app.get("/shipments/:orderId", async (req, res) => {
  const s = await shipments.find(req.params.orderId);
  if (!s) return res.status(404).json({ error: "no shipment for that order" });
  res.json({ orderId: s.orderId, state: s.state, eta: s.eta });   // internal columns stay internal
});
```

```typescript summary="TypeScript — the two shortcuts that bring the coupling back"
// Both look harmless in review, and both undo the style.

// 1. Reading another service's store. Now the orders team cannot rename a
//    column without breaking shipping, and the two must deploy together.
const order = await ordersDb.query("select * from orders where id = $1", [orderId]);

// 2. A synchronous chain. Shipping waits on pricing, which waits on tax, so
//    the client's latency is the sum, and an outage in any one fails the request.
const price = await pricing.quote(orderId);       // pricing calls tax internally
const label = await carrier.buyLabel({ ...parcel, declaredValue: price });

// The event-driven version. Address, weight and price came with OrderPlaced, so
// shipping calls neither pricing nor tax. Shipping's own scheduled job runs this
// for each pending shipment, not the client's request. A failed run leaves the
// shipment pending, so the next run tries again.
async function buyLabel(orderId: string) {
  const local = await shipments.find(orderId);
  if (!local) throw new Error("no shipment for that order");
  const { address, weight, price } = local;
  // The key stops a second run from buying a second label.
  const bought = await carrier.buyLabel(
    { address, weight, declaredValue: price }, { idempotencyKey: orderId });
  // One local transaction commits the new state and the event; a relay publishes the outbox row.
  await shipments.transaction(async (tx) => {
    // Changes the row only while it is pending, so a second run adds no second event.
    const changed = await tx.markReady(orderId, { labelId: bought.id, eta: bought.eta });
    if (changed) await tx.outbox.add("ShipmentReady", { orderId, labelId: bought.id });
  });
}
```

## In the wild
<!--meta block=wild-->

- **Kubernetes** — open source since 2014; a `Deployment` per service scales and rolls out alone, and a `Service` gives it a stable DNS name. {#wild-kubernetes}
- **Spring Cloud** — the 2020.0 release removed Netflix Hystrix and Ribbon; Resilience4j now does circuit breaking, and Spring Cloud LoadBalancer balances calls between services. {#wild-spring-cloud}
- **Dapr** — Cloud Native Computing Foundation project, graduated 2024; a sidecar beside each service offers service invocation, pub/sub and state APIs. {#wild-dapr}
- **Istio** — ambient mode, generally available since 1.24 (2024): a per-node ztunnel carries mTLS; retries and traffic splits need a waypoint proxy. {#wild-istio}
- **Netflix** — moved from a monolith to hundreds of microservices, finished in 2016; engineering teams release independently, with no central release coordination. {#wild-netflix}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Service granularity** — How much capability one service owns, and whether one team owns it end to end. Cut too fine and every feature becomes a cross-team negotiation; cut too coarse and you are back to a shared release. The split is too fine, or follows the wrong line, when span count rises (signal 2) or most changes need two teams. The same holds when services only deploy together (signal 3): merge them or remove the coupling. The split is too coarse when several teams block each other's release of one service.
- **Replica count and autoscaling target per service** — Each service scales on its own signal: CPU, in-flight requests or queue depth. The whole application no longer scales on the busiest path. Load-test one replica for the rate where p99 breaks, and set the target at a fixed fraction of it.
- **Per-dependency timeout and retry budget** — The deadline and the attempt count on each outbound edge. Set them per edge and check the product across the chain. Three hops making three attempts each turn one client request into 27 calls at the bottom. Fit each timeout inside the caller's remaining deadline, and retry at one layer only.
- **Compatibility policy for APIs and event schemas** — How long a deprecated field survives and whether consumers must ignore fields they do not recognise. This is what decides whether two services can deploy in either order.
- **Connection pool size and max in-flight requests per upstream** — Bounds how much of a caller's capacity one slow dependency can hold. Without the bound, one slow dependency can degrade the whole service. A starting point is request rate times p99 latency (signal 1), the in-flight count that rate needs; cap slightly above it.

### Signals to watch
<!--meta polarity=signal-->

- **Per-service request rate, error rate and p99 latency** — The three numbers that tell you which service is unhealthy without reading anyone else's dashboard.
- **End-to-end latency and span count per traced request** — How long a user action takes across every hop, and how many hops it took. A rising span count is a chain growing longer than anyone designed.
- **Deployment frequency per service** — The autonomy the style was bought for, measured directly. If services only ever deploy together, they are not deploying independently and the split is not paying.
- **Consumer lag on the asynchronous edges** — The backlog of events published but not yet processed by the consumer. Until it clears, two services disagree. Alert when lag exceeds the staleness the feature tolerates, and watch its rate of change.
- **Share of a service's errors caused by a dependency** — Separates a service that is broken from one that fails because a dependency is broken. The alert then goes to the right team.

### Failure modes under load
<!--meta polarity=failure-->

- **Cascade along a synchronous chain** — C slows down, so B's threads fill waiting on C, and A's fill waiting on B. A request path that nobody thought was related is then down.
- **Retry amplification** — Each hop makes its own attempts, so a small outage arrives at the bottom as a flood of calls.
- **Chatty request patterns** — A screen assembled from six services makes six round trips per view, and latency becomes network time rather than work time. It usually means the boundaries are in the wrong place.
- **Version skew** — A service starts to require a field that older callers or publishers do not send. It rejects their requests or events until they upgrade, so the two can no longer deploy in either order.
- **Shared-store creep** — Two services start reading one store for a report, and from then on they have to deploy together. The coupling is invisible until a migration exposes it.

### Readiness checklist
<!--meta polarity=check-->

- Every service owns its data store, and no other service holds credentials to it
- Every cross-service call has a timeout and a bounded retry
- A correlation id is generated at the edge and propagated on every call and every event, with traces queryable end to end
- API and event schemas are versioned with a stated compatibility policy, and consumers ignore fields they do not recognise
- One team has deployed one service to production without coordinating with another team
- Logs and metrics land in one place with a per-service label, so "which service failed" is a query rather than an investigation
- Every service has a named owner who is paged for it
- No shared library carries domain logic between services. A version bump every service must take in the same week is the coupling you split the deployable to avoid.
- Configuration arrives from outside the service, so the same build runs in every environment.
- The gateway validates external tokens. Each service still verifies its caller, by mutual TLS or a signed token, and makes its own authorization decision.
- Every event stands on its own: a consumer can act on it without having seen an earlier event or waiting for a later one.
- Events carry business facts, not table rows. Publishing a database entity ships your schema to every subscriber and makes the next migration their problem too.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Architecture Styles](../../themes/architecture-styles.md) — Decompose by capability, deploy independently {#fluency-architecture-styles}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [API Gateway](../distributed/routing/api-gateway.md) — Clients meet one front door, which checks external tokens and rate limits once. Each service still verifies its caller.
- [Container Orchestration](../distributed/coordination/container-orchestration.md) — Many small services need something to place, scale and restart them, or the operational cost swamps the benefit.
- [Saga](../distributed/coordination/saga.md) — Private data per service rules out a distributed transaction, so a business step spanning services needs compensations.
- [External Configuration Store](../distributed/coordination/external-configuration-store.md) — Configuration from outside the service is what lets one build run in every environment
- [Vertical Slice](./vertical-slice.md) — Slices at feature-area grain are the seam to cut along when a service is split out.
- [Strangler Fig](../distributed/coordination/strangler-fig.md) — Replacing a legacy system one capability at a time is how most services are first cut out.
- [Micro-Frontends](../frontend/micro-frontends.md) — A team that owns a service can own the matching UI slice, so the split runs the same way end to end.
- [Circuit Breaker](../distributed/resilience/circuit-breaker.md) — Timeouts and a breaker keep one failing service from taking its callers down.
- [Service Mesh](../distributed/routing/service-mesh.md) — The mesh moves retries, timeouts and mTLS out of service code.
- [Backend-for-Frontend](../distributed/routing/bff.md) — One façade per client type over many services.
- [Event-Carried State Transfer](../messaging/event-carried-state-transfer.md) — Events let each service keep a local copy of the fields it needs.
- [Conway's Law](../../principles/conways-law.md) — Conway's law predicts services follow the team structure
- [Design for Evolution](../../principles/design-for-evolution.md) — Only pays off when each service ships on its own
- [Functional Partitioning](../distributed/routing/functional-partitioning.md) — Each service owning its store is functional partitioning

**Alternative to**

- [Layered / N-Tier](./layered.md) — Both decompose one system; this cuts vertically by business capability, layered cuts horizontally by technical concern.
- [Web-Queue-Worker](./web-queue-worker.md) — The simpler answer when the domain is small: one front end, one worker, one queue, instead of many owners.

**Requires**

- [Bounded Context](../ddd/bounded-context.md) — A service that spans two contexts mixes domain models, which is the boundary error every other problem follows from.

**Exposed to**

- [Big Ball of Mud](../../hazards/big-ball-of-mud.md) — Can fall into big ball of mud when a tangled system split without untangling it becomes a distributed mess
- [Chatty I/O](../../hazards/chatty-io.md) — Can fall into chatty io when fine-grained services need many calls to render one screen
- [Distributed Monolith](../../hazards/distributed-monolith.md) — Can fall into distributed monolith when a split along technical layers with a shared schema keeps the coupling and adds the network
- [Golden Hammer](../../hazards/golden-hammer.md) — Can fall into golden hammer when the style gets applied to every system regardless of fit
- [Monolithic Persistence](../../hazards/monolithic-persistence.md) — Can fall into monolithic persistence when services that share one database keep unlike workloads on one engine
- [Shotgun Surgery](../../hazards/shotgun-surgery.md) — Can fall into shotgun surgery when a change cutting across service boundaries needs coordinated edits in many repos

<!-- relationships:end -->
