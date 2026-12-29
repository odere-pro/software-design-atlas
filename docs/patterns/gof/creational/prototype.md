---
title: Prototype
description: Clone an existing object instead of building new
area: gof-creational
owner: Oleksandr Derechei
tags: [low-level-design, lifecycle, extensibility]
status: stable
aliases: [clone pattern, object cloning, prototype pattern, copy object]
solves: [rebuilding this object costs another database round trip when I already have one just like it, I copied an object and then editing the copy silently changed the original too, I need fifty near-identical variations of a configured template where only two fields differ, "I am holding an object, I do not know its concrete class, and I need another one like it", every test case rebuilds the same expensive fixture from scratch and the suite crawls]
asks: [How do I create new objects by duplicating a ready-made example instead of calling a constructor?, Which creational pattern keeps a registry of sample instances and duplicates one whenever a new instance is needed?, My game needs many monsters that are almost the same; can I make one and duplicate it?, Should spawning deep-copy a preloaded template instance when the constructor parses assets and the subclass is only known at runtime?]
---

# Prototype

Builds a new object by copying a fully-formed example — cloning a configured instance instead of constructing one from scratch.

## What it is
<!--meta block=description-->

Building every object from scratch repeats a costly database read or parse, and a [factory subclass](factory-method.md) per variant adds a class for each one. A prototype is an existing example that can copy itself. The client asks the example for a clone and gets the right concrete type without naming its class. Variants become examples you register at run time, which suits a class chosen only then.

## Explained
<!--meta block=explain-->

Keep a few pre-built examples, clone the one you need, and add or drop variants at run time by changing that set. Choose it over a constructor or a factory when building from scratch is expensive, such as a database read or a heavy parse. Choose it also when the concrete class is known only at run time. Where construction is cheap and explicit, a constructor tells the reader more than a clone call.

- **Copy rules.** A hand-written copy easily misses a new field. Test that a clone has every field, and that changing it leaves the original alone.
- **Shallow copies.** A copy that shares mutable inner objects causes bugs far from the clone, so copy mutable inner objects and share immutable ones.
- **Drifted examples.** A clone inherits whatever state the example has drifted into, so keep the examples unchanged.

**Example.** A game spawns goblins. Building one loads a model and balance numbers and takes 40 ms. A goblin prototype is built once, and each spawn clones it in about 1 ms. So 50 goblins cost 90 ms (40 + 50) instead of 2,000 ms. The first version of the clone copies the goblin but shares its loot list. Goblin 1 picks up a sword and all 50 goblins now carry it. The fix is to copy the list inside the clone. A test that changes a clone's loot and checks the prototype's loot is unchanged would have caught it.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a client copy an object without knowing its class? It calls clone() on the Prototype interface and receives a copy of the concrete type."
classDiagram
    class Prototype {
      +clone() Prototype
    }
    class ConcretePrototype {
      +clone() ConcretePrototype
    }
    class Client
    Prototype <|.. ConcretePrototype
    Client --> Prototype : clone()
```

```mermaid caption="What does a clone from the registry share with its prototype, and what does it own? The copy shares the read-only model and gets a new loot list."
flowchart LR
    C["Client"] -->|"1 get('goblin')"| R[("Prototype registry")]
    R -->|"2 prototype"| C
    C -->|"3 clone()"| P["Goblin prototype"]
    P -->|"4 copy"| G["Goblin copy"]
    P -.->|"shares"| M["Model, read-only"]
    G -.->|"shares"| M
    P -->|"owns"| L1["Loot list"]
    G -->|"owns a new"| L2["Loot list"]
```

## Variations
<!--meta block=variations-->

- **Shallow or deep clone** — A shallow copy shares nested references; a deep copy duplicates the whole object graph. The right choice depends on which state must be independent.
- **Prototype registry** — A named manager holds ready-made prototypes so clients fetch and clone by key — variants become data you can register at runtime.
- **Copy constructor** — This constructor takes an instance of the same class and copies its fields. It is idiomatic in C++. The caller must name the class, so a `clone()` method that calls the constructor is what lets a client copy without naming it.
- **Serialize-and-rebuild** — Round-trip through a serialized form to produce a detached deep copy without hand-writing per-field logic. In JavaScript and TypeScript, `structuredClone()` is the built-in default: it keeps dates, maps, sets and cycles. It drops the class and its methods, and it throws when a field holds a function. A JSON round trip is the fallback. It also turns dates into strings, turns maps and sets into empty objects, drops undefined fields and throws on cycles. Either way, rebuild the typed object after reading.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Add or drop product variants** while the program runs, by registering example instances to copy.
- **Skips expensive setup** by copying an already-built instance, which pays off when a copy costs less than a build.
- **Produces complex, pre-configured objects** without needing to know their concrete class.
- **Avoids the parallel hierarchy** of factory subclasses that would otherwise mirror every product.

### Cons
<!--meta polarity=con-->

- **Deep-copying object graphs with cycles or shared resources** is error-prone. Track visited objects while copying, or rule cycles out.
- **Each type needs a correct clone**, hand-written or generated. A hand-written one that misses a new field gives half-built copies, so test each clone against its original.
- **A clone can duplicate references** you meant to share, or share ones you meant to duplicate. Decide per field which it is.
- **Mutable state in the example**, such as an id, a timestamp or a cache, carries into the clone and ties it to the original. Reset those fields in the copy.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Building an object is expensive** and you already have a suitable instance to copy.
- **Which concrete class to create** is decided at runtime, not at compile time.
- **You need many objects that differ only slightly** from one configured template.

### Avoid when
<!--meta polarity=avoid-->

- **Objects are cheap to build directly** and carry no heavy setup.
- **Instances hold resources that cannot be copied** — open sockets, file handles — so cloning is ambiguous.
- **A plain factory or builder** says what you mean more clearly than "copy this one."

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Clone a pre-built goblin for each spawn** — Building a goblin loads a model and balance numbers in 40 ms. Build one prototype and clone it in about 1 ms per spawn, so 50 goblins cost 90 ms instead of 2,000 ms. Copy the loot list inside the clone, or one goblin picking up a sword arms all 50.

  ```typescript
  class Goblin {
    constructor(public model: Model, public loot: Item[]) {}
    clone(): Goblin {
      // share the read-only model, copy the mutable list
      return new Goblin(this.model, [...this.loot]);
    }
  }
  const proto = new Goblin(loadModel("goblin"), []); // 40 ms, once
  const wave = Array.from({ length: 50 }, () => proto.clone());
  ```

- **Register variants as named examples** — Keep a registry of ready-made prototypes keyed by name, and let clients fetch and clone by key. A variant that differs only in its data becomes one registration at run time, not a new class. You skip the parallel hierarchy of [factory method](factory-method.md) subclasses that would otherwise mirror every product.

- **Back a family factory with registered prototypes** — A form builder has two themes. Each theme has a button, a field and a menu. Let an [abstract factory](abstract-factory.md) hold one configured example of each and clone it on request. The themes differ only in colours and sizes, so a new theme is three registered examples and no new factory subclass.

- **Reset per-instance fields in the copy** — Give each clone a fresh id and timestamp, and clear its cache, inside clone itself. Otherwise the copy carries the original id and stays tied to it. Then test that changing a clone leaves the original unchanged.

### Bad
<!--meta polarity=bad-->

- **Cloning an object that is cheap to build** — A small object with no heavy setup gains nothing from a copy. The clone costs about what the constructor costs. The clone call also hides which class you get. A constructor tells the reader more, so build it directly.
- **Cloning an object that holds an open socket** — An instance with an open socket or file handle has no clear copy. Share the handle and closing one clone breaks the other. Open a new one and the clone is no longer a copy. Leave such objects to a factory or a [builder](builder.md) that opens the resource on purpose.
- **Copying through JSON and using the result as is** — A JSON round trip gives a detached deep copy without per-field code. It also drops the methods and the class, turns dates into strings and throws on cycles. Maps and sets become empty objects, and undefined fields vanish, with no error. Code that calls a method on the result then fails at run time, so rule cycles out and rebuild the typed object after reading.
- **Cloning from an example that is also in use** — When the prototype doubles as a live object, its state drifts as the program runs. Every clone inherits that drift, so new objects start with whatever the live object picked up, not the values it was built with. Keep the examples unchanged and use only their copies.

## Use cases
<!--meta block=usecases-->

- **Many objects behind one expensive setup** — Every object needs the same database read or heavy parse before it is usable. Build one example and copy it, so you pay the setup once instead of per object.
- **A class chosen only at run time** — In a drawing editor, the user picks a circle or a polygon from a palette. User input then decides the concrete type. The client clones the example it was handed and gets the right type without naming its class.
- **Many units that differ in a field or two** — A game spawns a wave of goblins. They share a model and balance numbers and differ only in position or loot. Clone one configured goblin and set those fields, instead of repeating the 40 ms setup for each.
- **Variants that come and go while running** — New product variants appear without a release, such as templates loaded from data. Register each as an example to copy, so adding a variant adds no class.
- **A family factory without a subclass per family** — An [abstract factory](abstract-factory.md) must produce matching products for several families that differ in configuration, not behaviour. A game shop sells winter and summer sets of the same hat, coat and boots, for example. Fill the factory with registered prototypes, so a new season is a new set of examples.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — cloning configured shapes from a prototype registry"
interface Style {
  readonly fill: string;
  readonly stroke: string;
}

// All that the client knows: a shape can move, and it can copy itself.
interface Shape {
  moveBy(dx: number, dy: number): void;
  clone(): Shape;
}

class Circle implements Shape {
  constructor(public x: number, public y: number, public r: number, public readonly style: Style) {}
  moveBy(dx: number, dy: number) { this.x += dx; this.y += dy; }
  clone(): Circle { return new Circle(this.x, this.y, this.r, this.style); }
}

class Polygon implements Shape {
  constructor(
    public points: [number, number][],  // mutable: every copy needs its own
    public readonly style: Style,       // immutable: every copy may share it
  ) {}
  moveBy(dx: number, dy: number) {
    for (const p of this.points) { p[0] += dx; p[1] += dy; }
  }
  clone(): Polygon {
    // share the style, copy the points array and each point in it
    return new Polygon(this.points.map(([x, y]) => [x, y]), this.style);
  }
}

// Setup is the expensive part and runs once per prototype. It names the classes; the client below does not.
const style = Object.freeze({ fill: "#eee", stroke: "#333" });
const registry = new Map<string, Shape>();
registry.set("dot", new Circle(0, 0, 4, style));
registry.set("node", new Polygon([[0, 0], [10, 0]], style));

// The client: a name from data or user input picks the prototype.
function copyOf(name: string): Shape {
  const prototype = registry.get(name);
  if (!prototype) throw new Error(`no prototype named "${name}"`);
  return prototype.clone();
}

const copies = ["dot", "node"].map(copyOf);  // a Circle and a Polygon
copies[1].moveBy(5, 0);                      // moves the copy; the "node" prototype stays at [[0, 0], [10, 0]]
```

## In the wild
<!--meta block=wild-->

- **Java Cloneable / Object.clone()** — since Java 1.0; a shallow copy, refused unless the class implements Cloneable. Effective Java advises a copy constructor instead. {#wild-java-cloneable}
- **Python copy module** — standard library; copy.copy() is shallow, copy.deepcopy() deep, and a class overrides either through \_\_copy\_\_ or \_\_deepcopy\_\_. {#wild-python-copy}
- **Rust Clone trait** — core trait since Rust 1.0; `#[derive(Clone)]` writes an explicit .clone() that clones every field, unlike the implicit Copy. {#wild-rust-clone-trait}
- **Unity Object.Instantiate** — current Unity API; clones a prefab, a saved template object, with its child objects and components, for example per spawned enemy. {#wild-unity-instantiate}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Shallow or deep copy** — Which fields copy by reference and which by value. Copy what the clone will edit and share what is immutable. Deep copy isolates the clone but costs more time and memory, and duplicates resources meant to be shared.
- **Copy method** — Start with a `clone()` method, because the caller needs no class name. Use a copy constructor where the caller knows the exact class. Use a serialization round trip only for plain data, because `structuredClone()` and JSON both drop the methods and the class.
- **Registry or passed instance** — Use a registry when a name from data or user input picks the variant. Use one also when variants come and go while the program runs. Pass the instance when the caller already holds the object and wants a copy of its current state.
- **Which fields reset on copy** — Identifiers, timestamps and caches that must not carry over.

### Signals to watch
<!--meta polarity=signal-->

- **Shared-reference bugs** — Edits to a copy appear in the original, which says a copy was shallow where it should be deep.
- **Copy time and size** — Time and memory per clone, from a profiler. When a clone costs nearly as much as a new build, copying saves no time. Share more immutable fields, or call the constructor if the class is known.
- **Prototype count in the registry** — Entries held, and clones made from each. A count that grows with traffic means that requests register examples, so move that registration to startup or to the template load. Remove an entry that nothing clones any more.
- **Copy tests** — A test that edits a copy and checks the original is unchanged.

### Failure modes under load
<!--meta polarity=failure-->

- **Shared mutable state** — A shallow copy shares a list or map with the original and edits cross over.
- **Cycles** — A recursive deep copy of a graph with cycles overflows the stack unless the copier tracks visited objects.
- **Duplicate identity** — A copy keeps the original's id and two records collide.
- **Subclass slice** — A clone method in the base class that calls the base constructor returns the base type. The copy loses the subclass's fields.

### Readiness checklist
<!--meta polarity=check-->

- Each clone is tested for missing fields and for independence from the original
- Ids, timestamps and caches are reset in the copy
- Cyclic structures are handled or ruled out
- Subclasses override the copy method

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Creation](../../../themes/object-creation.md) — Make new objects by copying an existing instance. {#fluency-object-creation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Abstract Factory](./abstract-factory.md) — An abstract factory can clone registered prototypes instead of calling constructors

**Alternative to**

- [Factory Method](./factory-method.md) — Copy a configured instance vs. add a factory subclass for each product
- [Builder](./builder.md) — Copy a configured example vs. assemble a new object step by step

<!-- relationships:end -->
