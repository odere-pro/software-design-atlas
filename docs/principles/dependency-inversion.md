---
title: Dependency Inversion Principle
description: High-level policy and low-level detail both depend on an abstraction the policy owns
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, abstraction, decoupling, testability]
status: stable
aliases: [DIP, dependency inversion, D in SOLID, depend on abstractions not concretions]
solves: [my business logic imports the database driver directly so I can't test it without a real DB, swapping the email provider means editing code deep in my domain layer, the core logic is hard-wired to one concrete class and I can't mock it, high-level code keeps breaking whenever a low-level library changes underneath it, our unit tests hit the real payment sandbox because there is no seam to fake it]
asks: ["How do I make my order rules define the interface they need, so the payment vendor's adapter implements it?", Which SOLID rule says the core code should declare the interface and the infrastructure should implement it?, How do I stop the important part of my code from relying on the tools it uses?, "Should the repository interface live in the domain package or beside its Postgres implementation, so source-code arrows point inward?"]
---

# Dependency Inversion Principle

High-level policy should not depend on low-level detail; both should depend on an abstraction. The policy owns that abstraction, so the detail must conform to it. This inverts the direction in which the dependency usually runs.

## What it says
<!--meta block=description-->

The D in SOLID (five object-oriented design principles), stated by Robert C. Martin in his 1996 C++ Report article and 2002 book. High-level modules should not depend on low-level modules; both should depend on abstractions. Abstractions should not depend on details. The word that matters is inversion. The policy declares and owns an interface for the service it needs, and the low-level detail implements it. The dependency arrow then points at something the policy controls.

## Explained
<!--meta block=explain-->

The dependency inversion principle says your important business logic should not call concrete tools such as a database or a payment provider directly. Instead the logic declares and owns an interface that describes what it needs. An adapter around the tool implements it, so the source-code arrow points toward the logic. Without that, a change in a vendor's client library can force edits to your core rules. Their tests need the real database or network, or a tool that patches the call. The everyday mechanism is injection through the constructor. Choose it over a direct call when a test needs a fake, or when a second implementation is real today. Databases, message brokers, HTTP and the clock usually qualify. Otherwise, call the collaborator directly.

**Example.** An order service creates a Stripe client inside placeOrder() and charges the card through it. Testing it needs the network and a sandbox key, and switching to Adyen means editing the order rules. The team defines PaymentGateway with one method, charge(cents), inside the order package and passes it into the constructor. Tests inject a fake that returns success or declined without network access. A StripeGateway adapter implements the interface in the infrastructure package, and main wires it once. The cost is one extra interface and one adapter. The team does not do the same for its date-formatting helper: it is stable, has one version, and no test needs to fake it.

## Why it helps
<!--meta block=rationale-->

When policy depends directly on detail, the stable, valuable part of the system is tied to its most volatile part. Order-processing logic that creates a specific database client with `new` cannot be built without that client in a compiled language. Its tests need a real database, or a tool that patches the constructor. It must be edited each time the database client is replaced.

After the inversion, the policy depends only on an abstraction. The production database, an in-memory fake or another vendor can stand behind it. The policy needs no edit, provided each one honours the interface contract. The core can then be tested alone. The stable modules can be built and reused apart from the frameworks and drivers they use today.

## Applying it
<!--meta block=applying-->

Where a test needs a fake or a second implementation is real, make the detail depend on the policy:

- Let the high-level module define the interface it needs and own it — put the abstraction in the policy's package, not the detail's. Ownership is what actually inverts the source-code dependency.
- Stop constructing concrete collaborators inside the policy; pass them in through the constructor: take a `PaymentGateway`, not a `StripeClient`. [Dependency injection](../patterns/gof/extra/dependency-injection.md) is the mechanism.
- Push volatile things (databases, message brokers, HTTP, the clock) out to the edges as [adapters](../patterns/gof/structural/adapter.md) behind ports, the interfaces the core defines. This is the core move in [hexagonal](../patterns/architecture/hexagonal.md) (ports-and-adapters) architecture.
- Wire the concrete implementation once, at the composition root: the start-up code, such as `main`, that creates the objects.
- In review, flag a vendor client or driver import, or a `new` of an infrastructure class, inside the policy package. Flag an interface that the policy imports from the detail's package, and a port signature that carries vendor types. Flag a test of the policy that needs the network or a key. An adapter's own integration test can need both.

The rule of thumb: source-code dependencies point toward the stable policy. Where the policy calls a detail at run time, the import runs the other way, from detail to policy.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Payment behind an interface the order code owns** — Your order service creates a Stripe client inside placeOrder(), so its tests need the network. Declare PaymentGateway in the order package and take it in the constructor. Tests inject a fake that returns success or declined, offline. Switching to Adyen becomes one new adapter and one changed line in main. The order rules stay unedited, provided the interface fits both vendors. The price is one interface and one adapter.

- **The clock as a port the billing rules declare** — A trial-expiry rule reads the system time directly. Its answer depends on when the test runs, so a test of the moment of expiry must patch the global clock. Declare a Clock in the billing package and pass it in. Tests pin the time on either side of the end date.

  ```typescript
  // billing package owns the port
  interface Clock { now(): Date }

  class TrialPolicy {
    constructor(private clock: Clock) {}
    isExpired(endsAt: Date): boolean {
      return this.clock.now() > endsAt;
    }
  }

  // test: a fixed clock, no waiting
  const fixed: Clock = { now: () => new Date("2025-01-02") };
  new TrialPolicy(fixed).isExpired(new Date("2025-01-01")); // true
  ```

- **Real implementations wired once, where the app is assembled** — Build the StripeGateway adapter and the system clock in main. Pass them into the services through [dependency injection](../patterns/gof/extra/dependency-injection.md). The core never constructs a detail itself. Swapping a vendor is then one new adapter plus one changed line in main, not a search through the business rules.

### Bad
<!--meta polarity=bad-->

- **An interface for the date-formatting helper** — The helper is stable and has one version, yet it gets an interface and a single implementation. Nothing is ever faked or swapped, so every reader opens two files instead of one. Call it directly. Invert only where a test needs a fake or a second implementation is real, as [YAGNI](yagni.md) (you are not going to need it) warns.
- **The interface lives in the infrastructure package** — The Stripe adapter's package declares PaymentGateway, and the order code imports it from there. The source-code arrow still points from the policy to the detail. Tests can still inject a fake, but the order code needs the adapter's package to build, and must follow each change to the interface there. Move the interface into the package that uses it.
- **An abstraction shaped like the vendor client** — PaymentGateway.charge() takes a Stripe request type and returns Stripe's error codes. The abstraction now depends on a detail. Switching to Adyen still means editing the order rules, because they build and read Stripe types. Shape the interface around what the order needs, in the order's own terms.

## Use cases
<!--meta block=usecases-->

- **Business rules you must test without a database** — Your core logic reads and writes through a repository the core declares. Tests run against an in-memory fake, so they take no database setup. The [hexagonal](../patterns/architecture/hexagonal.md) layout makes this the rule for every port.
- **Publishing events through a message broker** — An order workflow emits its own event types through an interface it owns, not a broker client. Replacing the broker means writing one new adapter, provided the new broker keeps the delivery guarantees the workflow relies on. Tests assert on the events a fake collected, with no broker running.
- **Calls to a third-party HTTP API** — Wrap the remote API behind an interface the caller declares, in the caller's own types. Tests fake timeouts and error replies that the real service rarely produces on demand. A change in the vendor's client library stays inside the adapter, as long as no vendor type crosses the port.
- **Notifications that go out by more than one channel** — A warehouse raises a low-stock alert through an interface, as in the [inventory management](../designs/inventory-management.md) design. Email and webhook senders each implement it. Adding a channel adds an implementation and leaves the workflow closed to edits, per [open-closed](open-closed.md).
- **Legacy code bound to static calls** — A class calls a static database helper, so a test can replace it only by patching. Declare the interface the class needs, wrap the static helper in an adapter that implements it, and inject the adapter. Tests inject a fake. Remove this [static cling](../hazards/static-cling.md) one class at a time.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — interface owned by order/, detail in infrastructure/, wired in main"
// order/ (policy): imports nothing from infrastructure/
// Before: `private stripe = new Stripe(key)` inside Checkout. Review flag: policy builds its detail.
type ChargeResult = { status: "paid" } | { status: "declined" };
interface PaymentGateway { charge(cents: number): Promise<ChargeResult> }  // owned by order/
class Checkout {
  constructor(private gateway: PaymentGateway) {}   // injected
  pay(cents: number) { return this.gateway.charge(cents); }
}

// test: no network, no key
class FakeGateway implements PaymentGateway {
  constructor(private result: ChargeResult) {}
  async charge(cents: number) { return this.result; }
}
const checkout = new Checkout(new FakeGateway({ status: "declined" }));

// infrastructure/ (detail): imports order/
class StripeGateway implements PaymentGateway {
  async charge(cents: number): Promise<ChargeResult> {
    throw new Error("left out: call Stripe, map its reply to paid or declined");
  }
}

// main: the composition root, wired once
const live = new Checkout(new StripeGateway());
```

## Taken too far
<!--meta block=overreach-->

Wrapping every concrete class behind an interface with exactly one implementation, forever, is indirection for its own sake. Each call jumps through an abstraction to reach the only thing behind it, and every `Foo` comes with a `FooImpl`.
Invert when either holds today: a test needs a fake, or a second vendor or implementation is real. A test fake counts as the second implementation, so a database behind a port is justified with one vendor. Otherwise call directly, and extract the interface when a test needs a fake or a second implementation arrives. [YAGNI](yagni.md) (you are not going to need it) gives the same limit: an abstraction over something that does not vary adds cost and buys nothing.

## Sources and cases
<!--meta block=wild-->

- **[ArchUnit](https://www.archunit.org/)** — Java test library, 1.0 in 2022; a layer or onion-architecture rule fails the build when a domain package imports an adapter package. {#wild-archunit}
- **[Why Every Single Element of SOLID Is Wrong](https://speakerdeck.com/tastapod/why-every-element-of-solid-is-wrong)** — Dan North, PubConf London 2016; calls reuse overrated and warns of dependence on injection frameworks. {#wild-solid-is-wrong}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Interface Segregation Principle](./interface-segregation.md) — Depend on abstractions — and let them be small, client-shaped ones.
- [Open/Closed Principle](./open-closed.md) — Depending on an abstraction is how a module stays closed to edits yet open to new implementations.
- [Dependency Injection](../patterns/gof/extra/dependency-injection.md) — Injection is how the abstractions high-level code depends on actually get supplied.
- [Hexagonal](../patterns/architecture/hexagonal.md) — Ports are the abstractions the core owns; adapters are the details that conform to them.
- [High Cohesion, Low Coupling](./high-cohesion-low-coupling.md) — Depending on an abstraction lowers the coupling between modules
- [You Aren't Gonna Need It (YAGNI)](./yagni.md) — Invert only where a test needs a fake today or a second implementation is real.
- [Adapter](../patterns/gof/structural/adapter.md) — Adapters are the details that implement the interface the policy owns.

**Prevents**

- [Static Cling](../hazards/static-cling.md) — A static call to something stateful, such as the clock, ties the policy to a detail. An injected interface removes that tie.

**Demonstrated by**

- [Logging Service](../designs/logging-service.md) — The logger core knows only the Sink and Formatter interfaces, not the classes behind them, such as FileSink and JsonFormatter.
- [Inventory Management](../designs/inventory-management.md) — The warehouse knows only the AlertListener interface, and each delivery type, such as email or a webhook, implements it.

<!-- relationships:end -->
