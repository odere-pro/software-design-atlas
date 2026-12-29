---
title: Bridge
description: Decouples an abstraction from its implementation
area: gof-structural
owner: Oleksandr Derechei
tags: [low-level-design, decoupling, composition, extensibility, abstraction]
status: stable
aliases: [handle/body, pimpl, opaque pointer, pointer to implementation, compiler firewall]
solves: [every time I add a shape I have to add one subclass per platform too, my class count doubles whenever a new backend shows up, one class is doing both what it means and how it draws it and I cannot untangle them, I want to pick the storage backend at startup but it is baked into the class hierarchy, changing a private field forces every file that includes this header to rebuild]
asks: [How do I split a class that varies in two independent ways so that each side can grow separately?, "Which design pattern replaces one subclass per combination with two small hierarchies, where one delegates its work to the other?", "I have many report kinds and many file types, so how do I avoid writing a class for every pair?", Our C++ library must keep a stable ABI while internals change; how can private members hide behind a forwarding object?]
---

# Bridge

Splits a class into two hierarchies — an abstraction and its implementation — joined by a reference, so each can evolve on its own without dragging the other along.

## What it is
<!--meta block=description-->

One subclass per combination of two independent variations gives m times n classes, where m and n count the variants on each side. A bridge splits the class in two. The abstraction clients use holds a reference to an implementation and delegates the real work to it, so each side grows by subclassing alone. The count falls to m plus n.

## Explained
<!--meta block=explain-->

Choose a bridge over one subclass per combination when a class varies in two independent ways and both will keep growing. You keep two small hierarchies: the abstraction your code calls, and the implementation it hands the work to. As one tree, 3 shapes on 4 platforms is 12 classes. As a bridge it is 3 plus 4. When only the implementation swaps behind a fixed class, a [strategy](../behavioral/strategy.md) object does the job with less structure.

- **Early indirection.** With one implementation it is an extra hop and file for a call that could be direct, so wait for the second one.
- **Wrong axes.** Things that always change together now change in two places, so check past changes that the axes really move apart.
- **Late retrofit.** Splitting a class that already fuses both concerns means touching every subclass, so add the bridge once a second implementation looks likely.

**Example.** A report class has 3 kinds (sales, stock, audit) and must export to 4 formats: PDF, CSV, HTML and Excel workbook (XLSX). As subclasses that is 12 classes, and a fifth format adds 3 more. As a bridge you write 3 report classes and 4 exporters, 7 in all, and the fifth format adds 1. But if each report only ever ships as PDF, the exporter layer is an extra hop with no return. And if audit reports need a special layout in every format, the axes are not independent, and the exporters fill with checks on report kind.

## How it works
<!--meta block=structure-->

```mermaid caption="Which class holds the link, and which way does a call cross it?"
classDiagram
    class Abstraction {
      -impl Implementor
      +operation()
    }
    class RefinedAbstraction
    class Implementor {
      +operationImpl()
    }
    class ConcreteImplA
    class ConcreteImplB
    Abstraction <|-- RefinedAbstraction : adds what callers ask for
    Abstraction o-- Implementor : operation() calls impl.operationImpl()
    Implementor <|.. ConcreteImplA : one way to do it
    Implementor <|.. ConcreteImplB : another way
```

## Variations
<!--meta block=variations-->

- **Pimpl idiom** — C++'s pointer-to-implementation: a class exposes a stable public face while its private members live behind an opaque pointer — a compiler firewall. Changing private members no longer recompiles callers or breaks compiled clients, because the application binary interface (ABI) holds. Here the single implementor is the point: the gain is build isolation, not variation, so the one-implementor warnings elsewhere do not apply.
- **Handle / Body** — The classic name for the same split — a lightweight handle that clients pass around, backed by a heavier body object it can share or swap.
- **Runtime-swappable implementor** — The abstraction chooses or replaces its implementation at runtime — selecting a platform driver, a storage backend, or a rendering engine based on configuration or environment.
- **Hierarchical implementor** — The implementation side itself grows a small tree (a base implementor with specialised variants), letting a family of related backends share behaviour behind one interface.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Two things vary on their own**, so you add classes instead of one per combination — 3+4, not 3×4.
- **You can pick the implementation** while the program runs, and swap it if the abstraction exposes a way to change it, rather than hard-wiring it at build time.
- **Hides the implementation from callers**, acting as a firewall between them and the details.
- **You can add an implementation or a refined abstraction** without touching the other side, so long as the implementor interface stays put.

### Cons
<!--meta polarity=con-->

- **Adds an extra layer** and more moving parts before any payoff shows up.
- **You follow two hierarchies** — reading one behaviour means opening both.
- **The implementor interface is costly to change** — a new operation on it touches every implementor, so keep it narrow.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **One type varies along two separate axes** that each keep growing on their own.
- **You want to switch the underlying implementation** at runtime, not lock one in at build time, and the abstraction side also keeps growing; swapping alone is a strategy.
- **You need to hide a platform or backend** behind one stable, published interface whose operations keep growing too; one fixed operation over a swapped backend is a strategy.

### Avoid when
<!--meta polarity=avoid-->

- **There is only one implementation** and no realistic prospect of a second, Pimpl aside.
- **Abstraction and implementation are not independent** — they always change together.
- **A plain strategy object or simple composition** already handles the variation.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Reports that hand their rows to an exporter** — You ship 3 report kinds (sales, stock, audit) in 4 formats (PDF, CSV, HTML, XLSX). Each report holds an exporter and passes it the rows. You write 7 classes, not 12, and a fifth format costs 1 class instead of 3. The seam pays because report kinds and formats change for separate reasons.

  ```typescript
  interface Exporter { write(rows: string[][]): string }
  class CsvExporter implements Exporter {
    write(rows: string[][]) { return rows.map(r => r.join(",")).join("\n") }
  }
  abstract class Report {
    constructor(protected out: Exporter) {}
    abstract rows(): string[][]
    render() { return this.out.write(this.rows()) }
  }
  class SalesReport extends Report {
    rows() { return [["region", "total"], ["north", "1200"]] }
  }
  const csv = new SalesReport(new CsvExporter()).render()
  ```

- **Query code written against the java.sql interfaces** — Your application calls Connection, Statement and ResultSet, and a driver registered with DriverManager supplies the implementation. One published interface hides every vendor, so moving from PostgreSQL to MySQL swaps the driver jar and URL, not queries, where your SQL is vendor-neutral.

- **Widgets that delegate drawing to a platform peer** — Each heavyweight java.awt.Component hands its drawing and native event handling to a ComponentPeer that the platform Toolkit creates. The widget hierarchy grows without knowing which operating system draws it. A port to a new windowing system adds peers and leaves every widget class untouched.

- **A C++ class behind an opaque pointer** — You move the private members behind a pointer to an implementation. Changing them no longer recompiles every caller, and the ABI holds while the public header stays unchanged. You buy build isolation, not variation.

### Bad
<!--meta polarity=bad-->

- **An exporter layer for reports that only ship as PDF** — Every report goes out in one format, and nobody plans a second. The exporter interface adds a hop and a file to a call that could be direct, and nothing pays for it. Draw the seam once a second format is planned.
- **Axes that always change together** — Audit reports need a special layout in every format, so each exporter fills with checks on report kind. A change to the audit layout now edits four exporters, and the two hierarchies are no longer independent. Before you split, check past changes: if both sides moved together, keep them in one class.
- **Two hierarchies where only the algorithm swaps** — You have one fixed abstraction and want to choose its implementation at runtime. The refined-abstraction side never grows, so its base class is a split with no second subclass. Pass a [strategy](../behavioral/strategy.md) object instead. The bridge earns its cost only when the abstraction side keeps growing.
- **A bridge retrofitted to join two mismatched classes** — Two existing classes already disagree on their method names, and you split one into a bridge to make them fit. Retrofitting the split touches every subclass, and the problem was never two growing axes. Wrap the existing class in an [adapter](adapter.md) instead; a bridge is a split you design up front.

## Use cases
<!--meta block=usecases-->

- **A drawing library with shapes on several platforms** — Your shapes and your target platforms both keep growing. With 3 shapes on 4 platforms, a bridge needs 7 classes where one subclass per pair needs 12. Each new platform then costs one class, not one per shape, because you [compose](../../../principles/composition-over-inheritance.md) the two hierarchies.
- **A backend picked from configuration at startup** — Your service selects a storage backend, platform driver or rendering engine from its environment, and the operations built on that backend keep growing too. A deploy changes the backend without a rebuild. If only the backend swaps, a [strategy](../behavioral/strategy.md) object is enough.
- **A published interface over a platform you may replace** — Callers depend on your library's interface, which keeps gaining operations, and the platform under it may change. The bridge keeps the implementation details out of callers' code. You can replace the platform while every caller compiles unchanged, as long as the implementor interface stays put.
- **A family of backends that share most of their behaviour** — Several related backends differ in a few steps and share the rest. Give the implementation side its own small tree: a base implementor with specialised variants. The shared code lives once in the base, and the abstraction still sees one interface.
- **A class whose private members slow every build** — Many files include one header whose private members change often. Move the members behind a pointer to an implementation, so callers see a stable public header. A change to the members no longer recompiles every caller.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — notifications bridged over delivery channels"
// Implementation side — the "how" a message actually goes out.
interface Channel { send(to: string, text: string): void }

class EmailChannel implements Channel {
  send(to: string, text: string) { console.log(`email ${to}: ${text}`); }
}
class SmsChannel implements Channel {
  send(to: string, text: string) { console.log(`sms ${to}: ${text}`); }
}

// Abstraction side — the "what", holding a Channel: this reference is the bridge.
abstract class Notification {
  constructor(protected readonly channel: Channel) {}
  abstract notify(to: string, event: string): void;
}

class StandardNotification extends Notification {
  notify(to: string, event: string) {
    this.channel.send(to, `Update: ${event}`);
  }
}
class UrgentNotification extends Notification {
  notify(to: string, event: string) {
    this.channel.send(to, `URGENT — ${event}, respond now`);
  }
}

// Two kinds on two channels, mixed freely; a third channel adds one class, not two.
new UrgentNotification(new SmsChannel()).notify("+15550100", "server down");
new StandardNotification(new EmailChannel()).notify("ops@co", "deploy ok");
```

## In the wild
<!--meta block=wild-->

- **Java Database Connectivity (JDBC)** — Java standard since 1997; code calls the java.sql interfaces, and a vendor driver jar implements them for PostgreSQL, MySQL or Oracle. {#wild-jdbc}
- **Qt Platform Abstraction (QPA)** — Qt 5 onward (2012); QWindow hands native work to a QPlatformWindow from a per-OS plugin like qcocoa. {#wild-qt-qpa}
- **Qt d-pointer** — Current in Qt 6; nearly every public Qt class keeps its private data behind one pointer, so releases stay binary-compatible. {#wild-qt-d-pointer}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Where the split is drawn** — Which part is the abstraction and which is the implementor. A split on the wrong axis gives no benefit.
- **How the implementor is chosen** — Passed in at construction (the default, as in the sketch), from config, or by a factory.
- **Implementor interface size** — A narrow interface keeps new implementors cheap. A wide one makes each costly. Test each method: keep it only if the abstraction cannot build it from the others.
- **Swap at run time** — Whether the implementor can change after construction. Off by default, as in the sketch's readonly field. Allow it only if nothing is in flight when it changes and the old implementor's state is closed or handed over.

### Signals to watch
<!--meta polarity=signal-->

- **Class count against product of the dimensions** — Classes that grow as the product of two variations suggest a missing bridge, if the two variations are independent.
- **Implementor leaks** — Abstraction code that tests the concrete implementor type.
- **Interface churn** — Count implementors touched per change to the implementor interface. If most changes touch all of them, the interface is too wide.
- **Implementors and abstractions, counted separately** — If either count is one, the split is premature, Pimpl aside.

### Failure modes under load
<!--meta polarity=failure-->

- **Wrong axis** — Both sides vary together, so the bridge adds a layer and no freedom.
- **Fat implementor interface** — Every new abstraction needs a new method on all implementors.
- **Leaky implementor** — The abstraction casts to a concrete implementor to reach a feature. Add the feature to the interface only if every implementor can honour it; otherwise give the abstraction a second, narrow interface to ask for.
- **Premature bridge** — Only one implementor exists and the second never comes.
- **Stateful shared implementor** — One instance serves several abstractions or is swapped mid-use, so per-client state is shared or lost. Keep implementors stateless, or give each abstraction its own with one owner.

### Readiness checklist
<!--meta polarity=check-->

- Both sides have more than one variant now, or the second is named and scheduled (Pimpl aside)
- The abstraction never names a concrete implementor
- Each implementor passes the same contract tests
- The implementor interface is as narrow as the abstraction allows

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Structure](../../../themes/object-structure.md) — Separate an abstraction from its implementation so each varies alone. {#fluency-object-structure}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Composition over Inheritance](../../../principles/composition-over-inheritance.md) — Favours composing the two hierarchies over inheriting every combination.
- [Abstract Factory](../creational/abstract-factory.md) — A factory picks and configures which implementor the abstraction gets
- [Open/Closed Principle](../../../principles/open-closed.md) — Add either side by adding classes

**Often confused with**

- [Adapter](./adapter.md) — Fix a mismatch after vs. design the split up front
- [Strategy](../behavioral/strategy.md) — Split two hierarchies structurally vs. swap one algorithm at runtime

**Exposed to**

- [Leaky Abstraction](../../../hazards/leaky-abstraction.md) — Casting to a concrete implementor leaks it

<!-- relationships:end -->
