---
title: Analyse Failure Modes
description: "Enumerate how each part can fail, and decide the response first"
area: principles-systems
owner: Oleksandr Derechei
tags: [resilience, availability, error-handling]
status: stable
aliases: [FMEA, failure mode and effects analysis, analyze failure modes, failure modes walkthrough, FMECA, pre-mortem]
solves: [every outage is a surprise and the postmortem says we never considered that, we found out during the incident that the database had no failover, nobody knows what happens if one dependency starts answering in ten seconds, the design review only ever walks through the happy path, we have dashboards everywhere but nothing alerted until a customer emailed]
asks: ["How do I list everything that could go wrong with each dependency before we build, and plan our reaction?", What is the engineering exercise where a team goes through each component asking how it might break?, How do we think ahead about what might break and what we will do when it does?, "How do I review slow, stale, partial and lossy dependency behaviour at design time and derive timeouts and alerts?"]
---

# Analyse Failure Modes

Walk through every component and every dependency, and write down each way it can fail: slow, partial, stale, wrong or gone. Rank those failures by likelihood and by blast radius, which is how much else fails with them. The output is a set of detection and response decisions. You make them at design time, when a change is still cheap, and not during the incident.

## What it says
<!--meta block=description-->

This is failure mode and effects analysis (FMEA), applied to software dependencies. It comes from the United States military procedure `MIL-P-1629` (1949), and the current standard is `IEC 60812` (2018). Before you build, write down how each component and dependency can fail: not only down, but slow, stale, wrong, partial or lossy. For each mode, decide how you will detect it and what the system will do. The deliverable is those decisions, not a table.

## Explained
<!--meta block=explain-->

Failure mode analysis asks how each dependency can fail, and a total outage is only the simplest case. A dependency can also answer slowly, answer for half the keys, serve stale or wrong data, or accept a write and lose it. Those failures are easy to miss, because they often raise no error. Choose this analysis over waiting for incidents to teach you on any path where an outage or a lost write costs real money. The output is a set of changes. Examples are an alert that did not exist, a timeout with a reason for its value, and a dependency moved from required to optional.

- **The analysis can turn into a document.** It then gives people confidence and changes nothing in the design.
- **Invented probabilities multiplied together give false precision.** Rank in coarse bands, such as high, medium and low, and measure real rates where they matter.
- **A detailed pass costs hours even on a minor path.** Do it for checkout, not for the admin tool.
- **A mitigation nobody has run is a guess.** It may fail silently when needed.

**Example.** A planned order service calls a payment API, a stock database and an identity provider. The analysis finds slow payments, a double charge, stale stock and an expired certificate. Payment answers 99% of calls within 2 s, so it gets a 3 s timeout. All attempts carry one idempotency key, and each of 2 retries starts within 1 s. The worst case, 11 s, fits the caller's 12 s deadline. If all attempts time out, a job checks the result later. Stock cached over 60 s triggers an alert, and checkout reads the database. A 30-day expiry warning starts certificate renewal. Once the code runs, fault injection shows the stock alert watches the wrong metric. The analysis takes two days.

## Why it helps
<!--meta block=rationale-->

An incident forces you to decide how to detect a failure and how to respond. Failure mode analysis makes many of those decisions earlier, when they cost less. Suppose a recommendation service starts to answer in ten seconds. At design time, an hour of argument settles what to do: show a default answer instead. At two in the morning, the outage continues while someone makes the same decision. Whoever is awake decides alone and can ship a change without review.

Walking through each dependency in turn also finds failures that raise no error. Examples are the partial answer, the stale read, the write acknowledged and dropped, and the queue that never drains. Without a signal chosen in advance, a customer is often the first to notice them. The ranked list shows which risks to pay for first.

## Applying it
<!--meta block=applying-->

Do every step but the last at design time, on a whiteboard, before the code exists. Do the last one when the code runs:

- List every component and every dependency, including the ones you never chose. Examples are name resolution, the clock, the certificate, the identity provider, the deployment pipeline and the network between two of your own services. Nobody plans for the failure of a dependency that is missing from the list.
- For each one, list how it can fail. Do not stop at whether it is up or down. Ask what happens if it is slow, or serves some requests and not others. Ask the same if it returns stale or wrong data, or accepts a write and loses it. Ask also what happens when it recovers and every waiting client calls it at once.
- Rate each mode by likelihood and blast radius, and admit that the likelihood is a guess. Use coarse bands that you can justify, such as high, medium and low, and do not multiply them. For example, sort by blast radius first and by likelihood second. The result is an order of work, not a probability. Group modes that share a cause (same zone, certificate or deploy) and rate the group, since they fail together.
- Name the detection before the response. Every mode needs a signal that you can observe. Examples are a [Health Endpoint](../patterns/distributed/resilience/health-endpoint.md) that calls its dependencies, a latency percentile, a queue depth and the age of the oldest cached value. If a health check calls dependencies, connect its failure to an alert, not to instance removal. One slow shared dependency can fail the check on every instance and empty the pool. If you cannot observe a mode, a customer is likely to report it before you know.
- Write each response as a decision with a number in it. A [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) needs a value and a reason for it, such as the measured 99th percentile plus a margin. A plan to [retry](../patterns/distributed/resilience/retry-backoff.md) needs a count and a gap, and a call that is safe to repeat. Then add up the worst case: timeout times attempts, plus the gaps, must fit inside the caller's own deadline. If it does not, the caller gives up while you still retry.
- Follow the blast radius outward, and count the load that your own response adds. [Retries add load](../hazards/retry-storm.md) to a dependency that is already struggling. Trace whether one dependency's failure becomes a [Cascading Failure](../hazards/cascading-failure.md). Put a [Bulkhead](../patterns/distributed/resilience/bulkhead.md) where the analysis shows that the failure can spread.
- [Inject](../patterns/distributed/resilience/fault-injection.md) each fault you claim to have mitigated, in a test environment first. Kill the process, add the latency, return the wrong shape, drop all network traffic. Check that the signal fires and the response happens. Until that run, the mitigation is an assumption.

Repeat the analysis when the architecture changes rather than on a calendar. A new dependency, partitioning scheme or consumer adds modes that the last pass does not contain.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Argue the timeout from the slow mode** — The payment API can be slow, not only down. It answers 99% of calls within 2 s. Give it a 3 s [timeout](../patterns/distributed/resilience/timeout-deadline.md) and 2 retries, each after at most 1 s. All attempts carry one [idempotency key](../patterns/messaging/idempotency.md), since a timed-out charge may have gone through. Check that the worst case, 11 s, fits the caller's 12 s deadline. If all three time out, hold the order and ask for the result later.
- **Give each quiet mode a detector and a response** — Stale stock reads never throw an error. When the oldest cached value passes 60 s, raise an alert and let checkout read the database. Give an expiring certificate a 30-day warning that starts its renewal. The injection run then checks that each signal fires, so the mode can surface before a customer reports it.
- **Inject every fault you claimed to handle** — Once the code runs, [inject each listed fault](../patterns/distributed/resilience/fault-injection.md) in a test environment and watch for the alert. In the order service, the stock alert never fired because it was wired to the wrong metric. Rewire the alert and inject again until it fires. Only then count the alert as checked.
- **Spend the depth on the paths that matter** — Rank each mode in coarse bands and analyse the checkout path in full. Give the admin tool a short pass. Spend the hours where a failure costs the business money.

### Bad
<!--meta polarity=bad-->

- **A table that changed nothing** — A team fills a long failure table, files it and builds the same design. No alert exists that did not exist before, and no timeout has an argued value. The team still learns from the first incident.
- **Listing only down** — The analysis asks one question per dependency: what if it is down? It misses the API that answers slowly, the read that comes back for half the keys and the write that is accepted and lost. Those failures often raise no error, and the design still has no answer for them.
- **Multiplying invented probabilities** — A team guesses a probability for each mode to two decimals. It multiplies that by a guessed impact to get a risk score. The score holds no more information than the guesses behind it, yet people trust it because it looks exact. Rank in coarse bands instead, and measure the real rate where it matters.
- **A mitigation nobody ran** — The analysis says the stale-data alert covers the stock cache, and nobody injects the fault. The alert watches the wrong metric, so the claimed answer is a guess that fails silently on the day it is needed.

## Use cases
<!--meta block=usecases-->

- **A new service with several remote dependencies** — Analyse each remote call before you write the client code. Use the [fallacies of distributed computing](fallacies-of-distributed-computing.md) as prompts, so slow, partial and lossy answers get a decided response.
- **A path where a lost write costs money** — An order or payment path can accept a write and lose it with no error. That can cost more than a path that is simply down. Analyse it in full, and design the signal that shows the loss.
- **Choosing which single points to remove** — The analysis rates each part by likelihood and blast radius. Use that order to decide where [redundancy](redundancy.md) is worth its cost, instead of duplicating everything.
- **Deciding what operations must see** — Each mode you list needs a signal that fires when it happens. The list becomes the alert and dashboard plan for [design for operations](design-for-operations.md).
- **Tracing how one failure spreads** — Follow a slow dependency through every caller at design time, and count the load its callers' retries add. You can find the [cascading failure](../hazards/cascading-failure.md) path at a whiteboard and limit it with a [bulkhead](../patterns/distributed/resilience/bulkhead.md).

## Taken too far
<!--meta block=overreach-->

The usual failure is that the analysis becomes a document. Two hundred rows and a sign-off that change nothing in the design are worse than no analysis. The sign-off makes people trust an untested design. Judge the first pass over a design by what it changed: alerts added, timeouts given argued values, dependencies made optional behind a [fallback](../patterns/distributed/resilience/fallback.md). A later pass that changes nothing is fine, if every mode already has a tested answer.

Precision is the second trap: an invented probability times an invented impact holds no more information than the guesses behind it. Use the ranking only to decide what to work on first. Where a rate matters, such as how often disks fail, measure it.

Match the depth to what the path is worth. The third mistake is to treat a complete analysis as a tested system. Every row whose fault nobody has injected is still a hypothesis. The list also holds only the failures that somebody thought of.

## Sources and cases
<!--meta block=wild-->

- **[Netflix Simian Army](https://techblog.netflix.com/2011/07/netflix-simian-army.html)** — 2011, suite now retired; Chaos Monkey disabled production instances and Latency Monkey delayed calls, to test that services survived. {#wild-simian-army}
- **[Problems With Risk Priority Numbers](https://web.archive.org/web/20151206235411/http://www.qualitydigest.com/inside/quality-insider-article/problems-risk-priority-numbers.html)** — Donald J. Wheeler, 2011; multiplying severity, occurrence and detection ranks can put a trivial problem above a serious one. {#wild-problems-with-rpns}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Each retry needs a count and a gap; the analysis gives the reason for both
- [Fallback](../patterns/distributed/resilience/fallback.md) — Moving a dependency to optional needs a decided fallback
- [Design for Self-Healing](./self-healing.md) — The analysis says which failures to recover from; self-healing says how
- [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) — Every failure you enumerated needs something that will actually notice it
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — Slow is a failure mode, and it needs a decided answer like any other
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Rate each failure by how much else fails with it; a bulkhead limits that spread
- [Make Everything Redundant](./redundancy.md) — The analysis shows which single points of failure are worth removing
- [Design for Operations](./design-for-operations.md) — The analysis produces the list of things operations must be able to see
- [Build for the Needs of the Business](./build-for-business.md) — Risk is rated against what the business can actually tolerate losing
- [Regions & Availability](../capabilities/regions.md) — Ask what fails at each level: disk, rack, datacenter and region
- [Fallacies of Distributed Computing](./fallacies-of-distributed-computing.md) — Start the analysis with the eight fallacies as prompts for every remote call.
- [Fault Injection](../patterns/distributed/resilience/fault-injection.md) — Injecting each mitigated fault is how a claimed response gets proven

**Prevents**

- [Retry Storm](../hazards/retry-storm.md) — Count retry load at design time before it multiplies
- [Cascading Failure](../hazards/cascading-failure.md) — Trace how a failure spreads at design time, and decide where to stop it

<!-- relationships:end -->
