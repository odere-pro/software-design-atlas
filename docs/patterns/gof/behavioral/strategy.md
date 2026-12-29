---
title: Strategy
description: Swaps an algorithm's implementation at runtime
area: gof-behavioral
owner: Oleksandr Derechei
tags: [low-level-design, polymorphism, extensibility, composition]
status: stable
aliases: [Policy, swappable algorithm, pluggable behavior, replace conditional with polymorphism]
solves: [adding a new export format means editing a giant switch statement, this one method has a branch for every payment provider we support, I want to A/B test two ranking algorithms without forking the code, I cannot test the discount rules without spinning up the whole checkout, a customer wants their own pricing rule and I do not want their special case in our core code]
asks: [How do I let the caller choose between several interchangeable ways to calculate shipping cost?, What is the design pattern that puts each branch of a conditional in its own class behind one interface?, How can my program pick one of many ways to do the same job while it is running?, "Should I replace a carrier-type switch with a map of functions, or with classes implementing a common interface?"]
---

# Strategy

Wraps a family of interchangeable algorithms behind one interface. A program can then swap which one it runs at runtime, without touching the code that calls it.

## What it is
<!--meta block=description-->

One method keeps growing a switch over a mode or type, and every new variant means editing it and risking the others. Strategy moves each branch behind a common interface as its own class or function. The caller holds one and can swap it at run time, so behavior follows a setting or a request without branching at the call site.

## Explained
<!--meta block=explain-->

A strategy is one interchangeable way of doing a job, behind a single interface. The calling object receives it from outside and calls it without knowing which one it has. Each branch of what used to be one growing switch becomes its own class or function. A new variant is then a new class, function or map entry, and the tested method stays untouched. Choose it when the variants are truly interchangeable, more will arrive, and the choice belongs to whoever uses the code. With two fixed variants, a plain if reads better. Where your language has first-class functions, pass a function or keep a map of them, which gives the same extension with less code.

- **Volume and indirection.** Each trivial branch becomes a named piece with its own wiring, and the reader must follow a reference to see what ran.
- **Hidden choice.** Log the chosen variant name on each call, so you can see which one ran.
- **Caller must pick.** The caller needs enough knowledge to choose, so give it a default and one place that decides.

**Example.** A shop computes shipping with a switch on carrier: flat rate, weight-based and express. Adding a fourth carrier means editing and retesting that method, which puts the other three at risk. With strategies, each carrier is a function that takes the order and returns a price, kept in a map keyed by carrier name. A new carrier is one entry and one test. If the switch was over an enum, plain string keys lose its compile-time check, so a wrong name fails at run time. Keys typed as a union of the carrier names keep that check for calls in code.

## How it works
<!--meta block=structure-->

```mermaid caption="Who picks the algorithm, and who calls it? The client picks a strategy and hands it to the context (Checkout) through the constructor or use(). Checkout calls price() without knowing which one it holds, and use() swaps it at run time."
classDiagram
    class Client
    class Checkout {
      -strategy: PricingStrategy
      +use(next)
      +total(subtotal)
    }
    class PricingStrategy {
      <<interface>>
      +price(subtotal)
    }
    class ListPrice
    class MemberPrice
    Client --> Checkout : new Checkout(s), later use(s)
    Client ..> PricingStrategy : picks one
    Checkout o-- PricingStrategy : holds, calls price()
    PricingStrategy <|.. ListPrice : implements
    PricingStrategy <|.. MemberPrice : implements
```

## Variations
<!--meta block=variations-->

- **Function strategies** — In languages with closures, a strategy is just a function passed in. The function needs no interface or extra class, only the right signature.
- **[Null Object](../extra/null-object.md) default** — A do-nothing strategy stands in when none is configured, so callers never have to branch on a missing one.
- **Strategy registry** — Register named strategies in a map and select one by key from config, a feature flag, or the request itself.
- **Policy-based design** — Bind the strategy at compile time through templates or generics that the compiler specialises per type. You trade runtime flexibility for calls the compiler can inline. Where generics are erased, the call still dispatches at run time.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Switch between algorithms while the program runs**, without changing the code that calls them.
- **Replaces one sprawling if/switch** with small, single-purpose units.
- **Each algorithm is isolated**, so you can test it on its own.
- **Add a new algorithm** without editing the existing ones (open for extension).

### Cons
<!--meta polarity=con-->

- **More types and indirection** than a simple inline branch, which is overkill when there are only two trivial cases or the set never grows.
- **The caller has to know enough** to pick the right algorithm.
- **Algorithms that share data** need a common context object, or awkward parameter passing.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You have several interchangeable ways** to do one job and choose between them while running.
- **Growing kind-based branching** — a method is turning into a growing `switch` or `if/else` over a "kind" or "mode".
- **You want to add new behaviors** without editing the code that invokes them.

### Avoid when
<!--meta polarity=avoid-->

- **There is only one algorithm**, or two that will never grow into more.
- **The variants differ only in a single constant** — pass a parameter instead.
- **The behavior really tracks an object's lifecycle changes** — that is State, not Strategy.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Shipping prices kept as one function per carrier** — Your shop prices flat rate, weight-based and express shipping in one switch. Move each carrier into a function in a map keyed by name. A fourth carrier is then one entry and one test, and the other three stay untouched. Throw a clear error on an unknown key, because a typo now fails at run time.

  ```typescript
  type Pricer = (o: Order) => number;
  const carriers = new Map<string, Pricer>([
    ["flat", () => 5],
    ["weight", (o) => o.kg * 2],
    ["express", (o) => 15 + o.kg * 3],
  ]);
  function shipping(o: Order, name: string): number {
    const price = carriers.get(name); // a Map has no inherited keys
    if (!price) throw new Error(`unknown carrier ${name}`);
    return price(o);
  }
  ```

- **Rate-limit algorithm chosen per endpoint** — A [rate limiter](../../../designs/design-rate-limiter.md) runs Token Bucket on one endpoint and Sliding Window Log on another. Both sit behind one interface, so the calling code does not change when you swap them. Each algorithm lives in its own unit with its own tests, so a fix to one leaves the other untouched.

- **Sort order passed in by the caller** — Java's \`Comparator\` hands the ordering to one sort routine as an object. The methods \`Collections.sort\`, \`Arrays.sort\` and \`Stream.sorted\` therefore handle any order you supply. You compose new orders with \`comparing\`, \`thenComparing\` and \`reversed\`, so a new order needs no new class.

- **A do-nothing default when none is set** — Configure a [null object](../extra/null-object.md) as the default strategy where doing nothing is a correct result. Callers then call it every time and never branch on a missing one. Log when the default runs, so a missing config shows up instead of passing unseen.

### Bad
<!--meta polarity=bad-->

- **An interface for two cases that never grow** — You wrap a yes-or-no choice in an interface and two classes. Each trivial branch now needs its own type and wiring. The reader follows a reference to see what ran. A plain if reads better when the set is fixed.
- **Strategies that differ only in a constant** — [Connect Four](../../../designs/connect-four.md) checks four directions whose bodies differ only in step values. Four strategy classes would copy one loop four times. Pass the step as a parameter instead, because the variation is data, not behavior.
- **Swapping strategies to follow a lifecycle** — An order acts differently once placed, paid and shipped. Model that with strategies, and every caller must know when to swap the next one in. The transition rules spread across the code. Use [State](state.md), where the object changes its own behavior as it moves.
- **A choice you cannot see** — The strategy is picked from config, and no log records which one ran. A wrong price then gives you no clue which variant produced it. Log the variant name on each call, and keep the choice in one place with a default.

## Use cases
<!--meta block=usecases-->

- **Pricing with a growing set of rules** — Your [parking lot](../../../designs/parking-lot.md) charges a flat hourly rate today. Keep a plain if when a second fixed rule arrives. Use a pricing strategy once more rules keep coming, so you add the extra types only when there are enough rules to need them.
- **Picking which elevator car answers** — The dispatch rule in an [elevator](../../../designs/elevator.md) system is an interchangeable algorithm. Choose it in one place that decides, so you can change the rule without touching the code that moves cars.
- **One login flow, many providers** — Passport.js registers local, OAuth and JSON Web Token (JWT) logins as strategies with \`passport.use()\`. Each route names its strategy in \`passport.authenticate(name)\`, and Passport runs it through one interface. A new provider needs a registration and its own routes, with no change to Passport or to the existing routes.
- **Behavior chosen by a config key or flag** — Someone flips a [feature flag](../../distributed/routing/feature-flag.md) or sets a config value. Behavior then changes with no edit to the code that calls it. Register named strategies in a map and select one by key. Fail with a clear error on an unknown key, because a wrong key now fails at run time.
- **Plug-ins for a core system** — In a [microkernel](../../architecture/microkernel.md), each plug-in is a swappable strategy for the core. You add a plug-in without editing the core that calls it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — swappable pricing strategies"
interface PricingStrategy {
  price(subtotal: number): number;
}

// Interchangeable algorithms behind one interface
const listPrice: PricingStrategy = { price: (s) => s };
const memberPrice: PricingStrategy = {   // 20% off the part above 50
  price: (s) => (s <= 50 ? s : 50 + (s - 50) * 0.8),
};

class Checkout {
  #strategy: PricingStrategy;

  constructor(strategy: PricingStrategy) {
    this.#strategy = strategy;
  }

  use(next: PricingStrategy): void {   // swap at runtime
    this.#strategy = next;
  }

  total(subtotal: number): number {
    return this.#strategy.price(subtotal);
  }
}

const cart = new Checkout(listPrice);
cart.use(memberPrice);   // now the tiered member price
cart.total(100);         // => 90
```

## In the wild
<!--meta block=wild-->

- **java.util.Comparator** — Java 1.2 (1998); one sort routine takes any ordering passed in. Since Java 8, `comparing` and `thenComparing` build orderings without a new class. {#wild-java-comparator}
- **Passport.js** — current; each login provider is a strategy registered with `passport.use()` and picked by name in `passport.authenticate()`. {#wild-passport}
- **Envoy** — current; a cluster's `lb_policy` picks round robin, least request, ring hash or Maglev from config, with no change to the callers. {#wild-envoy-lb-policy}
- **Apache Kafka producer** — current; `partitioner.class` plugs in any `Partitioner` implementation to choose each record's partition. {#wild-kafka-partitioner}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **How the strategy is chosen** — Passed in by the caller, picked from config, or selected by a registry keyed by name. A registry fits when the set grows.
- **Interface width** — One method or several. A one-method strategy can be a plain function.
- **Stateless or stateful** — A stateless strategy can be shared across threads. A stateful one needs one instance per use.
- **Default strategy** — What runs when none is chosen, and whether a missing choice is an error.

### Signals to watch
<!--meta polarity=signal-->

- **Strategy count** — Number of implementations. Ones that differ only in a constant suggest data would do instead of classes.
- **Branches left on the type** — if or switch statements elsewhere that still test which strategy is in use mean the abstraction leaks.
- **Selection logs** — Which strategy ran for each call, so a surprising result traces to a choice.
- **Per-strategy latency** — Timing grouped by strategy, since they may differ in cost.

### Failure modes under load
<!--meta polarity=failure-->

- **Leaky interface** — One strategy needs an argument the others ignore and the interface grows a parameter for it.
- **Wrong choice at run time** — The selection rule picks a strategy for an input it was not made for. Test the selector on its own.
- **Shared mutable state** — A stateful strategy is reused across threads and corrupts its own fields.
- **Strategy for two cases** — A class hierarchy exists for two variants that a flag would handle, adding files with no gain.
- **Unknown strategy name** — A configured name is missing from the strategy map, so the lookup fails at run time. Look it up with a clear error and test that every configured name exists.
- **Swapped shared context** — One request calls use() on a context other requests share, and its choice leaks into theirs. Pass the strategy per call or build a context per request.

### Readiness checklist
<!--meta polarity=check-->

- Every strategy passes the same contract tests
- The selection rule has its own tests and a default
- Stateful strategies are never shared across threads
- No branch outside the selector tests which strategy is in use, logging and metric tags excepted
- Every configured strategy name resolves to a strategy or fails with a clear error
- A context shared between requests is never re-pointed with use()

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Behavior](../../../themes/object-behavior.md) — Put each algorithm behind one interface and let the client pick. {#fluency-object-behavior}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Null Object](../extra/null-object.md) — A do-nothing strategy is a common default
- [Microkernel / Plugin](../../architecture/microkernel.md) — Plug-ins are swappable strategies for the core
- [Open/Closed Principle](../../../principles/open-closed.md) — The textbook way to be open to new behaviour and closed to modification.
- [Composition over Inheritance](../../../principles/composition-over-inheritance.md) — A direct application: hold a behaviour, do not inherit it.
- [Render Props](../../frontend/render-props.md) — Render props is strategy applied to how a component renders
- [Dependency Injection](../extra/dependency-injection.md) — The strategy is the collaborator handed to the context from outside, which is what injection supplies
- [Liskov Substitution Principle](../../../principles/liskov-substitution.md) — Strategies swap safely only when each honours the same contract

**Alternative to**

- [Template Method](./template-method.md) — Compose an algorithm vs. subclass to fill steps
- [Feature Flag](../../distributed/routing/feature-flag.md) — When the variation is a domain concept, a polymorphic strategy beats a conditional
- [Specification](../../enterprise/specification.md) — A specification is a strategy whose only job is a boolean and that joins with and, or, not.
- [Decorator](../structural/decorator.md) — Decorator wraps and stacks; strategy replaces one algorithm

**Often confused with**

- [State](./state.md) — Swap an algorithm vs. change behavior as state changes
- [Bridge](../structural/bridge.md) — Interchangeable behaviour vs. a permanent split between what and how
- [Command](./command.md) — Swap interchangeable ways of doing one job vs. turn one operation into an object to defer, queue or log

**Prevents**

- [Shotgun Surgery](../../../hazards/shotgun-surgery.md) — Puts each variant, such as a payment type, in one class, so adding one touches one place

**Demonstrated by**

- [Parking Lot](../../../designs/parking-lot.md) — Parking Lot uses a pricing or allocation Strategy only when one flat hourly rule is no longer enough
- [Elevator](../../../designs/elevator.md) — the choice of which car answers is an interchangeable algorithm selected at the boundary and varied independently of its caller
- [Logging Service](../../../designs/logging-service.md) — two interchangeable, swap-at-construction algorithm families is strategy's core move
- [Rate Limiter](../../../designs/design-rate-limiter.md) — the limiter swaps Token Bucket for Sliding Window Log per endpoint with no change to calling code — Strategy's whole point
- [Connect Four](../../../designs/connect-four.md) — Shows when not to use Strategy: four direction checks that differ only in step values need a parameter, not four classes

<!-- relationships:end -->
