---
title: Conway's Law
description: A system copies the communication structure of the organisation that builds it
area: principles-systems
owner: Oleksandr Derechei
tags: [modularity, boundaries]
status: stable
aliases: [Conway's Law, inverse Conway manoeuvre, reverse Conway manoeuvre, team structure shapes architecture, org chart architecture]
solves: ["every feature we ship needs changes from three teams, however clean each service looks on its own", our architecture ended up with a service for each team instead of for each business area, two teams that never talk built two components that do the same job, we reorganised and a month later the code interfaces started to drift]
asks: [How do I arrange my engineering groups so that the software ends up with the module boundaries I want?, What is the saying that software ends up looking like the way its makers talk to each other?, Why does our program look split up the same way our company is split up?, "Front-end, API and database squads each own a layer; should we restructure people around the target architecture?"]
---

# Conway's Law

A system tends to take the shape of the communication structure of the organisation that builds it. Four teams that talk through a manager usually build four pieces joined by narrow, formal interfaces, whatever the architecture diagram said.

## What it says
<!--meta block=description-->

Melvin Conway wrote in "How Do Committees Invent?" (Datamation, 1968) that an organisation designs systems that copy its communication structure. Fred Brooks popularised the name Conway's law (1975). People who talk daily shape their parts together and change them freely. A boundary between teams that rarely talk becomes a formal contract in the software, costly to change. It is not a law of nature: a design can differ from the organisation, but each change across teams then costs a meeting.

## Explained
<!--meta block=explain-->

Conway's law says the structure of a system comes to match the way the people who build it communicate. Two parts can be shaped together only when their owners talk often. Informal talk counts too, not only the org chart. To find a misplaced boundary, count the teams that each common change touches. To design, run the inverse Conway manoeuvre (LeRoy and Simons, 2010; the book Team Topologies, 2019, calls it the reverse manoeuvre). Form the teams the target architecture needs and let their communication shape the system. Choose it over drawing boundaries on technical grounds alone, because a boundary that crosses a team line costs a negotiation on every change across it.

- **Reorganising is slow.** First fix the interfaces that break most often, because a reorg takes quarters.
- **A team per service leaves no owner of the user journey.** Name one person or team who owns the journey across services.
- **Forcing the org to fit a diagram can backfire.** Change the org only where a stable contract cannot keep common changes inside one team.

**Example.** A shop has a front-end team, an API team and a database team. Adding a coupon field to checkout needs all three: a field in the page, a change in the API and a column in the database. Each team plans, reviews and deploys on its own timetable, and the change takes, say, 3 weeks. After a regroup into one checkout team that owns all three layers, the same kind of change takes, say, 2 days. The cost: the checkout team is now on call for the database. Any part that other teams also use still needs one named owner.

## Why it helps
<!--meta block=rationale-->

Software is built by people agreeing on interfaces, and agreement takes conversation. Where conversation is cheap, within a team, the parts are shaped together and the boundaries change easily. Where it is costly, across teams or time zones, the parts are split by a formal contract that is expensive to change. Such a contract costs little only while common changes stay on one side of it. The organisation therefore sets the price of changing each boundary, and people tend to choose the cheaper design.

That makes the law useful as a design input and not only a diagnosis. If a boundary in the diagram crosses a team boundary, every change at it is a negotiation between groups with different priorities. If a feature touches five services owned by five teams, shipping it takes five plans and five reviews. That is true however clean each service is. Seeing the mismatch before you build the boundary is cheaper than discovering it through late releases.

Conway's law also explains why a reorganisation changes the code later. Merge two teams and the interface between their components starts to drift. One team now edits both sides, so nobody has to agree a change. Split one team and a hidden coupling inside its component becomes visible, because two teams must now agree each change.

## Applying it
<!--meta block=applying-->

Design the teams and the system together, and check one against the other:

- Draw team boundaries along the edges of a [Bounded Context](../patterns/ddd/bounded-context.md), the area in which one domain model applies. A team then owns a whole slice, front to back, and can ship it alone.
- Start the inverse Conway manoeuvre from a sketch of the target architecture, drawn along those edges. Name the team that will own each part, and form the teams before they build it.
- List your most frequent features and count the teams each touches. A feature that needs three teams every time suggests a misplaced boundary. First check whether a stable contract, or a platform team that owns the shared part, can keep the change inside one team. A contract can hide a new tax rule, so other teams change nothing. It cannot hide a coupon field that every layer needs. If neither option works, move the code or regroup the teams.
- Give a service one owning team. Shared ownership leaves changes with no one to decide them, unless a named platform team owns the shared part.
- Keep a team small enough to talk without a meeting. Give it every skill it needs to ship, so it never waits on another team for a deploy or a schema change.
- Treat informal links as part of the design. If two teams must work closely, put them in the same group with the same goals. Otherwise they agree details in chat, and their code comes to depend on agreements that no contract records.
- Plan for the system to change after a reorganisation, and revisit the boundaries then. [Design for Evolution](./design-for-evolution.md) covers how to keep that change inside one part.

The compact test: for a typical change, does one team own all the code that it touches?

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Regroup layer teams into one checkout team** — Three teams own front end, API and database. A coupon field waits on three plans, reviews and deploys: say, 3 weeks. One checkout team that owns all three layers ships the same change in, say, 2 days. The cost: that team is now on call for the database.
- **Count the teams before you redraw a boundary** — List your most frequent changes and count the teams each touched. A change that needs three teams every time suggests a misplaced boundary. If no stable contract can keep the change inside one team, move the code or regroup the teams.
- **Fix the interface that breaks before you reorganise** — Two teams that rarely talk share an interface that breaks every week. Agree a stable contract for it first, because a reorganisation takes quarters. Change the org only if common changes still need both teams.
- **Name one owner for the user journey** — Each team owns one service, so nobody owns checkout end to end. Name one person or team who owns the journey across services. Without that owner, a bug that spans three services waits while each team proves it is not theirs.

### Bad
<!--meta polarity=bad-->

- **Draw the services and hope the teams follow** — You draw boundaries on technical grounds alone and leave the teams as they are. Every boundary that crosses a team line now costs a meeting on each change across it. The system tends to drift back toward the shape of the organisation, so the diagram stops describing the code.
- **Split services along team layers** — Front end, API and database each become one team's service. A checkout field crosses all three, so the three teams plan and deploy together. The result is a [distributed monolith](../hazards/distributed-monolith.md): a network between the parts and none of the independence.
- **Bend every team to fit a diagram** — You reorganise the whole company to match a target drawing. The reorg takes quarters and breaks the informal links that people used to get work done. Where common changes rarely crossed a boundary, a stable contract was enough.

## Use cases
<!--meta block=usecases-->

- **A small change takes weeks** — A one-field change waits in several review and deploy queues. Count the teams it touches; each extra team marks a boundary to check. Agree a contract that keeps such changes inside one team or, failing that, move the code or regroup the teams.
- **You are drawing service boundaries** — Treat team lines as an input when you draw [service boundaries](../themes/service-boundaries.md). Align each team to a [bounded context](../patterns/ddd/bounded-context.md) so one team owns a whole slice.
- **You are planning a reorganisation** — First sketch the target architecture, then name the teams it needs. Revisit the boundaries afterwards, because merged teams let interfaces drift and split teams expose hidden couplings.
- **Several teams share one front end** — Give each team a whole slice it builds and ships alone, as [micro-frontends](../patterns/frontend/micro-frontends.md) do in the UI. One shared front end otherwise becomes the queue every team waits in.
- **You want to see who talks to whom** — Draw a [context map](../patterns/ddd/context-map.md) of the contexts and the teams behind them. Each line between two teams that rarely talk marks a contract, and the two teams must negotiate every change to it.

## Taken too far
<!--meta block=overreach-->

Used as an excuse, the law becomes a reason to do nothing: the architecture is bad because the org is bad. The opposite error is to expect the manoeuvre to solve everything. A team structure that suits people's skills, career paths or time zones is not worth breaking for a diagram alone. Splitting teams to get services gives no independence if the work still crosses teams. A team per service with no owner for the user journey leaves a product that nobody owns.

The law is a prediction, not a rule. When the system and organisation disagree, let common changes decide. If each common change already stays inside one team, leave the system and the teams as they are. Otherwise, first try a stable contract or a platform team. If neither keeps the change inside one team, move the code to a team with the skills to own all of it. If no team has those skills, regroup the teams.

## Sources and cases
<!--meta block=wild-->

- **[GitHub CODEOWNERS](https://github.blog/news-insights/product-news/introducing-code-owners/)** — GitHub, 2017; requests review from teams listed as owners of changed files, and can require approval. It shows which teams a change touches. {#wild-codeowners}
- **[The Mirroring Hypothesis: Theory, Evidence, and Exceptions](https://ideas.repec.org/a/oup/indcch/v25y2016i5p709-738..html)** — Colfer and Baldwin, 2016. Systems often match the organisation in industry, not in open collaborative projects (142 studies). {#wild-mirroring-hypothesis}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Bounded Context](../patterns/ddd/bounded-context.md) — Draw team boundaries along context boundaries so a team owns a whole slice.
- [Design for Evolution](./design-for-evolution.md) — Reorganisations move boundaries, so keep each change inside one part.
- [Context Map](../patterns/ddd/context-map.md) — A context map draws the team boundaries that Conway's law says the structure will follow.
- [Micro-Frontends](../patterns/frontend/micro-frontends.md) — Each team owns, builds and ships its own slice of the UI, so the UI code is divided the same way as the teams.
- [Service Boundaries](../themes/service-boundaries.md) — Team lines are an input when you draw a service boundary
- [Microservices](../patterns/architecture/microservices.md) — Team lines influence where service boundaries land

**Often confused with**

- [Vertical Slice](../patterns/architecture/vertical-slice.md) — Conway's law predicts that code copies the teams you have. Vertical slices tell you to group code by feature.

**Prevents**

- [Distributed Monolith](../hazards/distributed-monolith.md) — Teams aligned to business slices avoid services split along team layers.

<!-- relationships:end -->
