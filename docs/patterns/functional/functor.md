---
title: Functor
description: A type you can map a function over
area: functional
owner: Oleksandr Derechei
tags: [low-level-design, composition, abstraction, transformation]
status: stable
aliases: [fmap, mappable, map over a container]
solves: ["I unwrap the value, change it, then wrap it back up again at every single call site", transforming something that might be missing means an if-null branch before every operation, each of my container types spells apply-a-function-to-the-contents differently, I want to change what is inside a collection without hand-writing a loop that rebuilds it, my helper only works on arrays and I have to duplicate it for the optional version]
asks: ["How do I apply a plain function to a value inside an Option, list or promise without opening it?", What is the functional programming name for any wrapper that supports map and keeps its own shape?, How do I change the thing in a box without taking it out or checking whether the box is empty?, "Which laws, identity and composition, must the map method on my own generic Result type obey?"]
---

# Functor

A functor is any wrapped value, such as a list, an optional, a future or a parse result. An ordinary function reaches inside and transforms its contents through one `map` operation, so the caller never unwraps it by hand.

## What it is
<!--meta block=description-->

Transforming a value trapped in a container means checking every case first, whether the array is empty, the option is None or the promise has settled, then re-wrapping the result. A functor is a container with a map operation. Map applies your plain function to what is inside and returns the same kind of container, so you write the empty and missing checks once, inside map.

## Explained
<!--meta block=explain-->

You transform the value without opening the container. An array and an optional value are functors, and a promise is one only for callbacks that return plain values; the word names a shape, not one class. Without it you repeat the unwrapping and re-wrapping at every call site. Two laws keep map trustworthy: mapping the identity function changes nothing, and mapping f then g equals one map of both. Choose it over unwrapping and checking by hand when the value may be missing, late or many, and you want to transform it without repeating that check in every step.

- **Nested containers.** A function that itself returns a container gives one inside another, so use flatMap, which flattens them (see [monad](monad.md)).
- **No combining.** Map cannot join two separate containers, so use zip or an applicative, which applies a wrapped function to wrapped values.
- **Unchecked laws.** Most type systems skip them, so test them for your own type.
- **Per-type interface.** A shared Functor interface needs higher-kinded types, generics over the container itself, so Java and TypeScript still define map on each type.

**Example.** A user lookup returns an Option, which holds a user or nothing. You write find(id).map(u => u.name).map(s => s.trim()). If the user is missing, both steps are skipped and the result is nothing, so you wrote no null checks. Now you want the email, and a function emailOf(user) itself returns an Option. Mapping it gives an Option of an Option, which no later step can use directly. You switch that step to flatMap, which flattens it to one Option. The cost is that the chain now mixes map and flatMap, and you must pick the right one at each step.

## How it works
<!--meta block=structure-->

```mermaid caption="What does map do with a full container and an empty one? A full Option runs f inside and comes back as an Option; an empty one skips f and passes through unchanged."
flowchart LR
    In["Option of A"] --> Chk{"Some or None?"}
    Chk -->|"Some(a): run f(a)"| Out["Some(f(a)): Option of B"]
    Chk -->|"None: skip f"| Empty["None: Option of B"]
```

## Variations
<!--meta block=variations-->

- **Covariant functor** — The default direction: `map` turns a `Functor<A>` and a function `A => B` into a `Functor<B>`. This is what `Array.map` and `Option.map` do. `Promise.then` behaves this way only for callbacks that return a plain value; see the production failure modes.
- **Contravariant functor** — `contramap` runs the other way: a function `B => A` becomes a transformation over `Functor<A>`, so the functor wraps consumers rather than producers. Encoders, predicates, and comparators are typical contravariant functors.
- **Bifunctor** — Maps two independent type parameters at once, each with its own function — a `Result<E, A>`'s error and success channels can be transformed separately with `bimap`.
- **Applicative functor** — Adds the ability to apply a wrapped function to a wrapped value, so two independently-wrapped values can be combined — something plain `map` alone cannot do.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One vocabulary** — `map` — works across arrays, optionals, futures, results, and any other lawful container.
- **Preserves the surrounding structure automatically**: map an array and get an array back, same length, same order.
- **The identity and composition laws** make chained maps predictable and safe to refactor or fuse, provided the mapped functions are pure.
- **Keeps unwrapping and rewrapping logic in one place** instead of scattered through every caller.

### Cons
<!--meta polarity=con-->

- **Cannot flatten or sequence** — `map` applies one unary function to what is inside, so it cannot flatten a nested wrapper, and dependent steps need `flatMap` (a monad).
- **Cannot combine two separately-wrapped values** with `map` alone; that needs an Applicative.
- **The functor laws are not enforced by most type systems**, so a "map" that silently breaks them still type-checks.
- **Without higher-kinded types (generics over the container itself)**, the interface has to be written again for each type instead of shared.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You are transforming a value** that lives inside a list, optional, future, or similar context, and want to avoid manually unwrapping it first.
- **You are designing a small, generic library** and want the leanest lawful interface before reaching for Applicative or Monad.
- **You want callers to combine your type** with ordinary functions using one familiar method name instead of bespoke conversions.

### Avoid when
<!--meta polarity=avoid-->

- **The transformation also needs to flatten** a nested wrapper or run steps that depend on each other's result — that is a Monad's job.
- **You need to combine two independently-wrapped values** into one — reach for an Applicative instead.
- **The type has no real "contents" to transform**; forcing a map onto it adds ceremony without benefit.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Transform a list and keep its shape** — You turn an array of prices into display strings with one map. The result is an array of the same length and order, so code that pairs it back by index keeps working. You wrote no loop and no push, so there is no index bookkeeping to get wrong.

  ```typescript
  const prices: number[] = [4.5, 12, 0.99];
  const labels = prices.map(p => '$' + p.toFixed(2));
  // labels has 3 items, in the same order as prices
  ```

- **Fuse two maps when you refactor** — The composition law says map(f) then map(g) equals one map of g after f. So you rewrite xs.map(f).map(g) as xs.map(x => g(f(x))) and drop one pass and one intermediate collection, with the same result, provided both functions are pure. Rust's Iterator::map does this for you: its lazy adapters run a chain of maps in a single pass.

- **Transform a success value and leave the error alone** — A parse step returns a Result that holds a value or an error. You map the value to the type the next step wants. If the parse failed, map skips your function and passes the error through untouched. Every later step stays free of error checks until the one place that reads the outcome.

- **Give your own container a lawful map** — You write a small generic library type and expose map as its first operation. Callers then use ordinary functions on it instead of learning a bespoke conversion. Most compilers will not check the laws, so test both for your type: map(x => x) returns an equal value, and map(f).map(g) equals map(x => g(f(x))). A map that passes them stays safe to chain and refactor.

### Bad
<!--meta polarity=bad-->

- **Map a function that returns a container** — You map emailOf(user), which itself returns an Option, over an Option of a user. The result is an Option of an Option, and no later step can use it directly. Map never flattens, by design. Use flatMap for a step whose function returns a container, which is the monad's job.
- **Combine two wrapped values with map** — You hold an optional price and an optional quantity and want their product. Map applies one function to one container, so it cannot join the two. Nesting one map inside the other leaves you with a wrapper inside a wrapper. Use zip or an applicative, which applies a wrapped function to wrapped values.
- **Hide a side effect in a lazy map** — You log or write inside the function you pass to a lazy map, such as Rust's Iterator::map. The function runs only as elements are pulled, so if nothing consumes the chain, the write never happens. Fusing such maps also changes when the effects run. Keep mapped functions pure and run effects where you consume the result.
- **Force a map onto a type with no contents** — You add map to a class that has no type parameter for a value it holds, only to match a familiar interface. Your function has nothing inside to change, so callers learn a method that does no work. You pay the ceremony and get no reuse back. If the type is not generic over a value it holds, leave map off and give it the operations it needs.

## Use cases
<!--meta block=usecases-->

- **A lookup that may find nothing** — A handler reads a user, a setting or a cache entry that may be missing. You chain the transforms with map on the optional value. A missing value skips every step, so the handler carries no null checks between steps.
- **A call that can fail with an error** — A step returns a value or an error, as a Result or Either. You map the success value and the error passes through. When you must also reshape the error, a bimap transforms each channel with its own function.
- **A value that arrives later** — A request returns a promise. You transform its eventual value with a callback that returns a plain value. If the callback returns a promise, treat that step as flatMap, not map.
- **A long chain over a large collection** — A batch job reshapes many records through several steps. An eager map, such as Array.map, builds a new array at every step. Lazy maps over an iterator, such as Rust's Iterator::map, run the whole chain in one pass with no intermediate collection.
- **Building a comparator or encoder from an existing one** — You already have a comparator for strings and need one for users sorted by name. Contramap runs the other way: it adapts a consumer by mapping its input first, so you reuse the string comparator through a user-to-name function.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a Box functor, plus the laws it should satisfy"
interface Functor<T> {
  map<U>(f: (value: T) => U): Functor<U>; // not Box<U>: no higher-kinded types
}

class Box<T> implements Functor<T> {
  constructor(private readonly value: T) {}

  map<U>(f: (value: T) => U): Box<U> {
    return new Box(f(this.value)); // transform inside, keep the shape
  }

  unwrap(): T {
    return this.value;
  }
}

const result = new Box(21)
  .map((n) => n * 2)
  .map((n) => `answer: ${n}`);

console.log(result.unwrap()); // "answer: 42"

// Functor laws, spot-checked at runtime:
function id<T>(x: T): T { return x; }
console.log(new Box(5).map(id).unwrap());                        // 5 — identity
console.log(new Box(5).map((n) => n + 1).map((n) => n * 2).unwrap());
console.log(new Box(5).map((n) => (n + 1) * 2).unwrap());        // same — composition
```

## In the wild
<!--meta block=wild-->

- **Haskell Functor typeclass** — Haskell 98 standard; fmap maps lists, Maybe and Either; the Glasgow Haskell Compiler (GHC) can generate instances. {#wild-haskell-functor}
- **java.util.Optional** — Java 8, 2014; map turns a null result into an empty Optional, which breaks the composition law: fusing two maps can change behaviour. {#wild-java-optional}
- **Rust Option and Iterator** — Rust 1.0, 2015; Option::map transforms the value inside Some, and Iterator::map is a lazy adapter. {#wild-rust-option}
- **Typelevel Cats Functor** — Scala, 1.0 in 2017; one Functor type class shared by every container through higher-kinded types, with laws tested by cats-laws. {#wild-cats-functor}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Eager or lazy map** — Whether each map in a chain materializes a new container immediately or defers into a fused pipeline that runs once per element. Eager is simpler to reason about; lazy avoids intermediate allocations but changes when the mapped functions actually execute. Switch to lazy when profiling shows a chain of n stages over m elements allocating n×m intermediate items that show up in garbage collection time.

### Failure modes under load
<!--meta polarity=failure-->

- **Impure functions break map fusion** — Rewriting .map(f).map(g) as one map of the composition is only safe under the composition law. If f or g logs, counts, or mutates, the fused version interleaves those effects differently and behavior silently changes.
- **Intermediate copies in long chains** — With an eager map, every stage over a large collection builds a full new collection. Memory and garbage collection cost grow with chain length times collection size. Watch allocation rate and pause time in a heap profile.
- **Map-shaped APIs that do more than map** — An operation that also flattens or filters violates structure preservation. JavaScript Promise.then collapses a returned promise instead of nesting it, so refactors that assume the functor laws quietly change behavior.

### Readiness checklist
<!--meta polarity=check-->

- Property-test the identity and composition laws for every hand-written map; no mainstream type system checks them for you.
- Keep functions passed to map pure — move logging, counters, and mutation to an explicit iteration step.
- In hot paths, use a lazy pipeline or hand-fuse long map chains so large collections are not copied at every stage.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Functional Programming](../../themes/functional-programming.md) — Apply a plain function inside a wrapper without unwrapping it. {#fluency-functional-programming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Pipeline / Composition](./pipeline.md) — map turns a stage into a lawful, fusable step
- [Immutability](./immutability.md) — map returns a new wrapper, never touching the original
- [Currying](./currying.md) — A curried map is the transformer waiting for its container
- [Lens / Optics](./lens-optics.md) — Optics generalize map to nested, many-focus targets

**Generalizes**

- [Monad](./monad.md) — Every monad is a functor with more structure

<!-- relationships:end -->
