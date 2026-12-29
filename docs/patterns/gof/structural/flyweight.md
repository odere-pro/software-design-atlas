---
title: Flyweight
description: Shares state to support huge numbers of objects
area: gof-structural
owner: Oleksandr Derechei
tags: [low-level-design, resource-management, immutability]
status: stable
aliases: [interning, object sharing, canonical instance, shared object pool]
solves: [I am running out of memory holding millions of nearly identical objects, every one of my million particles carries its own copy of the same texture, the same string value is allocated thousands of times and it is bloating the heap, garbage collection is thrashing because I allocate a fresh object per grid cell, my forest scene has a million trees and each one duplicates the same mesh data]
asks: [How do I cut heap usage by keeping one immutable copy of data that many instances have in common?, Which object-oriented pattern separates intrinsic from extrinsic state so instances can reuse the same heavy part?, "My game has a huge number of the same thing on screen, so how do I use less memory?", How should a text editor represent every character glyph without storing the font outline again in each instance?]
---

# Flyweight

Pulls the identical, unchanging part of an object out into a single shared instance — so a million logical objects can ride on a handful of real ones in memory.

## What it is
<!--meta block=description-->

A flyweight splits an object's state into a shared part that never changes, such as a glyph shape or a tree mesh, and a per-use part the caller passes in, such as position or colour. A factory keeps one shared instance per distinct value. It prevents memory blowup when millions of objects carry identical heavy data.

## Explained
<!--meta block=explain-->

The flyweight pattern splits an object's data in two. The part that never changes and is the same for many objects is the intrinsic state, kept in one shared copy. The part that differs per use is the extrinsic state, which the caller passes in each time. A factory hands out the shared copy, so a million objects hold a small reference instead of a million full copies. That turns a cost per object into a cost per distinct value. Choose it when memory is the limit and the shared part is large next to the reference each object adds, and confirm the saving on the retained heap. When the shared part is small or most of each object is unique, plain objects that each hold their own copy are simpler.

- **Interface.** Every operation takes the varying data as parameters, spreading through call chains. Keep it in one small context object.
- **Mutability.** One write to the shared part corrupts every user at once, so make it read-only.
- **CPU.** Factory lookups cost time, so measure before and after.

**Example.** A forest has 1,000,000 trees of 5 kinds, and each kind has a 2 megabyte (MB) mesh and texture. Without sharing that is 2 terabytes (TB). With a flyweight, the 5 shared kinds total 10 MB. Each tree is a reference to its kind plus x and y, about 16 bytes (an assumed 8-byte reference and two 4-byte coordinates). That is 16 MB for the trees and 26 MB in all. The cost is that draw now needs x and y passed in, and a developer who changes a mesh or texture changes it for every tree of that kind.

## How it works
<!--meta block=structure-->

```mermaid caption="How do many objects share one heavy part? Each tree gets the one shared kind from the factory, holds a reference to it, and passes its own x, y on every draw."
flowchart LR
    A["Tree A: x=1, y=2"] -->|1 ask for oak| F["Flyweight Factory"]
    F -->|2 reuse or create once| FW["Shared oak kind: mesh, texture"]
    A -.->|3 hold a reference| FW
    B["Tree B: x=9, y=4"] -.-> FW
    C["Tree C: x=5, y=7"] -.-> FW
    FW -->|4 draw at the caller's x, y| Out["Rendered trees"]
```

## Variations
<!--meta block=variations-->

- **Intrinsic / extrinsic split** — The core move: push everything context-free into the shared object, and pass everything context-dependent as arguments. How you draw the line decides how much you save.
- **Interning / canonicalization** — Keep exactly one canonical instance per distinct value, so the value itself is the key. It fits immutable values that repeat, such as strings.
- **Factory-managed pool** — A factory caches shared instances by key and creates on first request, so callers never `new` a flyweight directly. It is a keyed get-or-create cache, the Gang of Four book's FlyweightFactory, not a Factory Method.
- **Shared and unshared flyweights** — That book lets unshared nodes sit beside pooled ones, so one Composite tree can mix both.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Cuts memory sharply** when many objects share the same unchanging data.
- **Fewer allocations mean less garbage-collector work** and better cache use.
- **Puts object creation in one factory** — a single place to cache and reuse instances.
- **The shared data never changes**, so many threads can read it safely at once.

### Cons
<!--meta polarity=con-->

- **Splitting the data complicates the API** — callers must pass the per-use part on every call.
- **The per-use part is recomputed or passed** each time — you trade CPU for memory.
- **Only pays off at scale** — for a few objects it is needless indirection.
- **The shared part must stay immutable** — one change corrupts every object using it.
- **The pool can leak** — a factory that pins every key grows without limit on an open key space.
- **Concurrent lookups can duplicate** — an unguarded get-or-create can build two copies of one key.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need a very large number of objects** that mostly repeat the same data.
- **Memory, not CPU**, is the limiting constraint on the model.
- **The data splits cleanly** into a shared, unchanging part and a small per-use part.

### Avoid when
<!--meta polarity=avoid-->

- **You only have a handful of objects** — the indirection is not worth it.
- **Mostly unique objects** — a sample shows nearly as many distinct values as objects.
- **The "shared" part actually needs to differ** or change per instance. If the objects must stay mutable and are costly to build, reuse whole objects instead ([Object Pool](../extra/object-pool.md)).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A forest of a million trees** — A factory keeps one shared object per kind of tree, and each tree holds a reference plus x and y. Mesh and texture memory then scales with kinds, not trees. Confirm the saving on the retained heap.

  ```typescript
  class TreeKind {
    constructor(readonly mesh: Uint8Array) {}
    draw(x: number, y: number) { /* render mesh at x, y */ }
  }
  const kinds = new Map<string, TreeKind>();
  function kindOf(name: string, load: () => Uint8Array): TreeKind {
    let k = kinds.get(name);
    if (!k) { k = new TreeKind(load()); kinds.set(name, k); }
    return k;
  }
  type Tree = { kind: TreeKind; x: number; y: number };
  ```

- **Glyphs in a text editor** — Keep one shared glyph shape per character and pass position and colour in when you draw it. A long document repeats a small set of characters, so you pay for each shape once. Each character on screen then costs a reference, its coordinates and its colour, and every draw takes them as arguments.

- **Interning repeated strings** — Call String.intern() in Java or sys.intern in Python on values that repeat across many records. Every interned value then points at one canonical object, so the retained heap holds one copy per distinct value. Each intern call is a table lookup, so measure the saving on the retained heap and the time cost before and after.

- **Shared leaves in a large tree** — Share the repeated leaves of a composite tree, or the repeated terminal symbols of a grammar, instead of copying them per node. Each node then holds a reference, not a copy, which pays off when the shared leaf is large next to that reference. Unshared one-off nodes can sit beside the shared ones in the same structure.

### Bad
<!--meta polarity=bad-->

- **Editing the shared part** — A developer changes the texture of one tree, and every tree of that kind changes with it. One write to the intrinsic state corrupts every user at once. Make the shared part read-only.
- **Sharing across a handful of objects** — You add a factory and split the state for a dozen objects. Nothing worth sharing exists at that scale, so memory barely moves. You still pay a factory lookup on every creation and pass the per-use data on every call. Plain objects that hold their own copy are simpler.
- **A pool that never lets go** — The factory pins every key it has seen, and the keys come from an open space such as user input. The pool grows until it leaks memory. An unguarded get-or-create also builds two copies of one key under concurrent calls.
- **Splitting objects that are mostly unique** — Most of each object differs per instance, so the shared part is small next to the reference each object adds. The saving vanishes. Every operation still takes the varying data as parameters, and that spreads through the call chains for no gain.

## Use cases
<!--meta block=usecases-->

- **Scenes full of repeated objects** — A game or map draws thousands of trees, tiles or sprites built from a few heavy meshes. Share each mesh once and store only a reference and position per instance, so the heavy data scales with the number of kinds and each instance adds a few bytes.
- **Text layout and rendering** — A document repeats a small set of characters many times. Share one shape per character and pass position and colour at draw time.
- **Records with repeated string values** — A parser loads millions of rows where a field such as a country or status takes a few distinct values. Intern those strings so each distinct value exists once in memory.
- **Small boxed values** — Code boxes the same small numbers or flags over and over. Hand out one cached instance per value and skip the allocation each time, as Java's Integer.valueOf does for -128..127 and Boolean.TRUE does for a flag.
- **Syntax trees with repeated symbols** — An interpreter builds trees where the same terminal symbols appear on every line. Share each symbol instead of copying it per node.
- **Stateless state objects** — Each state of a state machine carries no data of its own. One instance per state then serves every context that enters it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a forest of shared tree kinds"
// Intrinsic state — shared, immutable, context-free.
class TreeKind {
  constructor(
    readonly name: string,
    readonly mesh: string,     // heavy geometry, shared
    readonly texture: string,  // heavy bitmap, shared
  ) {}
  draw(x: number, y: number): void {
    // … render the shared mesh + texture at this position
  }
}

// The factory hands back one TreeKind per distinct look.
class TreeFactory {
  private readonly pool = new Map<string, TreeKind>();
  kindOf(name: string, mesh: string, texture: string): TreeKind {
    const key = `${name}|${mesh}|${texture}`;
    let kind = this.pool.get(key);
    if (!kind) this.pool.set(key, (kind = new TreeKind(name, mesh, texture)));
    return kind;
  }
}

// Extrinsic state — position — stays with each lightweight tree.
interface Tree { readonly x: number; readonly y: number; readonly kind: TreeKind; }

const forest = new TreeFactory();
const oak = forest.kindOf("oak", "oak.mesh", "oak.png");
const trees: Tree[] = [{ x: 1, y: 2 }, { x: 9, y: 4 }].map(p => ({ ...p, kind: oak }));
for (const t of trees) t.kind.draw(t.x, t.y); // extrinsic x, y passed in on every call
// a million trees can share this one TreeKind in memory
```

## In the wild
<!--meta block=wild-->

- **Java String pool** — core Java; HotSpot interns each string literal on first use, and `String.intern()` returns the one canonical copy per value. {#wild-java-string-pool}
- **Python sys.intern** — standard library; keeps one shared str per value, and names in Python code are interned automatically, so dict lookups compare pointers. {#wild-python-sys-intern}
- **Unreal Engine Instanced Static Mesh** — shipping in Unreal Engine 5; draws many copies of one shared mesh and material, each instance carrying its own transform. {#wild-unreal-instanced-static-mesh}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Intrinsic/extrinsic split** — Where you draw the line between shared, context-free state and per-use context passed on every call. A field with far fewer distinct values than objects belongs in the shared part; a field that differs per object stays passed in. More shared saves memory; more passed in costs the caller on every call.
- **Factory cache bound and eviction** — Whether the interning pool is capped and how it evicts or expires entries; an open-ended key space with no bound grows without limit.
- **Reference strength of pooled entries** — Strong references pin every distinct flyweight for the life of the factory; weak references let unused canonical instances be reclaimed by the garbage collector when no client holds them.
- **HotSpot cache sizes** — On HotSpot, `-XX:StringTableSize` sets the String pool's bucket count and `-XX:AutoBoxCacheMax` raises the Integer cache's upper bound above 127.

### Signals to watch
<!--meta polarity=signal-->

- **Distinct flyweight count / pool size** — Number of canonical instances the factory holds — the size of the interning map; a count that tracks total logical objects means sharing is not happening.
- **Reuse ratio** — Factory cache hits versus misses, or distinct keys versus total objects requested; a low ratio means the split shares little and the indirection is not paying off. Break-even: (objects minus distinct keys) times shared bytes per object must exceed objects times reference bytes plus the pool's own overhead; read the shared bytes and the pool overhead from signal 3.
- **Retained heap of the shared pool** — Memory held by the interning table and its shared instances, observed via a heap profiler — the quantity the pattern exists to shrink.
- **Lookup and per-call latency** — Time of the factory lookup and of the per-call operation, measured before and after sharing; a rise is the CPU paid for passing the per-use part in.

### Failure modes under load
<!--meta polarity=failure-->

- **Unbounded intern table** — A factory that caches every distinct key with strong references and never evicts leaks memory steadily when the key space is open-ended.
- **Mutated shared state** — If the intrinsic part is not truly immutable, one write corrupts every logical object that shares that instance, producing bugs that look impossibly non-local.
- **Miscalibrated split** — Too little pushed into the shared part yields indirection with no memory win. Too much pushed into it, such as a per-instance field, splits one kind per object and grows the pool instead of shrinking it.

### Readiness checklist
<!--meta polarity=check-->

- Confirm the intrinsic/shared part is deeply immutable before any instance is shared
- Measure the real reuse ratio (distinct keys against total objects) to confirm sharing pays off at your scale
- Bound the factory cache or use weak references when the key space is open-ended
- Make factory lookup-and-create atomic if flyweights are requested from multiple threads

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Performance](../../../themes/performance.md) — Shrink memory by sharing immutable state. {#fluency-performance}
- [Object Structure](../../../themes/object-structure.md) — Share the unchanging part of many similar objects to save memory. {#fluency-object-structure}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Factory Method](../creational/factory-method.md) — May return a shared flyweight
- [Composite](./composite.md) — Shared leaves let one tree hold millions of nodes cheaply
- [Interpreter](../behavioral/interpreter.md) — A grammar's repeated terminal symbols are shared, not duplicated per node
- [State](../behavioral/state.md) — Stateless state objects carry nothing per context, so one instance serves them all
- [Immutability](../../functional/immutability.md) — The shared part is read-only, so one copy can serve every object

**Often confused with**

- [Object Pool](../extra/object-pool.md) — Share immutable state vs. reuse whole objects
- [Monostate](../extra/monostate.md) — One shared copy per value, not one shared state

<!-- relationships:end -->
