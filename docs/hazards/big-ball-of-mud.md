---
title: Big Ball of Mud
description: No discernible architecture at all
area: hazards
owner: Oleksandr Derechei
tags: [anti-pattern, code-smell, decoupling, maintainability, boundaries]
status: stable
aliases: [BBoM, spaghetti architecture, tangled codebase, no architecture]
solves: [there is no layer a change can stay inside, the UI queries the database directly and nothing stops it, anything can import anything and eventually does, "the same business rule lives in a controller, a cron job and a database trigger"]
asks: [How do I rescue a legacy system where every module depends on every other one?, What is the term for software that grew by quick fixes until it had no structure left?, Our program is one huge mess and everything is connected to everything; what should we do?, "Cross-module imports are everywhere and output per engineer keeps falling; do we freeze, strangle or rewrite the whole system?"]
---

# Big Ball of Mud

No discernible architecture at all — every module can reach every other one, and no boundary holds.

## What it is
<!--meta block=description-->

A big ball of mud is a system built by expedience, with no boundary a change can stay inside. You recognize it when the UI queries the database directly and anything can import anything. Another sign is one business rule that lives in a controller, a cron job and a trigger. It is Spaghetti Code at the scale of the whole system: the tangle runs between layers, services and domains, not just between statements.

## Explained
<!--meta block=explain-->

A big ball of mud grows one rushed fix at a time. The quick fix ships, the tidy one takes a week, and each shortcut adds a link that costs weeks to remove later. Choose by economics. If the system earns and rarely changes, freeze it behind one stable entrance and stop investing. If it changes often, strangle it with the [strangler fig](../patterns/distributed/coordination/strangler-fig.md). Send one slice of work at a time to new code behind a front door, so the old system keeps earning while it shrinks. Reserve a full rewrite for a platform that nobody can build or patch any more, because a stalled rewrite leaves you two balls of mud. Enforce each boundary in the build, not in a wiki.

- **Falling output per engineer.** Coupling sets the price of each change, so output per engineer falls as headcount rises.
- **Boundary upkeep.** Each boundary needs an owner and a slice of every sprint, about 15% in the example below, so list it on the roadmap.

**Example.** A shop has 10 engineers shipping 20 features a quarter. After three years it has 30 engineers and ships 25, so output per engineer fell from 2 to under 1. A tax change now edits 9 files across 4 modules. The team gives orders one entrance and moves callers onto it as they pass. A continuous integration (CI) check fails each new import reaching past it; old ones are a baseline to shrink. They count cross-boundary imports each month: 400 at the start, 310 after a quarter. A count that keeps falling month on month shows the tangle has stopped growing. The work takes about 15% of each sprint, which they list as its own roadmap line.

## How it happens
<!--meta block=causes-->

Nobody sets out to build one. Each rushed fix leaves the code a little harder to change, which makes the next quick fix easier to justify. Four ordinary pressures keep that loop turning.

The loop is asymmetric, and that asymmetry is what makes it a ratchet. A shortcut that reaches across a boundary adds a dependency edge in an afternoon. Removing that edge a year later costs weeks, because other code has grown through it in the meantime.

Treat it as an incentive problem before a skill problem. Delivery is measured and structure is not. The engineer who reaches across a boundary is rewarded this sprint, while the cost lands on whoever is on call next year. Each step in the loop below looks reasonable in a code review, so review rarely stops it. That is why teams that know better still repeat it.

```mermaid caption="Why does the loop turn only one way? A link added in an afternoon costs weeks to remove, so the next quick fix looks cheaper still."
flowchart LR
    P["Prototype shipped as is"] -->|"shortcuts stay"| Q{"Deadline: quick fix or tidy fix?"}
    O["No architecture owner"] -->|"nothing stops a shortcut"| Q
    T["Thin tests"] -->|"tidy fix feels risky"| Q
    N["Turnover"] -->|"reasons for boundaries forgotten"| Q
    Q -->|"quick fix ships"| K["New link across a boundary, added in an afternoon"]
    K -->|"removing it costs weeks"| H["Code harder to change"]
    H -->|"tidy fix looks dearer"| Q
```

- A prototype ships to production because it "worked," and the shortcuts it took never get revisited.
- No one owns the architecture, so nothing stops a change from reaching across a boundary.
- Tests are thin or absent, so refactoring feels riskier than patching around the problem.
- Turnover erodes the tribal knowledge of why a boundary existed, so the next engineer just routes around it.

## Why it hurts
<!--meta block=cost-->

- Any change can break something unrelated because nothing is isolated. Regression risk grows with how much code the change can reach, which here is most of the system.
- Onboarding often takes months instead of weeks, because boundaries are unwritten and unenforced and the knowledge sits in a few heads.
- In a tangled system with no boundaries, automated tests need most of the app running to mean anything. Few get written, and confidence in a deploy stays low.
- Each feature takes longer as shortcuts add coupling, since coupling — not line count — is what makes change expensive.
- Only a shrinking group of people will touch the oldest core, so when the last of them leaves, nobody understands the core.
- A full rewrite becomes the only fix anyone proposes. It is expensive and often stalls before it ships. A stalled rewrite leaves two balls of mud instead of one.

The bill that reaches a budget is organizational. The slowdown gets absorbed by hiring, so headcount grows much faster than output. The rewrite that eventually gets proposed competes with the roadmap for the same engineers, and the roadmap usually wins. Past a point the question stops being how to fix the system and becomes which parts of it are worth fixing at all.

## How to avoid it
<!--meta block=mitigation-->

Every escape route works the same way: draw a boundary, then make crossing it cost something. A rule in a wiki loses to a deadline and is forgotten when its author leaves. A rule the build enforces is harder to skip, so the import check belongs in CI (continuous integration), where it can fail a merge. ArchUnit on the Java virtual machine (JVM) and import-linter in Python each run that check. In Rails, Packwerk finds undeclared dependencies between packages. Since its version 3, the check for calls past a public entrance needs the `packwerk-extensions` gem too. An import check does not see a query on another module's tables, so search for those when you draw the boundary. Then give each module its own database role, which makes a new query on another module's tables fail.

A prototype that is about to take real users is the cheapest case: give it its first boundaries and the build check before it ships. In an older system, start where the change is, not where the mess is worst. Take the area you edit most often, draw its edge around one [bounded context](../patterns/ddd/bounded-context.md), and give it one entrance, a [hexagonal](../patterns/architecture/hexagonal.md) port. Move callers onto that entrance as you edit them. That fences the old code but does not repair it. Next, pick one slice of work and move all its remaining callers onto the entrance, also the ones you had no reason to edit. Then send that slice from the entrance to new code, as a [strangler fig](../patterns/distributed/coordination/strangler-fig.md) does. Delete each old slice when nothing calls it. The rest of the system can stay as it is until it costs you something. Choose the area by change frequency in version-control history. The module that changes most often goes first, and one that rarely changes is a candidate to freeze. Where tests are thin, add characterization tests to that area before you move callers onto the entrance. They record what the code does today, right or wrong.

Boundaries hold only while someone is accountable for them. Give each seam an owner and a check that fails the build. Put the repair work on the roadmap as its own line item, not as slack inside feature estimates. Work that is invisible to planning is the first thing a deadline takes back. A count of cross-boundary imports, watched over months, is the number that tells you whether the ratchet has actually stopped. If the area already has violating imports, record them as a baseline and fail the build only on new ones. Then shrink the baseline over time.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Fence a system that earns and rarely changes** — Give it one stable entrance. Fail any build that adds a call past it, and stop investing behind it. The tangle then stops spreading into the rest of the estate. The cost: every change behind the entrance stays as expensive as before, so keep those changes rare.
- **Strangle a system that changes often** — Put a front door in front of it. Send one slice of work at a time to new code. The old system keeps earning while it shrinks, so no release waits on a finished replacement. The cost: you run two systems side by side until the last slice moves.
- **Turn the boundary into a build check** — Give orders one entrance and move callers onto it as you pass. Record the imports that already reach past it as a baseline, and add a CI check that fails each new one. Count cross-boundary imports each month: 400 at the start, 310 after a quarter. The cost: about 15% of each sprint, listed as its own roadmap line.
- **Price the tangle before you ask for time** — Show output per engineer next to headcount. A shop went from 10 engineers shipping 20 features a quarter to 30 shipping 25, so output per engineer fell from 2 to under 1. Those figures make boundary work a line the roadmap can weigh against features.

### Bad
<!--meta polarity=bad-->

- **Rewrite a platform that still earns** — A full rewrite of a living system competes with the roadmap for the same engineers. The roadmap usually wins. When it stalls, you maintain the old tangle and a half-built new one, which leaves you two balls of mud. Reserve a rewrite for a platform that nobody can build or patch any more.
- **Keep the boundary rule in a wiki** — A rule no build enforces loses to the next deadline. The quick fix ships with one more link past the boundary, and review rarely stops it, because each shortcut looks reasonable on its own. Make the rule a check that fails the merge.
- **Split the mud into services without untangling it** — Each service inherits the old cross-calls, so a change still spans several of them. The diagram looks tidy, but the lines fall in the wrong places, and you now have a distributed monolith. Untangle the boundaries inside one codebase first, then split along them.
- **Hire your way out of the slowdown** — Coupling, not line count, sets the price of each change, so extra people meet the same tangle. Output per engineer falls as headcount rises. Spend the effort on boundaries, not seats.

## Use cases
<!--meta block=usecases-->

- **Headcount rose much faster than output** — Features per quarter barely move as the team grows. Check coupling before you hire again, because each change still crosses the same tangle and new people slow down on it.
- **One business rule lives in three places** — The rule sits in a controller, a cron job and a database trigger. A change that misses one copy breaks behaviour far from the edit, so give the rule one home behind one entrance.
- **The UI queries the database directly** — Screens read and write tables with no layer between them. Any schema change can break a page nobody touched, so put the data behind an entrance the UI must use.
- **A small change touches many modules** — A tax change edits 9 files across 4 modules, so every edit risks breaking something far away. Give that domain one entrance, move callers onto it as you pass, and fail any build that adds an import past it.
- **You plan to split the system into services** — Splitting before untangling copies every cross-call onto the network. Draw and enforce the boundaries inside the codebase first, so the split follows lines that already hold.
- **New hires often need months before they ship** — Anything can import anything, and the knowledge sits in a few heads. Nobody can learn one part in isolation. Boundaries a build enforces, each with an owner, let a newcomer change one area without reading the whole system.

## In production
<!--meta block=wild-->

- **[Foote and Yoder, "Big Ball of Mud"](https://www.laputan.org/mud/mud.html)** — 1997, PLoP conference; the paper that named the hazard and traced it to expedience over design. {#wild-foote-yoder-1997}
- **[Shopify core Rails monolith](https://shopify.engineering/deconstructing-monolith-designing-software-maximizes-developer-productivity)** — 2019; little stopped one domain calling another, so a small change could break unrelated tests. {#wild-shopify-monolith-2019}
- **[Shopify Packwerk](https://shopify.engineering/enforcing-modularity-rails-apps-packwerk)** — 2020; open-source boundary checker that fails CI on new undeclared dependencies between packages and lists old ones to shrink. {#wild-packwerk-2020}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Lava Flow](./lava-flow.md) — Layers of code no one understands are the mass a big ball of mud is made of
- [Spaghetti Code](./spaghetti-code.md) — The same tangle inside one module; once it spreads across modules it is mud
- [Shotgun Surgery](./shotgun-surgery.md) — A tax change that edits 9 files across 4 modules is shotgun surgery

**Often confused with**

- [Distributed Monolith](./distributed-monolith.md) — A distributed monolith usually has a tidy diagram; its services are still tied together, often by boundaries in the wrong place
- [God Object](./god-object.md) — A whole system with no structure, not one class that swallowed the rest

**Mitigated by**

- [Hexagonal](../patterns/architecture/hexagonal.md) — A port gives an area one entrance, so a build check can stop calls that go past it
- [Layered / N-Tier](../patterns/architecture/layered.md) — A build check on the layer order stops the UI from calling the database directly
- [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md) — Replace the mud incrementally instead of a rewrite
- [Bounded Context](../patterns/ddd/bounded-context.md) — Each area keeps its own model, so a change to one does not reach the others
- [Separation of Concerns](../principles/separation-of-concerns.md) — One home for each concern stops one business rule from spreading over three places
- [Design for Evolution](../principles/design-for-evolution.md) — A seam with an owner and a build check stops shortcuts from crossing it
- [Vertical Slice](../patterns/architecture/vertical-slice.md) — Filing by feature keeps a change inside one folder instead of spreading it everywhere
- [High Cohesion, Low Coupling](../principles/high-cohesion-low-coupling.md) — Low coupling is what keeps a change inside its boundary

**Threatens**

- [Microservices](../patterns/architecture/microservices.md) — A tangled system split without untangling it becomes a distributed mess

<!-- relationships:end -->
