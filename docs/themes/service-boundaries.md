---
title: Service Boundaries
description: "Deciding where one service ends and the next begins, and recognising the day you got it wrong"
area: themes-shaping
owner: Oleksandr Derechei
tags: [domain-modeling, boundaries, decoupling]
status: stable
aliases: [service decomposition, microservice boundaries, how to split a monolith, service granularity, where to cut a service, domain-driven decomposition]
asks: [How do I work out which business functions belong together in the same service before we break things up?, Which method uses bounded contexts and aggregates to find the right seams for dividing a system?, How do I know if I cut my system into pieces that are too small or too big?, "Orders and billing ship together in nine of ten releases and chat constantly, so should we merge them?"]
---

# Service Boundaries

A service should do one thing, and no mechanical process turns that sentence into a line on a diagram.

## The question
<!--meta block=description-->

A service should do one thing, but no procedure is sure to find the right boundary. Wrong lines show up later as hidden dependencies, interfaces shaped like database tables, and services that ship together or not at all. This theme gives four steps from domain to services, and treats each boundary as a hypothesis to test again as the system changes.

## Explained
<!--meta block=explain-->

A service boundary is the line that says which work belongs in one service. Draw it from the business domain, then test it against symptoms. Work through four steps. First, describe the business functions and how they depend on each other. Second, define the [bounded contexts](../patterns/ddd/bounded-context.md) (areas where each word has one meaning), usually one per subdomain (a part of the business). Third, find the [entities](../patterns/ddd/entity.md) and [aggregates](../patterns/ddd/aggregate.md) (clusters of objects that change together) inside each. Fourth, adjust for team size, scale and security. Cut too fine and services chatter, latency adds up, and two services often ship together. Cut too coarse and one service holds two meanings of the same word and one team blocks another. When unsure, cut coarser: splitting off a job that owns its data is cheaper than merging. To move off a wrong cut, migrate one capability at a time with a [strangler fig](../patterns/distributed/coordination/strangler-fig.md) (a facade that reroutes traffic piece by piece).

- **Boundaries expire.** A cut that fits four capabilities can fail at forty. Review it each planning cycle, or when a symptom appears.
- **Redrawing is expensive.** Moving a line costs real development work.
- **Org chart drift.** Systems drift toward team structure. Align teams to contexts on purpose.

**Example.** A delivery firm splits orders from billing. The order service calls billing 6 times per order, one call after another, at 20 ms each. That adds 120 ms. Of the last 10 releases, 9 shipped both, because most features changed both. The two services share one model of the order, so the firm merges them. Another service holds a vehicle model with mileage and service history for maintenance, and only free-or-busy and arrival time for scheduling. Two vocabularies live in one model, so the firm splits it along the context line. Each team now changes its own model without asking the other.

## The trade-space
<!--meta block=tradespace-->

Cut too finely and the services spend their time talking to each other. Chatty APIs between two services are a strong sign that the cut split something that belongs together. Latency adds up with each call, and a caller can fail when the other service is down. If most features change both services, they also ship together. At that point you pay the operating cost of many services and get the independence of none.

A joint release can have another cause, such as a shared library or a contract changed in place. Segment ran one service for each destination it sent data to. A change to a shared library meant testing and deploying dozens of them, and the operating work grew with each new one. Its 2018 article tells how it merged over 140 into one. If the shared library is the only cause, fix the library and keep the cut.

Cut too coarsely and you keep the monolith's problems with a network in the middle. In a service that holds two domain models, one word means two things. One team's release blocks another's, and a small team cannot own it all. Prefer the coarse mistake. Splitting a service that grew a second responsibility is a familiar refactor when that responsibility already owns separable data. If both share tables, the split carries its own data migration. Pulling one capability back out of four services that each hold a piece of it is a migration with a data merge in the middle.

Consistency pulls toward coarser boundaries, and it does not always win. Grouping related functionality into one service avoids a class of integrity problems. Strong consistency is not required everywhere, though. A split is often worth its cost when readers can accept briefly stale data and a compensating step can undo a half-finished change. Decide it per invariant rather than per system. Price it as the work to repair two services that disagree, plus how long a reader sees stale data.

Team structure also shapes the boundaries, even if you do not plan it. Systems tend to mirror the communication structures of the organizations that build them ([Conway's Law](../principles/conways-law.md)). Boundaries drawn without reference to team ownership therefore drift toward the org chart. Define the contexts from the domain first, then align ownership to them. If one team owns several unrelated contexts, or one context needs coordination across many teams, revisit the boundaries or the team structure. Scale and security can also move the line. A different load profile or compliance boundary can justify a cut that the domain alone does not, at the chatty-call cost above.

Two contexts can hold the same real-world thing and disagree about what it is, and that is by design. One shared model serving both is larger than either needs and cannot change without both teams agreeing; see [Bounded Context](../patterns/ddd/bounded-context.md). Build the vocabulary inside each boundary with the people who do that work. A whiteboard and the right people are enough while one group holds the domain knowledge. When several groups disagree, run a structured session such as [event storming](./event-storming.md).

```mermaid caption="How do you get from a business domain to services that hold up?"
flowchart TD
    D["Business functions and their dependencies"] -->|"usually one per subdomain"| BC["Bounded contexts"]
    BC -->|"find entities inside each"| AG["Aggregates, never cut through"]
    AG -->|"group within one context"| C["Candidate services"]
    C -->|"adjust for team size, scale, security"| S{"Check the symptoms"}
    S -->|"chatty calls, most features change both"| F["Too fine: merge if one context, or move the function"]
    S -->|"two models, one team blocks another"| K["Too coarse: split by context, then by aggregate"]
    S -->|"shared tables, or a rule that must hold at once across both"| DA["Give one service the data"]
    S -->|"none of these"| OK["Keep the cut until a symptom appears"]
```

## The patterns that draw the line
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Bounded Context](../patterns/ddd/bounded-context.md) {#tour-bounded-context}

Aim for a service that spans no more than one bounded context. A candidate that mixes two domain models shows that the analysis is unfinished, so go back to the domain before you write code. If you cannot finish it yet, accept the coarse cut and split later. Record how contexts meet. An upstream context can supply a downstream one under a negotiated contract, or publish an application programming interface (API) in a shared format for several. A downstream context can translate the upstream model, or two contexts can have no integration at all.

**Runs as:** Context Mapper, Spring Modulith, SoundCloud.

### [Context Map](../patterns/ddd/context-map.md) {#tour-context-map}

Once the contexts exist, a map names the relationship on each border: who is upstream, who translates, and which model is shared. A moved boundary makes the map wrong, so name an owner who updates it, or do not draw it.

**Runs as:** Context Mapper, Lakeside Mutual, Domain-Driven Design (DDD) Crew Context Mapping.

### [Entity](../patterns/ddd/entity.md) {#tour-entity}

Inside a context, first ask whether each concept has an identity that outlives its data. A customer whose name, address and status all change is still that customer, and the rest of the system refers to it by its id. Entities hold the lifecycle, so the aggregate step below groups objects around them.

**Runs as:** Jakarta Persistence (JPA), Entity Framework Core, SQLAlchemy.

### [Value Object](../patterns/ddd/value-object.md) {#tour-value-object}

The complement is a concept with no identity, equal to another whenever its attributes are equal. Examples are a money amount, a date range or, in shipping, a delivery address. With no identity to track, it crosses a service boundary as a copy, not a reference. Shipping then knows where to deliver without owning the customer record. The copy can go stale, so decide who refreshes it.

**Runs as:** java.time, Java records, C# records, Python frozen dataclasses, Moneta.

### [Aggregate](../patterns/ddd/aggregate.md) {#tour-aggregate}

An aggregate groups entities and value objects behind one root that owns a rule spanning them. Never cut a service boundary through one. Do not make each aggregate a service by default either: that can give the chatty cut described above. Start with the aggregates of one context together, and split them when load, security or team size gives a reason. A good aggregate comes from business requirements, has one clear purpose, is stored as one unit and is loosely coupled to other aggregates. A good service needs the same, except that it owns its data and can hold several units.

**Runs as:** Axon Framework, Spring Data, Marten.

### [Domain Service](../patterns/ddd/domain-service.md) {#tour-domain-service}

A rule that spans aggregates and belongs to none of them goes in a domain service. This is a stateless object in the domain model, not a deployed service. If a boundary later separates those aggregates, the rule becomes a workflow across services.

**Runs as:** ABP Framework, jMolecules, DDDSample (Citerus and Domain Language).

### [Anti-Corruption Layer](../patterns/ddd/acl.md) {#tour-acl}

The context across the boundary can be a legacy system or a vendor. Direct integration can then let its schema and vocabulary in one call at a time, until your model copies theirs. A translation layer on your side lets your domain code see only its own types. When you need something that another context owns, you can call it directly. You can also build a mediating service inside your boundary, with a shape that suits you. Weigh the network cost of the direct call, how well their schema fits yours, and how costly it is to coordinate with their team. You pay in translation code, and in one more hop if the layer is its own service.

**Runs as:** Azure API Management and Functions, AWS anti-corruption layer sample, Apache Camel.

### [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md) {#tour-strangler-fig}

Boundaries are usually drawn against a system that already exists. If it is too large or critical to rewrite at once, route traffic through a facade. Move one capability behind it into its own service, and repeat. You can then correct a wrong boundary while the system keeps serving. The hard part is usually the data that old and new code share, so decide which side owns each piece before you move it.

**Runs as:** Microsoft YARP (Yet Another Reverse Proxy), Amazon API Gateway, Envoy, Azure API Management, Shopify storefront renderer.

<!-- tour:end -->

## Validating a candidate design
<!--meta block=decide-->

Count calls per request in a trace, the share of releases that ship together, and whether one team can own and run the service.

| The symptom | What it says about the boundary | What to do |
| --- | --- | --- |
| Two services have to be released together | Something ties them, and the system drifts toward a [distributed monolith](../hazards/distributed-monolith.md) | Find the tie first. If both serve one context and most features change both, merge them or move the shared decision into one. Otherwise, keep the cut and fix the tie, such as a shared library or a contract changed in place |
| Their APIs are chatty and constantly exchanging information | The cut probably went through something cohesive | If one larger call cannot replace the many, move the function to the side that calls it most, or merge them if both serve one context |
| One service contains two domain models | It spans more than one [bounded context](../patterns/ddd/bounded-context.md) | Split on the [bounded context](../patterns/ddd/bounded-context.md) line, one context per service |
| Only a large team could build and run it | The service is too big to be owned independently | Split by context first. If it holds only one, split between the [aggregates](../patterns/ddd/aggregate.md) inside it |
| A change to one service's shape forces a matching change next door | They are coupled through a shared model | Merge them if the first row says so. Otherwise publish a versioned contract or put an [anti-corruption layer](../patterns/ddd/acl.md) between them. Record the choice in a [context map](../patterns/ddd/context-map.md) |
| An invariant spans two services | The boundary crosses a consistency requirement | Put the rule and its data in one service, unless eventual consistency is acceptable here at the price described above |
| One team owns three unrelated contexts | Ownership does not match the domain | Revisit the boundaries, or revisit the team structure |
| Nobody can agree where the line goes | The analysis is not finished | Run a session such as [event storming](./event-storming.md). If the line is still unclear, draw it coarser, but keep each part's data separate. Splitting later is cheaper than merging |
| Two services read or write the same tables | The boundary leaks through storage | Give one service ownership of the data and expose it through a contract, or merge them if both serve one context |
| Two contexts need the same concept | Each context keeps its own model of it | Copy it as a [value object](../patterns/ddd/value-object.md) if only its values matter. If it must be tracked, pass the id of the [entity](../patterns/ddd/entity.md) |
| A rule spans several aggregates in one service | No single aggregate owns it | Put it in a [domain service](../patterns/ddd/domain-service.md) |
| The wrong cut runs in production | It must move while the system serves | Move one capability at a time behind a [strangler fig](../patterns/distributed/coordination/strangler-fig.md) |

## Related areas
<!--meta block=siblings-->

- [Microservices Design](./microservices-design.md) — What you design once the boundaries are settled: communication, the client edge, and data.
- [Architecture Styles](./architecture-styles.md) — Whether to decompose vertically at all, and what the alternatives cost.
- [API Design](./api-design.md) — The contracts that let other teams build against a boundary.
- [Event Storming](./event-storming.md) — One way for a group to find the boundaries before you test them: events on a wall, and a new context where a word changes meaning.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Conway's Law](../principles/conways-law.md) — Conway's law says team structure shapes the boundaries you draw

**Requires**

- [Event Storming](./event-storming.md) — Event storming is one way to find where the boundaries run

**Prevents**

- [Distributed Monolith](../hazards/distributed-monolith.md) — A cut that keeps strongly dependent functions in one service lets services release separately

<!-- relationships:end -->
