---
title: God Object
description: One class knows and does almost everything
area: hazards
owner: Oleksandr Derechei
tags: [anti-pattern, decoupling, separation-of-concerns, testability, code-smell]
status: stable
aliases: [God Class, The Blob, Kitchen Sink Class, Monster Class]
solves: [one class knows about everything and every feature has to touch it, unrelated features keep colliding in merge conflicts on the same file, testing this class means mocking half the system, the longest file in the repo grows every sprint and nobody can split it]
asks: [How do I break up a huge manager class step by step without breaking the code that calls it?, What is the name for the code smell where a single class has taken over dozens of unrelated jobs?, One file in our program does nearly all the jobs; why is that bad and how do I fix it?, "Our 6,000-line AppManager handles validation, SQL and billing; which responsibility should I extract first, and behind what facade?"]
---

# God Object

One class knows and does almost everything, until most changes to the system have to go through it.

## What it is
<!--meta block=description-->

A **god object** is one class that knows about most of the system and does most of the work. Each addition looked reasonable. You recognise it by what depends on it: many classes import it, and merge conflicts cluster in its file. Testing it means faking half the system. The defining trait is not length. A long class with one job is only large; a god object holds many unrelated jobs, so a change to one can break another.

## Explained
<!--meta block=explain-->

A god object grows because adding one more method to a familiar Manager or Context class is quicker than designing a new class. Over time it validates input, talks to the database, applies business rules and coordinates many other classes. The jobs share fields and helper methods, so you cannot safely change one without checking the others. The way out is gradual, one job at a time, and the steps are under How to avoid it. During the move, the old class can stay as a forwarding [facade](../patterns/gof/structural/facade.md).

- **Two entry points.** Callers can use the old class or the new one while the facade lives, so put a removal date on it.
- **Caller migration.** Every caller must move to the new class; do it one job at a time.

**Example.** An AppManager class has 6,000 lines and 12 dependencies. Last quarter 60 commits touched it. Of these, 45 changed the same invoice methods, for many different features, so invoicing is the first cut. The team pins today's invoice results with characterization tests. Then it creates an InvoiceService that holds the invoice state and takes 2 collaborators, the database and the tax calculator. AppManager keeps one-line forwards for 8 weeks, with the billing team as their owner. The callers move in that time, and then the forwards are deleted. Invoice tests drop from 12 fakes to 2, and invoice changes no longer edit AppManager.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does each added method make the class harder to split?"
flowchart TB
    A["New feature needed"] -->|"add to the familiar class"| B["One more method on the class"]
    B -->|"pulls in one more subsystem"| C["Class depends on more of the system"]
    C -->|"refactor cost rises"| D["Splitting it feels riskier than before"]
    D -->|"next feature arrives"| A
    C -->|"every subsystem talks to it"| E["Class becomes the main integration point"]
    E -->|"wiring the next one here is one line"| A
```

- No owner keeps each class to one responsibility, so the quickest choice is usually "add it here."
- The class becomes the main integration point, because it already holds the data and the callers. Wiring a new subsystem through it takes one line instead of a new interface.
- Deadline pressure rewards the fastest change, and extending an existing class beats designing a new collaborator and its tests.
- Weak or missing module boundaries let a class reach into unrelated concerns.
- Without [dependency injection](../patterns/gof/extra/dependency-injection.md), code often reaches for a global or a singleton instead of taking a narrow, explicit dependency.

## Why it hurts
<!--meta block=cost-->

- A change to one job can break another job, because the jobs share fields and helper methods.
- Unit tests must fake a large set of dependencies, so they are slow, brittle or never written.
- Parallel work collides: two developers on different features both edit the same file.
- Few people can hold the whole class in their head, so changes copy the nearby code without understanding it.
- A job inside it cannot be reused elsewhere until it is extracted, because it brings the whole class and its dependencies along.
- New engineers learn the system slowly. They meet the god object early, take it for the normal way to build here, and copy its structure into new code.

## How to avoid it
<!--meta block=mitigation-->

Stop the class growing before you try to shrink it. Every new responsibility gets its own class under [single responsibility](../principles/single-responsibility.md), even when one more method on the old class takes only a minute. Check this in every review, so a deadline does not decide it.

Choose the cut from version history: history shows the boundary, and the number of commits sets the order. Methods that keep changing in the same commits usually belong to one responsibility, even when their names do not show it. A method-level change-coupling report, such as CodeScene's X-Ray, finds these groups. Check that the commits are not one large feature that touched many jobs, then extract first the group that changes most often. When the history is short, group the methods by the fields they share, which is a sign of [cohesion](../principles/high-cohesion-low-coupling.md).

Before each extraction, write [characterization tests](../patterns/testing/golden-master.md) that pin the current behavior, so a move that changes it shows up. If the class needs too many fakes, run these tests through a public entry point of the system. Then move one job with Extract Class, together with the fields it owns. If two jobs write the same field, give it one owner. Move it with the job that changes it most, and let the other job call that class. A helper method that several jobs use, and that reads no fields, gets its own small class. Pass the new class only the collaborators it needs, through [dependency injection](../patterns/gof/extra/dependency-injection.md). Put it in its own module with a small public interface, so other code cannot use its internals.

Expect the old class to stay for a while as a facade for the jobs that moved out. For each of those jobs it keeps one-line forwards only, with no state and no branches. Once a forward holds state or makes a decision, the job starts to grow back. Give each extracted responsibility a named owner, and set a removal date for its forwards. Move the callers to the new class before that date, and delete a forward only when nothing calls it. Forwards that nobody owns tend to stay, and new code is added to them.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Cut where the commits cluster** — Extract first the job that most commits change. In the AppManager example above, 45 of 60 commits changed invoice methods, so invoicing went first. Its tests dropped from 12 fakes to 2.
- **Move the state with the job** — Give the new class the fields it owns, not just the methods. Callers of that job can then use the new class and stop importing the old one. The cost: every caller that touched those fields must move, so migrate them one job at a time.
- **Stop the growth before the split** — Every new job gets its own class, and the old one takes no new jobs. Each extraction then makes the god object smaller, because nothing new replaces what left. Use [single responsibility](../principles/single-responsibility.md) as the review test.
- **A forwarding facade with a removal date** — Leave the old methods as one-line forwards, so callers keep working while they move. The [facade](../patterns/gof/structural/facade.md) gives each job two entry points while it lives. A removal date and a named owner keep it from becoming permanent.

### Bad
<!--meta polarity=bad-->

- **Splitting a class that is only long** — A long class with one job is large, not a god object. Cutting it into pieces by line count spreads one job across several files. A change to that job can now touch several of them, and the coupling is no better.
- **Moving methods without their state** — The methods move to a new class, but the fields they use stay in the god object. Callers still need the old class for the data, so the coupling is the same as before. You paid for the move and got a second file to read.
- **Cutting along one large feature** — A single feature touched invoicing, accounts and reporting in the same commits. Grouping by those commits gives a new class with the same mix of unrelated jobs. Check that the methods change together across many commits, not inside one feature.
- **A facade that starts holding logic** — The forwarding layer gains a check here and a cached field there. It gains state and rules of its own, and many callers still depend on it. The old class is growing into a god object again, and those callers are as coupled as before.

## Use cases
<!--meta block=usecases-->

- **Merge conflicts keep landing in one file** — Check that the file is a class with many jobs, not a shared route table. Then group the methods that change together across many commits, and extract first the group with the most commits. Conflicts on that job then leave this file.
- **Tests need half the system faked** — Many fakes for one rule often point at a class with many jobs. Extract the job that the rule belongs to, with only the collaborators it uses. A test that needed 12 fakes can then need 2.
- **Reviewing a method added to a Manager or Context class** — Ask whether the method belongs to a job the class already has. If not, put it in a new class now, because quick additions are how a god object grows. Pass the new class its collaborators through [dependency injection](../patterns/gof/extra/dependency-injection.md).
- **A service layer turning into one manager class** — A [service layer](../patterns/enterprise/service-layer.md) can collect every use case into a single class. Give each operation its own class, as the [REPR](../patterns/architecture/repr.md) (Request-Endpoint-Response) pattern does. A new operation then adds a class instead of a method on the shared one.
- **An active record gaining business rules** — An [active record](../patterns/enterprise/active-record.md) class owns a row, and rules collect in it because the data is already there. Move each rule that is not about that row into its own class. The row class then changes only when the row or a rule about it changes.
- **Every client special case lands in one class** — A class that takes each client's special case changes for every client. Split it by job first. Where a job differs by client, give each client's variant its own implementation behind one interface. A split of the whole class by client scatters each job over many classes, which is [shotgun surgery](shotgun-surgery.md).

## In production
<!--meta block=wild-->

- **[Riel, Object-Oriented Design Heuristics](https://en.wikipedia.org/wiki/God_object)** — 1996; heuristic 3.2 says not to create god classes, and to suspect names with Manager or System. {#wild-riel-1996}
- **[Shopify, the Shop model](https://shopify.engineering/refactoring-legacy-code-strangler-fig-pattern)** — 2020; its engineers called this class (well over 3,000 lines) a God Object and moved out one store setting. {#wild-shopify-2020}
- **[GodClass rule](https://pmd.github.io/pmd/pmd_rules_java_design.html#godclass)** — current; the Java source code analyser (PMD) flags classes with high complexity, heavy use of other classes' data and low cohesion. {#wild-pmd-godclass}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Shotgun Surgery](./shotgun-surgery.md) — Splitting the class by client instead of by job scatters each job over all the client classes

**Often confused with**

- [Spaghetti Code](./spaghetti-code.md) — One class holding many unrelated jobs, whatever the control flow
- [Big Ball of Mud](./big-ball-of-mud.md) — One class that does most of the work, inside a system that may be otherwise tidy

**Mitigated by**

- [Dependency Injection](../patterns/gof/extra/dependency-injection.md) — Collaborators listed in the constructor show in review when a class depends on too much
- [Single Responsibility Principle](../principles/single-responsibility.md) — One reason to change per class keeps unrelated jobs out of it
- [REPR](../patterns/architecture/repr.md) — An operation cannot accumulate onto a shared class if each one has its own
- [High Cohesion, Low Coupling](../principles/high-cohesion-low-coupling.md) — Cut by reason to change so no one part grows to hold everything
- [Interface Segregation Principle](../principles/interface-segregation.md) — Each caller depends on a small interface for its role, so that role can move out of the class later
- [Golden Master](../patterns/testing/golden-master.md) — Characterization tests pin current behavior before each extraction.
- [Separation of Concerns](../principles/separation-of-concerns.md) — Each concern gets its own class, so validation, rendering and storage do not share one

**Threatens**

- [Service Layer](../patterns/enterprise/service-layer.md) — A service layer tends to collect every use case into one manager class
- [Active Record](../patterns/enterprise/active-record.md) — A row-owning class that also holds business logic grows into one
- [Front Controller](../patterns/enterprise/front-controller.md) — A front controller that takes every route's special case becomes the same class
- [Facade](../patterns/gof/structural/facade.md) — A facade that starts holding state or logic grows into one class that everything leans on
- [Service Locator](../patterns/gof/extra/service-locator.md) — A shared registry that answers every request can become the one object that every class depends on
- [Single Access Point](../patterns/security/single-access-point.md) — A single access point that takes every route's special case becomes the same class.
- [Mediator](../patterns/gof/behavioral/mediator.md) — A mediator that takes every coordination rule grows into one

<!-- relationships:end -->
