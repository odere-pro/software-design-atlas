---
title: You Aren't Gonna Need It (YAGNI)
description: Build capability only when a real present requirement demands it
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, maintainability, extensibility, code-smell]
status: stable
aliases: [YAGNI, You Aren't Gonna Need It, You Ain't Gonna Need It, speculative generality]
solves: [I built a flexible framework for a case that never came, we added config options and plugin hooks nobody has ever used, half this abstraction exists for requirements that got cancelled, there's a pile of just-in-case code we're now afraid to touch, we spent the sprint making it generic instead of shipping the feature]
asks: [How do I decide whether to build a feature now or wait until a customer really asks?, What is the rule called that says not to write code just because you might want it later?, Should I add extra options now in case someone wants them some day?, A colleague wants a pluggable exporter interface with one implementation; should we ship the simple function and refactor later?]
---

# You Aren't Gonna Need It (YAGNI)

Do not build a capability until a real, present requirement asks for it. The future you design for is a guess. Code written for a wrong guess is waste, and code written early for a right guess costs upkeep until it is used. Decide early only what will be very costly to change later.

## What it says
<!--meta block=description-->

You Are Not Going to Need It (YAGNI) says: implement a capability when a real requirement demands it, not when you only foresee it. The phrase was Kent Beck's reply to each future capability Chet Hendrickson proposed on Chrysler's C3 project, where Extreme Programming began. Ron Jeffries explained the rule in a 1998 essay. The target is speculative generality, such as a parameter no caller passes. YAGNI is no reason to skip refactoring, which keeps later additions cheap.

## Explained
<!--meta block=explain-->

You Are Not Going to Need It (YAGNI) says you build a capability only when a real requirement needs it today. An expected future need is not enough. Code written for an imagined future still has to be read, tested and kept working through every change. No real use exercises it. If the real need arrives in a different shape, you first remove the wrong guess. Choose it over building ahead when the capability is cheap to add later, such as an extra parameter or a second export format. Choose deliberate up-front design when a choice is cheap now and very costly to change later. Examples are a data format, a public API contract and a security boundary. The cost of waiting is a refactor of code already in use, often under a deadline. Keep that refactor cheap with the habits listed under Applying it. When you hear “we might need it”, write the idea down and build nothing.

**Example.** A team builds an export that writes one CSV for one customer. A colleague proposes an exporter interface with pluggable formats, 4 classes and a config file, because JSON may follow. Nobody has asked for JSON, so the team ships one 30-line function. One choice does not wait. The customer loads the CSV into its own system, so the column order is a public contract. The team fixes and documents it in the first release. Eight months later a customer asks for JSON. The team now has two real cases. Restructuring the code to fit both takes half a day. That half day under a deadline is the cost of deferring.

## Why it helps
<!--meta block=rationale-->

Building ahead of need is pure waste when the requirement never arrives. You spend time building. Everyone else spends time reading and working around code that does nothing for them. The deeper cost is risk. No real use exercises speculative code, so a fault in it can stay unseen.

A wrong abstraction also constrains the code around it. One built for a future that never comes still has a cost: new code has to fit its shape. Waiting keeps your options open. Once the actual requirement is known, you can choose a design that fits it.

## Applying it
<!--meta block=applying-->

Let present requirements — not imagined ones — decide what you build:

- Build for the case in front of you. Generalize when a second real case appears, if the two share a shape and change for the same reason. If you are not sure, wait for a third case.
- Resist the parameter, hook, or config flag with exactly one value today. Add it when a caller needs a second value.
- Prefer designs that are cheap to extend later. Keep call sites few, name things for today's behaviour, test behaviour rather than structure, and refactor as you go. Deferring is safe only while the code stays easy to change.
- When you catch yourself saying “we might need…”, stop. Write down the possibility and the trigger that would justify building it, for example a second customer asking. Do not build for it yet.
- Spot it in review: ask which present need each new abstraction serves. Typical signs are an interface with one implementation, a parameter that always gets the same value, or a config key nothing reads. Others are a hook with no subscriber and a “for future use” comment. A test that needs a fake counts as a present need. With no present need, ask for the plain version.

The rule of thumb: implement what today's requirement demands, and no more. Keep the code simple enough that tomorrow's requirement is cheap to add. Decide early only what will be very costly to change.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One flat rate, one function** — Your parking lot charges a single flat rate. Compute it in one plain function and skip a pricing Strategy hierarchy, as the [parking lot design](../designs/parking-lot.md) does. Nobody reads, tests or maintains classes that no rule yet needs. When a second rate arrives, you split the function around two real cases, not one guess.
- **Skip the cache until someone measures** — A teammate proposes caching and extra classes to speed up the export. Nobody has shown it is slow, so you ship the plain version. The cache would need reading, testing and keeping correct through every change. Add it when a measurement shows the need.
- **Write the idea down, build nothing** — A colleague says we might need JSON export too. You record the idea in the backlog and ship the one CSV path. The idea survives, and the code carries no extra interface to keep working. If the request never comes, you lost nothing.
- **Fix the public contract now** — Customers load your CSV into their own systems, so its column order is a public contract. Decide and document it in the first release. YAGNI defers choices that are cheap to change later. A data format, a public API contract or a security boundary can be very costly to change.

### Bad
<!--meta polarity=bad-->

- **A plugin system for formats nobody asked for** — You build an exporter interface, 4 classes and a config file because JSON may follow. No one has asked for it. Each change to the export now has to keep the unused parts working. If JSON is needed later in a different shape, you first remove the wrong guess, then build the right one.
- **An interface with one implementation** — You put an interface in front of a class. No second implementation is in sight, and no test needs a fake. Readers open one more file, for a change that no requirement names. Keep such an interface only where it is costly to add later, such as at a public API contract or a security boundary.
- **YAGNI as a reason to skip the data format** — You ship a binary storage format with no version field because nobody needs versioning yet. At the first change of layout, nothing in a stored record says which layout it has. You must convert all the records at once, or guess. YAGNI covers choices that are cheap to change later, not choices that are cheap now and very costly later.
- **Deferring without keeping refactoring cheap** — You skip the speculative code but scatter the export call across dozens of sites and test its internal structure. When the real need arrives, you refactor code in use, under a deadline, and must touch every call site and every structural test. Keep call sites few and test behaviour.

## Use cases
<!--meta block=usecases-->

- **A review comment that says we might need it** — Use it when a pull request adds an unused parameter or hook. Ask for the requirement that needs it today. If there is none, cut it and log the idea.
- **The first version of a feature** — Use it when one customer asks for one format or one workflow. Ship the single case plainly, and let the second real request shape the generalisation.
- **An object model in a design exercise** — Use it when you model a parking lot, an elevator or a game like [Connect Four](../designs/connect-four.md). Decline an extension point no stated requirement needs, such as a pricing Strategy for one flat rate, and add one when a requirement demands it.
- **A configuration setting on an API** — Use it when you are tempted to expose a run-time setting that nobody has asked to change. You must document, test and support each setting, so defer it until a caller needs it.
- **Speed work with no measured bottleneck** — Use it when someone proposes caching or extra classes for speed, and no measurement shows a need. Build for the requirement you have, and see [premature optimization](../hazards/premature-optimization.md) for the cost of guessing.
- **Duplication that has appeared twice** — Use it when you see two similar copies and want to extract a shared abstraction. Extract it only if both copies share a shape and change for the same reason. If you are unsure, wait for a third copy, per the [rule of three](rule-of-three.md), so the abstraction fits real cases.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a speculative exporter, then one plain function, both shortened"
// Before: interface, registry and format parameter for a JSON export nobody has asked for.
interface Exporter { write(rows: string[][]): string }
class CsvExporter implements Exporter {
  write(rows: string[][]) { return rows.map(r => r.join(",")).join("\n"); }
}
const exporters: Record<string, Exporter> = { csv: new CsvExporter() };
function exportRows(rows: string[][], format: string = "csv") {
  return exporters[format].write(rows);   // every caller exports "csv"
}

// After: one real format, one function. Split it when a second format is actually requested.
// Both versions leave out the quoting of fields that hold a comma, a quote or a line break.
function exportCsv(rows: string[][]) {
  return rows.map(r => r.join(",")).join("\n");
}
```

## Taken too far
<!--meta block=overreach-->

YAGNI defers speculation, not judgement. A need that is agreed and has a date can still wait when it is cheap to add later. A seam is a point where parts join and can be swapped. YAGNI is no excuse to omit a seam for such a need when the seam is far cheaper to place now. Omitting it saves a little work today and can cost much more later. Some structure is not speculative: it is what today's requirements demand.

Deferring stays cheap only if three practices continue. You refactor as you go. You keep tests you trust enough to change the code they cover. You integrate often enough that each change is small. Effort spent on those is not a YAGNI violation. Without them, the code gets harder to change while you wait, and the later work can cost more than you saved by waiting.

The distinction that matters is the cost of changing later. YAGNI says to defer choices that are cheap to change later. But some decisions are cheap now and costly later: a data model, a storage format, a public API contract, a security boundary. Reversing them once data and callers exist can be very expensive. For those, weigh the cost of getting it wrong and decide deliberately. Will a later change be very costly, for example because stored data or callers outside your control depend on the choice? If yes, decide now.

## Sources and cases
<!--meta block=wild-->

- **[Knip](https://knip.dev/)** — since 2022, v6 in 2026; reports unused files, exports and dependencies in JavaScript and TypeScript. It cannot tell whether a requirement needs them. {#wild-knip}
- **[Simon Willison on exceptions to YAGNI](https://simonwillison.net/2021/Jul/1/pagnis/)** — 2021; some features, such as API pagination, cost far more to add later, so build them first. {#wild-willison-yagni-exceptions}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Keep It Simple (KISS)](./kiss.md) — YAGNI limits what you build to present needs, and KISS keeps what you build simple.
- [Prefer Managed Services](./managed-services.md) — Do not build or run a platform before a present requirement needs one
- [Build for the Needs of the Business](./build-for-business.md) — A non-functional target that the business has set is a present requirement, not a speculative feature
- [Transaction Script](../patterns/enterprise/transaction-script.md) — Shipping a plain procedure now defers the domain model until the rules actually demand one
- [Rule of Three](./rule-of-three.md) — YAGNI and the rule of three both wait for real cases: share code at the second copy if the match is clear, and at the third if you are not sure
- [Open/Closed Principle](./open-closed.md) — Place a seam when a present need shows what varies. A seam for a variant that nobody needs is speculative.
- [Dependency Inversion Principle](./dependency-inversion.md) — An abstraction that no second implementation and no test fake needs is speculative code.
- [Don't Repeat Yourself (DRY)](./dry.md) — DRY also waits for evidence: it merges look-alike code only when the copies state one fact
- [Separation of Concerns](./separation-of-concerns.md) — A boundary that no present need asks for is usually speculative
- [Design for Evolution](./design-for-evolution.md) — Defer speculation, but keep each change local so deferring stays cheap

**Prevents**

- [Boat Anchor](../hazards/boat-anchor.md) — You write no code for an imagined need, so none of it stays in the system unused
- [Premature Optimization](../hazards/premature-optimization.md) — Build for the requirement you have, not for a speed need nobody has shown
- [Lava Flow](../hazards/lava-flow.md) — Building only for needs you have leaves less code that nobody can explain later

**Demonstrated by**

- [Parking Lot](../designs/parking-lot.md) — Parking Lot resists a Strategy abstraction while a single flat rate suffices
- [Elevator](../designs/elevator.md) — A queue of waiting calls is deferred until the case where every car is busy becomes a requirement
- [Amazon Locker](../designs/amazon-locker.md) — A scan is enough for a few dozen doors, so an index of free doors waits until there are hundreds
- [Connect Four](../designs/connect-four.md) — The rules for a win never change, so the design refuses a separate class for each win direction
- [BookMyShow](../designs/bookmyshow.md) — A seat stays a plain string, because a Seat class would hold no state
- [Rate Limiter](../designs/design-rate-limiter.md) — The design has no registry for adding algorithms at run time, because no requirement asks for one yet

<!-- relationships:end -->
