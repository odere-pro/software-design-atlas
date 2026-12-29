---
title: Record Architecture Decisions
description: Write down the decision and its reasoning at the moment you make it
area: principles-systems
owner: Oleksandr Derechei
tags: [operations, maintainability, immutability]
status: stable
aliases: [ADR, architecture decision record, arc42, C4 model, ADRs, decision log, MADR]
solves: [nobody remembers why we chose this database and the person who did has left, we keep re-litigating the same architectural decision every six months, our architecture diagram is beautiful and three years out of date, a new joiner asks why it works this way and the honest answer is that nobody knows, we reversed a decision and then reversed it back because the original reasons were lost]
asks: [How do I keep a written history of major technical choices next to the source code?, "What are the short numbered notes called that give context, options and consequences, and are superseded rather than edited?", Where should my team write down why we picked one tool over another so people understand later?, We are replacing our datastore; should we amend the original rationale document or write a new one that supersedes it?]
---

# Record Architecture Decisions

Capture each significant decision as a short dated record: the context that forced it, the options considered, what was chosen and what that costs. Write it when you decide, not afterwards.

## What it says
<!--meta block=description-->

Keep a short record of each significant decision, as Michael Nygard proposed in "Documenting Architecture Decisions" (2011). The advice is often misread as "keep the architecture described", but a design document goes out of date when the system changes. An architecture decision record (ADR) states what forced a choice, what else was considered, what was picked and what it costs. It stays true because the past does not change. Keep it numbered beside the code, superseded rather than edited.

## Explained
<!--meta block=explain-->

Architecture documentation has two layers, and only one of them stays true. The descriptive layer, such as C4 diagrams or the building block view of arc42, shows what the system looks like. It goes out of date when the part that it shows changes. The decision layer lasts, because a record of a past choice stays true. Each record is short, dated and numbered. Once a record is accepted, only its status line changes. To reverse the decision, write a new record that links to the old one. Keep the records in the repository, beside the code. Write a record when a choice is expensive to reverse, such as a datastore, a service boundary or an auth model. Skip it for a linter.

- **Volume buries the records that matter.** Two hundred records hide the ten that count, so use reversal cost as the bar for writing one.
- **A record demanded before every change becomes a gate.** People can then write it to pass review, not to explain the choice.
- **Descriptive diagrams still go out of date.** Keep that layer thin, generate what you can, and delete a diagram rather than keep a wrong one.

**Example.** A team chooses DynamoDB over Postgres for its orders store. Record 12 is one page: context (50,000 writes a second at peak, from a load test), options (Postgres with sharding, DynamoDB), decision, and consequences. The consequences say that ad hoc joins will not work and reporting needs a copy in a warehouse. Two years later a new engineer proposes Postgres, and the record shows it was considered and why it lost. When the write peak drops to 2,000 a second, the team moves to Postgres for its joins. Record 31 supersedes record 12, which changes only its status line.

## Why it helps
<!--meta block=rationale-->

A decision whose reasoning is lost is risky to revisit. Later, someone looks at the choice and sees no reason for it. They can change it, and find the original constraint again through an outage. Or they can leave it alone out of fear, even when the constraint is gone. Both outcomes come from the same missing reason. It was cheap to write down when the decision was fresh, and it is often impossible to recover later.

A record also changes the decision itself. When you write down the options and the cost, you name the cost while you can still choose differently. If nobody can name a downside of a choice, it has usually not been compared with anything.

A numbered series of records is a readable history of how the system came to be. A new joiner can learn the constraints by reading rather than by breaking things. An argument that the team has already had can be closed by a link to the record, while the context in that record still holds. Without records, a team can argue the same decision again when nobody can tell whether it was settled or never examined.

## Applying it
<!--meta block=applying-->

Keep the habit cheap enough to survive a busy week:

- One page, four headings — context, options, decision, consequences. If it needs more than a page, check whether it covers two decisions, and split it if so. If a number forced the choice, give the figure, its source (a load test, an incident) and the date in context.
- Store records in the repository, numbered and dated. If the change is large, review the proposed record in a pull request of its own, before you build. If it is small, review record and change in one pull request.
- Write consequences honestly, including the ones you dislike. A record with no costs reads as one-sided, and the person who finds it has less reason to trust it.
- Never edit the body of an accepted record. When the decision changes, write a new record that links to the old one. Then set the old record's status line to superseded by the new number. That status line is the one permitted change.
- Record the options you rejected and why, so that the next person who proposes one can see the reason.
- Set the bar at "expensive to reverse". Choosing a datastore, a boundary, an auth model or a messaging style qualifies; choosing a linter does not.
- Name files with a four-digit number and a short title, such as 0012-use-dynamodb.md, in one folder such as docs/decisions/. Give each a status line (proposed, accepted, or superseded by a later record) and the condition that would make you decide again.
- Test for a record in review: would undoing this change another team's code or data, or need a migration? If yes, write one.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A one-page record for a datastore choice** — A team picks DynamoDB over Postgres for its orders store. Record 12 is one page: context (50,000 writes a second at peak, from a load test), options, decision and consequences. The consequences say ad hoc joins will not work and reporting needs a warehouse copy. Two years later a new engineer proposes Postgres, and the record shows it was weighed and why it lost.
- **Supersede a record instead of editing it** — The write peak drops to 2,000 a second, and the team moves to Postgres. Record 31 supersedes record 12, which changes only its status line. Both reasons stay readable, so you can see what forced the first choice and what changed to reverse it.
- **Review the record with a small change** — A change is expensive to reverse but small enough for one pull request. The team writes the record as it takes the decision, and commits it beside the code. Reviewers read the reasoning and the change together, so they can see whether the two match.
- **Reversal cost as the bar** — A team writes a record only for choices that are expensive to undo. It ends the year with 14 records, not 200. It keeps one index and links each record from the code it constrains, so the datastore record is found when it matters.

### Bad
<!--meta polarity=bad-->

- **A record for every small choice** — A team writes a record for each linter rule and library bump. Two hundred records bury the ten that count, so nobody finds the datastore decision when it matters. Skip the record when the choice is cheap to reverse.
- **A signed-off record required for every change** — A process demands the record before any code, even when the change is cheap to reverse. The record becomes a gate, and people can write it to pass review rather than to explain a choice. Ask for one only when the choice is expensive to reverse.
- **Editing an old record to match the new decision** — The write peak drops, and a team rewrites record 12 in place. The record no longer shows the original context and options. A reader must search its Git history to learn why the first choice was made. Write a new record that links to the old one.
- **A wiki of design descriptions as the documentation** — A team keeps detailed diagrams of how the system looks today and no decision records. The diagrams go out of date when the system changes, and they never said why it was built that way. Keep the descriptive layer thin, generate what you can, and delete a wrong diagram.

## Use cases
<!--meta block=usecases-->

- **Picking a datastore** — You are choosing the store that will hold your core data. Moving off it later needs a data migration. Write down what forced the choice, such as a measured load and its source, and what you gave up.
- **Drawing a service boundary** — You are splitting a system into services. A boundary is expensive to reverse. Record why it sits where it does, so that the next team sees the reason before it moves the boundary.
- **Choosing an auth model** — You are settling how users and services prove who they are. An auth model is expensive to undo, so record the options and their costs. While the reasons still hold, a link to the record can close a later argument.
- **A new engineer questions an old choice** — Someone joins and asks why the system uses what it uses. A dated record answers with the context at the time, so the debate starts from the facts rather than from memory.
- **The constraint behind a choice has changed** — The load, the team or the business rule that forced a decision is gone. The old record names that constraint, so you can see that it no longer holds. If you now decide differently, write a superseding record.

## Taken too far
<!--meta block=overreach-->

The usual failure is volume. Once a team decides that records are good, it can write one for everything: library choices, naming conventions, a small refactor. Nothing then marks the few records that matter, so a reader can miss them.

The second failure is turning it into a gate. When every change needs a signed-off record before work can start, the record becomes an approval step. People then tend to write it to pass rather than to inform. The reasoning becomes justification, and the honest downsides disappear from the consequences section.

The third is forgetting which documents go out of date. The body of an accepted record does not change, so it costs little to keep. Descriptive documents and diagrams show a system that changes, and it costs real effort to keep them true. If you treat both as equally permanent, one stale diagram can make a reader doubt the accurate records next to it.

The fourth failure is records nobody can find. Keep one index, and link each record from the code or config it constrains.

## Sources and cases
<!--meta block=wild-->

- **[adr-tools](https://github.com/npryce/adr-tools)** — Nat Pryce, last release 3.0.0 in 2018; one command writes the next numbered record and marks the old one superseded. {#wild-adr-tools}
- **[When Should I Write an Architecture Decision Record](https://engineering.atspotify.com/2020/4/when-should-i-write-an-architecture-decision-record)** — Josef Blake, 2020; disagrees: record small decisions too, because together they can force a migration. {#wild-spotify-when-adr}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Design for Evolution](./design-for-evolution.md) — The record keeps the reason for a choice, so a team that reverses it later knows which constraint to check first
- [Build for the Needs of the Business](./build-for-business.md) — The context section is where the business constraint that forced a technical choice gets written down

**Prevents**

- [Boat Anchor](../hazards/boat-anchor.md) — A dated record of why something was kept lets a later reader check whether the reason still holds
- [Lava Flow](../hazards/lava-flow.md) — A dated record of why code was kept lets a later reader check whether it is still needed
- [Golden Hammer](../hazards/golden-hammer.md) — A record of the rival and why it lost shows that the favourite tool was compared, not chosen by habit

<!-- relationships:end -->
