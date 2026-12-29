---
title: Lava Flow
description: Dead or unexplained code kept in place because nobody dares remove it
area: hazards
owner: Oleksandr Derechei
tags: [anti-pattern, code-smell, maintainability]
status: stable
aliases: [Dead code, Cruft, Zombie code, Orphaned code, Unused code]
solves: [nobody knows what this module does and everyone is afraid to delete it, half the codebase is old experiments that shipped and never got cleaned up, "we keep commented-out code and old flags just in case, and the repo only grows", new developers keep building on code that is actually dead]
asks: [How do I safely remove a mysterious old module when no one can say whether anything still calls it?, What is the antipattern named for hardened leftovers of prototypes that stay in production because no one understands them?, There is old code in our app that no one understands; can I just throw it out?, "How long should I instrument entry points of an undocumented, ownerless legacy package before removing it, given year-end jobs?"]
---

# Lava Flow

Code from an old experiment or a departed team stays in the system, because nobody knows what it does and nobody dares remove it.

## What it is
<!--meta block=description-->

**Lava flow** is code that stays although nobody can explain what it does or whether anything needs it. The name compares it to cooled, hard lava. It is left by prototypes shipped as products, abandoned experiments and developers who left no notes. You recognise it by modules with no owner and no tests, and names like `temp2`. The trait is the missing explanation, not the age. A [boat anchor](./boat-anchor.md) is unused too, but people know what it was for.

## Explained
<!--meta block=explain-->

Lava flow grows because new features are built on or around code that nobody understands. Each one is another reason not to touch that code, so removal costs more every year. Stop new code from calling it first. Then measure before you delete: count real calls for longer than the longest business cycle, such as year-end close. Delete what shows no call, in small steps that you can undo. Where the code is called but not understood, write tests that record its current output before you rewrite it. The price is time: if a job runs once a year, the count takes more than a year.

**Example.** A 4,000-line reporting module has no owner and no tests, and someone says that finance uses it. The team blocks new callers and adds a counter to each entry point. It counts for 13 months, so that year-end close falls inside the window. After 6 weeks, every counter still reads zero. In month 3, a quarterly finance job calls one entry point, which needs 900 lines. That part gets an owner, and tests that record its output. The other 3,100 lines show no call in 13 months. The team deletes them in five weekly steps and watches for errors after each one. With them go 11 libraries, and the build drops from 14 to 11 minutes.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does unknown code get harder to remove? New code is built on it, so the risk that people feared becomes real."
flowchart TB
    A["Prototype or experiment ships"] -->|"author moves on, no notes"| B["Code with no owner and no tests"]
    B -->|"nobody knows what depends on it"| C["Removal feels risky, so it stays"]
    C -->|"new code is built on top of it"| D["Real dependencies now exist"]
    D -->|"removal is now risky in fact"| C
```

- **Prototype becomes product.** Code written to try an idea ships under a deadline, and the cleanup that was promised never gets scheduled.
- **Turnover without handover.** The person who knew why a branch exists leaves, and what remains is code that works and that nobody can explain.
- **No tests.** When a deletion breaks something, no test fails, so keeping the code looks safer.
- **Commented-out and flagged-off code.** Developers keep old versions "just in case", and a feature flag stays in the code long after its rollout ended. Some years later, nobody remembers why either was kept.
- **Pressure to add, not remove.** Features are tracked and rewarded, while a deletion gets noticed only when it breaks something.

## What it costs
<!--meta block=cost-->

- **Readers waste time.** Each new developer reads the dead code to learn that it is dead, and some build on it by mistake.
- **Dependencies pile up.** Unused code keeps its libraries in the build, and each one still needs security patches and upgrades.
- **Tests and builds slow down.** Dead paths are compiled, scanned and sometimes tested on every run, with no benefit.
- **It hides the real structure.** A search for a feature returns five candidates, and the reader cannot tell which one runs.
- **It can still be triggered.** Dead code that can still be reached, such as an old endpoint, can run by accident or be used by an attacker.

## Getting out
<!--meta block=mitigation-->

First, stop new code from calling the unknown module: mark it deprecated and refuse new callers in review. Then find out what is really unused before you delete anything. Put a counter on each entry point. Send the counts from every instance to your [observability platform](../capabilities/observability-platform.md), so that a restart does not lose them. In a large codebase, a dead-code detector that reads usage logs does the same job. Count for longer than the longest business cycle: month-end, quarter-end or year-end. Zero calls over that window is stronger evidence than a code review, but a job that runs less often can still be missed.

Delete what shows no call in small steps, one module at a time. Keep each step in its own commit so that you can undo it alone, and watch the error rate afterwards. Where the code is called but nobody understands it, write [golden master](../patterns/testing/golden-master.md) tests, also called characterisation tests. They record what it returns today for a set of real inputs. Then refactor or replace it, and a change in a recorded output fails a test. For a whole legacy area that is still in use, the [strangler fig](../patterns/distributed/coordination/strangler-fig.md) approach replaces it one slice at a time.

Stop new lava flow from forming. Give every module an owner. When you keep something that looks unused, write down why in an [architecture decision record](../principles/architecture-documentation.md). Build only for a need you have, as [You Are Not Going to Need It (YAGNI)](../principles/yagni.md) says. When a prototype ships, put its cleanup in the backlog the same day, with an owner and a date. Give each release flag a removal date when you add it, such as two weeks after full rollout. Delete commented-out code, since version control keeps it. Report deletions as finished work next to features, so that a team gets credit for them.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Measure use before you delete** — Add a counter to each entry point of an unowned module. Read it for longer than your longest business cycle. Code with no call in 13 months, year-end close included, can go. The decision then rests on a count, not a guess.
- **Delete in small steps you can undo** — Remove one unused sub-module a week, each in its own commit, and watch errors after each one. When a removal breaks a job, undo that one step and keep the rest.
- **Record behaviour before you rewrite** — Where code is used but nobody understands it, write [golden master](../patterns/testing/golden-master.md) tests that record its current output first. A changed result on a recorded input then fails a test before it reaches a customer.
- **Remove a release flag once rollout ends** — Set a removal date when you add the [feature flag](../patterns/distributed/routing/feature-flag.md), such as two weeks after full rollout. On that date, delete the flag and its dead branch. If you wait until nobody remembers which side is live, both branches stay.

### Bad
<!--meta polarity=bad-->

- **Leave it because someone could need it** — The team agrees not to touch the module nobody owns, and builds new code on it. Each new caller is one more thing that a removal can break. In the end, the module cannot go without a rewrite of what was built on it.
- **Count calls over too short a window** — You count 0 calls in 6 weeks and delete the module. A quarterly job that the window did not reach breaks at the next quarter close. Count for longer than the longest business cycle first.
- **Delete the whole module in one change** — You remove thousands of lines and their dependencies in a single commit. When a job fails a week later, it takes longer to find which removal caused it. The quick way back is to revert everything, so all the dead code returns.
- **Rewrite code nobody understands without tests** — You replace an unowned module with clean new code but record none of its current behaviour first. Something the old code did on purpose is lost, and no test shows it. The bug appears in production, and the team fears the next removal even more.

## Use cases
<!--meta block=usecases-->

- **A prototype that shipped as the product** — Experiment code went to production with the prototype, and nobody can explain much of it. Count what production calls for longer than the longest business cycle. Then delete in small steps only what showed no call.
- **A module whose author left without notes** — The code has no owner, no tests and names like temp2. Nobody can say what breaks if it goes. Count its calls for longer than the longest business cycle. If there are none, delete it in small steps. If it is called, record its behaviour in tests before you rewrite it.
- **A migration off an old system that stalled** — The cutover in a [strangler fig](../patterns/distributed/coordination/strangler-fig.md) migration never finished. The old system runs unowned beside the new one. Count its remaining traffic for longer than the longest business cycle. Move the callers that are left, and delete the parts nothing calls.
- **A config store full of stale keys and flags** — An [external configuration store](../patterns/distributed/coordination/external-configuration-store.md) collects keys no one dares remove. In every application, log which keys the code uses: the store sees a bulk load as reading every key. After more than the longest business cycle, delete the rest. For a finished flag, remove its branch first, then the key.
- **Code built for a need that never came** — Someone wrote a feature ahead of demand, against the advice of [YAGNI](../principles/yagni.md), and has since left. Nobody knows that the demand never came, so the code looks important. Count its calls for longer than the longest business cycle, and delete it in small steps if there are none.
- **A team that says do not touch that** — Nobody can say what the code does, so nobody changes it. Give each part an owner, who counts its calls. For a part that stays, write down in [architecture documentation](../principles/architecture-documentation.md) why it exists, so the next person checks the record instead of guessing.

## In production
<!--meta block=wild-->

- **[AntiPatterns, Brown, Malveau, McCormick and Mowbray](https://jacobfilipp.com/DrDobbs/articles/DDJ/1998/9806/9806d/9806d.htm)** — 1998; the book describes research code that goes into production and that nobody fully understands later {#wild-antipatterns-1998}
- **[Case study by Lahti, Tuovinen and Mikkonen](https://arxiv.org/abs/2103.11486)** — 2021; found Lava Flow in one product; 77 of over 350 endpoints unused; 2,690 lines deleted {#wild-lahti-2021}
- **[Meta's dead code removal system (SCARF)](https://engineering.fb.com/2023/10/24/developer-tools/automating-dead-code-cleanup/)** — 2023; finds unused code from dependency graphs and usage logs; over 100 million lines deleted {#wild-meta-scarf-2023}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Big Ball of Mud](./big-ball-of-mud.md) — Unowned code nobody dares remove keeps piling up
- [Boat Anchor](./boat-anchor.md) — Both stay because removal feels risky. Nobody can explain lava flow; people know what a boat anchor was for. Often found together.

**Mitigated by**

- [Golden Master](../patterns/testing/golden-master.md) — Tests that record today's output show when a rewrite changes it, so the code no longer has to stay untouched
- [You Aren't Gonna Need It (YAGNI)](../principles/yagni.md) — Code for an unproven need is never written, so nobody has to explain it years later
- [Record Architecture Decisions](../principles/architecture-documentation.md) — A record of why the code exists lets the next reader check whether it is still needed

**Threatens**

- [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md) — The old system lingers unowned when the cutover is never finished
- [External Configuration Store](../patterns/distributed/coordination/external-configuration-store.md) — Stale keys and flags accumulate that no one dares remove
- [Feature Flag](../patterns/distributed/routing/feature-flag.md) — A release flag left in place after rollout is a common way for lava flow to start

<!-- relationships:end -->
