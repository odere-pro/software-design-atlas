---
title: Single Responsibility Principle
description: A class should have one reason to change — one actor it answers to
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, separation-of-concerns, maintainability]
status: stable
aliases: [SRP, single responsibility, one reason to change, S in SOLID, single responsibility principle]
solves: [adding one feature means editing five unrelated files, "one class does data access, formatting, and business rules all at once", a change for one team keeps breaking another team's code in the same class, this class is huge and every change to anything ends up touching it, nobody can say what this class actually does in one sentence]
asks: [How do I decide where to split a module that both finance and HR keep asking me to modify?, What is the rule that says a module should serve only one department or stakeholder group?, How do I know if a piece of my code is doing too many different jobs?, "Payroll and reporting share a helper method, so a finance tweak altered HR's numbers; how should I divide the class?"]
---

# Single Responsibility Principle

Make each module answer to exactly one actor — one stakeholder group whose changing needs are its single reason to be rewritten. Gather the things that change together; separate the things that change for different reasons.

## What it says
<!--meta block=description-->

Give each class only one reason to change. Robert C. Martin stated this principle in Agile Software Development, Principles, Patterns, and Practices (2002), drawing on DeMarco's cohesion. It became the S in SOLID (five object-oriented design principles). Responsibility does not mean do one small thing; it means answer to one source of change. Martin's Clean Architecture (2017) is clearer: a module is responsible to one actor, a role or group whose needs cause its changes.

## Explained
<!--meta block=explain-->

The single responsibility principle tells you to make each module answer to one source of change. That source is one role or group whose needs decide when you rewrite the module. When two groups' concerns share a class, a change for one group can break what the other relies on. An edit to shared lines then needs a review from both groups. Choose this principle over grouping by theme (one class per topic, such as all tax code) when two groups request changes to the same file. Finance and operations are an example. Keep code together when one group always changes all of it at the same time, because a split only adds files to open.

**Example.** In Clean Architecture, Martin gives an Employee class three methods: calculatePay(), reportHours() and save(). They serve finance, human resources (HR) and the database team. The first two methods share a helper that counts non-overtime hours. Finance asks for a change to that count, and the hours in HR's reports change too, with no error. Martin splits the class into PayCalculator, HourReporter and EmployeeSaver, one for each group. To extend his example, suppose that calculatePay() uses 5 small methods that always change together for finance. They stay inside PayCalculator, because 5 classes only add files to open. The cost of the split is 3 files to open, instead of 1, when you read all three jobs.

## Why it helps
<!--meta block=rationale-->

When two actors share a module, an edit for one can break what the other relies on. One group cannot safely approve a change alone, because the same lines can carry a rule that the other group needs. The change then waits for a second sign-off. If no test covers that rule and the reviewers miss it, the break reaches production. As the needs of the two groups become more different, such conflicts become more frequent, even in a small module.

Split the module by actor and each edit stays local: the finance request touches finance code, and the HR request touches HR code. The split removes shared code as a hidden path for breakage, but shared types and storage can still couple the pieces. The module boundaries then match the groups in the organisation, which is where requests for change start.

## Applying it
<!--meta block=applying-->

Group by reason to change, not by superficial similarity:

- Ask of each module: who requests changes to this? Group the file's changes by the team or ticket source that asked for them, not by commit author. If two actors (roles or groups) request changes, the module holds two responsibilities.
- Separate the parts that different actors change. Often these are policy (what to do) and mechanism (how), formatting and calculation, or persistence and domain logic.
- Check the class name. A name with “and”, or a vague name such as `Manager` or `Util`, usually means more than one job.
- Keep together what changes together, which is [cohesion](./high-cohesion-low-coupling.md). Do not split code that one actor always changes at the same time.
- In review, look for these cues:
  - One pull request touches both a business rule and a layout or storage detail.
  - One file is edited for unrelated tickets from different teams.
  - A private helper is called by methods that serve different actors.
- When a helper serves two actors, ask if it holds one rule or two rules that only look alike. For two rules, give each actor its own copy, because a copy costs less than the coupling. For one rule, keep it with the actor that owns it and pass the value in to the other.

The test: describe the class in one sentence without using “and”. If you cannot, ask who requests changes to each part. If you can, still ask it of the whole class, because “manages employee records” can hide three actors. Two actors mean two classes.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Separate the tax rules from the invoice layout** — An Invoice class computes tax and also renders the PDF. Finance and the design team each request changes. Move the tax rules into their own class. A layout change can no longer shift a tax total. The cost is a second file to open when you trace one invoice.

  ```typescript
  // finance owns this class
  class TaxCalculator {
    taxFor(lines: Line[]): number { return 0; }
  }
  // the design team owns this one
  class InvoiceRenderer {
    render(lines: Line[], tax: number): Uint8Array { return new Uint8Array(); }
  }
  ```

- **Keep code that changes together in one class** — The five methods that format a pay slip always change together. Only finance asks for those changes. Keep them in one class instead of five. One request then opens one file, and the class still has one reason to change.

- **Find the seams with a one-sentence test** — Describe the class in one sentence without "and". "Calculates pay and reports hours and saves records" names three jobs, for finance, HR and the database team. Split the class into those three. Who asks for changes decides the split.

### Bad
<!--meta polarity=bad-->

- **One class per method** — A team reads the principle as "do one small thing" and turns every method into its own class. Following one request now means opening a dozen files. The pieces still change together for the same group, so the split adds files to open and loses the [cohesion](high-cohesion-low-coupling.md) you wanted.
- **A Manager class that answers to everyone** — An OrderManager validates input for operations, prices orders for sales and saves them for the database team. Pricing and validation share a helper, so a pricing change can break validation. Every edit to that helper needs a review from both operations and sales. If nobody splits the class, it can grow into a [god object](../hazards/god-object.md).
- **Splitting a long class at its midpoint** — A team cuts a long class into two halves by line count. Both halves still serve finance and operations, so a change one group asks for can still break the other.

## Use cases
<!--meta block=usecases-->

- **Two groups request changes to one class** — The ticket labels on the file's commits show requests from both finance and operations. Split the class by group, so one group's change stops touching lines the other relies on.
- **A change for one group broke another group's output** — Both paths share a helper. An edit for one group changed the results of the other. If the helper holds two rules that only look alike, give each group its own copy. If it holds one rule, keep it with its owner and pass the value in.
- **A class named Manager or Util** — That name usually means the class answers to several groups. Ask who requests changes to each part, and split it by the answer.
- **A review that adds many tiny classes** — Ask whether the new pieces change together for one group. If they do, keep them in one class, because the split only adds files to open.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — one class serving three actors through a shared helper, then split by who asks for change"
interface Db { put(key: string, value: unknown): void }
type Shift = { hours: number; breakHours: number; rate: number };

// Before: finance, HR and the database team all edit this class.
class Employee {
  constructor(public s: Shift) {}
  private billableHours() { return this.s.hours - this.s.breakHours; } // shared helper
  calculatePay() { return this.billableHours() * this.s.rate; }        // finance's rule
  reportHours() { return `Hours: ${this.billableHours()}`; }           // HR's report format
  save(db: Db) { db.put("employee", this.s); }                         // database team
}

// After: one owner per class. Review cue: a private helper called by methods that
// serve different actors. The two subtractions only look alike: finance can start to
// pay breaks while HR still leaves them out. So each actor owns a copy.
class PayCalculator {
  calculatePay(s: Shift) { return (s.hours - s.breakHours) * s.rate; }
}
class HourReporter {
  reportHours(s: Shift) { return `Hours: ${s.hours - s.breakHours}`; }
}
class EmployeeSaver {
  save(db: Db, s: Shift) { db.put("employee", s); }
}
```

## Taken too far
<!--meta block=overreach-->

Read as “do one tiny thing”, the principle breaks a system into many one-method classes, each too small to mean anything alone. Behaviour that belongs together is scattered across a dozen files, and you open them in turn to follow one request. The cohesion the principle protects is gone.

Responsibility is measured in reasons to change, not in lines of code or method count. Five steps of one job for one actor, named by that job, pass the one-sentence test and belong together. A split only adds files to open. Five unrelated jobs for one actor fail that sentence test. They still answer to one actor, so this principle does not ask for a split. If those jobs change at different times, split them for [cohesion](./high-cohesion-low-coupling.md) instead.

## Sources and cases
<!--meta block=wild-->

- **[GodClass (PMD)](https://pmd.github.io/pmd/pmd_rules_java_design.html#godclass)** — PMD 5.0, 2012; flags a Java class with high complexity, heavy use of other classes' data and low cohesion. {#wild-pmd-godclass}
- **[Dan North on joyful code (CUPID)](https://dannorth.net/blog/cupid-for-joyful-coding/)** — 2022; says the principle causes artificial splits of code that changes together; proposes five code properties instead. {#wild-cupid}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Interface Segregation Principle](./interface-segregation.md) — The same idea for interfaces: split an interface by the clients that use it, as this principle splits a module by actor.
- [REPR](../patterns/architecture/repr.md) — REPR (Request, Endpoint, Response) gives each API operation its own class. It fits this principle where each operation has its own actor; the principle does not require it elsewhere.
- [High Cohesion, Low Coupling](./high-cohesion-low-coupling.md) — Single responsibility separates the code of different actors. Cohesion keeps together what one actor changes together.

**Specializes**

- [Separation of Concerns](./separation-of-concerns.md) — One reason to change is separation of concerns drawn at the level of a single module.

**Prevents**

- [God Object](../hazards/god-object.md) — A class that serves one actor does not collect the work of the other groups.
- [Shotgun Surgery](../hazards/shotgun-surgery.md) — Code that changes together for one actor stays in one module, so one change needs edits in fewer classes.
- [Spaghetti Code](../hazards/spaghetti-code.md) — Splitting a module that serves two actors separates their control flow. The split does not untangle the flow inside one part.

**Demonstrated by**

- [Elevator](../designs/elevator.md) — A partial example, split by job and not by actor: DispatchRule chooses the car, and Elevator moves one car. A new dispatch rule does not touch Elevator. The design does not say who asks for changes.
- [Connect Four](../designs/connect-four.md) — A partial example, split by job and not by actor: Board for the grid, Game for the flow of play, Player for the player's data. The design does not say who asks for changes.

<!-- relationships:end -->
