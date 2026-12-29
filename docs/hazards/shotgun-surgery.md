---
title: Shotgun Surgery
description: "One small change needs many small edits in many places, and a missed one can ship unnoticed"
area: hazards
owner: Oleksandr Derechei
tags: [anti-pattern, code-smell, maintainability]
status: stable
aliases: [change amplification, scattered changes]
solves: [adding one field means editing fifteen files and I keep missing one, a tiny feature change touches a few lines in dozens of classes, after every change a bug appears in a place I forgot to update, I need a checklist to remember every place a rule is written]
asks: ["How do I restructure code so that a new order status is added in one module, not everywhere?", What is the code smell called when a single modification forces tweaks across lots of separate classes?, Why do I have to fix the same thing in so many files each time?, "Why does each new enum value in our pull requests touch switch statements, mappers and templates across the repository?"]
---

# Shotgun Surgery

One small change forces you to edit many files, and an edit you miss can reach production with no error.

## What it is
<!--meta block=description-->

**Shotgun surgery** is a code smell: one logical change, such as a new field or payment type, needs small edits scattered across many classes. You recognise it in review. A pull request touches 15 files with a few lines each, and the author needed a text search to find them. The trait is scatter, not size: every edit states the same decision again. A large feature whose files change for different reasons is not this hazard.

## Explained
<!--meta block=explain-->

The scatter grows because one responsibility is spread across the code instead of living in one module. Often it is a copied rule, or one `if` branch per variant in every function. Each change then costs a search across many files, and a missed edit that no test covers ships as a bug. Gather the responsibility into one owner rather than adding a checklist, which only manages the scatter. The steps are under Getting out.

**Example.** Adding a new order status, SHIPPED_LATE, touches 14 files: two enums, three switch statements, a mapper, a dashboard filter, an email template and 6 tests. A developer finds 13 by searching and misses the dashboard filter, so late orders vanish from it for 9 days. The commits for earlier statuses show the same files. The team moves labels, transitions and filters into one OrderStatus module, one copy at a time with tests. The other files now read from it. The next status touches 2 files, the module and its test. The move took 3 days.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does the scatter grow with every change?"
flowchart TB
    A["One rule or concept is needed in many places"] -->|"copy it, or split it by layer, into each place"| B["The concept lives in N files"]
    B -->|"a change must touch all N"| C["Edits are missed or applied differently"]
    C -->|"bug fixed by one more local patch"| B
    B -->|"next variant added"| A
```

- **Duplicated knowledge.** The same rule, such as a status list or a tax calculation, is written out in several modules. A change to the rule is then a change to every copy.
- **Responsibility cut by layer, not by reason to change.** One feature needs its controller, service, mapper and validator edited together. The code is grouped by technical tier instead of by concept (the [single-responsibility](../principles/single-responsibility.md) idea).
- **Missing abstraction for a varying concept.** Each new payment type or document format adds an `if` branch in every function that handles it, instead of one new class.
- **Over-eager splitting.** One idea is cut into a dozen tiny classes, so a change to the idea touches many of them.
- **Weak module boundaries.** Nothing stops a feature's logic from leaking into shared utilities. A change to the feature then edits both places, and the shared code grows a case for every client.

## What it costs
<!--meta block=cost-->

- **Missed edits become production bugs.** A change that reaches 11 of 12 places passes the tests for those 11. The twelfth fails in production when no test covers it.
- **Every change costs more than it looks.** A one-line feature turns into a day of search, edit and re-test, so estimates based on the visible size are wrong.
- **Reviews miss the gap.** A diff shows the 15 edits that were made, not the one that is absent, so a reviewer can approve an incomplete change.
- **Merge conflicts spread out.** Many small edits in many files collide with other branches that touch the same concept.
- **Developers avoid the change.** The scatter makes the area feel risky, so people add one more local patch instead of fixing it, and the scatter gets worse.

## Getting out
<!--meta block=mitigation-->

Bring the scattered responsibility into one place before you make the next change. Pick the cut from version history: files that keep changing in the same commits are the candidates. Run `git log --full-diff --name-only -n 10 -- <file>` on one file of the concept. It lists every file in the last ten commits that touched that file. Take more commits if ten show no pattern, and ignore files that change with everything, such as a changelog. Then search for the names and values in the rule, because a copy that was always missed is not in those commits.

Do it in small steps that keep the system working. If no test covers a copy, first write one that pins its current result. Then compare the copies. Where they differ by mistake, correct the wrong copy in its own commit. Where they differ on purpose, they are two rules, so keep them apart. Then move one copy per commit: point its callers at the owner, run the tests and delete the copy. Until the last copy is gone, a rule change must reach the owner and every copy that is left.

Match the move to the cause. A copied rule becomes one named rule that every caller uses ([DRY](../principles/dry.md)), or a [specification](../patterns/enterprise/specification.md) when it is a yes-or-no condition. A concept that keeps gaining variants, such as payment types, gets one interface and one implementation per variant ([Strategy](../patterns/gof/behavioral/strategy.md)). A new variant is then one implementation and its registration, but a new operation still edits every variant. A feature cut by layer moves into one [feature slice](../patterns/architecture/vertical-slice.md). A class cut too fine is merged back (Fowler's Inline Class) before you add the next variant. Feature logic that leaked into shared code moves back into the module of that feature.

Then add a guard so the scatter does not return. Keep a short list of which module owns which rule, and ask "where else does this change?" in every review. Add a CI search that fails when code outside the owning module branches on the concept, such as a switch on the order status. It finds only the forms you search for, so keep the review question. If a new variant still needs edits outside the module, its registration and its tests, part of the rule still lives elsewhere.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Gather the status rules into one module** — The SHIPPED_LATE status in the example above touched 14 files, from enums to an email template. Move labels, transitions and filters into one OrderStatus module, one copy at a time with tests. The next status touches 2 files, the module and its test. The cost: the move took 3 days.

- **Pick the cut from version history** — List the files that changed together in past commits, and put the rule they share in one module. You gather what really changes together, not what a diagram suggests. History shows only edits already made, so also search for copies that were missed.

- **One object per variant instead of a branch in every function** — Give each payment type its own [strategy](../patterns/gof/behavioral/strategy.md). A new type is then one new entry. The compiler rejects an entry with a missing method and a misspelled kind. You pay one interface and a lookup. Check a kind that arrives as text, such as from a request, before the lookup.

  ```typescript
  interface PaymentType {
    fee(amount: number): number;
    label(): string;
  }

  const types = {
    card: { fee: (a) => a * 0.02, label: () => "Card" },
    wallet: { fee: () => 0, label: () => "Wallet" },
  } satisfies Record<string, PaymentType>;

  // a new type is one new entry, not an edit in every caller
  type Kind = keyof typeof types;
  const fee = (kind: Kind, amount: number) => types[kind].fee(amount);
  ```

### Bad
<!--meta polarity=bad-->

- **Finding the edits by text search** — A developer adds the SHIPPED_LATE status and searches for the places it must go. The search finds 13 of 14 files and misses the dashboard filter. Late orders vanish from the dashboard for 9 days, because no test failed when the 14th edit was missing.
- **A checklist for adding a status** — The team writes down every file a new status must touch. The checklist manages the scatter but does not remove it. Each change still edits every file. The list is wrong the first time someone adds a file without updating it.
- **One shared class with a case for every client** — The rule moves into a class with a branch for each caller. That builds a [god object](god-object.md). Many callers now depend on that class. A new case still edits the class and its caller, so you keep the scatter and add a bottleneck.

## Use cases
<!--meta block=usecases-->

- **A pull request that touches many files a little** — A review shows 15 files with a few lines each. Ask whether the edits all state one decision. If they do, gather that decision into one module before the next such change. If they do not, it is only a wide change.
- **A new payment type needs a branch in many functions** — Each function has one branch per type. A new type then edits them all. Gather the variants into one place, so the next one is one new entry, not an edit per function.
- **A new field edited into every layer in turn** — In a [layered](../patterns/architecture/layered.md) design, each [transfer object](../patterns/enterprise/dto.md) often copies the same fields. One new field then touches every layer. A [feature slice](../patterns/architecture/vertical-slice.md) keeps a field that one feature owns inside that slice.
- **One rule copied into the report, the job and the screen** — Each copy must change with the rule. A missed copy fails only on its own path. Name the rule once, as a [specification](../patterns/enterprise/specification.md), and call it from all three ([DRY](../principles/dry.md)).
- **A change that crosses service boundaries** — A change split across [microservices](../patterns/architecture/microservices.md) needs coordinated edits and releases in many repos. When history shows the same services changing together, redraw the boundary so that the shared rule and its data live in one service. The move itself edits those repos.
- **A repeated UI part changed screen by screen** — A button or form row copied into each screen needs one edit per screen. Shared parts built with [atomic design](../patterns/frontend/atomic-design.md) live in one file, so one change is made once.

## In production
<!--meta block=wild-->

- **[Fowler, Refactoring](https://www.informit.com/store/refactoring-improving-the-design-of-existing-code-9780201485677)** — 1999; chapter 3, Bad Smells in Code, lists shotgun surgery. {#wild-refactoring-1999}
- **[Segment, Goodbye Microservices](https://www.twilio.com/en-us/blog/developers/best-practices/goodbye-microservices)** — 2018; each service repo had to take the new shared-library version; some were not updated, and the versions diverged. {#wild-segment-2018}
- **[CodeScene change coupling analysis](https://codescene.io/docs/guides/technical/change-coupling.html)** — current; reports files that change in the same commits, which shows the files to gather. {#wild-codescene-change-coupling}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Primitive Obsession](./primitive-obsession.md) — Repeating the same rule at many call sites is a common cause of scattered edits
- [God Object](./god-object.md) — A shared class that gains a branch for each client becomes a god object, and a new case still edits the class and its caller
- [Big Ball of Mud](./big-ball-of-mud.md) — When most changes scatter across the whole system, it is a big ball of mud
- [Spaghetti Code](./spaghetti-code.md) — In tangled control flow one decision is repeated in many places, so a change needs many edits

**Mitigated by**

- [Strategy](../patterns/gof/behavioral/strategy.md) — A new variant is one new class, not a new branch in every function that handles variants
- [Vertical Slice](../patterns/architecture/vertical-slice.md) — The code of one feature sits in one slice, so a change to it does not touch every layer
- [Don't Repeat Yourself (DRY)](../principles/dry.md) — Each rule has one home, so a change to it is one edit instead of one per copy
- [Open/Closed Principle](../principles/open-closed.md) — New behavior arrives as a new class, so a new variant does not edit the existing ones
- [High Cohesion, Low Coupling](../principles/high-cohesion-low-coupling.md) — Code that changes together sits in one module, so one change does not spread over many
- [Specification](../patterns/enterprise/specification.md) — A named specification gathers a rule copied into the report, the job and the screen into one object
- [Atomic Design](../patterns/frontend/atomic-design.md) — Shared atoms and molecules put a repeated UI part in one file, so one change lands once
- [Separation of Concerns](../principles/separation-of-concerns.md) — Concerns kept apart stop a single change fanning out across files.
- [Interface Segregation Principle](../principles/interface-segregation.md) — Split a wide interface by caller role so a change stops rippling to callers that never use it.
- [Rule of Three](../principles/rule-of-three.md) — Merge copies of the same rule on the third occurrence, so a change stops needing a search for every copy
- [Single Responsibility Principle](../principles/single-responsibility.md) — Code grouped by its reason to change keeps one change in one class
- [Service Layer](../patterns/enterprise/service-layer.md) — A service layer keeps a workflow change to one place

**Threatens**

- [Layered / N-Tier](../patterns/architecture/layered.md) — One new field must be edited into every layer in turn
- [DTO](../patterns/enterprise/dto.md) — Each transfer shape copies the same fields, so one change touches every copy
- [Microservices](../patterns/architecture/microservices.md) — A change cutting across service boundaries needs coordinated edits in many repos
- [REPR](../patterns/architecture/repr.md) — With no shared pipeline, each endpoint repeats the same check, and a change to it edits them all

<!-- relationships:end -->
