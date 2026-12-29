---
title: Golden Hammer
description: One familiar tool applied to every problem
area: hazards
owner: Oleksandr Derechei
tags: [anti-pattern, code-smell, maintainability, abstraction]
status: stable
aliases: [Law of the Instrument, Maslow's Hammer, silver bullet, if all you have is a hammer]
solves: [we reach for the same tool on every problem without asking whether it fits, we put a message broker between two functions in the same process, a workflow engine drives a single boolean flag, the only answer to why we used this is that it is what we used last time]
asks: [How do I stop my team from picking its favourite technology by habit before anyone names an alternative?, What is the bias called when developers force the technology they know best onto jobs it does not suit?, Why is it bad to always use the thing I already know instead of looking at other choices?, Our team wants its beloved event streaming platform for five settings changes a day; how do we challenge that?]
---

# Golden Hammer

One familiar tool, framework or pattern gets used for every problem. The team picks it because they already know it, not because it fits.

## What it is
<!--meta block=description-->

A **golden hammer** is a favourite tool a team applies to every problem because it is the one they know, not because it fits. You recognise it in simple problems solved with heavy machinery, such as a message queue for one write. You also recognise it in design talks where nobody names an alternative. The defining trait is the missing decision, not the tool: the same tool chosen after comparing a second candidate is no hammer.

## Explained
<!--meta block=explain-->

It starts with a real win: the tool solved something well, the team became fluent, and fluency became the default lens. It then seals itself, because each use makes the team faster with this tool and no faster with anything else. The counter is a procedure for any choice that is costly to reverse or adds a service to run. Before settling, someone names a second candidate and says in one sentence why it loses. If nobody can name one, you have found the problem.

- **Decision time.** Naming a second candidate adds a short meeting; cap it at one sentence per loser.
- **Extra interface.** The wrapper is code to maintain; wrap only tools that touch many call sites.

**Example.** A team that runs Kafka well needs to save 5 settings changes a day from an admin screen. Out of habit they publish each change to a topic, and a new consumer service writes it to the database. One more service and a topic now need deployment, monitoring and on-call. Asked for a second candidate, someone says a direct database write in the same request does the job. Kafka loses in one sentence: it needs a new service on call to save 5 rows a day. The team keeps Kafka for cases with a second consumer or a sustained high event rate.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does the habit feed itself? Fluency with one tool becomes the reason to choose it again, and skill with the alternatives fades."
flowchart TB
    A["Team masters tool X on a real win"] -->|"early success sticks"| B["X becomes the default reach"]
    B -->|"reach for X first"| C["New problem framed to fit X"]
    C -->|"alternatives go unused"| D["Skill with alternatives atrophies"]
    D -->|"X is even more the default"| B
    C -->|"forced beyond its fit"| E["X gets stretched past its sweet spot"]
```

- The tool had a genuine early win, and that win quietly becomes the default answer to every later question.
- Learning a second tool well takes time, so people stay with the familiar one and skip that cost. The skill gap widens with every project.
- Nobody owns cross-cutting technology choices, so each new decision-maker just reaches for what they already know.
- "We shipped with X" is a fact about one project; it quietly turns into "we always ship with X" for every project after it.
- Internal advocates and past success stories reinforce the tool as the one true answer, beyond the scope it actually earned.

## Why it hurts
<!--meta block=cost-->

- A golden hammer gives simple problems complex machinery: one write goes through a distributed queue, one conditional runs through a rules engine.
- The stretched tool needs workarounds and escape hatches for a job it was not built for. They add complexity the rest of the system does not need.
- Operational cost compounds: every problem the golden hammer is applied to inherits its failure modes, latency and ops burden, even the trivial ones.
- Skill with alternatives fades without practice, so the default becomes the only option the team can staff, and each choice deepens the lock-in.
- Problems that genuinely need a different tool get bent to fit the familiar one, producing designs that fight the grain of the problem.
- Reviews judge fit against habit rather than against the problem's actual shape, so the mismatch passes unquestioned.
- One tool everywhere is a shared dependency, so a forced upgrade or a licence change reaches every system built on it. Systems that also share one running instance go down together.

## How to avoid it
<!--meta block=mitigation-->

Compare a second candidate for any choice that is costly to reverse or adds a service to run. Make someone name it and say in a sentence why it loses. An hour of that comparison turns a reflex back into a decision; a small, reversible choice can skip it. Name a real rival, because a strawman loser makes it a ritual.

Then make the choice easier to reverse before it becomes permanent. Put a library or service behind an interface your own code owns, a port in [Hexagonal](../patterns/architecture/hexagonal.md) terms. Keep the tool's vocabulary out of the callers, so a later swap changes one adapter instead of every call. The port hides the tool's API, not its behaviour or its data. Callers that rely on its ordering, transactions or asynchronous delivery still change, and stored data still has to be migrated. Wrap only where the tool touches many call sites.

Try the alternative on a real slice of work instead of in a document. The argument is usually about fluency, and a week of use tests it. Before the trial, write one measurable pass criterion, such as deploy steps or ops load, and judge the slice against it.

Someone has to own the defaults, or the reflex owns them. Keep a short written list of what the team reaches for by default and, against each entry, the boundary where it stops applying. A technology radar, which sorts each tool into a ring such as adopt or trial, is the usual form of that list. A default with a stated edge is a decision, and one without an edge is the habit again in writing. Keep each named rival and the sentence on why it lost in a decision record, as [Record Architecture Decisions](../principles/architecture-documentation.md) describes. The next team then sees that the choice was made. Revisit the list of defaults on a fixed cadence, not when a project is late. Under a deadline the familiar tool wins the argument.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Name the loser before you settle.** — A Kafka team has 5 admin settings changes a day to save. They name a direct database write. The queue loses in one sentence: it needs a new service on call to save 5 rows a day. They drop a topic and a consumer service, and keep Kafka for a second consumer or a sustained high event rate.
- **Keep the favourite tool when it beats a named rival.** — The same team gets a sustained, high-rate stream with a second consumer. They name the direct write, and it loses in one sentence: both consumers keep their own store, so each request must write to both. Kafka is now a decision, not a habit. You keep the tool you know, and the record shows why.
- **Wrap a tool that touches many call sites.** — A team's favourite tool is called from all over the codebase. They put it behind an interface their own code owns and keep the tool's vocabulary out of callers. A later swap changes one adapter instead of every call. Callers that rely on its ordering or transactions still change, and stored data still needs a migration. The wrapper is code to maintain, so they add it only for many call sites.
- **Settle a stalled argument with a trial.** — Two engineers disagree on whether the favourite tool fits a new screen. First write one measurable pass criterion, such as deploy steps or ops load. Then run the alternative on that one real slice for a week and judge it against the criterion. The trial stays small enough to throw away.

### Bad
<!--meta polarity=bad-->

- **A message queue for one write.** — Out of habit, a team publishes each admin settings change to a topic. A consumer service writes it to the database. Five changes a day now need a topic, a consumer service, its monitoring and an on-call rota.
- **Microservices for every system.** — A team that split one system well splits the next one by default, whatever its size. The style arrives without a fit check. The small system pays for network calls, separate deployments and cross-service failures it never needed.
- **An event log where a plain table is enough.** — A team fluent in event sourcing stores every change to a record. Nobody needs to replay that history. Reads now add up the log or need a snapshot or projection kept in step. You carry that machinery for a problem a single updated row solves.
- **A read and write split in a simple create-read-update-delete app.** — A team adopts command query responsibility segregation (CQRS) by habit. The app has one model and plain forms. The split doubles the models to keep in step. Nothing in the app reads differently from how it writes, so the second model buys nothing.

## Use cases
<!--meta block=usecases-->

- **A design talk with no second option.** — A choice that is costly to reverse reaches for the same tool, and nobody names an alternative. Ask for one real rival and one sentence on why it loses.
- **Right after a big win with a tool.** — The tool solved something well and the team became fluent. Watch the next few designs, because fluency turns into the default lens and each use makes the habit harder to see.
- **A small problem with a heavy solution.** — A proposal solves a low-volume task with machinery built for scale. Compare the running cost and the on-call load against the plainest option before you build it.
- **Moving the favourite tool onto a new workload.** — A tool built for one kind of work gets stretched to another. If the team is already writing workarounds where it does not fit, ask whether the problem needs a different tool.
- **A tool spread across many call sites.** — The team's favourite tool is called from all over the codebase. Put it behind an interface your code owns, so a swap changes one adapter instead of every call. Plan separately for stored data and for callers that rely on its behaviour.

## In production
<!--meta block=wild-->

- **[The Conduct of Inquiry, Abraham Kaplan](https://en.wikipedia.org/wiki/Law_of_the_instrument)** — 1964; states the law of the instrument: give a small boy a hammer and everything needs pounding {#wild-kaplan-1964}
- **[The Psychology of Science, Abraham Maslow](https://en.wikipedia.org/wiki/Law_of_the_instrument)** — 1966; the line about treating everything as a nail when your only tool is a hammer {#wild-maslow-1966}
- **[AntiPatterns, Brown, Malveau, McCormick and Mowbray](https://en.wikipedia.org/wiki/Law_of_the_instrument)** — 1998; the book that catalogued Golden Hammer as a software anti-pattern {#wild-antipatterns-1998}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Leaky Abstraction](./leaky-abstraction.md) — Stretched to work it was not built for, the tool leaks its inner limits into callers as workarounds, which make it harder to replace

**Mitigated by**

- [Microkernel / Plugin](../patterns/architecture/microkernel.md) — Each plug-in can use the tool that fits it, so the core does not force the favourite one on every feature
- [Hexagonal](../patterns/architecture/hexagonal.md) — A port your code owns keeps the favourite tool's API out of callers, so a swap does not touch every call
- [Record Architecture Decisions](../principles/architecture-documentation.md) — A decision record keeps the named rival and why it lost, so the choice stays a decision

**Threatens**

- [Microservices](../patterns/architecture/microservices.md) — The style gets applied to every system regardless of fit
- [Event Sourcing](../patterns/architecture/event-sourcing.md) — The history log gets used where a plain table would do
- [CQRS](../patterns/architecture/cqrs.md) — The read and write split gets adopted by habit in simple create-read-update-delete apps

<!-- relationships:end -->
