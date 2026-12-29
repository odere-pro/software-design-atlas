---
title: Distributed Monolith
description: Separate services that still have to be released together
area: hazards
owner: Oleksandr Derechei
tags: [modularity, boundaries, decoupling, maintainability]
status: stable
aliases: [distributed big ball of mud, microservices anti-pattern, lockstep releases, monolith in disguise, tightly coupled microservices]
solves: [releasing one service means releasing three others the same afternoon, we split the monolith and everything got slower, a schema change in my service breaks two other teams, one page load fans out into forty internal calls, every team has to be in the room before anything can ship]
asks: [How do I untangle microservices that share database tables so that each team can deploy alone?, What do you call a system that looks like microservices on the diagram but must always deploy all at once?, "We cut our big app into small ones, so why must we still update them all at the same time?", Our services share a schema and domain libraries and call each other synchronously; should we merge some or redraw boundaries?]
---

# Distributed Monolith

A system split into separate services that still have to be deployed together. It pays the costs of distribution without the independence that the split was meant to buy.

## What it is
<!--meta block=description-->

A distributed monolith is a system split into many services that still have to change and ship together. You recognize it by the release calendar, not the diagram: in most releases, shipping one service means shipping others. It is not a Big Ball of Mud, which has no structure. Here the diagram is tidy, but the services are still tied together, often by boundaries in the wrong place. The costs are network delays, partial failures and one pipeline per service.

## Explained
<!--meta block=explain-->

It grows when boundaries are drawn before the business is understood, or along technical layers. A shared database schema, business logic in shared libraries, breaking contract changes and chains of synchronous calls then tie the services together. Keep contracts backward compatible from the start. Then draw the boundaries from the business domain, and merge services that serve the same part of it. Next split the data, because services that share tables cannot rename or remove a column alone. Give each service a private store, with local copies where a slightly old value is acceptable. Then cut the chains: events where the caller needs no answer, and a [saga](../patterns/distributed/coordination/saga.md) of local steps with undo actions for multi-service work. Track one number per release: how many services had to ship with it.

- **Stale copies.** Local read copies can lag the owner, so design screens and rules to tolerate that.
- **Wrong boundaries are costly to move.** Moving a function between services changes a contract, the data and two teams' plans.

**Example.** An order request calls pricing, stock, billing and shipping in a chain on one shared schema, and all five services release together. Each is up 99.9%. If they fail independently, the chain is up about 99.5%, roughly 44 hours of failure a year. The team gives each service its own store. The order service publishes an event for billing, and shipping starts when billing reports the charge. Billing and shipping both ignore repeated events, and a declined charge cancels the order and releases the stock. The order request now needs only order, pricing and stock, about 99.7% or 26 hours a year. A billing change that keeps the event format ships alone.

## How it happens
<!--meta block=causes-->

```mermaid caption="How many services does one feature change ship? Cut by technical layer, three; cut by business domain, usually one."
flowchart LR
    subgraph L["Cut by technical layer"]
        F1["Feature change"] -->|"edits"| UI["UI service"]
        F1 -->|"edits"| LG["Logic service"]
        F1 -->|"edits"| DA["Data service"]
    end
    subgraph D["Cut by business domain"]
        F2["Feature change"] -->|"edits only"| O["Order service<br/>with its own store"]
        O -.->|"publishes an event"| B["Billing service<br/>with its own store"]
    end
```

Few teams build a distributed monolith on purpose. It often starts when the boundaries are drawn before anyone knows where they belong. Once the split is made, they become costly to move. Inside one process, moving a boundary means changing some code. Across a network, it means changing a contract, a client library and two teams' schedules.

It survives review because each decision looks reasonable alone. Sharing a schema avoids a migration. Extracting a common library removes duplication. Calling another service gives a fresher value than a local copy does. Each of these choices also ties the services closer together.

- **Boundaries along technical layers.** A "data access service", a "validation service" and a "messaging service" can rarely change alone, because most features cross all three.
- **A shared database schema.** Two services that read and write the same tables are coupled through the data. Renaming or removing a column needs both to change. Sharing a database server does not force a joint release, although both services fail when it fails. Sharing a schema does, for each change that breaks the other service.
- **Boundaries drawn before the domain is understood.** The split follows a guess, or an org chart that does not match the business domain. Responsibilities then keep moving between services, and each move costs a coordinated release. [Conway's law](../principles/conways-law.md) (Conway, 1968) explains the org chart case: services copy the team structure, so teams split by layer build services split by layer.
- **Shared libraries carrying domain logic.** When a rule in the library changes, every service that uses it must upgrade and release. Until the last one does, two services apply different rules.
- **Chatty synchronous calls.** If two services call each other on most requests, they possibly belong together. Find the pairs in traces or call counts: one request that triggers many calls between the same two services.
- **Distributed transactions treated as ordinary calls.** An all-or-nothing outcome across services needs every participant to be up. Each one holds its locks inside the request until all of them have finished.
- **Refusing to duplicate any data.** With no local read copies, each read of another service's data is a call to its owner. The request then fails when the owner is down.
- **Contracts changed in place.** With no versioning and no contract check, a producer's breaking change stops its consumers at once. They must then deploy together with it.

## What it costs
<!--meta block=cost-->

- **Every release is a scheduling problem.** Teams must agree on one date and one deploy order, which the split was supposed to make unnecessary. More services mean more steps that can fail.
- **Latency adds up per hop.** Each call costs network time and serialization, and a chain pays all of it on every request. A page load that fans out to many calls can be slower than the in-process call it replaced, and the slowest dependency sets the tail.
- **Availability multiplies downward.** A synchronous chain is up only while every service in it is up. If they fail independently, twenty services at 99.9% each give about 98.0%. That is roughly 174 hours of failure a year, against 9 for one service.
- **Debugging lost its call stack.** A failure now crosses processes and machines, so you buy and operate [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) to recover what a single-process stack trace showed for free.
- **You run N of everything.** N services need N pipelines, N runtimes, N dashboards and N on-call rotations, for one unit that ships together.
- **Possible couplings grow faster than the service count.** N services hold N(N-1)/2 pairs that can force a joint release: 10 pairs at 5 services, 190 at 20.

The cost that grows with time is organizational. Teams learn that they cannot release alone, so they stop trying. They batch work into large coordinated releases, because a small one needs as much coordination. A larger batch makes each release riskier, and that risk justifies more coordination. When somebody proposes to redraw the boundaries, that work competes with the roadmap for the same engineers.

## Getting out
<!--meta block=mitigation-->

Measure first. For each release, count the services that had to ship with it: the same change set, the same release ticket or a required deploy order. Keep that count per release as your baseline, and read it alongside how often each service ships. Note which services ship together most often. Then work in this order: protect the contracts, redraw the boundaries, split the data, cut the synchronous chains.

Protect the contracts first, so that API and event changes stop forcing joint releases while the boundaries are still wrong. Add only optional fields to an API or an event, and do not rename or remove any. Consumers must ignore fields that they do not know. When a change must break consumers, use [API Versioning](../patterns/distributed/routing/api-versioning.md) to run the old and new versions side by side until the last consumer has moved. [Contract Testing](../patterns/testing/contract-testing.md) shows before a release whether a known consumer breaks. Neither helps where the tie is a shared schema or a shared library. Move business rules out of shared libraries into the service that owns them, and keep only technical code, such as logging, in the library. The other services then use the result of the rule: from a local copy, or with a call only where they need the current value.

Draw boundaries from the domain, not from the deployment. A service wraps a [Bounded Context](../patterns/ddd/bounded-context.md), a piece of the business with its own model and vocabulary. It owns whole [Aggregates](../patterns/ddd/aggregate.md), so its consistency rules live inside it. Give each context one owning team, so that the org chart matches the boundaries. Where two contexts model the same idea differently, put an [Anti-Corruption Layer](../patterns/ddd/acl.md) between them. Test a candidate with one question: can this service ship while nothing else does? If the answer is no, find what forces the second release before you cut.

Merge two services when they serve the same part of the business, most changes need both, and one team can own both. The rule that they share then lives in one place, and no event or data copy is needed between them. When they serve different parts of the business, split their data or publish events instead. When you are not sure about a new boundary, keep one larger service and split it later.

Give each service a private store, a [Functional Partitioning](../patterns/distributed/routing/functional-partitioning.md) of the data that no other service reads or writes directly. Where a service needs data from another one and can accept a value that is a little old, keep a local copy, a [Materialized View](../patterns/distributed/coordination/materialized-view.md). Where it needs the current value, call the owner.

Then cut the synchronous chains. Where the caller needs no answer, publish an event, so a downstream outage delays the work instead of failing the request. Record the event in the same transaction as the state change with an [Outbox](../patterns/distributed/coordination/outbox.md). It can deliver an event twice, so consumers must ignore repeats. Where a step spans services, run it as a [Saga](../patterns/distributed/coordination/saga.md) with compensating actions, not a distributed transaction. Other requests can see the half-finished state while it runs.

Protect the contracts in every service, but do not redraw the whole system at once. Take one slice through the other three steps, then the next. Among the services that ship together most often, take the one with the fewest dependencies. Put a facade in front that routes each request to the old or the new code, until the slice has moved. This is [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md), applied to a system that is already distributed. Count again after each slice. If the count has not fallen, something still ties the services: a shared table, library or contract, or a wrong boundary. Find it before you move the next slice.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Give each service a private store** — Order and billing are separate business areas but share one schema. Renaming a column in one step ships both services. Give each its own store and a local read copy of the data it reads. A billing change that keeps its events compatible now ships alone.
- **Publish an event where the caller needs no answer** — An order request calls pricing, stock, billing and shipping in a chain. Let order publish an event through an Outbox for billing, and let shipping start when billing reports the charge. The request now needs three services instead of five, and a billing outage delays the charge instead of failing the order. Billing and shipping both ignore a repeated event. A declined charge cancels the order and releases the stock.
- **Run a multi-service step as a saga** — Checkout must reserve stock and charge billing. Run it as local steps, each with an undo action, instead of one all-or-nothing transaction across both. Each service commits on its own, so neither waits for the other to commit. A failed charge triggers the undo that releases the stock. Keep the step messages backward compatible, so that each side can still deploy alone.
- **Count the services each release had to ship with** — You keep this count for each release as your baseline. The count stays at three. You look for the tie and find a boundary cut by layer. You redraw it from the business domain before you add another service.

### Bad
<!--meta polarity=bad-->

- **Split the app by technical layer** — A team cuts one app into a UI service, a logic service and a data service. Most features touch all three, so all three ship the same afternoon. You now pay for network delays, partial failures and three pipelines, without the independence that the split was meant to buy.
- **Give each service a pipeline but keep one schema** — Each service has its own build and deploy. All of them write the same tables. Renaming a column still needs every one of them to change. The separate pipelines add cost, and the services still cannot release such a change alone.
- **Put business rules in a shared library** — A pricing rule lives in a library that every service imports. When the rule changes, each of them must upgrade and release, and until the last one does, two services show different prices. Keep the rule inside the service that owns it, and let the others use the prices that it publishes.
- **Draw boundaries before you understand the business** — A team splits a new product into many services in its first month. The boundaries land in the wrong place, and services start changing in pairs. Start with fewer services and split once the domain is clear.

## Use cases
<!--meta block=usecases-->

- **Every release ships several services together** — Shipping one service means shipping others the same afternoon. Read the release calendar, not the diagram, then look for the cause. It is usually a boundary cut by layer, a shared schema, business logic in a shared library, or a contract changed in place.
- **A monolith migration is about to cut its first service** — Draw the first boundary from the business domain, not from a technical layer. A slice cut by layer brings its neighbours into most releases. Keep the services large until the domain is clear.
- **A service joins the request chain and availability drops** — Each service that a request must wait for lowers its availability. Replace the calls whose caller needs no answer with events, so that fewer services sit on the request path. The calls whose answer the request needs stay.
- **Two services read and write the same tables** — Until the data is split, release both together only when a schema change breaks the other. If they serve different parts of the business, give each a private store and a local read copy. If they serve the same part, most changes need both and one team can own both, merge them.
- **The diagram looks tidy but deploys stay in lockstep** — The structure exists, unlike in a Big Ball of Mud. Something still ties the services together. First look for a shared table, library or contract. If there is none, redraw the boundaries from the business domain.

## In production
<!--meta block=wild-->

- **[Sam Newman, Monolith to Microservices](https://samnewman.io/books/monolith-to-microservices/)** — 2019, O'Reilly; chapter 1 describes the distributed monolith: services that must be deployed together {#wild-newman-2019}
- **[Segment, Goodbye Microservices](https://www.twilio.com/en-us/blog/developers/best-practices/goodbye-microservices/)** — 2018; a shared-library change meant testing and deploying dozens of services; over 140 were merged into one {#wild-segment-2018}
- **[Martin Fowler, MonolithFirst](https://martinfowler.com/bliki/MonolithFirst.html)** — 2015; systems built as microservices from scratch often ended in serious trouble; boundaries between services are hard to move {#wild-fowler-monolith-first-2015}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Big Ball of Mud](./big-ball-of-mud.md) — Mud has no structure; this has a tidy structure, but its services are still tied together and must ship together

**Mitigated by**

- [Bounded Context](../patterns/ddd/bounded-context.md) — Boundaries taken from the domain, not from technical layers, keep most changes inside one service
- [Anti-Corruption Layer](../patterns/ddd/acl.md) — A translation layer at the seam keeps one team's model change from propagating into everyone else's release.
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — A local read copy replaces a synchronous read, so the caller still answers when the owner is down
- [Saga](../patterns/distributed/coordination/saga.md) — Compensating steps replace the distributed transaction whose all-or-nothing semantics coupled the services.
- [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md) — Extracting at the edges first, behind a routing seam, avoids the first slice dragging half the system with it.
- [Contract Testing](../patterns/testing/contract-testing.md) — A contract check shows before a release whether a change breaks a known consumer, so a safe change ships alone
- [API Versioning](../patterns/distributed/routing/api-versioning.md) — Old and new contract versions run side by side, so a breaking change does not force a joint release
- [Conway's Law](../principles/conways-law.md) — One team per business area keeps the org chart from producing services split by layer
- [Outbox](../patterns/distributed/coordination/outbox.md) — Records the event in the same transaction as the state change, so a call that needs no answer can become an event
- [High Cohesion, Low Coupling](../principles/high-cohesion-low-coupling.md) — Services cut by reason to change can release alone, so they are not tied together.
- [Aggregate](../patterns/ddd/aggregate.md) — Services that own whole aggregates keep consistency rules inside one boundary.
- [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) — Shows which services one request calls, so you find the chains to cut; it removes no coupling itself
- [Functional Partitioning](../patterns/distributed/routing/functional-partitioning.md) — A private store per business area replaces the shared schema.
- [Service Boundaries](../themes/service-boundaries.md) — Redraw service boundaries on context lines so each service can release alone
- [Design for Evolution](../principles/design-for-evolution.md) — Boundaries placed around likely changes let one service change and release without the others

**Threatens**

- [Microservices](../patterns/architecture/microservices.md) — A split along technical layers with a shared schema keeps the coupling and adds the network
- [Micro-Frontends](../patterns/frontend/micro-frontends.md) — When one host build bundles every slice of the UI, the slices still release together

<!-- relationships:end -->
