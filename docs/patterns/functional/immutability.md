---
title: Immutability
description: Never mutate — always return new data
area: functional
owner: Oleksandr Derechei
tags: [low-level-design, state-management, immutability]
status: stable
aliases: [immutable objects, immutable data, persistent data structures, immutable value, read-only data]
solves: [something I passed into a function came back changed and I never asked for that, two parts of my code hold the same object and one keeps stomping on the other, I clone everything defensively before handing it out and I still miss a spot, adding undo is impossible because the previous state is already overwritten, my cached value silently drifted after someone edited the object I cached]
asks: [How do I update one field of a record without altering the original that other threads are reading?, What do you call the style where values are frozen once created and every edit gives you a fresh copy?, Is it better to make a changed copy of a list than to change the list itself?, "Can structural sharing keep copy-on-change cheap for a 10,000-item state tree with reference-equality change checks?"]
---

# Immutability

Never mutates data in place — every change produces a brand-new value, so every existing reference to the old one stays exactly as it was.

## What it is
<!--meta block=description-->

When two parts of a program hold the same object and either can change it, one caller edits what the other assumed was stable. Immutability means a value never changes after creation. An update returns a new value and the old one stays valid, so you never need to clone data before handing it out. This holds only if every nested part is immutable too.

## Explained
<!--meta block=explain-->

Because a change produces a new version, whoever holds the old version cannot be surprised by a change elsewhere. You can keep earlier versions for undo, and checking whether something changed is a quick same-object test. This removes defensive copying, the habit of cloning data before handing it out, which is easy to forget where it matters. Real systems share the unchanged parts of the old version with the new one, so a change is a small allocation, not a full copy. Choose it over changing in place when data is shared between threads, components or history.

- **Allocation per change.** Copying everything is slow, so share unchanged parts between versions and copy only the changed path.
- **Library needed.** Large structures need a persistent collection library built for that sharing.
- **Edge conversion.** Mutable libraries and databases sit at the edge, so convert once at the boundary.
- **Unenforced by default.** Use readonly types, freeze objects in development and add a lint rule.

**Example.** An app keeps 10,000 items in state and changes it 1,000 times a second. Copying the array on each change moves 10,000 x 1,000 = 10 million elements a second. A persistent vector with 32 children per node is 3 levels deep. A change copies about 3 x 32 = 96 elements and shares the rest. You keep the old version for undo by holding one reference. A change check is old === new, one comparison instead of comparing 10,000 items. The cost is the library: you give up plain arrays, and every call into code that expects one needs a conversion.

## How it works
<!--meta block=structure-->

```mermaid caption="What happens to a caller of the old version when a value is updated? The update never edits v1. It produces v2, which shares the unchanged structure, so Caller A still reads v1 as it was."
flowchart LR
    Old["v1, original object"] -->|"passed to"| Update["update(field)"]
    Update -->|"produces"| New["v2, new object"]
    Old -.->|"still valid, untouched"| CallerA["Caller A holds v1"]
    New -.->|"sees the change"| CallerB["Caller B holds v2"]
    Old -->|"shares unchanged"| Shared["Shared internal structure"]
    New -->|"reuses"| Shared
```

## Variations
<!--meta block=variations-->

- **Persistent data structures** — Trees, vectors, and hash maps that copy only the path from the root to the changed node. Every other node is shared with the previous version, so an update stays cheap even for large, deeply nested data.
- **[Copy-on-write](../concurrency/copy-on-write.md)** — Keep a single mutable buffer until it is shared with a second owner, then copy on the next write. Cheap in the common single-owner case, immutable in effect from every reader's view.
- **[Value Object](../ddd/value-object.md)** — The domain-modeling face of immutability: an object with no identity, compared by its contents, that is simply never mutated after construction.
- **Freezing / defensive typing** — `Object.freeze`, `readonly` fields, or a language's built-in immutable-by-default types enforce the discipline instead of relying on convention.
- **[Lens / Optics](./lens-optics.md)** — Nothing can be changed in place, so a nested update needs a copy at every level. Optics give you composable, type-safe operations for that update, without a hand-written spread at each level.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Eliminates whole classes of bugs** from aliasing and shared mutable state, wherever the type system or freezing actually enforces it.
- **Safe to share across threads or async tasks** without locks. The value itself needs no lock, but swapping which version is current still needs one atomic reference.
- **Change checks and hashing get cheap**: a same-reference check proves nothing changed, and a hash computed once stays valid. Two separately built values still compare by contents. An immutable value is a safe map key forever.
- **Undo, redo, and time-travel debugging** are cheap to build: old versions are kept, at the memory cost of the versions you retain.

### Cons
<!--meta polarity=con-->

- **Every "change" allocates** — naive implementations copy far more than they need to.
- **Deep or large structures** need persistent, structurally-shared implementations, or updates get slow.
- **Immutable data needs constant translation at the boundary** with mutable-by-default libraries, object-relational mappers (ORMs), and APIs.
- **Without a type system or freezing** to enforce it, "immutable" is only a request not to mutate. A shallow `Object.freeze` still lets a write to a nested object succeed. TypeScript's `readonly` does not exist at runtime, so a write through a cast succeeds.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **State is shared across threads**, async callbacks, or components that must not overwrite each other's changes.
- **You need reliable equality checks**, memoization, or safe caching by value.
- **History matters as much as the present** — undo/redo, audit trails, event-sourced systems.

### Avoid when
<!--meta polarity=avoid-->

- **The data is large and mutated extremely often**, and copying would be a genuine bottleneck — tight numeric loops, big in-memory buffers.
- **A single owner mutates a value** in a narrow scope that no one else can observe during the change. An example is a local mutable builder inside a function that returns an immutable value. [Thread Confinement](../concurrency/thread-confinement.md) is the neighbour for wider cases.
- **The runtime gives you no cheap way** to share structure, so copying everything each time is wasted work.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Undo on a 10,000-item list** — Hold the items in a persistent vector, here "List" from Immutable.js. A change then copies about 96 elements instead of 10,000. Undo costs one kept reference to the old version. The change check is \`old === new\`, one comparison instead of 10,000.

  ```typescript
  import { List } from "immutable";

  type Item = { readonly id: string; readonly name: string };
  type State = { readonly items: List<Item> };
  const history: State[] = [];

  function replaceItem(current: State, index: number, item: Item): State {
    const items = current.items.set(index, item); // copies the changed path only
    if (items === current.items) return current;  // nothing changed: skip the work
    history.push(current);                        // undo is one kept reference
    return { items };
  }
  ```

- **Shared state read by many threads** — Publish each version as an immutable value and swap which version is current through one atomic reference. Readers take no lock on the value, because nothing can change under them. Let a writer's swap succeed only if the current version is still the one it read, or two writers lose an update.

- **Immutable values as cache keys** — Key a memoized result or a map entry by an immutable value. The key never changes after insertion, so the entry never strands in the wrong hash bucket. Equality and hashing stay valid for the life of the cache.

- **A mutable builder that never escapes** — Build a large collection in a mutable buffer local to one function. Then return it as an immutable value. Nobody can observe the half-built state, so you skip allocating each intermediate version. Transients in Clojure and \`withMutations\` in Immutable.js give you this controlled mutable window for batch builds.

### Bad
<!--meta polarity=bad-->

- **Copying the whole array on every change** — An app holds 10,000 items and makes 1,000 changes a second. When each change clones the array, 10 million elements move a second. Without structural sharing, every update copies the whole array. Use a persistent collection that copies only the changed path.
- **Trusting \`Object.freeze\` or \`readonly\` alone** — \`Object.freeze\` is shallow and \`readonly\` is erased at runtime. A caller mutates a nested field or casts the type away, and the value you shared changes under its other holders. Freeze deeply in development and add a lint rule, or the guarantee is a request.
- **Immutable buffers in a tight numeric loop** — A loop that rewrites a large in-memory buffer on every iteration allocates a new version each pass. The copying becomes the bottleneck. No one else reads the buffer during the loop, so it needs no protection. Keep that buffer mutable and owned by one function.
- **Converting at every call into a mutable library** — An object-relational mapper (ORM) works on mutable objects. Code that converts to and from them on each call pays for the translation every time. The conversions spread through the codebase and each one is a chance to leak a mutable copy. Convert once, at the boundary.

## Use cases
<!--meta block=usecases-->

- **Undo, redo and time travel** — An editor keeps earlier versions for undo. When versions share their unchanged parts, each one costs a reference plus the parts that changed. Pair it with [Memento](../../patterns/gof/behavioral/memento.md) so each snapshot is a value no later edit can corrupt.
- **An append-only history** — An audit trail or an [event-sourced](../../patterns/architecture/event-sourcing.md) system never edits a recorded event. Each event stays exactly as it was written. A replay therefore rebuilds the same state, as long as the code that applies the events is deterministic.
- **Domain values compared by contents** — An amount, a date range or an address has no identity of its own. Model it as a [Value Object](../../patterns/ddd/value-object.md) that never changes after construction, so two equal values are interchangeable everywhere.
- **Stacked caches of data that never changes** — A short-link mapping that is never edited can sit in several cache tiers. They need no invalidation between them, as in the [URL shortener design](../../designs/bitly.md). A tier cannot hold a stale version of a value that has only one version, so long as the mapping is never replaced.
- **A small result with several readers** — A rate limiter returns one decision. The request handler, the response headers and the log can all read it. Set its fields once, so no reader can change what the next one sees. The [rate limiter design](../../designs/design-rate-limiter.md) returns such a read-only result.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an immutable cart update"
interface CartItem {
  readonly id: string;
  readonly priceCents: number;
}

interface CartState {
  readonly items: ReadonlyArray<CartItem>;
  readonly total: number;
}

function addItem(state: CartState, item: CartItem): CartState {
  return {
    items: [...state.items, item],   // new array (O(n) copy); old one untouched
    total: state.total + item.priceCents,
  };
}

const v1: CartState = { items: [], total: 0 };
const v2 = addItem(v1, { id: "sku-1", priceCents: 500 });

v1.items.length; // 0 — v1 never changed
v2.items.length; // 1 — v2 is a distinct object
v1 === v2;        // false — no shared identity

// A runtime guard on top of the type-level one. Shallow: it freezes v1 only, not v1.items.
Object.freeze(v1);
```

## In the wild
<!--meta block=wild-->

- **Clojure** — since 2007; hash maps are hash array mapped tries. `assoc` and `conj` return a new version that shares the untouched parts. {#wild-clojure}
- **Immer** — active, bundled in Redux Toolkit; `produce` turns edits on a draft into a new frozen state sharing untouched parts. {#wild-immer}
- **Java records** — final in Java 16 (2021); fields are final and `equals`/`hashCode` come from them, but a `List` field can still change inside. {#wild-java-records}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Structural sharing or full copy** — Whether an "update" allocates a small delta against a shared persistent structure or copies the whole value. Naive copy is fine for small flat records; large or deeply nested data needs structural sharing or every write copies the whole structure.
- **Auto-freeze** — Freeze produced values with `Object.freeze` or a library switch such as Immer's `setAutoFreeze`. An accidental write to a frozen object then throws in strict mode. Outside strict mode the write fails silently. A deep freeze also costs a walk of the new structure on each update. It is common to enable in development and at boundaries, and disable on hot production paths.
- **Batched updates** — Coalescing several field changes into one new value, not one allocation per set, keeps garbage down in hot paths. Examples are a transient or withMutations window.
- **Retained-history depth** — How many past versions you keep alive — undo-stack length, snapshot count, versions held by a value-keyed cache. Each retained version pins its structure in memory until released. To undo or sync without holding whole versions, keep the patches and inverse patches that Immer's `produceWithPatches` returns. Call `enablePatches()` once at start-up first.

### Signals to watch
<!--meta polarity=signal-->

- **Allocation rate and minor garbage collection (GC) frequency** — Immutable updates allocate. A hot path that rebuilds state per event raises the allocation rate, so the collector runs minor cycles more often.
- **GC pause time (p99)** — How long the collector stops the program. This is the direct latency cost of copying on every change.
- **Retained (live) heap** — The size of the objects still referenced, over time. Old versions held by undo history or by caches keyed by value stay in memory until nothing references them.

### Failure modes under load
<!--meta polarity=failure-->

- **Unbounded memory from retained versions** — An undo stack that keeps growing, or a cache that never evicts, holds references to old versions. The collector can never reclaim them. Memory climbs steadily until it hits the ceiling. It looks like a leak, but the code asked for the retention.
- **Allocation storm in hot loops** — Copying on every change inside a tight loop or per-event handler makes a full copy each iteration. Allocation rate and GC pressure spike before the logic is the bottleneck.
- **Boundary translation cost** — An ORM or a Document Object Model (DOM) API expects mutable shapes. On high-throughput paths, constant conversion to and from them can cost more than the actual work.

### Readiness checklist
<!--meta polarity=check-->

- Profile one update on your largest state. If it copies more than the changed path, switch to a persistent structure. Keep naive copy for small, flat records.
- Bound every retained-version store — undo stacks, snapshot lists, value-keyed caches — so old versions can be collected.
- Confirm hot loops and per-event handlers do not copy a whole structure per iteration; batch updates where they do.
- Make freezing an explicit decision per environment (on in dev and at boundaries, off on hot paths), not an accident.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Functional Programming](../../themes/functional-programming.md) — Treat values as unchangeable and return a new one for every update. {#fluency-functional-programming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Event Sourcing](../architecture/event-sourcing.md) — Events are append-only and never mutated
- [Value Object](../ddd/value-object.md) — Value objects are immutable by nature
- [Memento](../gof/behavioral/memento.md) — Immutable snapshots make undo trivial
- [Actor Model](../concurrency/actor-model.md) — No shared mutable state to guard
- [Lens / Optics](./lens-optics.md) — Optics update nested immutable data
- [Functor](./functor.md) — Every map yields a fresh container instead of mutating
- [Make Illegal States Unrepresentable](../../principles/make-illegal-states-unrepresentable.md) — An immutable value stays as valid as it was when built
- [DTO](../enterprise/dto.md) — A DTO is the everyday carrier that is built once and never changed
- [Builder](../gof/creational/builder.md) — A builder assembles a many-field immutable object before it is frozen
- [Flyweight](../gof/structural/flyweight.md) — Flyweight puts one never-changed copy behind many objects
- [Pipeline / Composition](./pipeline.md) — Pipelines of pure stages are the usual way to chain transformations of immutable values
- [Encapsulation](../../principles/encapsulation.md) — Encapsulation with no mutators: after a checked constructor nothing can break the rule
- [Monostate](../gof/extra/monostate.md) — When the shared static fields never change, no instance can change what the others see
- [Object Storage](../distributed/routing/object-storage.md) — An object store with versioning or a write-once lock is a common place to enforce immutable data.

**Alternative to**

- [Thread Confinement](../concurrency/thread-confinement.md) — Keeps shared state safe by never changing it after creation, so any thread may read it
- [Mutex](../concurrency/mutex.md) — Shares values read-only instead of locking them

**Generalizes**

- [Copy-on-Write](../concurrency/copy-on-write.md) — Copy-on-write delays the copy until a shared value is written. A large structure still needs structural sharing to keep that copy small

**Prevents**

- [Race Condition](../../hazards/race-condition.md) — Two threads cannot race on a value that never changes. Swapping the current version still needs a compare-and-set
- [Partial Object](../../hazards/partial-object.md) — Prevents objects built half-filled and filled in later by mutation

**Demonstrated by**

- [Logging Service](../../designs/logging-service.md) — immutability turning shared state into safe-to-share state is the property the concurrency design rests on
- [BookMyShow](../../designs/bookmyshow.md) — immutable records make the concurrent booking path safe to reason about
- [Bitly](../../designs/bitly.md) — Immutable mappings let the edge and the shared cache stack with no consistency argument at either boundary
- [Rate Limiter](../../designs/design-rate-limiter.md) — The decision is a small read-only object, so no code that reads it can change the answer

<!-- relationships:end -->
