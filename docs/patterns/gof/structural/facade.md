---
title: Facade
description: One simple interface over a complex subsystem
area: gof-structural
owner: Oleksandr Derechei
tags: [low-level-design, readability, decoupling, encapsulation, separation-of-concerns]
status: stable
aliases: [Facade pattern, Façade]
solves: [doing one simple task means calling six classes in exactly the right order, every caller has to know the internal wiring of this library just to get started, I cannot refactor this module because half the codebase reaches into its internals, new people take days to figure out the setup sequence for our subsystem, the same twenty lines of orchestration are copy-pasted into every client]
asks: [How do I hide a complicated library behind a single easy method for common tasks?, What is the design called where one class is a friendly front door to many classes behind it?, This code has too many parts to use; can I make one easy button for all of it?, "Twelve screens repeat the inventory, payment, shipping and email calls; should a placeOrder wrapper class own that sequence?"]
---

# Facade

Wraps a sprawling subsystem behind a single, task-oriented interface — so callers make one clear call instead of wiring together a dozen collaborating classes themselves.

## What it is
<!--meta block=description-->

Callers of a many-class subsystem each repeat the same call order and break when one class changes. A facade is one object with a few methods named after the tasks callers want. It absorbs the call order and wiring, so clients stop depending on subsystem internals and the subsystem stays free to change. It holds no subsystem logic of its own: it orchestrates and delegates, and advanced callers can still reach past it.

## Explained
<!--meta block=explain-->

A facade moves the call order out of your callers: one method, such as `placeOrder`, makes the calls to the classes behind it in the right sequence. Without it, every caller repeats that sequence, and one changed step means an edit in each of them. With it, callers stop depending on those classes. Choose it when a handful of workflows account for most uses of a subsystem. If callers need the fine controls most of the time, the facade only gets in the way. Pick an [Adapter](adapter.md) instead when you only convert one interface into another.

- **Growth.** Convenient entry points attract unrelated operations until every team edits one class. Give each facade one family of workflows.
- **Hidden power.** It hides fine controls, so keep an escape hatch to the raw parts, knowing each caller who uses it voids the isolation.
- **Signature debt.** Every method you add is a signature you promise to keep, so widen the facade only for requests from several callers.

**Example.** Placing an order means 4 calls, to inventory, payment, shipping and email, in that order, and 12 screens each repeat the sequence. A facade method `placeOrder` makes the four calls once, so a change to the payment call is one edit, not 12. Over a year the facade gains `refund`, `reportSales` and `exportTaxes`, and each of 4 teams edits the same file. The fix is to move those 3 methods to their own facades and leave `placeOrder` alone. The cost is up to three more classes to find and keep in step with the subsystem.

## How it works
<!--meta block=structure-->

```mermaid caption="What does one placeOrder() call do? The client calls only the facade, and the facade calls the four parts in order, 1 to 4."
flowchart LR
    C["Client"] -->|"placeOrder()"| F["CheckoutService facade"]
    F -->|"1 reserve()"| A["Inventory"]
    F -->|"2 charge()"| B["Payment"]
    F -->|"3 schedule()"| S["Shipping"]
    F -->|"4 send()"| N["Mailer"]
```

## Variations
<!--meta block=variations-->

- **Opaque or transparent** — A transparent facade leaves the subsystem classes public, so power users can still reach past it. An opaque one hides them, so a subsystem change touches fewer callers, but you lose flexibility.
- **Session facade** — A coarse-grained facade over fine-grained business objects, exposing whole use cases as single calls — the classic answer to chatty round-trips across a network boundary.
- **Module / package facade** — A single entry file that re-exports a package's intended public surface, the everyday "barrel" or index module. Deep internal paths stay private only if the package or a lint rule blocks direct imports. It counts as a facade only when its exports are task-shaped, because a plain re-export hides paths, not complexity.
- **Static facade** — A namespace of free functions over the subsystem rather than an instance. Convenient, but harder to substitute in tests since there is nothing to inject.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Gives callers one small, stable entry point** instead of many moving parts.
- **Separates your code from the subsystem's internals**, so you can rework them freely behind it, as long as no caller bypasses the facade or handles a subsystem type.
- **Lowers the learning curve** — the common task becomes a single call.
- **A natural place to add cross-cutting concerns like** logging, timing or one transaction around the call sequence, but only for callers that go through it. A bypassing caller skips them.

### Cons
<!--meta polarity=con-->

- **God-object risk** — unrelated operations pile onto one convenient interface until it swells into a [god object](../../../hazards/god-object.md), so give each facade one family of workflows.
- **Can hide useful features** — power users lose fine controls unless the raw parts stay reachable.
- **One more layer to keep in sync** as the subsystem grows.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A subsystem has many classes**, but a few common workflows account for most of its use.
- **You want to shield client code** from internals that are complex or likely to change.
- **You are wrapping a library or legacy module** and want a clean, task-oriented API.

### Avoid when
<!--meta polarity=avoid-->

- **The subsystem is already small and simple** — the facade adds a layer for nothing.
- **Callers genuinely need fine-grained control** over every part.
- **You would only be converting one interface into another** — that is an [Adapter](./adapter.md), not a facade.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One placeOrder call replaces a sequence twelve screens repeat** — Placing an order takes four calls, to inventory, payment, shipping and email, in that order. Put the sequence in one facade method. A change to the payment call becomes one edit instead of twelve, and a screen that calls placeOrder can no longer run the steps out of order.

  ```typescript
  class OrderFacade {
    constructor(private inv: Inventory, private pay: Payments,
                private ship: Shipping, private mail: Email) {}

    async placeOrder(o: Order): Promise<void> {
      await this.inv.reserve(o.items);
      await this.pay.charge(o.total);
      await this.ship.schedule(o.address);
      await this.mail.confirm(o.customer);
    }
  }
  ```

- **A task-named API over a legacy module** — Wrap the legacy module behind a few methods named after what callers do. Callers then depend on those methods, not on the module's classes. You can then rework or replace the module behind it.

- **One coarse call per use case across a network** — A remote client that calls fine-grained business objects pays one round trip per call. Expose each whole use case as a single facade call instead. The fine-grained objects stay on the server side.

- **A transparent facade with a counted escape hatch** — Keep the subsystem classes public so a power user can reach past the facade for a fine control. Others get the common task as one call. Count escape-hatch use, because each such caller binds to subsystem internals.

### Bad
<!--meta polarity=bad-->

- **Every new operation lands on the one convenient facade** — The order facade gains refund, reportSales and exportTaxes, and four teams now edit the same file. It has grown into a god object. Move each unrelated family to its own facade, at the cost of up to three more classes to keep in step with the subsystem.
- **A facade over a subsystem that is already small** — Wrapping two simple classes adds a layer that hides no complexity. Callers gain nothing, and you still keep every facade method in sync as the classes change. Let callers use the small subsystem directly.
- **A facade that only converts one interface into another** — A wrapper that maps one interface onto another simplifies nothing, so calling it a facade misleads the next reader. That job belongs to an Adapter. Name it for what it does, and reserve the facade for collapsing many parts into a few tasks.
- **Access checks that live only in a transparent facade** — The facade checks auth before it delegates, but the subsystem classes stay public. A caller that reaches past the facade skips the check entirely. Enforce auth where no caller can bypass it, and keep in a transparent facade only what a bypassing caller may safely skip, such as logging or timing.

## Use cases
<!--meta block=usecases-->

- **A checkout flow many screens repeat** — Several screens run the same fixed sequence of subsystem calls. One task method holds the sequence, so a change to any step is one edit.
- **A legacy module or third-party library with a sprawling API** — Most callers need a handful of tasks from it. A task-oriented entry point is all they need to learn.
- **A remote service that clients call too chattily** — Clients make many fine-grained calls per use case over the network. A coarse-grained session facade turns each use case into one round trip.
- **A package that should expose a small public surface** — A single entry module re-exports the task-shaped calls you intend callers to use. Deep paths stay private only if the package or a lint rule blocks direct imports.
- **A call sequence you want logged, timed or run in one transaction** — The facade wraps the whole sequence in one place. Only callers that go through it get that wrapping, so when the transaction is required, make the facade opaque so no caller can run the steps without it.
- **A user interface driven by many tests** — Tests repeat the same clicks and field lookups to reach each screen. A page object gives them task calls instead, so a layout change is one edit.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a checkout facade over four subsystems"
// Subsystem — several small, independent parts.
class Inventory { reserve(sku: string, qty: number): boolean { return true; } }
class Payment   { charge(card: string, cents: number): string { return "txn_8f21"; } }
class Shipping  { schedule(sku: string, address: string): Date { return new Date(); } }
class Mailer    { send(to: string, body: string): void { /* enqueue email */ } }

interface OrderResult {
  readonly transactionId: string;
  readonly arrivesOn: Date;
}

// Facade — one task-oriented call across the whole flow.
class CheckoutService {
  constructor(
    private readonly inventory = new Inventory(),
    private readonly payment = new Payment(),
    private readonly shipping = new Shipping(),
    private readonly mailer = new Mailer(),
  ) {}

  placeOrder(sku: string, card: string, address: string, email: string): OrderResult {
    if (!this.inventory.reserve(sku, 1)) throw new Error("out of stock");
    // If charge throws, the reservation stays held: release it in a catch.
    const transactionId = this.payment.charge(card, 4999);
    const arrivesOn = this.shipping.schedule(sku, address);
    this.mailer.send(email, `Confirmed — arrives ${arrivesOn.toDateString()}`);
    return { transactionId, arrivesOn }; // the caller never touches the four parts
  }
}
```

## In the wild
<!--meta block=wild-->

- **Python requests** — maintained, 2.34 line; `get()`, `post()` and `Session` sit over urllib3, hiding connection pooling, Transport Layer Security (TLS) and content decoding. {#wild-python-requests}
- **AWS SDK for Java S3 Transfer Manager** — generally available 2022; one upload call hides the multipart create, concurrent part uploads and completion. {#wild-aws-s3-transfer-manager}
- **SLF4J** — 2.0 since 2022; one small Logger API that hides which logging back end, Logback or Log4j 2, runs underneath. {#wild-slf4j}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Surface size** — Which operations the facade exposes. A smaller surface hides more and fits fewer callers.
- **Escape hatch** — Whether callers may reach the subsystem directly when the facade is not enough.
- **Error translation** — Whether the facade surfaces the subsystem's errors or maps them to its own.
- **Statefulness** — A stateless facade is safe to share. One that holds session state needs an owner.

### Signals to watch
<!--meta polarity=signal-->

- **Facade method count** — Growth of the facade's methods. A steady climb means it is turning into a god object.
- **Direct subsystem imports** — Callers that bypass the facade and import subsystem classes.
- **Latency added** — Time per facade call over the subsystem calls inside it.
- **Escape hatch use** — How often callers use the escape hatch, which shows what the facade lacks.

### Failure modes under load
<!--meta polarity=failure-->

- **God facade** — The facade absorbs logic and becomes a class nobody can change.
- **Bypass** — Teams call the subsystem directly, and the facade is one of two ways in.
- **Hidden cost** — One simple call fans out to many remote calls and callers cannot see it, so document each method's calls.
- **Leaky errors** — The subsystem's exceptions pass through and callers import its types anyway.
- **Partial failure** — A facade method makes several subsystem calls. If a middle one fails after earlier ones took effect, a retry repeats them.

### Readiness checklist
<!--meta polarity=check-->

- The facade holds no business rules, only orchestration
- Subsystem types do not appear in the facade's method signatures or errors; the constructor may take them for test injection
- The facade documents the calls and cost behind each method
- A test runs each facade method against the real subsystem or a close fake

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [API Design](../../../themes/api-design.md) — A single simple interface over a complex subsystem {#fluency-api-design}
- [Object Structure](../../../themes/object-structure.md) — Give callers a few task-shaped calls over a subsystem. {#fluency-object-structure}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Principle of Least Astonishment](../../../principles/least-astonishment.md) — Its value is a surface callers predict without reading inside
- [Law of Demeter](../../../principles/law-of-demeter.md) — A facade is the single circle callers need, so they stop chaining through collaborators
- [Service Layer](../../enterprise/service-layer.md) — A service layer is a facade for use cases

**Generalizes**

- [Page Object](../../testing/page-object.md) — Page objects apply it to a user interface (UI) under test

**Often confused with**

- [Adapter](./adapter.md) — Convert one interface vs. simplify many
- [Gateway](../../enterprise/gateway.md) — Simplify a subsystem vs. wrap one external system
- [Mediator](../behavioral/mediator.md) — One-way simplification of a subsystem vs. two-way coordination between peers
- [Service Layer](../../enterprise/service-layer.md) — Simplify calls into a subsystem vs. define the use-case boundary and its transaction

**Exposed to**

- [God Object](../../../hazards/god-object.md) — Can fall into god object when a facade starts holding state or logic and grows into one class that everything leans on

**Demonstrated by**

- [File System](../../../designs/file-system.md) — the orchestrator hides tree-walking and path-splitting behind a small path-based application programming interface (API), the essence of a Facade
- [Inventory Management](../../../designs/inventory-management.md) — the manager gives external callers one simplified entry point over the warehouse subsystem
- [BookMyShow](../../../designs/bookmyshow.md) — the booking orchestrator is the only surface callers see, hiding the theater-and-showtime graph behind five operations

<!-- relationships:end -->
