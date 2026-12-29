---
title: Lens / Optics
description: A composable getter/setter into nested data
area: functional
owner: Oleksandr Derechei
tags: [low-level-design, composition, immutability, state-management, data-access]
status: stable
aliases: [functional references, optics, getter setter pair, nested immutable update, deep update helper]
solves: [changing one field four levels down means a tower of spread operators I cannot read, I have written the same nested update in a dozen reducers and one of them has a typo, reshaping my state object forced me to fix every place that reaches into it, I want to bump one field inside every element of a nested array without hand-cloning the whole tree, reading a deep value needs a chain of optional checks and writing it needs a full rebuild]
asks: [How do I define a reusable path to a deeply buried field that reads it and returns a changed copy?, What is the functional programming tool that focuses on one part of an immutable record and combines with others?, How do I change one small thing deep inside a big object without changing the original?, "Which abstraction composes typed accessors, with prisms for union cases and traversals for collections, over immutable state trees?"]
---

# Lens / Optics

A lens pairs a getter and a setter for one field into one composable value. Reading or updating a field three levels deep then takes one expression, not nested spreads.

## What it is
<!--meta block=description-->

A lens pairs two functions: get reads one field of a nested structure, and set returns a new structure with that field replaced. Lenses compose, so the lens for `user.address.city` is built once from two smaller ones and reused. A lens replaces the deeply nested spread copies that immutable updates need. Prisms focus on one case of a union type, and traversals focus on many elements at once. Lenses, prisms, traversals and similar accessors are together called optics.

## Explained
<!--meta block=explain-->

A lens is a pair of get and set bound to one path into nested data. Get reads the value at that path. Set returns a new copy of the whole structure with only that value changed, so the original is untouched. Lenses compose, so a lens to the address and a lens to the city join into one lens to the city. Choose a lens over nested spreads when the same deep path is read and updated in many places. Choose it also when the path is picked while the program runs. For one or two levels a plain spread is clearer.

- **Extra concept.** It adds a concept and often a library, though a hand-written lens needs none; use it only for deep paths.
- **Unreadable type errors.** Composed lenses give long type errors, so annotate each lens with its types.
- **Call overhead.** Each call costs a little more than a property access, so measure it on hot paths.
- **Hidden path.** A lens hides a path that a spread shows, so name each one after what it points at.

**Example.** A settings object nests 5 levels deep, down to user.profile.address.geo.city. Updating the city with spreads takes 5 nested spreads, repeated at 7 call sites, so 35 spreads to maintain. Later the address moves from profile.address to profile.location. That is 7 edits with spreads, and one edit to the lens. With the lens, each call site reads set("Lviv", settings) and the structure stays untouched. The cost is one more concept for a newcomer to learn and often a library to add. That cost is not worth it for a flat two-field object.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one lens from S to B, composed of lensA (S to A) and lensB (A to B), read and write? A read goes down; a write rebuilds each level from the bottom up and keeps its other fields."
flowchart LR
    S["S, whole struct"] -->|lensA.get| A["A, nested field"]
    A -->|lensB.get| B["B, deeper field"]
    B -->|apply f| B2["B, new value"]
    B2 -->|lensB.set| A2["A, rebuilt"]
    A2 -->|lensA.set| S2["S, rebuilt"]
    A -->|other fields kept| A2
    S -->|other fields kept| S2
```

## Variations
<!--meta block=variations-->

- **Prism** — Focuses on one case of a union type. `get` returns an optional value, and `set` takes effect only when the case matches. A prism can also build the whole value from the focus alone.
- **Traversal** — Targets zero or more foci at once, such as every element of an array. One update reaches all of them in one pass.
- **Optional (affine traversal)** — Focuses on one target that may be absent, such as an array index, a map key or an optional field. Unlike a prism, an optional cannot build the whole value from the focus alone.
- **Iso** — A lossless, reversible view between two equivalent representations, which never fails. Examples are a wrapped newtype and its raw value, or a tuple and a record.
- **Read-only optics** — Not every optic writes. A getter reads one focus and a fold reads many; both compose with the read-write optics through the same operators. Composing two kinds yields only what both can do. A traversal composed with a getter is a fold, which reads the collection and cannot set anything through it. The loss shows only when you try to write.
- **Concrete pair or function encodings** — Optics can be plain `{ get, set }` objects, as in monocle-ts, or higher-order functions that compose as plain functions. The van Laarhoven encoding writes a lens as a function over a [functor](./functor.md) (a wrapper type with map). It writes a traversal over an applicative, a functor that can also combine wrapped values. The van Laarhoven encoding does not cover prisms and isos. Profunctor optics, functions over a type mapped on both its input and its output, cover every optic kind in one form. Both function encodings are harder to read and debug.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Replaces nested spread copies** with one composed accessor, built once and reused wherever that path is read or written.
- **One update**, view, and modify interface, so call sites do not hard-code the shape of the data.
- **Extends cleanly** to optional (Prism) and multi-focus (Traversal) access under the same composition rules.

### Cons
<!--meta polarity=con-->

- **Extra abstraction** — and often a library — for what a plain field access already does.
- **Composition-type errors**, especially in profunctor encodings, can produce unreadable inferred types.
- **A small per-call overhead**, because each level in the path adds function calls. The copy of each level comes from immutability, and nested spreads make the same copies. Profile hot updates before you drop the lens.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **State is deeply nested** and updated immutably from many places, like a large reducer or app state tree.
- **The same nested path** is read and written from more than a couple of call sites.
- **You want one reusable accessor whose definition** — not every call site — absorbs a future reshape of the data.

### Avoid when
<!--meta polarity=avoid-->

- **The structure is one or two levels deep** — a direct spread is already clear.
- **Mutation is safe and local**, and there is no immutability constraint to satisfy.
- **The team is not fluent in functional composition** and a plain update helper would read better.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One lens for a path that seven call sites write** — A settings tree nests down to user.profile.address.geo.city, and 7 call sites update the city. Compose one lens from smaller ones and have each site call set. When the address moves to profile.location, you edit one lens instead of 7 nested spread copies.

  ```typescript
  type Lens<S, A> = { get: (s: S) => A; set: (a: A, s: S) => S };
  const compose = <S, A, B>(ab: Lens<S, A>, bc: Lens<A, B>): Lens<S, B> => ({
    get: (s) => bc.get(ab.get(s)),
    set: (b, s) => ab.set(bc.set(b, ab.get(s)), s),
  });
  // address lens + city lens = one city lens, built once
  const cityLens = compose(addressLens, cityOfAddress);
  const next = cityLens.set("Lviv", settings); // settings is untouched
  ```

- **A prism on one case of a union** — A payment is a card or an invoice, and only a card has an expiry date. Compose a prism on the card case with a lens to the expiry date. A new date set on a card payment changes that date. The same set on an invoice payment leaves the invoice as it was, instead of adding a field that an invoice does not have.

- **A traversal for every element of a list** — A cart holds a list of lines, and a discount lowers the price on every line. Compose a lens to the list, a traversal over its lines and a lens to the price. One update reaches every price in one pass, and no call site writes a map inside a spread.

- **A lens passed as a value when the path is picked at run time** — An editor picks the field to change at run time. Pass the chosen lens to one generic update function. The function never hard-codes the shape of the data, so adding a field means adding a lens, not another branch.

### Bad
<!--meta polarity=bad-->

- **A lens library for a two-field object** — You add a library and a new concept to update one field of a flat object. A spread already reads clearly at one or two levels, so the lens buys nothing.
- **Expecting a prism update to always write** — A prism or optional sets only when the shape matches. An update aimed at the wrong case or a missing key leaves the data as it was. Code that assumes the write happened then loses the change without an error. Check that the focus matched where the write must land.
- **Lenses on a hot path nobody measured** — Each level in a composed lens adds function calls. You put composed lenses inside a tight update loop and never profile it. Keep the lens where the overhead does not show. Where it does, write the nested spread directly. That removes the lens calls, but the spread still copies each level.
- **Profunctor optics for a team new to composition** — A team that is not fluent in functional composition adopts a profunctor encoding. Composed lenses can then fail with long, unreadable inferred types, and errors slow each change. Use plain get and set pairs. Annotate each lens with its types, or write a plain update helper.

## Use cases
<!--meta block=usecases-->

- **A large reducer state tree** — Your app state is one deep tree that many actions update immutably, as in [Flux](../frontend/flux.md). A lens for each path that several actions write keeps each reducer to one set call.
- **Replacing a nested value object** — You swap a [value object](../ddd/value-object.md) that sits several levels down in an [immutable](immutability.md) aggregate. A lens returns the new whole without nested spread copies at the call site.
- **Data whose shape is still moving** — You expect a nested field to move or be renamed. Read and write it through one named lens, so the reshape lands in one place.
- **Optional fields, map keys and array indexes** — The value you update may not exist. An optional focuses on at most one target, so an update to a missing key or index does nothing instead of failing.
- **Moving between two equal representations** — You hold a wrapped type and its raw value, or a tuple and a record. You convert between the two often. An iso converts both ways and composes with your other optics. It is lossless only when both forms hold the same information.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal composable lens"
interface Lens<S, A> {
  get(s: S): A;
  set(a: A, s: S): S;
}

const lens = <S, A>(get: (s: S) => A, set: (a: A, s: S) => S): Lens<S, A> =>
  ({ get, set });

function compose<S, A, B>(sa: Lens<S, A>, ab: Lens<A, B>): Lens<S, B> {
  return lens(
    (s) => ab.get(sa.get(s)),
    (b, s) => sa.set(ab.set(b, sa.get(s)), s),
  );
}

const over = <S, A>(l: Lens<S, A>, f: (a: A) => A, s: S): S =>
  l.set(f(l.get(s)), s);

interface Address { city: string }
interface User { address: Address }

const addressL: Lens<User, Address> =
  lens((u) => u.address, (a, u) => ({ ...u, address: a }));
const cityL: Lens<Address, string> =
  lens((a) => a.city, (c, a) => ({ ...a, city: c }));

const userCityL = compose(addressL, cityL);
const user: User = { address: { city: "Lviv" } };
const shouted = over(userCityL, (c) => c.toUpperCase(), user);

// Laws on cityL: set-get, get-set, set-set.
const a: Address = { city: "Lviv" };
console.assert(cityL.get(cityL.set("Kyiv", a)) === "Kyiv");
console.assert(cityL.set(cityL.get(a), a).city === a.city);
console.assert(cityL.set("Odesa", cityL.set("Kyiv", a)).city === cityL.set("Odesa", a).city);

// A prism focuses on one case of a union: get may miss, set leaves a miss unchanged.
// build makes the whole value from the focus alone; an optional has no build.
interface Prism<S, A> { get(s: S): A | undefined; set(a: A, s: S): S; build(a: A): S }
type Shape = { kind: "circle"; r: number } | { kind: "square"; side: number };
const circleR: Prism<Shape, number> = {
  get: (s) => (s.kind === "circle" ? s.r : undefined),
  set: (r, s) => (s.kind === "circle" ? circleR.build(r) : s),
  build: (r) => ({ kind: "circle", r }),
};
```

## In the wild
<!--meta block=wild-->

- **Haskell lens** — On Hackage since 2012. Lenses and traversals are van Laarhoven functions composed with plain (.). Prisms and isos take profunctor constraints. {#wild-haskell-lens}
- **Monocle (Scala)** — Monocle 3 since 2021, for Scala 2.13 and 3. The Focus macro builds a lens to a deep case-class path in one expression. {#wild-monocle}
- **optics-ts** — On npm since 2020; typed lenses, prisms and traversals for TypeScript, composed by chaining prop calls over readonly data. {#wild-optics-ts}
- **Ramda** — R.lensPath since v0.19. It builds a lens from an array of keys, read and written with view, set and over on plain JavaScript objects. {#wild-ramda-lenspath}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Optic kind** — A lens fits a field that always exists, and a prism fits one variant of a sum type. An optional fits a field that may be missing, and a traversal fits many targets.
- **How lenses are made** — Written by hand from a getter and setter, or generated by a library or generator from the data type.
- **Where they live** — Beside the data type they focus on, or in one module per domain. Beside the type keeps a rename in view.

### Signals to watch
<!--meta polarity=signal-->

- **Spread-copy depth** — Hand-written nested spread or copy expressions in code review show a spot where a lens would help.
- **Composition depth** — How many lenses chain in one expression. Long chains are hard to read and debug.
- **Allocation per update** — Objects copied on a hot update path, shown by a profiler.

### Failure modes under load
<!--meta polarity=failure-->

- **Lens law violation** — A hand-written lens whose set and get do not agree gives surprising results on composition. Test the get-set, set-get and set-set laws; set-set means setting twice equals setting the last value.
- **Silent miss on a prism** — A prism over a variant that does not match returns nothing and the update silently does nothing. Handle the miss on purpose.
- **Unfamiliar to the team** — Optic jargon in a codebase nobody else reads costs more than the nested updates it replaces.
- **Path copying cost** — An update through a deep path makes a shallow copy of each level on the way. A large array or object on the path makes that slow, with a lens or with nested spreads.

### Readiness checklist
<!--meta polarity=check-->

- Each hand-written lens has a test for the get-set, set-get and set-set laws
- Optional and prism misses are handled in the calling code
- Lenses sit beside their data types
- The team has read the module's conventions, or plain updates are used instead

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Functional Programming](../../themes/functional-programming.md) — Read and replace a nested field through a reusable, composable value. {#fluency-functional-programming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Immutability](./immutability.md) — Optics update nested immutable data
- [Flux](../frontend/flux.md) — Targets one path inside a big reducer's state tree
- [Value Object](../ddd/value-object.md) — Replace a nested value object without nested spread copies
- [Functor](./functor.md) — A van Laarhoven lens needs only a functor's map; a traversal needs an applicative functor

<!-- relationships:end -->
