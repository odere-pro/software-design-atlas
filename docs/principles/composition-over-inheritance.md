---
title: Composition over Inheritance
description: "Build behavior by assembling small objects, not by inheriting a deep class hierarchy"
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, composition, extensibility, decoupling]
status: stable
aliases: [composite reuse principle, CRP, favor composition over inheritance, prefer composition over inheritance, has-a over is-a, delegation over inheritance]
solves: [my subclass broke when the parent class changed a method it relied on, the class hierarchy is so tall that adding one variant means touching every level, I need to change an object's behavior at runtime but inheritance fixes it at compile time, I keep adding subclasses for every combination of features and it's exploding, I inherited a class just to reuse one method and dragged in everything else it does]
asks: [How do I replace a tree of subclasses with one class that holds interchangeable parts?, Which object-oriented guideline says a class should hold a helper and forward calls to it rather than extend it?, "Should my class extend another class, or just keep one inside it and use it?", We have channel times priority subclasses for alerts; when is extending a base class still right compared with injecting collaborators?]
---

# Composition over Inheritance

Prefer to build an object's behavior out of smaller collaborating objects it holds and delegates to, rather than inheriting it from a base class. Composition lets you swap parts at runtime and combine them. In Java or C#, a subclass cannot switch to a different parent class at runtime.

## What it says
<!--meta block=description-->

“Favor object composition over class inheritance” is one of two principles the Gang of Four name in the introduction to Design Patterns (1994). The other is “program to an interface, not an implementation.” Inheritance reuses a parent class by extending it. Composition reuses a collaborator, another object, by holding a reference and forwarding work to it. The word is “favor”, not “always”: try composition first, and keep inheritance for a true, stable is-a (a Circle is a Shape).

## Explained
<!--meta block=explain-->

Composition over inheritance is advice about how a class gets its behaviour: hold an object that provides it, and hand the work over. With inheritance, the class is a subclass and receives the behaviour from its parent. That ties it to how the parent works inside, so a change to the parent can break it. When two behaviours vary, inheritance also needs a subclass for each combination. If you hold the object behind an interface, you can swap it while the program runs and test each part alone. Choose composition when a class uses another but is not a kind of it. A report uses a sorting strategy, while a Circle is a Shape. Keep inheritance for a true, stable is-a whose parent is written to be extended, such as a fixed taxonomy or a framework base class. Composition has a cost. If callers need the held object's methods, languages such as Java need a forwarding method for each. When nothing varies behind those methods and the parent is written to be extended, a short subclass is simpler.

**Example.** A notification system has EmailAlert and SmsAlert, plus UrgentEmailAlert and UrgentSmsAlert as subclasses. Adding push means 2 more classes, because every channel needs an urgent variant, and 3 channels with 2 priorities make 6 classes. The team replaces the tree with one Alert class that holds a Channel (email, text message (SMS) or push) and a Priority policy. The new design also has 6 classes: Alert, 3 channels and 2 priorities, behind 2 small interfaces. A fourth channel then adds 1 class instead of 2. The cost is that Alert must forward send() to its channel by hand, and a reader follows three objects instead of one.

## Why it helps
<!--meta block=rationale-->

The Gang of Four call inheritance white-box reuse: the parent's internals are often visible to the subclass, so it can depend on them. Change a method that the parent uses internally, and a distant subclass that overrode or relied on it can break. This is the fragile base class problem: the edit looks local, and a class somewhere else fails. Joshua Bloch's Effective Java (2001) shows the dependence. A `HashSet` subclass counts insertions in both `add` and `addAll`. Each element passed to `addAll` is counted twice, because the parent's `addAll` calls `add`.

Composition is black-box reuse: the holder reaches the collaborator only through its public interface. An edit inside the collaborator cannot break the holder while that interface keeps its contract. If the field has an interface type, you can also replace the collaborator with any other object that honours the interface. You can do that for one instance, and while the program runs.

## Applying it
<!--meta block=applying-->

Before you extend a class (is-a), try to hold an object of it in a field (has-a):

- Give the object a field for the varying behavior and delegate to it, instead of subclassing to override a method.
- Program to an interface: depend on what the collaborator does, not on its class. Then you can swap the implementation, or pass it in from outside.
- Pick the pattern that fits the variation. [Strategy](../patterns/gof/behavioral/strategy.md) swaps an algorithm. [Decorator](../patterns/gof/structural/decorator.md) wraps an object to add one responsibility. [Bridge](../patterns/gof/structural/bridge.md) separates two axes that vary independently.
- When a subclass uses `protected` members that the parent does not document for subclasses, a parent edit can break it. Move the behaviour into a held object.
- Ask whether one class uses or holds the other (has-a) or is a kind of it (is-a). It is a true is-a only if the subtype can stand in for the supertype everywhere.
- In review, look for class names that multiply (UrgentEmailAlert, UrgentSmsAlert) and for type checks on a subclass. Each is a reason to run the test below, not proof of a fault.

The test has four conditions. The is-a is true and permanent. The parent is written to be extended. The subclasses vary in one way only. No object needs to change that behaviour while the program runs. If all four hold, inherit, as Circle does from Shape. If one fails, do not inherit. Hold the part that varies, or an object of the parent class if nothing varies. An UrgentEmailAlert fails: it varies by channel and by priority.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Alerts that hold a channel and a priority** — Email and text-message alerts, each with an urgent subclass, need 2 new classes per channel. Replace the tree with one Alert holding a Channel and a Priority policy. At 3 channels both designs have 6 classes. A fourth channel then adds 1 class, not 2. You pay with a hand-written send() that forwards, and a reader follows three objects instead of one.

  ```typescript
  interface Channel { send(msg: string): void }
  interface Priority { mark(msg: string): string }

  class Alert {
    constructor(private channel: Channel, private priority: Priority) {}
    send(msg: string) {
      this.channel.send(this.priority.mark(msg));
    }
  }

  const urgentPush = new Alert(new PushChannel(), new Urgent());
  ```

- **A report that uses a sorting strategy** — A report uses a sort order; it is not a kind of sorter. Give the report a sorting object behind an interface instead of a subclass per order. You can swap the order while the program runs. You can also test the report with a fixed sorter and test each sorter on its own.

- **A logger whose format and target vary apart** — A logging service varies by format and by target. With a subclass per pairing, N formats and M targets need N×M classes. Hold one format object and one target object instead. Adding a target then means one new class, and every existing format works with it unchanged.

- **A shape taxonomy kept as inheritance** — A Circle is a Shape, and that taxonomy is fixed. Keep the subclass. A short subclass is simpler than a wrapper that forwards every Shape method. The tie to the parent is a small risk while Shape is written to be extended and its contract does not change.

### Bad
<!--meta polarity=bad-->

- **Forwarding wrappers around a stable is-a** — A team applies the rule everywhere and wraps a framework base class meant to be extended. Each method callers need gets a forwarding line, so the wrapper grows into a long run of pass-through calls. Nothing varies behind it, so the wrapper gives you nothing to swap. Inherit from the base class, or expose the wrapped object.
- **A subclass per combination of behaviours** — EmailAlert and SmsAlert each grow an urgent subclass. Adding push makes three channels and two priorities, so 6 classes, and every new channel adds 2 more. One object cannot vary channel and priority independently, so the tree grows with the product of the two axes.
- **Children that depend on parent internals** — Subclasses rely on internal members of a shared parent. A change to one of those members can then break each child that relies on it, though the edit looked local. Hold the shared behaviour as a collaborator behind an interface. A change that keeps the interface's contract then does not reach the classes that use it.

## Use cases
<!--meta block=usecases-->

- **Two behaviours that vary independently** — A class must vary along two axes, such as channel and priority or format and target. Compose one object per axis, so the class count grows with the sum of the variants, not their product.
- **Behaviour chosen while the program runs** — A setting or a user choice picks the behaviour after the object exists. Hold the behaviour as a collaborator and replace it in place, because in Java or C# an object keeps the class it was created with.
- **Units you want to test apart** — You want to test a class without the behaviour it uses. Pass in a stand-in collaborator through the interface, so the test covers one class and not its whole parent chain.
- **A parent class that changes often** — A shared base class keeps changing, and subclasses that rely on the changed members keep breaking. Move the changing behaviour into a collaborator. A change that keeps the collaborator's contract then does not reach the classes that hold it.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a subclass per variation, and one class holding two swappable collaborators"
// Before: one subclass per format, and each override calls the parent's render().
class Report {
  constructor(protected rows: string[][]) {}
  render(): string { return this.rows.map(r => r.join(",")).join("\n"); }
}
class CsvReport extends Report {
  render(): string { return super.render() + "\n"; }  // can break if Report.render changes
}
class PdfReport extends Report {
  render(): string { return "%PDF " + super.render(); }
}
class UrgentCsvReport extends CsvReport {  // a second axis doubles the classes
  render(): string { return "URGENT\n" + super.render(); }
}

// After: the report holds one object per axis and delegates to both.
interface Format { encode(rows: string[][]): string }
interface Marker { mark(text: string): string }
class FormattedReport {
  constructor(private rows: string[][], private format: Format, private marker: Marker) {}
  render(): string { return this.marker.mark(this.format.encode(this.rows)); }
}
const csv: Format = { encode: rows => rows.map(r => r.join(",")).join("\n") + "\n" };
const urgent: Marker = { mark: text => "URGENT\n" + text };
new FormattedReport([["a", "b"]], csv, urgent).render();  // a new format or marker is one object, no subclass
```

## Taken too far
<!--meta block=overreach-->

Composition over inheritance is a preference, not a prohibition. Some is-a relationships are true and stable, with a parent that is written to be extended. If you refuse inheritance there, you replace a three-line subclass with hand-written forwarding methods that add no meaning.

Kotlin's `by` delegation and Go's struct embedding supply that forwarding, so the cost is mainly in languages without it, such as Java. If a wrapper exposes every method of the held object unchanged, and nothing varies behind it, remove it. Call the collaborator directly, or inherit if the test above allows it. If one of the four conditions fails, a wrapper that changes even one method, as a decorator does, is worth its forwarding methods. For the counting `HashSet` in “Why it helps”, a wrapper counts each element once.

## Sources and cases
<!--meta block=wild-->

- **[Kotlin final-by-default classes](https://kotlinlang.org/docs/inheritance.html)** — Kotlin 1.0, 2016; an ordinary class cannot be subclassed unless its author marks it open. {#wild-kotlin-final-by-default}
- **[Steven Lowe on composition and inheritance](https://www.thoughtworks.com/insights/blog/composition-vs-inheritance-how-choose)** — Thoughtworks, 2015; if you mostly forward to one held object, inheritance can fit better. {#wild-lowe-composition-inheritance}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Strategy](../patterns/gof/behavioral/strategy.md) — Strategy holds a pluggable behaviour object instead of subclassing for each variant.
- [Decorator](../patterns/gof/structural/decorator.md) — Decorator stacks behaviour by wrapping objects, avoiding a subclass per combination.
- [Bridge](../patterns/gof/structural/bridge.md) — Bridge holds the implementation as a separate object, so two varying axes need no class per pair.
- [Atomic Design](../patterns/frontend/atomic-design.md) — Atomic Design builds each larger interface component from smaller ones, not from a parent component class
- [Liskov Substitution Principle](./liskov-substitution.md) — Liskov substitution is the test for inheritance: inherit only if the subtype can stand in for the base type everywhere
- [Dependency Injection](../patterns/gof/extra/dependency-injection.md) — Dependency injection passes a class the objects that it holds, so the class does not create them itself
- [Open/Closed Principle](./open-closed.md) — Held parts behind an interface are one way to add behaviour without editing existing code.
- [Object Structure](../themes/object-structure.md) — Object Structure compares patterns in which one object holds others: bridge, decorator, composite
- [Render Props](../patterns/frontend/render-props.md) — Render props is one way to reuse UI logic without a base class

**Demonstrated by**

- [Connect Four](../designs/connect-four.md) — The computer opponent is a separate BotEngine object, not a BotPlayer subclass, so Player stays plain data
- [Logging Service](../designs/logging-service.md) — Each destination holds one formatter and one sink, so formats and targets need no class per pair

<!-- relationships:end -->
