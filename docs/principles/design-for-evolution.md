---
title: Design for Evolution
description: "Expect the system to change, and keep each likely change local"
area: principles-systems
owner: Oleksandr Derechei
tags: [modularity, extensibility, decoupling, maintainability]
status: stable
aliases: [evolutionary architecture, design for change, evolvability, evolvable architecture]
solves: [a one-line change means coordinating a release across four teams, we cannot deploy anything without deploying everything at the same time, adding a field to one message broke three consumers nobody knew about, the same business rule is copy-pasted into six services and they have drifted apart, everyone agrees the system needs replacing but nobody can find a first step]
asks: [How do I structure a system today so that future requirements touch only one team and one component?, What is the principle of assuming requirements will shift and hiding the parts most likely to be altered?, How do I build something now that will be easy to alter later when people want new things?, How do we grow published event contracts additively and retire old versions without having to list every consumer?]
---

# Design for Evolution

A system that stays in service outlives the design it launched with. Build it so that one team can change one part without a negotiation with all the others. The question is whether a change stays local or spreads.

## What it says
<!--meta block=description-->

Assume the system will be asked to do something it was not built to do. Arrange it so that a likely change costs one team one change to one part. David Parnas proposed in 1972 that each module hide a difficult design decision, or one that is likely to change. Ford, Parsons and Kua's Building Evolutionary Architectures (2017) covers change across a whole architecture. The class-level relative is [Open/Closed](./open-closed.md). The principle does not mean building now for every possible future.

## Explained
<!--meta block=explain-->

Design for evolution means you arrange the system for the changes you expect. Such a change costs one team one change to one part, and you do not pay for other flexibility in advance. At system scale a broken consumer is harder to find. Inside one codebase, the compiler of a typed language finds the callers of a changed method. A published endpoint or message can have consumers that you cannot recompile, or even list. So the tools are deployment units (parts that ship alone) and wire contracts (the message and endpoint shapes others read). Grow a contract by adding to it, give each capability one owner, and replace a large system in slices. Choose this over building every extension point now: you pay only for the changes you can see coming.

- **Flexibility that nobody uses still costs work to build and maintain.** Allow only for the kinds of change you have seen or planned.
- **Extra layers between a call and its code make reading slower.** Avoid them where a change comes once a year.
- **An old API version never retired is a second one to maintain.** Set its end date the day you publish the new one.

**Example.** A shipping service publishes an order event with the address as one text field. Marketing wants a country code. The shipping team adds an optional country field and leaves address alone. The other consumers skip fields they do not know, so they change nothing. One team makes one deployment, and marketing reads the field when ready. Later the team adds a structured address beside the text. Two copies can disagree, so the team drops the text in a second version and sets an end date for the first. Billing uses the text in 40 places, but one translation layer at its edge rebuilds it from the new address. Billing changes one file, and must keep it current.

## Why it helps
<!--meta block=rationale-->

The cost of a change depends largely on how many parties must agree to it. Where one service ships on its own, a fix inside it is one deploy. Where two must ship together, the fix is a scheduling problem across two backlogs and goes out at the slower team's pace. Two services that cannot be released separately change like one component with a network in the middle. You pay the latency, partial failures and serialization of a distributed system, and you get no independent releases back.

The second reason is locality of knowledge: each rule is kept in one place. A rule behind one boundary changes in one deployable unit. A pricing rule copied into six services needs six coordinated edits. Until the last one ships, customers can see two prices for the same thing. A stable contract holds that boundary. While consumers rely only on what the contract promises, you can rewrite the code behind it and they change nothing. Without such boundaries changes spread, and the system moves toward a [Big Ball of Mud](../hazards/big-ball-of-mud.md).

## Applying it
<!--meta block=applying-->

Keep the unit of change small enough that one team owns all of it:

- Release each service on its own. When two always go out together, find what ties them, such as a breaking contract change, and fix that. If they serve the same part of the business and one team can own both, merge them. Do not count joint releases during a short, dated migration as a tie.
- Change a published contract by adding: a new optional field or a new message type, with the old shape still working. Do not remove or redefine what others read. Make your own readers skip what they do not recognise, so a producer can add a field without a coordinated release. Martin Fowler calls that a Tolerant Reader; it applies the second half of [Postel's Law](./postels-law.md): be liberal in what you accept.
- Give each business capability one owner and one boundary, drawn on the domain, not a technical layer. A rule then changes inside one [Bounded Context](../patterns/ddd/bounded-context.md), not in six services holding copies.
- Keep the business rules independent of a database, queue or HTTP framework that is likely to change. Put it behind a port (an interface your own code defines), as [Hexagonal Architecture](../patterns/architecture/hexagonal.md) describes. To replace it, you then write a new adapter and leave the rules alone.
- Translate at the edge instead of letting a neighbour's model spread through your code. Use an [Anti-Corruption Layer](../patterns/ddd/acl.md) on a synchronous boundary, or a [Message Translator](../patterns/messaging/message-translator.md) on a queue. When the shape of their schema changes, you change one file, not every call site.
- When an additive change is impossible, run both versions and set the old one's retirement date the day you publish the new one. Log calls per version and consumer, and move the date only on that evidence. With [API Versioning](../patterns/distributed/routing/api-versioning.md), every later change must keep the old version working until you switch it off.
- Replace a large system in slices when a façade (a routing layer) can intercept its requests. Move one capability at a time behind it, and delete what it displaced. A [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md) keeps the system shippable during the migration.
- In continuous integration (CI), compare the schema with the last release and fail on a removed or redefined field. For Protobuf, `buf breaking` does this. Call logs rarely show which fields a consumer reads. Before you drop a field, have every consumer confirm that it does not read it, then override the check for that change. If you cannot reach them all, keep the field until you retire the whole version.

The test: list the changes you expect this year. For each one, name the teams that must ship for it and the part each deploys. Where the same teams must ship together again and again, fix the contract or the boundary between them. One change that crosses teams is not proof of a fault.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Add an optional field to a published event** — Marketing wants a country code on an order event whose address is one text field. Add an optional country field and leave address alone. Consumers that skip unknown fields change nothing, so one team ships one deployment.
- **Translate a neighbour's schema at your edge** — Billing uses the address text in 40 places, and the schema it comes from has changed before. Put one translation layer at the edge: an [anti-corruption layer](../patterns/ddd/acl.md) on a synchronous boundary, or a [message translator](../patterns/messaging/message-translator.md) on a queue. The next change of shape touches one file instead of 40.
- **Replace a legacy system in slices** — The system is large, and a façade can intercept its requests. Move one capability at a time behind it with a [strangler fig](../patterns/distributed/coordination/strangler-fig.md), and delete what each slice displaced. The system stays shippable during the migration.
- **Date the old version the day you publish the new** — Run both with [API versioning](../patterns/distributed/routing/api-versioning.md), and announce the old one's end date at launch. Move it only if the call logs show that a consumer still calls the old version.

### Bad
<!--meta polarity=bad-->

- **Build extension points for futures nobody asked for** — A team adds plugin hooks for every change it can imagine. Each hook is code to test, document and read. Allow only for the kinds of change you have seen or planned.
- **Add indirection where change comes once a year** — Layers of interfaces wrap a part that rarely changes. Everyone who traces a defect through them pays for that yearly change. Keep the part direct, and add the interface when a change needs it.
- **Rename or remove a field in a published message** — A producer renames a field in a JSON event. Each consumer that reads the old name breaks at run time, until its team changes it. Add the new field beside the old one instead.
- **Publish a second API version with no end date** — The first version is never retired, so every later change must keep both working. Set the old version's end date at launch.

## Use cases
<!--meta block=usecases-->

- **You publish an endpoint or event others read** — Some consumers can be services that you cannot recompile, or even list. Grow the contract by adding, and have readers skip what they do not recognise, as [Postel's law](postels-law.md) asks.
- **A neighbour's schema keeps moving under you** — Their model has spread into dozens of your files, so each change means many edits. Translate at the edge with an [anti-corruption layer](../patterns/ddd/acl.md), and the next change of shape touches one file.
- **One rule change touches several teams' code** — The business capability has no single owner or boundary. Give it one [bounded context](../patterns/ddd/bounded-context.md), so the next change to that rule costs one team one deployment.
- **A legacy system must be replaced while it keeps shipping** — A one-step rewrite can freeze delivery until the cutover. If a façade can intercept the requests, replace the system in slices with a [strangler fig](../patterns/distributed/coordination/strangler-fig.md), so it stays shippable during the migration.
- **You are about to add an abstraction for a guessed need** — Check whether this kind of change has happened or is planned. If not, wait for real cases, as the [rule of three](rule-of-three.md) advises.

## Taken too far
<!--meta block=overreach-->

The common failure is flexibility nobody used: a plugin system with one plugin, or a configuration file with one setting. Another is an abstraction built only to swap a database that nobody plans to replace. Each took full effort to write and now returns nothing. [You Are Not Going to Need It (YAGNI)](./yagni.md) refuses that trade. Extensibility is worth its price only for a kind of change you have seen or planned.

Indirection turns a function call into an interface, a factory, a registry entry and a runtime lookup. Everyone who traces a defect through that chain pays for a change that comes once a year.

Tolerant readers cost too: when a reader accepts anything, a producer's mistakes can become the contract. Request for Comments (RFC) 9413 (2023) argues for rejecting faulty input and fixing the software or the specification behind it. So skip fields you do not know, but reject the whole message when you cannot parse a field you need.

A more expensive mistake is a message broker added only to decouple two services. The gain is that the sender can publish while the receiver is down, if the broker stores messages. The cost is that you follow one request through several logs by its correlation id (one id copied into each log line). Messages can also arrive twice or out of order, and your code must handle both. [Event-Driven Architecture](../patterns/architecture/eda.md) is worth that cost where producers must not know their consumers and the work can complete later. Where a service needs an answer before it can reply, leave the call synchronous. If the two services always ship together, a broker does not untie them: fix the contract, or merge them.

## Sources and cases
<!--meta block=wild-->

- **[buf breaking](https://buf.build/docs/breaking/rules/)** — Buf CLI v1, 2022; its default rules fail CI when a Protobuf change deletes or retypes a field. {#wild-buf-breaking}
- **[RFC 9413, Maintaining Robust Protocols](https://www.rfc-editor.org/rfc/rfc9413.html)** — Thomson and Schinazi, 2023; tolerated errors can become a de facto standard, which makes later change harder. {#wild-rfc-9413}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md) — Replace a system incrementally instead of rewriting it in one jump
- [Bounded Context](../patterns/ddd/bounded-context.md) — A change to one rule should touch one boundary, not seven
- [Anti-Corruption Layer](../patterns/ddd/acl.md) — Translate at your edge, so a neighbour's model does not spread through your code
- [Hexagonal](../patterns/architecture/hexagonal.md) — Swap an adapter without touching the domain it serves
- [Event-Driven Architecture](../patterns/architecture/eda.md) — Add a consumer with no change to the producer, when the event already holds the data it needs
- [Postel's Law](./postels-law.md) — Tolerate unknown fields and a wire contract can grow additively
- [Record Architecture Decisions](./architecture-documentation.md) — To change a system safely, you need to know why it was built this way
- [Conway's Law](./conways-law.md) — Team structure sets the price of changing each boundary.
- [Rule of Three](./rule-of-three.md) — Structure that changes with real use is better than abstractions fixed in advance
- [API Versioning](../patterns/distributed/routing/api-versioning.md) — Where an additive change is impossible, run both versions and date the old one's retirement the day you publish the new
- [Message Translator](../patterns/messaging/message-translator.md) — On a queue, translate a neighbour's message at the edge so one file changes when their schema moves
- [Separation of Concerns](./separation-of-concerns.md) — Separated concerns are the means of keeping change local
- [You Aren't Gonna Need It (YAGNI)](./yagni.md) — Keeping change local is what makes YAGNI's deferral safe
- [Minimize Coordination](./minimize-coordination.md) — Each team that must agree to a change adds to its cost. In the same way, each machine that must agree makes a write slower
- [Microservices](../patterns/architecture/microservices.md) — One capability per service gives a change inside that capability one owner

**Generalizes**

- [Open/Closed Principle](./open-closed.md) — At system scale, extend a published contract by adding to it

**Requires**

- [Message Encoding](../patterns/messaging/message-encoding.md) — The encoding's compatibility rules decide which schema changes old readers survive

**Prevents**

- [Big Ball of Mud](../hazards/big-ball-of-mud.md) — Boundaries that a team maintains stop each part of the system from depending on all the others
- [Distributed Monolith](../hazards/distributed-monolith.md) — Contracts that change only by adding remove one common reason why services must ship together

<!-- relationships:end -->
