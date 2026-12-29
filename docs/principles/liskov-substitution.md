---
title: Liskov Substitution Principle
description: A subtype must stand in for its base type without breaking the caller
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, polymorphism, abstraction, boundaries]
status: stable
aliases: [LSP, Liskov substitution principle, behavioural subtyping, substitutability]
solves: [a subclass throws on a method the base class promised to support, swapping in a derived class broke code that only knew about the parent, my Square subclass of Rectangle fails when I set width and height separately, the interface says one thing but this implementation quietly does another, my code is full of instanceof checks because some subclasses cannot do what others can]
asks: [How do I check that a child class really honours everything its parent guarantees before I use inheritance?, Which object-oriented rule says any derived class must be usable wherever the parent is expected?, "When is it wrong to make one class a child of another, even if it sounds right?", "An override strengthens preconditions and weakens postconditions, so polymorphic callers fail; which design rule does that violate?"]
---

# Liskov Substitution Principle

A subtype must be substitutable for its base type without changing a program's correctness. An object that claims an interface has to honour its contract — not just the method signatures, but the promises behind them.

## What it says
<!--meta block=description-->

A subtype must be substitutable for its base type without changing the program's correctness. Barbara Liskov framed it in her keynote "Data Abstraction and Hierarchy" (1987). She and Jeannette Wing formalised it in "A Behavioral Notion of Subtyping" (1994). It is about behaviour, not shape. A subtype must accept at least what the base accepts and promise at least what the base promises. It must also keep the base's rules about object state and how that state can change.

## Explained
<!--meta block=explain-->

The Liskov substitution principle says code that relies only on a base type's contract must stay correct when handed any subtype. A subtype must keep every promise the base type makes. Matching method signatures is not enough: inputs, results and object state must keep the contract too. When it breaks a promise, callers that know only the base type can fail, and their own code does not show why. The usual patch is a type check at each call site. Inherit only when the subtype can stand in for the base type everywhere the base is used. A square is a rectangle in geometry, but not under a contract where width and height change separately. Do not inherit merely to reuse code.

- **More types to maintain.** Splitting a false hierarchy into an interface and sibling classes adds types to name, document and test. Keep each interface small.
- **Lost reuse.** Sibling classes do not inherit each other's code, so a few lines repeat. Hold a shared helper by composition.

**Example.** A Rectangle class lets callers set width and height separately, and a test runs r.setWidth(5); r.setHeight(4); assert r.area() == 20. A team adds Square extends Rectangle, where setting either side sets both. The same test now computes 16 and fails. A layout routine that sets both sides of a Rectangle also gets a wrong area. A fix inside the hierarchy, such as a no-op setHeight, breaks the promise a different way. The team drops the inheritance: Rectangle and Square become separate classes sharing a Shape interface with area(). The cost is that neither inherits the code that stores its sides, so a few lines are written twice.

## Why it helps
<!--meta block=rationale-->

Polymorphism is a promise to the caller: you can hold a reference to the base type without knowing which concrete type is behind it. The Liskov substitution principle keeps that promise. A subtype breaks it when it throws where the base promises a result, or accepts fewer inputs than the base. Callers then start asking which subtype they hold, with the `instanceof` checks that polymorphism was meant to remove.

The canonical breach is `Square extends Rectangle`. The setters cause it: if the sides cannot change after construction, a Square can keep every promise of a Rectangle.

## Applying it
<!--meta block=applying-->

Hold every subtype to the base type's contract:

- Accept at least what the base accepts. A subtype that rejects a negative input the base took demands more of its callers (a stronger precondition). It breaks every caller that passes one.
- Never override a method to throw “not supported” for behaviour the base type promises. A subtype that does so breaks the contract.
- Preserve invariants: a subtype can add state, but must not put an object into a configuration the base type forbids.
- Respect the base type's history: a subtype must not let an object change over its lifetime in ways the base ruled out. Suppose a subclass adds a setter to an immutable type. Each single state is legal, yet a caller who was promised a fixed value now sees it change. A change that a caller cannot see through any base method is allowed.
- Ask whether the type can stand in for the base type under its contract. The everyday sense of "is a" does not decide it.
- In review, look for an instanceof or other type check on a base-typed value. Look also for an override that has an empty body, throws where the base returns, or adds a guard on its inputs. Each is a reason to check the contract, not proof of a breach. Run the base type's contract tests against each subtype; a subtype that fails one breaks the contract.
- Guarantee at least what the base guarantees: no weaker postconditions (promises about the result), and no exception types the base does not declare. Where the language allows it, parameter types can widen and return types can narrow, never the reverse.

The check: does every caller that relies only on the base type's contract stay correct with this subtype? If not, the subtype breaks the contract.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Rectangle and Square as siblings behind one interface** — Your layout routine sets width and height separately on a Rectangle. Make Rectangle and Square separate classes behind a Shape interface with area(), so the routine never receives a square. You pay a few repeated lines that store the sides; hold a shared helper by [composition](composition-over-inheritance.md).
- **A wrapper that keeps the wrapped contract** — You wrap a service to add logging. The wrapper accepts every input the wrapped object accepts and returns what it returns. The [decorator](../patterns/gof/structural/decorator.md) keeps the contract, so you add or remove it where the service is created and edit no caller.
- **An empty stand-in that keeps the base contract** — You replace a missing collaborator with a [null object](../patterns/gof/extra/null-object.md) whose methods do nothing. This keeps the contract only where the base does not promise an effect, as with a logger that can discard messages. Callers run the same code path with the real object or the empty one. You delete the null checks in those callers.
- **A new subtype that needs no caller edits** — You add a subtype that keeps the base contract for inputs, results and object state. Every caller that relies only on that contract handles it unchanged. That substitutability is what lets you extend the code without editing those callers, as [open-closed](open-closed.md) asks.

### Bad
<!--meta polarity=bad-->

- **Square extends a Rectangle with setters** — A test calls setWidth(5) then setHeight(4) and expects area 20. Square sets both sides on either call, so the test computes 16 and fails. A no-op setHeight only breaks the promise differently.
- **An override that throws “not supported”** — A subtype inherits a method that the base promises to support, and its override throws. A caller that knows only the base fails at run time. Java's List avoids the breach by marking add optional. The List from Collections.unmodifiableList throws UnsupportedOperationException, so callers cannot rely on add. A method that some subtypes cannot support makes the interface too wide. Split it by caller role, per [interface segregation](interface-segregation.md), so the subtype never inherits the method.
- **A type check at each call site** — A subtype accepts fewer inputs than the base. Callers then check which type they hold before each call. Each check couples the caller to that subtype. The next subtype that breaks the contract then needs an edit at every such call site, which is the cost substitution was meant to remove.
- **Inheriting only to reuse code** — You extend a class for its code, although your type cannot stand in for the base type. The hierarchy can then fill with no-op overrides and methods that throw. Share an interface and hold the reused code by composition instead.

## Use cases
<!--meta block=usecases-->

- **Overriding a step in a fixed outline** — Each step you override in a [template method](../patterns/gof/behavioral/template-method.md) must keep the base contract for that step. If a step breaks it, callers that run the whole method on your subclass can fail.
- **Writing a wrapper around an existing type** — A wrapper is safe only when it keeps the contract of what it wraps. Run the same contract tests against both.
- **Deciding between inheriting and composing** — Inherit only when the subtype can stand in for the base type everywhere the base is used. When it cannot, hold the collaborator instead, and accept a few repeated lines.
- **Tracing failures that appear only with one subtype** — The callers know only the base type, and their own code does not explain the failure. Before you patch them, check the subtype against the base contract. If it keeps the contract, the caller relies on something the base never promised.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a Square that breaks the Rectangle contract, and a shared interface that keeps it"
// Before: Square inherits Rectangle but changes what setWidth promises.
class Rectangle { w = 0; h = 0; setWidth(n: number) { this.w = n; } setHeight(n: number) { this.h = n; } area() { return this.w * this.h; } }
class Square extends Rectangle {
  setWidth(n: number) { this.w = this.h = n; }   // surprise: height moves too
  setHeight(n: number) { this.w = this.h = n; }
}
function resize(r: Rectangle) { r.setWidth(5); r.setHeight(4); return r.area(); } // 20 for Rectangle, 16 for Square

// After: no inheritance; both honour one small contract.
// The sides are readonly, so a caller such as resize builds new Rect(5, 4) instead.
interface Shape { area(): number }
class Rect implements Shape { constructor(readonly w: number, readonly h: number) {} area() { return this.w * this.h; } }
class Sq implements Shape { constructor(readonly side: number) {} area() { return this.side ** 2; } }
```

## Taken too far
<!--meta block=overreach-->

The first error is to read the contract as every detail a caller can observe, instead of what the base type specifies. Liskov and Wing measure a subtype against the specification of the base type. A subtype can therefore log, run faster or return a cached result where that specification allows it. If every difference in behaviour counts as a breach, no override can do anything new.

The second error is to keep an inheritance that does not fit and add code to save it. That brings more abstract base classes, no-op overrides of methods that promise an effect, and methods that throw “not supported”. Those overrides are breaches, not ways of meeting the contract.

When you cannot make a subtype pass the base type's contract tests, the relationship is wrong. Compose, or share an interface instead of a base class.

## Sources and cases
<!--meta block=wild-->

- **[mypy \[override\] check](https://mypy.readthedocs.io/en/stable/error_code_list.html)** — version 2.5, 2026; reports an override with incompatible argument or return types, citing the Liskov principle. It compares types, not behaviour. {#wild-mypy-override}
- **[Dan North on the Liskov principle](https://speakerdeck.com/tastapod/why-every-element-of-solid-is-wrong)** — PubConf talk, 2016; the principle makes developers think in class hierarchies, where composition is simpler. {#wild-solid-is-wrong}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Open/Closed Principle](./open-closed.md) — Substitutability is what lets you add a subtype without editing the caller.
- [Composition over Inheritance](./composition-over-inheritance.md) — When a subtype cannot honour the contract, hold the collaborator instead of inheriting from it
- [Decorator](../patterns/gof/structural/decorator.md) — A wrapper is safe only if it keeps the contract of what it wraps, so callers can use either one
- [Null Object](../patterns/gof/extra/null-object.md) — A stand-in must keep the base contract, so callers behave correctly whether the real object or the empty one is behind it
- [Template Method](../patterns/gof/behavioral/template-method.md) — A template method fixes the order of the steps. A step that you override must keep the base contract, or the callers of the whole method can fail.
- [Interface Segregation Principle](./interface-segregation.md) — A subtype that must throw on inherited methods shows the interface is too wide; split it by caller role.
- [Proxy](../patterns/gof/structural/proxy.md) — A proxy must keep the contract of the object it stands for
- [Strategy](../patterns/gof/behavioral/strategy.md) — Each swapped strategy must keep the interface contract

<!-- relationships:end -->
