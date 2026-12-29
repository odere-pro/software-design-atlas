---
title: Keep It Simple (KISS)
description: Prefer the simplest design that actually meets the requirement
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, readability, maintainability, abstraction]
status: stable
aliases: [KISS, "Keep It Simple, Stupid", simplest thing that could work, simple vs easy, keep it short and simple]
solves: [this simple feature turned into a maze of abstractions nobody can follow, I added flexibility we never used and now the code is impossible to read, every trivial change has to thread through five layers of indirection, the solution is cleverer than the problem and nobody can debug it, new hires take weeks to understand a module that does something simple]
asks: [How do I choose between a plain cron script and a queue with workers when both would do the job?, What is the engineering motto that says to pick the least complicated option that does the job?, "How do I know if my code is too complicated, and why does plain code matter?", "A colleague proposes a queue, scheduler and three workers for 300 nightly emails; how do I argue for fewer parts?"]
favourite: true
---

# Keep It Simple (KISS)

Of the designs that actually meet the requirement, prefer the simplest one. Everyone who later reads, changes or debugs the code pays for its complexity.

## What it says
<!--meta block=description-->

Given two designs that both do the job, take the simpler one. Ben Rich's 1995 memoir of Lockheed engineer Kelly Johnson quotes him calling “Keep it simple, stupid” (KISS) “our constant reminder”. Simple is often misread as easy. Rich Hickey's 2011 talk “Simple Made Easy” separates them: simple means not interleaved, easy means near at hand or familiar. KISS judges how complicated a design is. [You Are Not Going to Need It (YAGNI)](./yagni.md) judges whether a capability must exist yet.

## Explained
<!--meta block=explain-->

When two designs both meet the requirement, ship the one with fewer interlocked parts. Simple means each piece does one job and nothing is folded together. Easy means familiar and quick to type, and a clever one-liner can be easy and still not simple. Add machinery for a stated requirement or a measured limit, not for a fear. Whoever fixes a bug must first understand each layer, flag or indirection that the bug passes through. You pay for an extra one at every such fix. Do not count lines of code. Count the parts that affect each other, then ask how many colleagues can change the design unaided.

- **It can hide real difficulty.** Concurrency and partial failure that a design ignores come back as bugs. Give each hard part one commented module.
- **The simplest design can stop fitting.** Price the later migration now, and set its trigger as a measured limit.

**Example.** A team must email a report to 300 customers in a 6-hour window each night. One option is a cron job (a timed task) running one 40-line script that any on-call engineer can read. The other is a queue, 3 workers and a scheduler: 5 parts that only two engineers can run. At about 0.4 seconds per email, the script finishes 300 emails in about 2 minutes, so the script wins. The cost comes later. When the measured run time passes 4 hours, near 36,000 emails, the team must split the work before the window is full. They accepted that later migration when they chose the script.

## Why it helps
<!--meta block=rationale-->

You write a piece of code once, and people read it each time they change something near it. Before a safe change, someone must understand every construct that the change touches, whether a layer, a parameter or a clever branch. Each extra construct is one more thing to understand and one more place for a bug. It is also one more way for a change to break something else. A design with fewer parts, and fewer interactions between them, stays easier to change over the years that the system lives.

## Applying it
<!--meta block=applying-->

To keep a design simple, use the least machinery that meets the actual requirement:

- Solve the problem in front of you, not the general problem you imagine behind it.
- When both do the job, prefer a plain function to a framework and straight-line code to a class hierarchy. Prefer an obvious name to a clever one.
- Question any layer, flag or indirection you cannot tie to a requirement or to a failure it prevents. Read its history and ask its owner first. If no reason turns up, delete it and run the tests.
- Optimize for the reader who arrives without context: can a competent colleague follow this on a first pass, or do you have to explain it?
- Give each hard part of the problem itself (its essential complexity) one commented module, and keep the code around it plain.
- When two solutions are equally simple, ship the one that is easier to throw away and rewrite.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A nightly report job runs as one script** — You must email a report to 300 customers in a 6-hour window each night. A cron job running one 40-line script finishes in about 2 minutes, and any on-call engineer can read it. A queue, 3 workers and a scheduler are 5 parts that only two engineers can run. Ship the script, and write down its limit: when the run passes 4 hours, near 36,000 emails, you split the work.
- **A cache starts as a hash table on one server** — All the cached data fits in one server's memory. The database can carry the load if that server fails. A team starts with one in-memory hash table. It adds more servers when memory or load nears a measured limit. It adds replicas when the database can no longer carry the load of a lost server. Each part arrives for a stated reason.
- **A design records a component it left out** — An identity-check design handles 10,000 checks a day. Each makes 57 database writes: 7 a second on average, 20 at peak. One PostgreSQL database takes those writes, so the design has no message broker. The team writes down the number that reopens the choice: a measured peak near 6,000 writes a second, the limit it set for one database. When volume grows, you know which number to watch.
- **The hard part lives in one marked place** — Concurrency and partial failure do not go away when you simplify around them. Keep that real difficulty in one commented module, and keep the code around it plain. More colleagues can then change the rest unaided, and the one hard module gets the careful review it needs.

### Bad
<!--meta polarity=bad-->

- **A clever one-liner passes for simple** — The line was quick to type, and its author knows every trick in it. It folds several jobs into one expression, so the next reader must untangle all of them before fixing a bug. Split it into pieces that each do one job.
- **The queue is built for traffic nobody measured** — A job sends 300 emails a night. The team expects growth, so it builds a queue, 3 workers and a scheduler. The trigger was fear, not a measurement. Every bug now waits for one of the two engineers who understand all 5 parts.
- **The simple version hides concurrency** — A design drops its locking and failure handling to look simpler. The concurrency and partial failure it ignored come back as bugs in production, and nothing in the code shows where to look.
- **The simple design ships with no exit trigger** — The nightly script works at 300 emails. Nobody prices its replacement or watches its run time. The list grows past 54,000 emails, the run no longer fits its 6-hour window, and the split happens under pressure. Set the trigger as a measured run time when you ship the script, and the move becomes planned work.

## Use cases
<!--meta block=usecases-->

- **A request is a few checks and one write** — Write it as a plain procedure. A layered domain model adds parts that every reader must learn, and this logic does not need them.
- **You can run a component yourself or use a managed service** — Renting is usually simpler for your team than running it well. Count the parts your team must operate and repair, not only the features each option offers.
- **Two proposals both meet the stated number** — State the requirement as a number first. Then take the proposal with fewer interlocked parts. If the part counts are close, take the proposal that gives your on-call team fewer new things to learn. Do not pay for capacity past the stated number.
- **A tool asks its users for many settings** — Pick defaults that match the common case and let users override only what differs. Each setting that a user can skip is one less to read and one less to get wrong.
- **Someone proposes a speed-up before any measurement** — Ask for the measurement first. A speed-up adds complexity that every future reader pays for, so it must name the slow path it fixes.
- **You model the states a record can be in** — Choose the smallest model that cannot express a bad state. Fewer representable states means fewer checks and fewer branches for the next reader.

## Taken too far
<!--meta block=overreach-->

Simple is not the same as small, and a hard problem does not become easy because the design ignores it. Pushed too far, KISS becomes oversimplification: the design leaves out essential complexity, so the system cannot meet its requirements. Fred Brooks used that term in 1986 for the difficulty that the problem itself carries.

Real simplicity keeps distinct concerns distinct, even at a few more lines, and states the domain's complexity where the next reader will find it.

Judge simplicity across the whole system, not one component. A component that looks simple but pushes its complexity onto callers, operators or users has moved the cost, not removed it. Count what people must learn too. A design with fewer parts can cost more to run if only two people understand it. An extra part that the on-call team already runs daily adds little to learn.

## Sources and cases
<!--meta block=wild-->

- **[ESLint complexity rule](https://eslint.org/docs/latest/rules/complexity)** — core rule since 2013; once enabled, flags a function with too many independent paths (cyclomatic complexity), over 20 by default. {#wild-eslint-complexity}
- **[Worse Is Better](https://dreamsongs.com/RiseOfWorseIsBetter.html)** — Richard Gabriel, 1990 talk; simple has two sides: a simple implementation can spread faster and still be harder to use. {#wild-worse-is-better}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [You Aren't Gonna Need It (YAGNI)](./yagni.md) — KISS asks for the simplest design that works, and YAGNI asks for only what is needed now.
- [Principle of Least Astonishment](./least-astonishment.md) — The simplest design is usually the least surprising one
- [Separation of Concerns](./separation-of-concerns.md) — Simple means each piece does one job. Separation of concerns applies that to how you divide a system
- [Prefer Managed Services](./managed-services.md) — For your team, renting a component is usually simpler than running it well
- [Build for the Needs of the Business](./build-for-business.md) — KISS compares only designs that meet the requirement, and a number set by the business lets you check that
- [Transaction Script](../patterns/enterprise/transaction-script.md) — When logic is a few checks and one write, a plain procedure is the simpler design
- [Convention over Configuration](./convention-over-configuration.md) — Fewer settings to read and get wrong keeps a tool simple
- [Make Illegal States Unrepresentable](./make-illegal-states-unrepresentable.md) — The smallest model that cannot express a bad state is the simple one.
- [Design for Operations](./design-for-operations.md) — A design with fewer parts usually leaves the on-call team less to run

**Prevents**

- [Leaky Abstraction](../hazards/leaky-abstraction.md) — When two abstractions both do the job, the one with fewer layers leaves less to learn when it fails
- [Premature Optimization](../hazards/premature-optimization.md) — KISS keeps code simple, so a speed-up needs a measurement that justifies the complexity it adds

**Demonstrated by**

- [Distributed Cache](../designs/design-distributed-cache.md) — The design starts with a fixed list of nodes in a config file. Automatic failure detection and copies of busy keys come later, each for a named problem
- [Yelp](../designs/yelp.md) — About 1 write a second needs no message queue, and about 1 TB of data needs no sharding, so the design has neither
- [Connect Four](../designs/connect-four.md) — One enum with 3 values replaces three flags, so the game cannot be marked won and drawn at once

<!-- relationships:end -->
