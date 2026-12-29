---
title: Spaghetti Code
description: Control flow too tangled to follow
area: hazards
owner: Oleksandr Derechei
tags: [anti-pattern, readability, maintainability, decoupling, code-smell]
status: stable
aliases: [tangled code, spaghetti, tangled control flow, unmaintainable code, tangled legacy code]
solves: [changing one thing breaks an unrelated test three modules away, I cannot follow what happens when the button is clicked without a debugger, "one function runs hundreds of lines mixing validation, IO and formatting", state is mutated from a dozen far-apart places with no owner]
asks: [How do I start untangling a 400-line function full of global variables without silently changing what it does?, What is the nickname for a messy program whose functions call each other in circles and share globals everywhere?, "My program has become such a mess that I get lost reading it, so where do I start cleaning up?", Should I write characterisation tests before breaking call cycles and deep nesting in a legacy module with shared mutable globals?]
---

# Spaghetti Code

Control flow too tangled to follow — every branch, jump, and shared variable depends on knowing the whole program to predict what one line does.

## What it is
<!--meta block=description-->

Spaghetti code is a codebase where control flow has no discernible shape. Functions call each other in cycles, conditions nest deep, and a dozen unrelated places change the same state. Understanding one button click then means tracing the whole call graph. You recognise it by functions hundreds of lines long, global variables with no owner, and copied logic patched differently in each copy. Another sign is a change that breaks a test three modules away.

## Explained
<!--meta block=explain-->

To learn what one button click does, you must trace jumps through the whole program. Any part of it can change the data you are looking at. Each patch is written by someone who cannot see the whole, so every fix adds another strand. Reverse it in order. First pin today's behaviour with tests that record what the code does now, because untangling without them can change behaviour silently. Then pass the shared variable in and return it out, so writes show in signatures. Next, split the long functions, one job each. Last, fix a direction between three tiers (entry point, rules, storage), as a [layered](../patterns/architecture/layered.md) design does, and check it in the build.

- **Effort with no feature.** Characterisation tests and refactoring ship nothing new; spend them only on strands you already have to edit.
- **Tests lock in bugs.** Recorded behaviour includes wrong behaviour; mark suspect outputs and fix them in a separate change.

**Example.** An order function runs 400 lines and mixes validation, tax, database calls and formatting. A global variable, currentDiscount, is written in 3 places. A typical change touches 11 files. The team first writes 15 tests that record today's outputs. They then make the discount a parameter, so its 3 writers appear in 3 signatures. They split the function by job and move tax into the rules tier, above storage. A dependency check fails any merge with a new dependency on a tier above. After a quarter a typical change touches 4 files.

## How it happens
<!--meta block=causes-->

```mermaid caption="How do shortcuts feed each other? A feedback loop, not a single decision. Each shortcut makes the next one cheaper and the tangle worse."
flowchart TB
    A["Ship the first feature fast"] -->|"deadline pressure"| B["Add a special case inline"]
    B -->|"reuse without extracting"| C["Copy-paste, not a shared abstraction"]
    B -->|"avoid threading params"| D["Shared mutable state grows"]
    C -->|"copies drift apart"| E["Patch symptoms, not structure"]
    D -->|"next change lands anywhere"| E
    E -->|"boundaries keep eroding"| F["No layer left to enforce"]
    F -->|"nowhere right to put code"| B
```

- Deadline pressure rewards the fastest local fix, not the clearest global structure.
- No agreed layering, so there is nowhere "wrong" to put a new branch — it goes wherever the cursor is.
- Copy-paste-and-tweak feels safer than extracting a shared abstraction under time pressure.
- Shared mutable state creeps in to avoid threading a value through several call levels.
- Code review focused on "does it work" rather than "does it fit the shape of the system."
- Turnover: each new author adds a patch without the context to see the whole flow.

## Why it hurts
<!--meta block=cost-->

- **Unreadable causality.** Understanding one behavior requires holding the whole program in your head; nobody can, so mental models go stale.
- **Change becomes unsafe.** A local edit has non-local effects through shared state and hidden call paths, so every fix risks a regression somewhere unrelated.
- **Tests resist writing.** Tangled logic is hard to isolate, so it is hard to unit test; coverage and confidence stay low.
- **Onboarding gets slow.** New engineers cannot reason locally; they must read old code before they can change it.
- **Bugs hide in the gaps.** Duplicated, slightly-diverged copies of the same logic drift out of sync, so the "same" operation behaves differently depending on which copy ran.
- **It compounds.** Left alone, spaghetti code can grow into [Big Ball of Mud](./big-ball-of-mud.md), the whole-system version of the same problem.

## How to avoid it
<!--meta block=mitigation-->

Pin today's behaviour first. Write characterisation tests (Michael Feathers' term) on the paths your change touches, because untangling without them can change behaviour silently.

Then start with the state, not the control flow. Take one variable that far-apart code both reads and writes. Pass it in and return it out instead. The writes then show up in the signatures, so a reader follows only what the function was handed. Do it to the strand you are already working on.

Next, open up the long functions on that strand. Return early to flatten nested conditions, and extract each block that does one job into a named function. Where copies have drifted apart, record each copy's outputs with tests and decide which differences are fixes. Make those fixes in a separate change, then extract one shared function. Record today's long or deeply nested functions as a baseline. A linter limit on length and nesting then catches new ones, which a dependency check cannot see.

Then fix a direction before you move code between modules. Name the tiers you already have: entry point, rules, storage. Let each tier depend only on the tiers below it, as a [layered](../patterns/architecture/layered.md) design does. To pick the first module, list the cycles your dependency check reports. Among the modules you already have to edit, start with the one in the most cycles. On a tie, take the one that changes most.

How you break a cycle depends on its cause. If a module in it mixes two concerns, split it, one concern per module ([Separation of Concerns](../principles/separation-of-concerns.md), [Single Responsibility](../principles/single-responsibility.md)). If each module already has one job, do not split. Where the lower module calls up to hand over a result, return the result and let the upper one act on it. Where it calls up for a value or a decision, let the upper one work that out first and pass it in. Where both need the same code, move it into a third module below them. Track files per merged change from version-control history; it shows whether the flow untangled or just moved. It is a proxy, so confirm with the regression rate. Stop when a typical change touches one or two files per tier.

The direction holds only while something checks it. Make the rule executable as a dependency check that fails a merge, such as ArchUnit for Java, dependency-cruiser for JavaScript or import-linter for Python. Record today's violations as a baseline here too, so that only new ones fail. Change what review asks from "does this work" to "does this depend on a tier above". A convention that lives in people's heads is renegotiated under every deadline.

Then watch for the tier that only forwards. A layer that makes no decision costs a file to open on every change, so fold it back.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Pin behaviour before you untangle** — A 400-line order function mixes validation, tax, database calls and formatting. Before you move a line, write tests that record what today's code outputs on the paths your change touches. A step that changes a recorded output then fails at once, while an unrecorded path can still change silently.

- **Turn a shared variable into a parameter** — A global discount is written in 3 places. Pass it in and return it out, so each writer shows up in a signature. The hidden writes become visible call sites, and the next reader finds every change by reading signatures instead of tracing the call graph.

  ```typescript
  // before: any function may change it
  let currentDiscount = 0;

  // after: every write is in a signature
  function applyPromo(order: Order, discount: number): number {
    return order.isFirst ? discount + 0.1 : discount;
  }

  function price(order: Order, discount: number): number {
    return order.subtotal * (1 - discount);
  }
  ```

- **Fix a direction and check it in the build** — Name the tiers you have: entry point, rules and storage. Let each depend only on the tiers below it. Record today's violations as a baseline. Add a dependency check that fails any merge with a new dependency on a tier above. The direction then holds on every merge, not only the ones a reviewer catches.

- **Untangle only the strands you already edit** — A feature needs a change in the order flow. Refactor that flow as part of the feature and leave untouched code alone. The cleanup cost rides on work you were doing anyway, and the tangle shrinks where change actually happens.

### Bad
<!--meta polarity=bad-->

- **Refactor with no tests in place** — A team splits a long function into smaller ones with no recorded outputs to check against. One moved condition changes the order of a write to shared state. Nothing fails, so the changed behaviour ships and surfaces later as a customer bug.
- **Treat recorded outputs as correct** — Characterisation tests record what the code does now, including wrong behaviour. A team that reads them as the specification locks the bugs in. Mark suspect outputs and fix each in a separate change.
- **Schedule a cleanup with no feature attached** — A team stops feature work for a quarter to untangle the whole codebase. The work ships nothing new, so it loses to the next deadline half done. Half the code now follows the new direction and half does not, so a reader must learn both shapes.
- **Split one large class and call it fixed** — Breaking a class that holds many jobs into several classes treats a god object. If the new classes still call each other in cycles and share mutable state, control flow is as tangled as before. Fix the call direction and the shared writes, not only the class count.

## Use cases
<!--meta block=usecases-->

- **A change breaks a test three modules away** — Edits in one place fail checks in code you did not touch. Look for shared state written from unrelated places and calls that run in cycles before you patch the failing test.
- **One button click needs the whole call graph** — You cannot say what a single user action does without tracing jumps across the program. That is the signal to pin behaviour with tests before the next change lands.
- **A global variable has no owner** — Several functions write the same variable and nobody can list them all. Make it a parameter so every writer appears in a signature.
- **Copied logic is patched differently in each copy** — The same rule lives in several places, each fixed for a different bug. Record each copy's outputs with tests and decide which difference is a fix. Make that fix in a separate change, then extract one shared function so the next fix lands once.
- **Deadline patches land with no agreed layering** — A team ships the fastest local fix and puts each new branch wherever it fits. Agree a direction between tiers and check it in the build before the tangle spreads into a system where no boundary holds.

## In production
<!--meta block=wild-->

- **[Dijkstra, Go To Statement Considered Harmful](https://www.cs.utexas.edu/users/EWD/transcriptions/EWD02xx/EWD215.html)** — 1968, Communications of the ACM (CACM) letter; the critique of unstructured jumps that spaghetti code grew from {#wild-dijkstra-1968}
- **[Brown, Malveau, McCormick, Mowbray, AntiPatterns](https://en.wikipedia.org/wiki/AntiPatterns)** — 1998; catalogues Spaghetti Code as a named software-development antipattern {#wild-antipatterns-1998}
- **[Bookout v. Toyota](https://www.safetyresearch.net/?p=898)** — 2013; expert witnesses called the throttle firmware spaghetti code, with over 10,000 global variables {#wild-bookout-toyota-2013}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Premature Optimization](./premature-optimization.md) — Hand-tuned shortcuts added "to be safe" tangle control flow further
- [Big Ball of Mud](./big-ball-of-mud.md) — Left alone, tangled control flow spreads until no boundary in the system holds
- [Shotgun Surgery](./shotgun-surgery.md) — Tangled flow makes one change touch many files

**Often confused with**

- [God Object](./god-object.md) — Tangled control flow in any code, not one class holding many jobs

**Mitigated by**

- [Layered / N-Tier](../patterns/architecture/layered.md) — Clear tiers keep call flow from tangling
- [Separation of Concerns](../principles/separation-of-concerns.md) — Keep each concern in its own place and control flow stops threading through everything
- [High Cohesion, Low Coupling](../principles/high-cohesion-low-coupling.md) — Tangled flow between modules is what low cohesion and high coupling produce
- [Single Responsibility Principle](../principles/single-responsibility.md) — Split the module that holds two concerns

<!-- relationships:end -->
