---
title: "High Cohesion, Low Coupling"
description: "Keep what changes together in one module, and keep modules knowing little about each other"
area: principles-craft
owner: Oleksandr Derechei
tags: [modularity, decoupling, maintainability]
status: stable
aliases: [Cohesion and coupling, Loose coupling, Coupling and cohesion, Low coupling high cohesion]
solves: [one small change means editing a dozen files across several modules, every module reaches into the internals of the others, changing one class breaks code in places that look unrelated, I cannot test one module without faking half the codebase]
asks: [How do I decide which classes belong in the same package so that a typical edit stays in one place?, What is the classic guideline about grouping code by reason to change and limiting what parts know of each other?, How should I group my code so that fixing one thing does not break other things?, "Each feature is spread across controllers, services and mappers; how do I use commit history to redraw module boundaries?"]
---

# High Cohesion, Low Coupling

Keep the things that change together inside one module, and keep different modules knowing as little about each other as you can.

## What it says
<!--meta block=description-->

**Cohesion** measures how strongly the parts inside a module belong together. **Coupling** measures how much one module needs to know about another. Larry Constantine developed the pair in the 1960s. He published it with Wayne Stevens and Glenford Myers in "Structured Design" (International Business Machines (IBM) Systems Journal, 1974). The aim is that a change stays inside one module, not that modules are small. A module can be tiny and still be coupled to everything around it.

## Explained
<!--meta block=explain-->

High cohesion means the parts of a module belong together because they change for the same reason. Low coupling means a module depends on little of any other module and only through a narrow interface. So most edits touch one module, and a module can be tested with few fakes. Cut by reason to change, not by technical layer or size, because a layer-shaped cut sends most features through several modules. Version history is good evidence of grouping, though bulk edits can mislead it. The cost is a design judgement that is often wrong the first time, and an extra interface wherever two modules meet. [Separation of concerns](separation-of-concerns.md) is the nearest neighbour: it splits by topic, and this principle splits by what changes together.

**Example.** A shop's tax rule changes. In the layered code, the edit touches 9 files: the order controller, the order service, the invoice builder, 3 mappers and 3 report queries. The review takes 2 people a full day. After regrouping around the pricing capability, the rule lives in one module with a 3-function interface. The same change touches 1 file and its tests. The regrouping took 6 days, which pays back only if changes like this recur. The risk was a module boundary in the wrong place, so the team checked version history first. Of the recent commits that touched any of those 9 files, 70% touched most of them.

## Why it helps
<!--meta block=rationale-->

Without cohesion, one reason to change touches many modules, and one module has many reasons to change. One change then spans several modules, and the developer must hold all of them in mind to be sure it is right. Without low coupling, a change inside one module can break another that reached into its details. Unit tests of the first module do not show that.

When related things sit together and modules meet only at narrow interfaces, most changes touch one or two modules, not ten. You can read one module without the others, test it with few fakes and replace it behind the same interface. A system changes many times over its life, so its boundaries affect the cost of every later change.

## Applying it
<!--meta block=applying-->

Use change as the test, because it shows where the real boundaries are:

- **Group by reason to change.** Count which files appear in the same commit (git log --name-only). Files that usually change together are candidates for one module, even across layers. Skip bulk renames and mechanical commits. With little history, group by business capability, such as pricing, not by technical layer.
- **Hide the internals.** Export a small interface and keep data shapes and helpers private, so callers cannot depend on them.
- **Depend on what you need.** Pass in the one function or narrow interface a module uses, not the whole object it came from.
- **Watch the dependencies.** If module A reaches past B's interface, or works mostly on B's data, the boundary is probably in the wrong place. Search the imports in both directions. If two modules import each other, merge them or move what both use into a third module.
- **Spot hidden coupling.** Two modules reading or writing the same table, global or config key are coupled even with no import between them.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Group a tax rule with the pricing it changes** — A shop has its tax rule spread over 9 files, such as the order controller. It moves the rule into one pricing module. The next tax change touches 1 file and its tests instead of 9. The regrouping cost 6 days, so it pays back only if tax changes keep recurring.

- **Read version history before you move a boundary** — Before regrouping, the team counts which files change together. Of the recent commits that touched any of the 9 files, 70% touched most of them. The new module boundary follows real change, not a guess. Leave bulk edits, such as a rename, out of that count, because they touch many files for reasons that will not repeat.

- **Pass a module only what it uses** — A tax function that takes the whole order can read every field the order has. Give it the amount and the region instead. A change to other order fields then cannot break it, and its test needs no order fake.

  ```typescript
  // coupled: knows the whole order
  function taxForOrder(order: Order): number {
    return order.amount * rateFor(order.region);
  }

  // narrow: depends only on what it uses
  function taxFor(amount: number, region: string): number {
    return amount * rateFor(region);
  }
  ```

### Bad
<!--meta polarity=bad-->

- **Cutting modules by technical layer** — Controllers in one module, services in another, mappers and queries in a third. Each layer looks tidy, but most features cross several layers. A tax change then edits 9 files and needs 2 reviewers for a full day.
- **Splitting modules by size and calling it done** — You cut a large module in two, and the halves still reach into each other. Each half is small, but most changes now cross both. Size is not a measure of coupling, so the split adds an interface to keep and isolates little.
- **Keeping two modules apart whose changes always cross** — The interface is clean, yet every change to one module forces a change to the other. The boundary adds an interface to maintain and isolates nothing. If nothing else needs the boundary, merge them, and draw the line where changes stop.

## Use cases
<!--meta block=usecases-->

- **One business rule change edits files all over the codebase** — Regroup the code by its reason to change. Use version history to place the boundary. If that kind of change recurs, the next one stays inside one module and one review.
- **Testing one module needs a pile of fakes** — Each fake stands in for a dependency of the module. Pass in only the data or the one function that it uses, so a test sets up little.
- **Services that must ship together on every release** — Check how often one change needs edits in several services. If most changes do, the boundaries are in the wrong place. Redraw them where most changes stay inside one service, so it can release on its own.
- **Any part of the code reaches into any other** — Hide each module’s internals behind a narrow interface. A change to the internals then stops at the boundary, unless modules also share a table, global or config key.
- **Carving a large domain into parts with their own model** — Group what changes together and keep each part’s model private. Other parts then depend on its interface, not on its internals.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a class that reaches into others, then the same task through narrow interfaces"
// Before: Invoice reaches into Customer and Database, and sends mail itself.
class Invoice {
  send(customer: Customer, db: Database) {
    const addr = customer.profile.contact.addresses[0];   // reaches three levels in
    const rows = db.query("SELECT * FROM lines WHERE inv=?", this.id);
    mailer.send(addr.email, render(rows));                // data, formatting and delivery here
  }
}

// After: Customer owns its email; sendInvoice sees only what it is given.
class Customer {
  email(): string { return this.profile.contact.addresses[0].email; }  // a new address shape changes only this
}
const lines = (db: Database, id: string) => db.query("SELECT * FROM lines WHERE inv=?", id);
function sendInvoice(to: string, rows: Line[], send: (to: string, text: string) => void) {
  send(to, render(rows));                                 // knows an address, rows and a sender
}

// The caller wires the pieces together:
sendInvoice(customer.email(), lines(db, id), (to, text) => mailer.send(to, text));
```

## Taken too far
<!--meta block=overreach-->

Pushing for zero coupling can split modules until a simple task crosses five interfaces. Each interface is a contract that both sides must keep. Too many small modules therefore turn local changes into cross-module ones, the opposite of the aim. Judging cohesion by size has the same result. A module cut in two to make it smaller can become two halves that must always change together.

Some coupling is necessary. A checkout that needs a price must depend on something that supplies it, and three layers of indirection do not remove that need. Judge a boundary by whether changes stay inside it. When most changes cross it, move or remove it, unless another need, such as security isolation, justifies its cost.

## Sources and cases
<!--meta block=wild-->

- **[dependency-cruiser](https://github.com/sverweij/dependency-cruiser)** — v18, 2026; a forbidden rule with severity error fails the build when one module imports another it must not. {#wild-dependency-cruiser}
- **[A Philosophy of Software Design](https://web.stanford.edu/~ouster/cgi-bin/cs190-winter18/lecture.php?topic=modularDesign)** — John Ousterhout, 2018; calls the extreme of small classes "classitis": each adds an interface and hides little. {#wild-philosophy-of-software-design}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Separation of Concerns](./separation-of-concerns.md) — Splits code by topic, where this principle splits by what changes together
- [Law of Demeter](./law-of-demeter.md) — Fewer things one module must know about another
- [Dependency Inversion Principle](./dependency-inversion.md) — Modules depend on abstractions rather than on one another's details
- [Bounded Context](../patterns/ddd/bounded-context.md) — A context groups what changes together and keeps its model private
- [Single Responsibility Principle](./single-responsibility.md) — One reason to change is the unit that cohesion groups around.
- [Encapsulation](./encapsulation.md) — Hiding internals keeps a narrow interface narrow, so coupling stays low.
- [Layered / N-Tier](../patterns/architecture/layered.md) — Each layer hides its internals from the others, which lowers coupling. But a feature that crosses every layer still means an edit in each one.

**Prevents**

- [Shotgun Surgery](../hazards/shotgun-surgery.md) — Boundaries follow the changes, so most changes stay inside one module
- [Spaghetti Code](../hazards/spaghetti-code.md) — Clear boundaries stop any part reaching into any other
- [Big Ball of Mud](../hazards/big-ball-of-mud.md) — When modules group what changes together and meet only at narrow interfaces, most changes stay inside one module
- [Distributed Monolith](../hazards/distributed-monolith.md) — Boundaries drawn where changes stay inside them stop services having to release together.
- [God Object](../hazards/god-object.md) — Cohesion stops one class taking many reasons to change

<!-- relationships:end -->
