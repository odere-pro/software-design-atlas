---
title: Boat Anchor
description: Dead code or hardware kept around unused
area: hazards
owner: Oleksandr Derechei
tags: [anti-pattern, code-smell, maintainability]
status: stable
aliases: [dead code, unused code, zombie code, zombie server, dead flag, legacy cruft]
solves: [nobody can explain what breaks if we delete this module, "a server is racked, patched and monitored but has served no traffic for a year", "code marked do not remove, may be needed later, with no ticket or owner", a search for callers turns up nothing yet nobody dares delete the file]
asks: [How do I safely retire an old service that seems idle but might still have a hidden caller?, What is the anti-pattern name for keeping useless modules or machines just in case someone needs them someday?, Is it bad to leave old stuff in my project that nothing uses any more?, Should we run a scream test before decommissioning a host whose access logs show zero requests for thirty days?]
---

# Boat Anchor

Dead code or unused hardware that stays in place, because nobody wants to be the one who removes it.

## What it is
<!--meta block=description-->

A boat anchor is a component that serves no purpose yet stays in the system. Examples are a module with no callers, a server with no traffic or a hook for later. You spot it by a "do not remove" comment with no owner or date. The defining trait is a missing decision: nobody chose to remove it, and nobody can give a current reason to keep it. A standby server is also idle, but it has a current reason.

## Explained
<!--meta block=explain-->

A boat anchor survives by default. If a deletion breaks something, the person who deleted it gets the blame. Nobody gets the blame for the monthly bill of an idle server. So keeping it looks safer than checking it. Some boat anchors had a use and lost it. Others never had a use, such as a hook built for later or a purchase that did not fit. Reverse the default: set a removal date, and start the removal on that date unless someone shows a need for the thing. Remove a running service in stages, so that a caller you do not know of shows up while you can still switch it back on.

- **Running cost.** It costs money for power and licences, and attention in every refactor and patch cycle.
- **Patching lags.** Nobody owns it, so it can carry known vulnerabilities.

**Example.** A team pays 400 dollars a month for an old report server, which a new service has replaced. Its access log keeps 30 days and shows zero requests, but nobody will delete it. The slowest reports run once a quarter, so the failing stage and the stopped stage last four months each. The owner gives one month's notice. In the failing stage, the server answers every call with an error. Six weeks into it, a quarterly finance script fails. The team moves the script to the new service, and the stage continues. In the stopped stage, nothing breaks. The server is deleted after nine months, which cost 3,600 dollars. From then on, the team saves 4,800 dollars a year.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does an unused thing get harder to remove? Each year fewer people know what used it, so leaving it looks safer than removing it."
flowchart TB
    A["Feature is replaced, or its need never comes"] -->|"kept just in case"| B["Old code or server left in place"]
    B -->|"no owner assigned to check"| C["Nobody confirms it is safe to remove"]
    C -->|"people who knew it leave"| D["Nobody remembers what used it"]
    D -->|"removal now feels risky"| E["Leaving it looks safer than removing it"]
    E -->|"so it stays"| B
```

- Sunk cost: deleting it feels like admitting that the effort to build it was wasted.
- Fear replaces checking: "it might still be used" is easier to say than to test by counting calls.
- No removal process with a fixed date, so "we will clean it up later" never arrives.
- Nobody looks for code without callers or servers without traffic, so it stays unseen until someone searches for it.
- Hardware, licences or contracts were paid in advance, so keeping them feels free though it is not.
- The original owner left or moved teams, and nobody inherited the authority to remove it.

## Why it hurts
<!--meta block=cost-->

- **It keeps costing money.** An unused server draws power and cooling, and an idle service uses compute, licences and support contracts for as long as it stays.
- **It keeps costing attention.** Refactors, migrations and code reviews still have to account for it.
- **Its security costs you either way.** If you patch it, every cycle spends attention on it. If you skip it, it collects known vulnerabilities.
- **It can run again by accident.** A later change that reuses its flag or entry point runs code nobody has tested in years, in production.
- **It misleads readers.** Its presence implies that it matters, so engineers build around it or spend hours checking whether anything still uses it.
- **It makes the next one normal.** When one stays for years, "we never delete anything here" becomes the habit, and more pile up.

## How to avoid it
<!--meta block=mitigation-->

Do not build a thing before it has a caller. When someone asks for a hook or service "for later", add it the day a caller exists. This is the rule [You Are Not Going to Need It (YAGNI)](../principles/yagni.md). Give every release [feature flag](../patterns/distributed/routing/feature-flag.md) a removal date the day you add it. Delete dead code rather than commenting it out: version control keeps the old copy, and a commented copy still costs every reader.

Then look for what is already unused, on a schedule such as once a quarter, because new cases keep appearing. A dead-code analyser finds modules with no callers in the code, but it can miss a call made by name at run time. Put a counter on such a module, and read it for longer than the slowest job that could call it. A flag that holds one value everywhere is a candidate too, unless it is a kill switch for emergencies. For services, use the request counts in your [observability platform](../capabilities/observability-platform.md). [Distributed tracing](../patterns/distributed/resilience/distributed-tracing.md) shows who still calls, but a sampled trace can miss a rare call. A count of zero over 30 days only makes something a candidate, because a quarterly caller can be missing from it. The stages below find that caller. Check first that the server is not a standby. A standby gets no calls until the main server fails, so the stages cannot reveal it.

Start with the one that costs most each month, which owner tags in [cost attribution](../capabilities/resources.md) show. Count power, space and patching for prepaid hardware too, and ignore what it cost to build or buy. Give it an owner with the authority to remove it, and a removal date. The removal starts on that date unless someone shows a need for it. If you keep it, write a dated [decision record](../principles/architecture-documentation.md) that says who keeps it, why, and when to look again.

Dead code can go in one small commit, because a revert restores it. Remove a running server or service in stages. Announce the removal date. On that date, make its calls fail on purpose, while you can still switch it back on. Next, stop the process, because a server that receives no calls can still run jobs of its own. Delete it last, and keep a copy of its data and settings. Hold the failing stage and the stopped stage each longer than the slowest job that could depend on it. That is more than a quarter for quarterly work, and more than a year for year-end work.

A legacy system that still has callers is not a boat anchor, but its replaced parts become one if nobody deletes them. Replace it slice by slice with a [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md). A routing layer in front sends one slice of callers at a time to the new code. Delete a slice's old code once its counter has read zero for longer than the slowest job that could call it. Plan those deletions in the same backlog as the feature work, or the last slice stays. Give the routing layer a removal date too, because it has no purpose after the last slice moves.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Retire an idle report server in stages** — A new service has replaced an old report server, which still costs 400 dollars a month. Its 30-day access log shows zero requests. The slowest reports run once a quarter. Give a month's notice, make its calls fail for four months, stop it for four months, then delete it. A quarterly finance script fails in the failing stage, while you can still switch the server back on, and moves to the new service.
- **Give every release flag a removal date** — Set the date the day you add the flag, not the day someone notices it. On that date, delete the flag and its dead branch. If someone needs the flag for longer, they write down why and set a new date.
- **Retire a large legacy system slice by slice** — Its parts still have callers, so put a routing layer in front. Move one slice of callers at a time to the new code. Delete a slice's old code once its counter has read zero for longer than the slowest job that could call it. Give the routing layer its own removal date, or it stays with no purpose after the last slice moves.
- **Add the option the day a caller exists** — A teammate proposes an extension point for a second backend that nobody has asked for. Build only what has a caller today. You ship less code, and no unused module is left to remove if the need never comes.

### Bad
<!--meta polarity=bad-->

- **A "do not remove" comment with no owner or date** — It says that the module is for later. It names nobody and gives no date. The next reader cannot tell a live reason from an old guess, so the module stays. Every refactor then has to account for it. Write down who keeps it, why, and when to look again, or set a removal date.
- **Delete in one step on a zero traffic graph** — The access log keeps only 30 days. A script that runs each quarter can be missing from it. A hard delete breaks that script, and no server is left to switch back on. Remove the server in stages. Hold the failing stage and the stopped stage each longer than a quarter.
- **Leave an unowned server off the patch schedule** — Nobody owns it, so nobody patches it, and it collects known vulnerabilities. An attacker can use it as a way in, and it earns nothing in return. Keep patching it until it is gone, and set a removal date.
- **A routing layer with no end date** — The last slice of a legacy system has moved, but the routing layer stays. It no longer chooses between old and new, yet every request still passes through it. Set its removal date the day you build it.

## Use cases
<!--meta block=usecases-->

- **A module with no callers** — Your search finds no code that calls it, yet it still ships. A search can miss a call made by name at run time, so put a counter on the module. If it reads zero for longer than the slowest job that could call it, set a date and delete it in one commit.
- **A flag nobody has flipped in years** — The flag holds one value everywhere. If it is a kill switch, which turns a feature off in an emergency, keep it and record its owner. If it is a release flag, delete it and its dead branch on a set date.
- **A server patched while its traffic reads zero** — You pay for power, licences and patch cycles on a machine nobody calls. Check that it is not a standby. Then remove it in stages, with the failing and stopped stages each longer than the slowest job that could depend on it.
- **A keep-it comment with no owner or date** — A "do not remove" note that names nobody gives no current reason to keep the thing. Record who keeps it, why, and when to look again, or set a removal date.
- **Moving off a legacy system** — A big system that still has callers is risky to replace in one step. Replace it slice by slice behind a routing layer, delete each old slice, and set a removal date for that layer too.
- **A design review that adds hooks for later** — Someone proposes a component with no caller yet. Leave it out until a caller exists, so that nothing unused is built.

## In production
<!--meta block=wild-->

- **[AntiPatterns, Brown, Malveau, McCormick and Mowbray](https://www.se.rit.edu/~se362/OnDemandLectures/AntiPatterns.pdf)** — 1998; the book lists Boat Anchor among its short antipatterns {#wild-antipatterns-1998}
- **[Knight Capital trading loss](https://www.sec.gov/files/litigation/admin/2013/34-70694.pdf)** — 2012; a reused flag started code retired in 2003, and the firm lost more than 460 million dollars {#wild-knight-capital-2012}
- **[Piranha at Uber](https://2020.icse-conferences.org/details/icse-2020-Software-Engineering-in-Practice/16/Piranha-Reducing-Feature-Flag-Debt-at-Uber)** — 2020; a tool that writes the change deleting a stale feature flag, for the flag's author to check and merge {#wild-piranha-2020}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Lava Flow](./lava-flow.md) — Both stay because removal feels risky. People know what a boat anchor was for; nobody can explain lava flow. Often found together.

**Mitigated by**

- [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md) — Replaces a legacy system slice by slice and deletes each old slice, so no replaced part stays behind
- [You Aren't Gonna Need It (YAGNI)](../principles/yagni.md) — Build only what is needed now, so no code built for later is left for someone to remove
- [Record Architecture Decisions](../principles/architecture-documentation.md) — A dated record of who keeps a thing, and why, lets a later reader check whether the reason still holds

**Threatens**

- [Feature Flag](../patterns/distributed/routing/feature-flag.md) — Flags nobody removes after rollout become permanent dead branches

<!-- relationships:end -->
