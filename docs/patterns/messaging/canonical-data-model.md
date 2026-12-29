---
title: Canonical Data Model
description: One shared message format that every application translates to and from
area: messaging
owner: Oleksandr Derechei
tags: [messaging, decoupling, transformation]
status: stable
aliases: [common data model, canonical schema, canonical message model, enterprise data model, CDM]
solves: [Every pair of systems has its own format translator and adding one more system means writing a dozen more, One system renames a field and translators in five other places break, Each team calls the same order or customer something different and we cannot agree on a shared shape, Replacing one application means rewriting every integration that talks to it]
asks: [How do I connect six business applications without writing a separate converter between each two of them?, What is the integration approach where all systems agree on one neutral version of customer and order messages?, "Our programs all save customers in different ways, so how can they share data in one common form?", "With ERP, CRM, billing and warehouse on one message bus, should each adapter map to a neutral enterprise schema?"]
---

# Canonical Data Model

Defines one shared message format for every application in an integration, so each application translates only to and from that format.

## What it is
<!--meta block=description-->

Applications that exchange data each use their own format. Translating between every pair needs up to N × (N − 1) translators for N applications. A new application adds 2N more. A **canonical data model** is one shared format for messages between applications. Each application translates only to and from it, so you write 2N translators and a new application adds two. The price is a shared model that every team has to agree on and keep stable.

## Explained
<!--meta block=explain-->

A canonical data model is one agreed message format that every application in an integration speaks. Each application keeps its own internal format and translates at its edge, to and from the shared one, with a [message translator](./message-translator.md). Choose it over pairwise translation when many systems exchange the same business concepts, such as customer and order, and systems come and go. Choose direct translation for two or three systems, where agreeing on a model costs more than it saves. Without it, one field change in one system forces a change in every translator that reads or writes the field. Often nobody has a current list of those translators.

- **The model needs an owner.** Every change is a negotiation between teams.
- **Fields that one system needs.** They do not fit the shared model. They travel as named extension fields, which other systems ignore.
- **Two translations per message.** Each message is translated twice, which adds latency.

**Example.** A retailer has 6 systems: web shop, ERP (enterprise resource planning), warehouse, CRM (customer relationship management), billing and shipping. Pairwise translation needs up to 6 × 5 = 30 translators, and a 7th system adds 12 more. With one canonical Order, it needs 6 × 2 = 12 translators, and a 7th system adds 2. When the warehouse changes its order format, 2 translators change instead of up to 10. The cost: the shop needs a gift note the model lacks. Adding it as an optional field is a small change, but all six teams must agree first, and that takes meetings.

## How it works
<!--meta block=structure-->

```mermaid caption="Who has to know whose format? Nobody knows another system's format. At steps 1, 4 and 6 each application talks to its own translator only, and the channel between applications carries one shared shape. The figure shows one direction only. A new application adds one translator for each direction and touches no other system."
flowchart LR
    A["Web shop"]:::ext
    TA["Translator: shop to canonical"]
    Bus[("Canonical channel")]
    TB["Translator: canonical to warehouse"]
    B["Warehouse system"]:::ext
    C["Billing system"]:::ext
    TC["Translator: canonical to billing"]
    A -->|"1 shop's own order format"| TA
    TA -->|"2 canonical order"| Bus
    Bus -->|"3 canonical order"| TB
    TB -->|"4 warehouse's own format"| B
    Bus -->|"5 canonical order"| TC
    TC -->|"6 billing's own format"| C
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How does the model change without breaking anyone? Add an optional field. Producers start sending it at step 1, and consumers that do not know it ignore it at step 2, so each side upgrades on its own schedule."
sequenceDiagram
    autonumber
    participant P as Producer, upgraded
    participant Bus as Canonical channel
    participant O as Consumer, not yet upgraded
    participant N as Consumer, upgraded
    P->>Bus: Order with new optional field giftNote
    Bus->>O: Order, giftNote ignored
    Bus->>N: Order, giftNote used
```

The model describes business concepts that several systems share, such as Customer, Order and Invoice. It leaves out what only one system cares about. The model governs messages and does not reach into any application's storage.

A model is a contract. It needs one owner, a versioning policy, and a rule for what can change without breaking readers. Adding an optional field is safe, and removing or renaming a field breaks every consumer that reads it. Consumers and the shared schema must accept fields they do not know. If a strict check rejects unknown fields, adding an optional field is a breaking change.

## Variations
<!--meta block=variations-->

- **Enterprise-wide model** — One model for every concept in the company. It gives the cleanest picture and is the hardest to finish or agree, because every team has a say in every entity.
- **Per-domain model** — One model per related group of systems, such as ordering or billing, in the spirit of a [bounded context](../ddd/bounded-context.md). The agreement stays small enough to reach, and you still translate where two domains exchange messages.
- **Standards-based model** — Adopt an industry standard as the canonical format. Examples are International Organization for Standardization (ISO) 20022 for payments and Fast Healthcare Interoperability Resources (FHIR) for health records. You skip designing the format yourself, and you take on the standard's size and pace of change.
- **Edge translation** — Each application, or a thin adapter beside it, translates at its own boundary. Nothing central needs to scale, and every team owns its translators.
- **Hub translation** — A central integration hub runs all the translators. Changes are in one place and the hub becomes a component every flow depends on and every team queues behind.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Translators grow as 2N, not N × (N − 1)** — six applications need 12 translators, not up to 30. The 30 counts every pair talking in both directions.
- **A new application adds two translators** — one to the model and one from it. The others do not change when its data fits the model. A concept the model lacks needs a model change.
- **A change stays local** — when one application changes its format, only its own two translators change and no other application notices. A change to the model itself still reaches every consumer.
- **The business vocabulary is written down once** — each field has one documented meaning on the channel, whatever each system calls it inside. Writing it down does not stop systems filling it differently.
- **Messages can be checked in one place** — one schema validates every message on the channel.

### Cons
<!--meta polarity=con-->

- **The model needs one owner and a change process.** Every change is a negotiation, so name an owning group and publish a versioning policy.
- **It shrinks to the few fields every system has**, or grows to hold every system's fields. Keep it to shared concepts and allow named extension fields.
- **Every message is translated twice**, once in and once out, which adds latency and CPU. Skip the model where only two systems talk.
- **A breaking change hits every consumer** at once. Add new fields as optional. When a change must break readers, run the old and new versions side by side for a stated period.
- **Designing it up front is slow**, and a model made without real flows is usually wrong. Start with the two or three concepts that already move between systems.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Many systems exchange the same business concepts**, and each pair currently has its own translation.
- **Systems are added or replaced often**, and each change should cost two translators and not a round of changes everywhere.
- **No one system is the natural owner of the format**, so a neutral shared one is the fair choice.

### Avoid when
<!--meta polarity=avoid-->

- **Only two or three systems talk**, so direct translation costs less than agreeing and owning a model.
- **The concepts are not truly shared**, and the model would hold the union of every system's fields.
- **You cannot name an owner** for the model, so it would drift and nobody could rule on a change.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One canonical Order across six retail systems** — You connect a web shop, ERP, warehouse, CRM, billing and shipping. Each translates to and from one shared Order with a [message translator](message-translator.md). You write 12 translators instead of up to 30.
- **A per-domain model for ordering, another for billing** — Each related group of systems gets its own model, like a [bounded context](../ddd/bounded-context.md). Each agreement involves fewer teams, so you can reach it. You still translate where the two domains exchange messages, and an [anti-corruption layer](../ddd/acl.md) keeps that work at the border.
- **An industry standard adopted as the model** — A bank adopts ISO 20022 for its payment messages instead of designing its own format. The ledger, the fraud check and the payment gateway each translate to and from it at their edge. You inherit the standard's size and pace of change, and you still need an owner to track each release.
- **A gift note added as an optional field** — The shop needs a gift note the canonical Order lacks. You add it as an optional field, so one message serves old and new consumers. Consumers that do not know the field ignore it, as long as no strict check rejects unknown fields. No team is forced to ship on the same day.

### Bad
<!--meta polarity=bad-->

- **A shared model between two systems** — Only the shop and the ERP exchange orders, yet you put a canonical model between them. Every message is now translated twice, which adds latency and CPU. You also pay to agree on and own a model that saves nothing.
- **A model that holds every system's fields** — Each team adds its own fields until the canonical Customer is the union of all of them. No system fills more than a fraction, and nobody knows which fields are required. Keep the model to concepts that are truly shared, and give system-specific data named extension fields.
- **A model nobody owns** — Teams edit the shared schema whenever they need a field, and no group can rule on a change. The model drifts, two teams give one field different meanings, and a breaking change reaches every consumer at once. Name the owner before the first message flows.
- **An enterprise-wide model designed up front** — You spend months modelling every concept in the company before any flow uses it. Every team has a say in every entity, so the work rarely finishes. A model made without real flows is usually wrong when traffic arrives.

## Use cases
<!--meta block=usecases-->

- **Many systems trading the same business concepts** — Your customer and order data moves between four or more systems. Each pair has its own translation today. One shared format cuts the translators to two per system.
- **A portfolio where systems come and go** — You add or replace systems often. Each newcomer that fits the model costs two translators, and no existing system changes.
- **No system is the natural owner of the format** — Picking one team's format would make every other team follow its releases. A neutral shared model, with its own owner, keeps the format fair.
- **Health records exchanged between providers** — Your systems share patients and observations with outside parties, and FHIR is a published standard for them. Adopting FHIR as the shared format spares you the first negotiation.
- **One schema check for every message on a channel** — You want malformed messages rejected at one point. With one shared format, one schema checks the shape of every message on the channel. It cannot catch two systems that give one field different meanings.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — one canonical Order, with a translator in for the shop and out for the warehouse"
// The canonical shape: only what several systems share. The model version travels in the message header.
interface CanonicalOrder {
  orderId: string;
  customerId: string;
  lines: { sku: string; quantity: number }[];
  placedAt: string;                // ISO 8601 timestamp
  extensions?: Record<string, unknown>; // named extras, ignored by readers that do not know them
}

// Shop to canonical: the shop's names stay inside this function.
function fromShop(o: { id: number; cust: string; items: { code: string; qty: number }[]; ts: number }): CanonicalOrder {
  return {
    orderId: String(o.id),
    customerId: o.cust,
    lines: o.items.map(i => ({ sku: i.code, quantity: i.qty })),
    placedAt: new Date(o.ts).toISOString(),
  };
}

// Canonical to warehouse: the warehouse's names stay inside this one.
function toWarehouse(o: CanonicalOrder) {
  return { ref: o.orderId, pick: o.lines.map(l => ({ article: l.sku, count: l.quantity })) };
}
```

## In the wild
<!--meta block=wild-->

- **ISO 20022** — Required for Swift cross-border payment instructions since November 2025; banks translate their own formats to and from its shared business model. {#wild-iso-20022}
- **HL7 FHIR** — First normative content in R4, 2018; resources such as Patient and Observation give health systems one shared format for exchanging records. {#wild-hl7-fhir}
- **Amazon Security Lake** — converts logs from supported AWS services to the Open Cybersecurity Schema Framework (OCSF); custom sources must send OCSF themselves. {#wild-amazon-security-lake}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Compatibility policy** — Which changes are allowed without a new version, such as adding an optional field. Confluent Schema Registry enforces it per subject as \`BACKWARD\`, \`FORWARD\` or \`FULL\` and rejects a schema that breaks it.
- **Version retention window** — How long an old version stays supported once a new one ships. Too short breaks slow teams; too long multiplies translators.
- **Extension field rules** — How a system may add its own named fields. Loose rules turn the extension area into a second model.
- **Where translation runs** — At each application edge or in a central hub. Edge spreads ownership; a hub concentrates load and change.

### Signals to watch
<!--meta polarity=signal-->

- **Translation failure rate per application** — Messages a translator could not convert. A rise after a release points at the application that changed.
- **Schema validation rejects** — Messages that fail the canonical schema. It shows producers that drift from the contract.
- **Share of traffic per model version** — Messages on each old version, tagged by model version and sending application. Retire one after its share stays at zero longer than the slowest sender's release cycle.
- **Translation latency** — Time spent in translators per message, which adds to every flow.
- **Reconciliation mismatches** — Sampled counts or totals compared between source and consumer for the same entity. Totals that differ while the counts match point to meaning drift. A gap in counts points to lost, repeated or late messages, or to a translation failure or a schema reject.

### Failure modes under load
<!--meta polarity=failure-->

- **Breaking change** — A renamed or removed field fails every consumer that read it, at once.
- **Meaning drift** — Two systems fill the same field with different meanings, so messages pass validation and still give wrong results.
- **Hub bottleneck** — A central translator becomes the slowest part of every flow and every change waits on its team.
- **Extension sprawl** — Systems add private fields until the real model lives in the extensions.

### Readiness checklist
<!--meta polarity=check-->

- The model has a named owner and a change process
- Each field has a written meaning, a unit and an owner
- Versioning rules say which changes need a new version
- Every translator, at the edge or in a hub, has tests that use real sample messages
- The model covers only concepts shared by at least two systems

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Message Flow](../../themes/message-flow.md) — Translate every application to one shared format instead of to each other. {#fluency-message-flow}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Message Translator](./message-translator.md) — Each application needs two translators, one to the shared format and one from it
- [Anti-Corruption Layer](../ddd/acl.md) — One shared model reduces the translation each context needs at its border
- [Message Encoding](./message-encoding.md) — The canonical model fixes what the shared fields mean; the encoding fixes how they are written as bytes
- [Context Map](../ddd/context-map.md) — A shared format becomes a published language on one context-map line

**Alternative to**

- [Bounded Context](../ddd/bounded-context.md) — A canonical model sets one format for all applications; a bounded context lets each part keep its own model

<!-- relationships:end -->
