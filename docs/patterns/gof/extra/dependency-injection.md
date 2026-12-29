---
title: Dependency Injection
description: "Dependencies are handed in, never built inside"
area: gof-extra
owner: Oleksandr Derechei
tags: [low-level-design, decoupling, testability, composition]
status: stable
aliases: [DI, IoC, inversion of control, constructor injection, IoC container]
solves: [I cannot unit test this class because it opens a real database connection inside, my tests send real emails and hit the network and I cannot stop them, swapping the payment provider means editing every class that touches it, my tests break at midnight because the code calls the system clock directly, every class builds its own collaborators and I have no seam to fake anything]
asks: [How do I pass a class its database client and clock from outside instead of having it call new?, What is the technique where objects receive their collaborators as arguments and one startup location wires everything together?, How do I give my code the parts it needs so I can use pretend ones when testing?, Should we wire the object graph by hand in a composition root or use a reflection-based container?]
---

# Dependency Injection

An object receives its collaborators from the outside instead of building or looking them up itself — so what it talks to becomes a decision made by whoever assembles it.

## What it is
<!--meta block=description-->

A class that builds its own database client or payment client cannot be tested without it and cannot swap vendors without an edit to working code. Dependency injection passes the object its dependencies instead: the class declares what it needs, usually as an interface, and an outside party supplies the instance. Construction moves to one assembly point, the composition root, so the class stays unaware of which implementation it gets.

## Explained
<!--meta block=explain-->

Dependency injection means a class receives the things it needs, such as a database client or a clock, from outside instead of creating them itself. One place, usually where the app starts and called the composition root, builds every object and wires them together. Choose it over building collaborators inside the class when they vary, such as real in production and fake in test, or one vendor against another. A swap is then a wiring change, not an edit to working code. Prefer handing a dependency in over looking it up in a [service locator](service-locator.md), which hides what the class needs and fails only when the lookup runs. Wire by hand in a typed language, or generate the wiring at build time, and a missing piece fails the build. A container that resolves bindings by reflection at run time may fail only on first use, so check its bindings at boot.

- **Assembly layer.** A reflective container hides the concrete type and slows large startups, so wire by hand until the graph is big.
- **Wide constructors.** A constructor with ten parameters means the class does too much, so split it.
- **Over-injection.** Passing a constant or a pure function only widens the constructor, so inject only what varies.

**Example.** An order service creates its own payment client, so a test of it would charge a real card. Injecting a PaymentClient interface lets the test pass a fake that records 1 charge of 40 dollars and returns success, with no network call. In production the composition root passes the real client. The cost is that the constructor now takes 4 arguments (payments, mailer, clock, repository), and a reader of the service no longer sees which payment client runs without opening the root. If the list reaches ten, split the service.

## How it works
<!--meta block=structure-->

```mermaid caption="Who builds a dependency, and who only uses it? The composition root builds the real one and hands it in; the client knows only the port, so a test can hand in a fake."
flowchart LR
    A["Composition Root"]
    C["Client"]
    P["Port (interface)"]
    D["Concrete Dependency"]
    F["Test Fake"]
    A -->|builds| D
    A -->|injects| C
    C -->|depends on| P
    D -.implements.-> P
    F -.implements.-> P
```

## Variations
<!--meta block=variations-->

- **Constructor injection** — Dependencies are passed as constructor arguments. The object is complete once built, and its dependency fields can be read-only — the default choice for required collaborators.
- **Setter / property injection** — Dependencies are assigned after construction through setters or public fields. Useful for optional or reconfigurable collaborators, at the cost of a half-built window.
- **Method / parameter injection** — A dependency is handed to the single method that needs it rather than stored on the object. Keeps short-lived collaborators out of long-lived state.
- **Interface injection** — The client exposes an injector method that a framework calls to supply the dependency. Rare today, common in older container-driven frameworks.
- **Dependency injection (DI) container, also called an IoC container** — A framework resolves and wires the whole object graph from registered bindings, rather than you writing the wiring by hand.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **A class no longer builds the things** it depends on, so you can swap in a different implementation without editing the class.
- **Testing gets easy**: hand in fakes or mocks instead of the real services.
- **All the wiring lives in one place** with explicit registrations, the composition root, so the full object graph is easy to read and review; scanning or a container that hides bindings weakens that.
- **Nudges each class to depend on interfaces** rather than concrete types, keeping it focused on its own behavior.

### Cons
<!--meta polarity=con-->

- **Because objects are built elsewhere**, it takes more digging to see what a class actually runs against.
- **Reflection-based containers hide which type is bound**, take time to learn, and surface wiring errors only at runtime. Compile-time generation such as Dagger, or a check at startup, moves those errors to the build or boot.
- **Injecting too much** hides a design smell — a ten-parameter constructor means the class is doing too much.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A class leans on something external** — a database, a clock, an HTTP client, or another service.
- **You want to unit-test a class** on its own, feeding it stand-in test doubles.
- **The same class must run against different implementations** — production versus test, or one vendor versus another.

### Avoid when
<!--meta polarity=avoid-->

- **The dependency is a simple, fixed value** that has no reason to ever change.
- **Wiring a tiny script through a container** costs more ceremony than it saves.
- **The collaborator is a pure, predictable function** that never needs swapping out.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **An injected clock for expiry logic** — A coupon class checks whether a coupon has expired. Hand it a Clock interface instead of reading the system time inside. Your test passes a clock fixed one second past expiry, so the expiry branch runs every time with no waiting. The composition root wires the system clock once, so production code never changes for the test.

  ```typescript
  interface Clock { now(): Date }

  class Coupon {
    constructor(private expiresAt: Date, private clock: Clock) {}
    isExpired(): boolean {
      return this.clock.now() > this.expiresAt;
    }
  }

  // test: a fixed clock, one second past expiry
  const at = new Date("2025-01-01T00:00:00Z");
  const fixed: Clock = { now: () => new Date(at.getTime() + 1000) };
  new Coupon(at, fixed).isExpired(); // true, every run
  ```

- **A vendor swap that changes one binding** — A notification service sends mail through a Mailer interface. To move to a second mail vendor, you write one new adapter and change one binding in the composition root. The service's own code and tests stay untouched, so only the adapter needs new tests. This is how [hexagonal](../../architecture/hexagonal.md) adapters reach the core.

- **Method injection for per-request context** — A long-lived report builder needs the current request's user for one call. Pass that context to the one method that needs it rather than storing it on the object. The builder then holds no stale request state, so you can share one instance across requests.

- **Container bindings checked before traffic** — Your object graph has grown large, so you adopt a container. Resolve every binding at startup, or generate the wiring at compile time as Dagger does. A missing binding then fails the build or the boot, not the first request that needs it.

### Bad
<!--meta polarity=bad-->

- **Looking the client up from inside the class** — A class fetches its payment client from a registry inside a method, and its constructor declares nothing. A reader cannot see what the class needs. A missing registration fails only when that method runs, which can be in production. Pass the client in instead of reaching for a [service locator](service-locator.md).
- **A ten-parameter constructor fed by a container** — A checkout class takes ten injected collaborators. Injection did not cause the bloat; it exposed it, because the class does too much. Letting a container fill all ten hides the smell instead of fixing it. Split the class along its jobs before it becomes a [God Object](../../../hazards/god-object.md), a class that owns everything.
- **Injecting a constant or a pure function** — A tax calculator takes a provider whose only job is to return a fixed rounding precision, plus an interface that wraps a pure formatting function. Neither has a reason to vary, so each only widens the constructor and adds a fake to every test. Pass the constant as a value and call the function directly.
- **A reflective container for a tiny script** — A small nightly job wires three objects through a container that resolves bindings by reflection. The registrations cost more ceremony than the three lines they replace. A missing binding now fails only at run time, mid-job. Build the three objects by hand where the job starts, so the wiring reads top to bottom.

## Use cases
<!--meta block=usecases-->

- **A class that talks to a database, a clock or an HTTP client** — You want to unit-test it on its own. Hand each collaborator in, so the test passes a fake and never touches the real service.
- **A class that calls a global instance or a static method** — A test cannot substitute the hidden dependency. Hand the instance in instead, so the constructor declares what the class needs and a test can pass its own.
- **One class that must run against production and test, or against two vendors** — Bind the implementation in the composition root. A swap is then a wiring change, not an edit to working code.
- **A caller that needs one of several algorithms** — Inject the algorithm as a strategy instead of building it inside the caller. Changing the algorithm then means changing one binding, and the caller stays untouched.
- **Collaborators that must be singleton, pooled or per-request** — State each lifetime once, in the composition root. No class then decides for itself how often its collaborator gets built.
- **A UI component subtree that shares one service** — Provide the service at the subtree's root, so each component receives it instead of building it. This is the provider variant, injection scoped to a component subtree.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — constructor injection with a composition root"
interface Clock { now(): Date }
interface Mailer { send(to: string, body: string): Promise<void> }

// The service names what it needs, but never constructs it.
class ReminderService {
  constructor(
    private readonly clock: Clock,
    private readonly mailer: Mailer,
  ) {}

  async remind(user: string): Promise<void> {
    const stamp = this.clock.now().toISOString();
    await this.mailer.send(user, `Reminder generated at ${stamp}`);
  }
}

// Real implementations, defined once.
const systemClock: Clock = { now: () => new Date() };
const consoleMailer: Mailer = {
  send: async (to, body) => console.log(`-> ${to}: ${body}`),
};

// Composition root: the one place that wires the real graph together.
const service = new ReminderService(systemClock, consoleMailer);

// A test swaps in doubles — no wall clock, no side effects.
const frozenClock: Clock = { now: () => new Date("2026-01-01T00:00:00Z") };
const sent: string[] = [];
const captureMailer: Mailer = { send: async (_to, body) => void sent.push(body) };
const underTest = new ReminderService(frozenClock, captureMailer);
```

## In the wild
<!--meta block=wild-->

- **Spring Framework** — 7.0, 2025; the ApplicationContext wires beans declared with `@Component` or `@Bean`, and its docs recommend constructor injection. {#wild-spring}
- **Angular** — current; a hierarchical injector serves what `inject()` asks for, from providers set at bootstrap, on a route or on a component. {#wild-angular}
- **Dagger** — Dagger 2, current; generates the wiring from `@Inject` and `@Module` at compile time, so a missing or cyclic binding fails the build. {#wild-dagger}
- **ASP.NET Core** — built-in container since 2016; transient, scoped and singleton lifetimes, and scope validation in Development rejects a singleton holding a scoped service. {#wild-aspnet-core}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Binding lifetime / scope** — Each registration declares how long an instance lives — transient (new per resolution), scoped/per-request, or singleton. The wrong choice is a common DI misconfiguration: a singleton holding a per-request dependency leaks state across requests.
- **Composition root placement** — The single point where the graph is wired. Keeping it at the application entry point (not scattered into libraries) determines whether wiring stays reviewable.
- **Registration strategy** — Explicit per-type bindings versus assembly/classpath scanning that auto-registers by convention. Scanning cuts boilerplate but makes it harder to see what is actually bound.

### Signals to watch
<!--meta polarity=signal-->

- **Container startup / resolution time** — Time to build the graph at boot (or first resolution for lazy graphs). A large graph resolved eagerly shows up as slower cold start.
- **Unsatisfied-dependency errors** — Count of runtime resolution failures — a binding is missing or ambiguous. Compile-time DI surfaces these at build instead.
- **Captive-dependency / scope-mismatch reports** — A longer-lived object holding a shorter-lived one. Count the scope-validation errors the container reports at build or startup; any is a captive dependency, which otherwise shows as stale or cross-request state. If the container cannot validate, add a test that checks every singleton's constructor parameters against their registered lifetimes.
- **Constructor parameter count** — Count the parameters of each class under review; a count near ten means the class does too much, so split it.

### Failure modes under load
<!--meta polarity=failure-->

- **Captive dependency** — A singleton captures a scoped or transient dependency; the short-lived object never gets released or refreshed, leaking state or connections across requests. Give the holder the same or a shorter lifetime than what it holds, or inject a factory and resolve the short-lived object on each use.
- **Runtime resolution error** — With reflection/runtime containers, a missing or ambiguous binding fails when the object is first resolved — often deep in a request path rather than at startup.

### Readiness checklist
<!--meta polarity=check-->

- Every dependency has exactly one unambiguous binding, verified at startup or build time
- Lifetimes are deliberate: no singleton captures a scoped or transient dependency
- Composition root lives at the entry point, not scattered through libraries
- The concrete graph a class runs against can be traced from the registrations alone

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Creation](../../../themes/object-creation.md) — Pass an object its dependencies instead of letting it create or find them. {#fluency-object-creation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Hexagonal](../../architecture/hexagonal.md) — Adapters are injected into the core's ports
- [Dependency Inversion Principle](../../../principles/dependency-inversion.md) — The wiring-time mechanism that realises dependency inversion.
- [Convention over Configuration](../../../principles/convention-over-configuration.md) — Autowiring is dependency injection steered by convention
- [Abstract Factory](../creational/abstract-factory.md) — A whole factory family is a collaborator worth handing in, so the client never picks a family itself
- [Strategy](../behavioral/strategy.md) — A swappable algorithm is a typical thing to inject, so the caller never builds it
- [Composition over Inheritance](../../../principles/composition-over-inheritance.md) — Injection supplies the collaborator that composition holds
- [Frontend Architecture](../../../themes/frontend-architecture.md) — Frontend providers are its look-up cousin for a component subtree

**Alternative to**

- [Singleton](../creational/singleton.md) — A global instance vs. handing the instance in
- [Service Locator](./service-locator.md) — Push dependencies in vs. pull them from a registry
- [Monostate](./monostate.md) — Explicit collaborator vs. instances secretly sharing static state
- [Currying](../../functional/currying.md) — A curried function closes over what a constructor would take
- [Factory Method](../creational/factory-method.md) — Subclass and override when creation sits inside shared logic

**Has variant**

- [Provider](../../frontend/provider.md) — The provider pattern is dependency injection (DI) scoped to a user interface (UI) component subtree

**Prevents**

- [God Object](../../../hazards/god-object.md) — Collaborators listed in the constructor show in review when a class depends on too much
- [Improper Instantiation](../../../hazards/improper-instantiation.md) — One place that states whether a collaborator is a singleton, pooled or per-request
- [Static Cling](../../../hazards/static-cling.md) — Turns a hidden static dependency into a declared one a test can substitute

<!-- relationships:end -->
