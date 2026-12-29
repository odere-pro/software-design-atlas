---
title: Bounded Context
description: A model's boundary of validity and meaning
area: ddd
owner: Oleksandr Derechei
tags: [domain-modeling, boundaries, decoupling]
status: stable
aliases: [BC, context boundary, domain boundary, DDD boundary]
solves: [everyone says customer but each team clearly means something different, our shared User class has thirty nullable fields because every team bolted theirs on, I cannot change one field without breaking four other teams services, every release needs sign-off from three teams because we all share one model, the same word means different things in different parts of my code and bugs follow]
asks: [How do I decide where one team's version of Order ends and another team's version begins?, What is the domain-driven design term for the area inside which each business word has exactly one definition?, "Should sales and shipping use the same order class, or should each have its own?", "When should we split a shared domain model along the ubiquitous language, and where do we need an anti-corruption layer?"]
---

# Bounded Context

Marks the boundary inside which a domain model's terms, rules and invariants have one meaning; outside it, the same word can mean something else.

## What it is
<!--meta block=description-->

No single model serves every subdomain: one shared Order class forced to fit sales, shipping and support fills with flags and empty fields. A bounded context is a boundary, such as a service or module. Inside it a term like Order has one meaning, one set of rules and one implementation. Eric Evans named it in Domain-Driven Design (2003). Each seam to another context becomes a decision you make on purpose, write down and keep paying for.

## Explained
<!--meta block=explain-->

A bounded context is a line around one part of your system. Inside the line each word has one meaning, so a term like Order is modelled once per context instead of once for everybody. Prefer a few wide contexts early, and split one only when the same word starts to mean two things. Pay for each seam, the point where two contexts meet, on purpose. Use an [anti-corruption layer](acl.md), a translator at the seam, only where the two languages really differ. Where they do not, adopt the other side's model as it is.

- **Wrong line** A wrong boundary must be undone at every integration point at once, so split only when one word has two meanings.
- **Seam code** A seam where the two languages differ needs translation code, which you write and maintain.
- **Duplicated data** Each context keeps its own copy of published facts, updated from events; it reads no other context's tables, only its published interface.
- **Unenforced line** A line held only in a document erodes; enforce it with a separate deploy and a schema that other contexts cannot access.

**Example.** Sales needs an order with line items and a discount: 9 fields. Shipping needs the same order as parcels, weights and a destination: 8 fields. They share 4: the order id, sku, quantity and address. One shared Order would carry 13 fields, and each team would ignore 4 or 5 of them. With two contexts, Sales publishes OrderConfirmed with the 4 shared fields. Shipping stores its own copy through a translator of about 12 lines that looks up weights in Shipping's own catalog. The cost is delay and duplication. When Sales corrects an address, it publishes AddressCorrected, and Shipping learns of it seconds later. A parcel already packed keeps the old address and needs a recall step.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does an order get translated? At the Sales-Shipping seam, where Order means something else; Support shares the Sales language and conforms."
flowchart LR
    subgraph SalesCtx[Sales context]
        SM["Order: lines, prices, discount"]
        SDB[(Sales store)]
    end
    subgraph ShipCtx[Shipping context]
        TR["Translator, an anti-corruption layer"]
        CAT[("Shipping catalog: weights")]
        PDB[("Shipping store: parcels")]
    end
    subgraph SupCtx[Support context]
        SUP["Reads the Sales Order as it is"]
    end
    SM -->|1 save| SDB
    SM -->|2 OrderConfirmed| TR
    TR -->|3 look up weights| CAT
    TR -->|4 store own Order| PDB
    SM -.->|same language, no translator| SUP
```

## Variations
<!--meta block=variations-->

- **Shared Kernel** — Two teams deliberately share a small, jointly-owned subset of the model — changes to it require both teams' consent.
- **Partnership** — Two teams succeed or fail together, so they plan releases jointly and neither changes the interface alone.
- **Customer-Supplier** — An upstream context's team commits to meeting a downstream team's needs, with a formal process for negotiating changes.
- **Conformist** — The downstream context simply adopts the upstream model as-is, with no translation — cheap, but you inherit upstream's quirks.
- **[Anti-Corruption Layer](./acl.md)** — The downstream context keeps its own model and translates the upstream one at the boundary, refusing to let foreign concepts leak in.
- **Open Host Service / Published Language** — A context exposes one stable, well-documented protocol for many consumers, instead of a separate integration per client.
- **Separate Ways** — Two contexts have no integration at all — duplicating a little logic is cheaper than coupling two models that barely overlap.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Keeps each team's model coherent** — no cross-team compromise language creeping in.
- **Each model evolves on its own** — a context changes its model without the others. With its own deployable and schema, it also releases on its own.
- **The ubiquitous language stays precise**: a term means exactly one thing inside a boundary.
- **Lines up naturally with team and service boundaries**, so ownership stays unambiguous.

### Cons
<!--meta polarity=con-->

- **Drawing the wrong boundary** is expensive to fix later — it touches every integration point.
- **A seam where the two languages differ needs translation**, which is real code to maintain.
- **Some duplication of data and logic** across contexts is deliberate, but it is not free.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The domain is large enough** that one model cannot stay consistent across all of it.
- **Different teams already use the same word** to mean genuinely different things.
- **You need a separately owned boundary** — a service, module, or team can own and evolve it independently.

### Avoid when
<!--meta polarity=avoid-->

- **The domain is small enough** that one shared model serves everyone without strain.
- **You are not yet sure where the real seams** are — a premature boundary hardens into a wrong one.
- **Splitting now would fragment a team** that still needs to reason about the whole model together.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Shipping keeps its own order shape** — Sales publishes OrderConfirmed with sku, quantity and address. Shipping translates it at the seam into parcels, with weights from its own catalog, and stores that copy. A pricing change in Sales stays out of Shipping's code, so long as OrderConfirmed keeps the fields the translator reads. You pay in delay: a corrected address reaches Shipping seconds later, in an AddressCorrected event. A parcel already packed needs a recall step.

  ```typescript
  // Shipping's translator at the seam
  function toShipment(e: OrderConfirmed, catalog: ShippingCatalog): Shipment {
    const parcels = e.lines.map((l) => ({
      sku: l.sku,
      qty: l.qty,
      weightGrams: catalog.weightOf(l.sku), // per unit, as in the sketch
    }));
    return { orderId: e.orderId, destination: e.address, parcels };
  }
  ```

- **Conform where the languages match** — Support reads orders exactly as Sales defines them, and no term means something else. You adopt the Sales model as it is and write no translation layer, so Support carries no seam code. The cost: every change to the Sales model lands in Support's code, with no seam to absorb it. Once a term forks, put an anti-corruption layer at that seam.

- **One schema and one deploy per context** — Each context gets its own database schema, its own database user and its own deploy. A query from Shipping into the Sales tables fails, because Shipping's user has no rights on the Sales schema. Shipping still needs some Sales facts, so it keeps its own copy, updated from events.

- **Start wide and split on a forked word** — You begin with one wide context for sales and shipping. You split it when the shared Order fills with flags and empty fields that only some callers understand. That is the sign that the two teams mean different things by Order. The new line follows that difference in meaning.

### Bad
<!--meta polarity=bad-->

- **Two contexts on one shared database** — Sales and Shipping run as separate services but read and write the same order tables. Any column Sales adds or renames breaks Shipping's queries. The boundary lives in the service names only, and it erodes until it means nothing. Give each context its own store and pass facts between them as events.
- **Lines drawn before the seams are known** — You split a new domain into several contexts on day one. Nobody knows yet where one word has two meanings. Some lines turn out wrong. Moving a line touches every integration point at once, so the team keeps the wrong lines and maintains translation code that guards nothing. Start with fewer, wider contexts instead.
- **A translation layer at every seam** — You put an anti-corruption layer between every pair of contexts. Some pairs use the same words with the same meaning. Each layer is code to write, test and change in step with both sides. It buys nothing where the languages match. Adopt the other side's model there, and keep translation for seams where meaning differs.
- **Splitting by layer, not by language** — You cut the system into a UI service, a logic service and a data service. A feature change usually crosses all three, so they deploy together. You pay for a network between the parts and keep none of the independence. Cut along the lines where the vocabulary changes instead.

## Use cases
<!--meta block=usecases-->

- **Two teams use one word two ways** — Sales and Shipping both say Order but need different fields and rules. Give each team its own context, so each meaning holds inside its own line and the seam carries the translation.
- **Carving services out of a monolith** — You plan to split a monolith into services and must decide where each one ends. Draw each service line from a context, so no service spans two languages and each can deploy on its own.
- **Consuming a model you do not control** — An upstream team's model carries concepts that do not fit yours. Keep your own model and translate theirs at the boundary, so their changes stop at the seam instead of spreading through your code.
- **Many consumers need the same data** — Several downstream contexts all read from yours. Publish one stable, documented protocol for all of them, so you stop building and maintaining a separate integration per client.
- **Two parts of the domain barely overlap** — Two contexts share almost no concepts. Leave them unintegrated and duplicate the little logic they share, because coupling two unrelated models costs more than the copy.
- **Nobody knows who owns the rules** — No team can say who owns the order rules. Match each context to one team, so one owner evolves and releases each model.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — two contexts, two \"Order\" models"
// Sales context: its own Order shape and language
namespace Sales {
  export interface Order {
    id: string;
    lineItems: { sku: string; qty: number; unitPriceCents: number }[];
    discountCents: number;
    address: { line1: string; postcode: string };
  }
}

// Shipping context: a different "Order", same real-world thing
namespace Shipping {
  export interface Order {
    id: string;
    parcels: { sku: string; qty: number; weightGrams: number }[];
    destination: { line1: string; postcode: string };
  }
}
```

```typescript summary="TypeScript — what Sales publishes at the seam"
// The published interface: Shipping reads this type, not Sales.Order
type OrderConfirmed = {
  orderId: string;
  lines: { sku: string; qty: number }[];
  address: { line1: string; postcode: string };
};

// Runs inside Sales, so prices and discounts never reach Shipping
function toOrderConfirmed(order: Sales.Order): OrderConfirmed {
  return {
    orderId: order.id,
    lines: order.lineItems.map((li) => ({ sku: li.sku, qty: li.qty })),
    address: order.address,
  };
}
```

```typescript summary="TypeScript — the seam as an anti-corruption layer"
// Shipping's own catalog holds the weights; an unknown SKU is an error, not 0 grams
function onOrderConfirmed(e: OrderConfirmed, catalog: Map<string, number>): Shipping.Order {
  return {
    id: e.orderId,
    parcels: e.lines.map((l) => {
      const weightGrams = catalog.get(l.sku);
      if (weightGrams === undefined) throw new Error("unknown SKU " + l.sku);
      return { sku: l.sku, qty: l.qty, weightGrams };
    }),
    destination: e.address,
  };
}
```

## In the wild
<!--meta block=wild-->

- **Context Mapper** — open-source domain-specific language; its files declare bounded contexts and the relationships between them as a context map. {#wild-context-mapper}
- **Spring Modulith** — generally available since 2023; \`ApplicationModules.verify()\` fails a test when one module reaches into another module's internal packages. {#wild-spring-modulith}
- **SoundCloud** — described in 2014: new features were built as microservices outside the monolith, and bounded contexts decided which service came out next. {#wild-soundcloud}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Where the boundary falls** — Drawn where a term changes meaning, where a team owns the language, or where data has one owner. A boundary cut along technical layers fails all three tests.
- **Relationship between two contexts** — Partnership, shared kernel, customer-supplier, conformist, anti-corruption layer, published language or separate ways. Each one sets which team must adapt when the other team changes its model.
- **Deployment and data separation** — Whether a context has its own deployable and its own schema. Separate schemas with no access rights across contexts make the boundary real; one shared schema makes it a convention.

### Signals to watch
<!--meta polarity=signal-->

- **Cross-context imports and joins** — Direct imports or queries from one context into another's internals. Each one is a boundary breach to review. Fail CI on imports that cross a context directory except through its published interface, and search SQL for another context's tables.
- **Pull requests touching two contexts** — A high share means a wrong boundary, or contexts coupled through a shared model. Count the pull requests per month whose changed paths span two context directories. Compare the monthly share with the share when you drew the lines, because a rise matters more than a fixed figure.
- **Contract-test failures at the boundary** — Breaks in the published interface between contexts, caught before release.

### Failure modes under load
<!--meta polarity=failure-->

- **Integration through the database** — Two contexts read each other's tables. A column rename in one breaks the other with no interface to warn you.
- **Shared model creep** — A common library of domain types grows until every context depends on it. One change then forces all of them to deploy.
- **One word, two meanings, one class** — A single `Customer` type serves billing and support. Every new field serves one side and confuses the other.
- **Stale context map** — The map no longer matches the code, so teams plan against relationships that no longer exist.

### Readiness checklist
<!--meta polarity=check-->

- Each context has a named owning team and a glossary of its terms
- No context reads another's tables or private types
- The context map names the relationship type on every edge and is reviewed when integrations change
- Cross-boundary calls go through a published interface, translated at the edge where the languages differ

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Service Boundaries](../../themes/service-boundaries.md) — The first cut — a service never spans two of these {#fluency-service-boundaries}
- [Event Storming](../../themes/event-storming.md) — Where the language changes along the timeline {#fluency-event-storming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Anti-Corruption Layer](./acl.md) — An anticorruption layer (ACL) guards a context's boundary
- [Domain Event](./domain-event.md) — Contexts talk by publishing facts, not by sharing a model
- [Partition Around Limits](../../principles/partition-around-limits.md) — A context boundary is a natural place to partition, because the domain already divides there
- [Design for Evolution](../../principles/design-for-evolution.md) — The context is the boundary that keeps a change local
- [Functional Partitioning](../distributed/routing/functional-partitioning.md) — Giving each context its own store is how the model boundary becomes a physical one rather than a convention
- [Conway's Law](../../principles/conways-law.md) — A context boundary holds only if the team boundary matches it.
- [High Cohesion, Low Coupling](../../principles/high-cohesion-low-coupling.md) — A bounded context is high cohesion and low coupling drawn at the scale of a team
- [Context Map](./context-map.md) — A context map draws the contexts and names the relationship between each pair.
- [Strangler Fig](../distributed/coordination/strangler-fig.md) — Each carved-out service follows a context line

**Alternative to**

- [Canonical Data Model](../messaging/canonical-data-model.md) — Lets each context keep its own model and translate at the border

**Enables**

- [Microservices](../architecture/microservices.md) — The context boundary is what a service boundary is drawn from.
- [Architecture Styles](../../themes/architecture-styles.md) — Styles are chosen and weighed per bounded context

**Composed of**

- [Aggregate](./aggregate.md) — Its model is drawn as aggregates, each with one meaning

**Prevents**

- [Big Ball of Mud](../../hazards/big-ball-of-mud.md) — Boundaries keep models from merging into mud
- [Monolithic Persistence](../../hazards/monolithic-persistence.md) — A context that owns its store keeps its business data out of one shared database
- [Distributed Monolith](../../hazards/distributed-monolith.md) — Splitting on layers instead of contexts is how a system ends up distributed and still monolithic.

<!-- relationships:end -->
