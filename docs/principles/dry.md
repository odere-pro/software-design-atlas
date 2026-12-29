---
title: Don't Repeat Yourself (DRY)
description: Every piece of knowledge has one authoritative home in the system
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, maintainability, abstraction, decoupling]
status: stable
aliases: [DRY, Once and Only Once, Single Source of Truth, duplicate code, copy-paste code]
solves: [I fixed the same bug in three places because the logic was copy-pasted, changing one business rule means editing five files and I always miss one, two constants encode the same fact and they've drifted out of sync, I keep copy-pasting a block and tweaking one line each time, "the docs, the validation, and the schema each state the rule slightly differently"]
asks: [How do I define a tax rate once so checkout and invoices can never disagree about it?, What is the guideline called that says each fact should be written down in only one spot?, "Is it bad to write the same thing twice in my program, or is it sometimes okay?", Should I merge two validators that look identical today but will evolve for unrelated reasons?]
favourite: true
---

# Don't Repeat Yourself (DRY)

Every piece of knowledge — a rule, a formula, a fact about the domain — must have a single, authoritative representation. The problem is not repeated text. It is one fact stated in several places that must all change together.

## What it says
<!--meta block=description-->

Andy Hunt and Dave Thomas coined the principle in The Pragmatic Programmer (1999). It says that “every piece of knowledge must have a single, unambiguous, authoritative representation within a system”. The principle is often misread as a ban on writing the same code twice, but its subject is knowledge, not text. Two lines that only look alike are not the target. Two places that state the same fact are, and both must take it from one definition.

## Explained
<!--meta block=explain-->

Do not repeat yourself (DRY) means that you write each fact your system relies on in one place, and everything else points to it. Examples are a tax rate, a validation rule or a list of database columns. Copies become different over time, and each one can still pass its own tests. Apply DRY to knowledge, not to text: two blocks that look alike but exist for different reasons are not duplication. Choose it over leaving copies alone when the copies must change together. Choose repetition over a shared helper when they change for different reasons.

- **A shared function collects flags.** Each caller that needs something different adds one, and the function becomes harder to read and change.
- **A merge couples owners.** When two teams use one helper, a change for one team can break the other.

**Example.** A shop's checkout holds 20% value-added tax (VAT) as 0.2 in a pricing file, and its invoice template hard-codes 0.20. The rate moves to 22%, checkout is updated, and 400 invoices go out with the old rate. One named constant read by both fixes it. The same team then merges two address validators because they look alike, and a British change breaks American signups. Two small validators were cheaper, because they change for different reasons.

## Why it helps
<!--meta block=rationale-->

When one fact lives in two places, the system is correct only while the two agree. Nothing keeps them equal unless you write a check. Change the tax rate in the constant and forget the hard-coded literal elsewhere, and the system charges one rate and prints another.

A single authoritative source removes the gap. Every place that reads the fact gets the new value from one edit, and there is no second copy to forget. This matters more the longer a system lives, because each fact in it can change many times.

## Applying it
<!--meta block=applying-->

Give each fact one home and make everything else point at it:

- Extract logic that states one rule into a named function or module, and call it instead of copying it.
- Generate, never restate: build types, API clients, or config from a single schema instead of hand-maintaining parallel copies. Edit only the schema and mark the output generated. This is worth the build step when the copies are in different languages or formats, such as code and docs. For one value in one language, a named constant is cheaper.
- Name the concept. A repeated literal or expression that states one fact, such as a retry limit of 3, needs a name that says what it is: `MAX_RETRIES`. Put the name in one module that all callers import. A constant defined twice is still one fact in two places.
- For data, keep one source of truth and compute the rest. A cached or denormalized (stored twice for speed) copy is fine as long as it is computed from the source, never edited by hand. It can be out of date. When a decision must be right, read the source, not the copy.
- In review, look for the same literal edited in several files, such as 0.2 and 0.20. Search the code for the old value too, because a change can miss a copy. If one edit without the other is a bug, that is one fact held twice. Give it one named home.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One named constant for the VAT rate.** — Checkout and the invoice template both read the rate from one pricing file. When the rate moves from 20% to 22%, you edit one line and both change together. With 0.20 hard-coded in the template, 400 invoices would go out at the old rate.

  ```typescript
  // pricing/tax.ts: the one place the rate lives
  export const VAT_RATE = 0.22;

  // checkout.ts
  import { VAT_RATE } from "./pricing/tax";
  const total = net * (1 + VAT_RATE);

  // invoice.ts
  import { VAT_RATE } from "./pricing/tax";
  const vatLine = net * VAT_RATE;
  ```

- **One record of which seats are taken.** — A booking service that tracks a seat in two structures can sell it twice when they disagree. Keep one record of each seat and compute every other view from it. Decide each sale against that record in one atomic check, because a computed view may lag and still show the seat free.

- **A generated copy of the column list.** — Your data-access code and its docs both need the database columns. Generate each copy from the one schema definition at build time, and mark the output generated. No one edits a copy by hand, so a schema change reaches both on the next build.

- **One parameterised loop for near-identical checks.** — A Connect Four board has four classes that look for a winning line, each in one direction. They state the same rule four times. Replace them with one loop that takes the direction as a parameter. A fix to the win rule then lands once, not in four classes.

### Bad
<!--meta polarity=bad-->

- **Merging two validators because they look alike.** — An American form needs a 5-digit postal code and a British form a postcode. Merged, the function grows a country flag and 3 more parameters, and a British change breaks American signups. The code looked alike but changed for different reasons. Keep two small validators, each with its own tests.
- **One constant for two numbers that happen to match.** — A session timeout is 30 minutes and a page size is 30. They share a value, not a fact. Fold them into one constant, and raising the page size also lengthens every session. Deduplicate knowledge, not text: give each fact its own name.
- **Unifying before the copies prove they change together.** — You spot two similar blocks and extract a shared helper at once. The third caller differs slightly, so the helper gains a flag, and a change for one caller breaks another. Ask whether a change to one is always a change to the other. When unsure, wait for the third copy.
- **A shared helper across feature slices.** — In a layout where each feature owns its own slice, two slices hold similar handlers. Pull them into one helper, and both owners now wait on one change schedule. Leave the repetition when the slices change for different reasons; the layout accepts that cost on purpose.

## Use cases
<!--meta block=usecases-->

- **A business rate read in several places.** — A tax rate, fee or limit that checkout, invoices and reports all use. Put it in one named constant, so a rate change is one edit and no copy goes out stale.
- **State two structures would both track.** — Seat or stock availability held in two places can sell one item twice when the copies disagree. Keep one record and compute every other view from it.
- **An input format parsed in many places.** — File paths or IDs parsed by hand in each caller. Route every caller through one parsing entry point, so a format fix lands once.
- **Classes that differ only by one value.** — Several near-identical classes that differ in one setting and always change together. Collapse them into one parameterised routine, so a rule fix is made once.
- **A schema several artifacts must match.** — A column list used by code and docs. Generate each copy from one definition and mark it generated, so a schema change is one edit and no copy is kept by hand.
- **One rule change that touches many files.** — You edit several files for one rule, and a missed file keeps the old rule. Gather those copies into one place. Leave out code that only looks like the rule and changes for another reason.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — the VAT rate written twice, then read from one constant"
// Before: checkout and invoice each hold the rate; one edit leaves the other stale.
// pricing.ts
export const total = (net: number) => net * (1 + 0.2);
// invoice.ts
export const vatLine = (net: number) => net * 0.20;

// After: one home for the fact; both files import it.
// vat.ts: the next rate change is one edit here.
export const VAT_RATE = 0.2;
// pricing.ts
import { VAT_RATE } from "./vat";
export const total = (net: number) => net * (1 + VAT_RATE);
// invoice.ts
import { VAT_RATE } from "./vat";
export const vatLine = (net: number) => net * VAT_RATE;
```

## Taken too far
<!--meta block=overreach-->

DRY is about knowledge, not coincidence. If you merge blocks that exist for different reasons, each new difference adds a flag to the shared code. Sandi Metz, in "The Wrong Abstraction" (2016), wrote that "duplication is far cheaper than the wrong abstraction".

Unify a known single fact at once: a tax rate held twice needs one home now, not a third copy. When code looks alike and you cannot yet tell whether it states one fact, wait. [The rule of three](./rule-of-three.md) tolerates two copies and unifies on the third. Either way, the shared code must have a single reason to change.

Too much DRY also makes code harder to read. Many tiny helpers, with a parameter for each caller, can be harder to follow than a little repetition. Test before you unify: when one place changes, is the other wrong until it changes too? If not, keep two copies.

## Sources and cases
<!--meta block=wild-->

- **[Copy/Paste Detector (CPD)](https://pmd.github.io/pmd/pmd_userdocs_cpd.html)** — part of PMD (a code checker), version 7, 2024; reports repeated code above a minimum length, not repeated knowledge. {#wild-pmd-cpd}
- **[The Wrong Abstraction](https://sandimetz.com/blog/2016/1/20/the-wrong-abstraction)** — Sandi Metz, 2016; argues that a helper with a parameter and a condition for each caller costs more than duplication. {#wild-wrong-abstraction}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Vertical Slice](../patterns/architecture/vertical-slice.md) — A slice layout accepts some duplication on purpose, so the team must judge which copies to unify
- [Atomic Design](../patterns/frontend/atomic-design.md) — Atomic design defines each user interface (UI) part, such as a button, once, and every screen that needs it uses that definition
- [Rule of Three](./rule-of-three.md) — Waiting for a third copy, when you are not sure, helps you avoid merging two things that only look alike
- [You Aren't Gonna Need It (YAGNI)](./yagni.md) — Both avoid building on a guess: YAGNI waits for a real need, and DRY merges only copies that state one fact
- [Separation of Concerns](./separation-of-concerns.md) — Code that changes for different reasons stays apart, even when it looks alike
- [Flux](../patterns/frontend/flux.md) — Flux gives each piece of shared UI state one owning store, and components read it instead of keeping a copy

**Prevents**

- [Shotgun Surgery](../hazards/shotgun-surgery.md) — DRY keeps each rule in one place, so a change to the rule is made once

**Demonstrated by**

- [Connect Four](../designs/connect-four.md) — One parameterised loop states the win rule once, where four near-identical checker classes would each repeat it
- [File System](../designs/file-system.md) — Files and folders share one base class for the name and the parent link. One object parses every path, so no other class repeats that code
- [BookMyShow](../designs/bookmyshow.md) — Seat availability is computed from the list of reservations, so no second record can disagree with it. A lock and a unique key stop two buyers from booking one seat

<!-- relationships:end -->
