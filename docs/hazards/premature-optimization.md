---
title: Premature Optimization
description: "Speed work done before measuring, which adds complexity and often misses the real bottleneck"
area: hazards
owner: Oleksandr Derechei
tags: [performance, maintainability]
status: stable
solves: [we hand-tuned a function for speed but the endpoint is still slow and the profiler points elsewhere, the code got hard to read after someone made it faster without any benchmark, we added a cache everywhere just in case and now stale data causes bugs, a clever data structure saved microseconds in a path that runs once per day]
asks: [How do I decide whether code is worth making faster before I make it more complicated?, "What is the mistake called when developers tune code on a guess, with no evidence that it is slow?", Is it bad to spend time making my program fast before I know if it is slow?, "A colleague wants a lock-free structure to be safe, but no profile shows a missed latency budget; should I object?"]
---

# Premature Optimization

You trade clarity for speed before you have measured where the time goes, so you pay for the complexity and often miss the bottleneck.

## What it is
<!--meta block=description-->

**Premature optimization** is making code harder to read or change for speed or memory, before a measurement shows that this code misses a target. It builds up through reasonable instincts: a hand-rolled cache, a denormalised table, a lock-free structure, each added "to be safe". You recognise it when nobody can name the measurement behind a complex structure, or when the profiler shows that the time goes elsewhere. Complex code with a measured, needed gain is not this hazard.

## Explained
<!--meta block=explain-->

Premature optimization is spending complexity on speed before a measurement says the code is slow. It pays off only if your guess about the slow part was right, and the guess often misses. Write the plain version, set a latency budget, and measure against it. Only when the budget is missed do you look for the slow step, with a trace or a profile. The principle is the same as [You Are Not Going to Need It (YAGNI)](../principles/yagni.md): a need you have not shown has not earned its cost. The exception is a choice that is costly to reverse, such as a partition key. Estimate or load-test that one before you commit.

**Example.** A team spends a week rewriting an order-total loop with a lookup table to save 0.2 ms per request. The endpoint's p99 (99% of requests are faster) is 900 ms against a 300 ms budget, so the change makes no visible difference. Traces of the slowest requests show about 700 ms in one unindexed query. Adding the index takes an afternoon and brings the p99 to about 200 ms. The lookup table stays in the code: 140 extra lines and a stale-data bug two months later. The guess cost a week, and the team still maintains the extra code.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why does the guessing repeat? With no budget and no profile, each miss leads to another guess."
flowchart TB
    A["No latency budget and no profile"] -->|"a guess is cheaper than a measurement"| B["Optimise the code that looks slow"]
    B -->|"reviewers credit the clever structure"| C["Complexity in a path that is not hot"]
    C -->|"the time goes elsewhere, such as a query"| D["The endpoint is still slow"]
    D -->|"pressure to act now, still nothing measured"| A
```

- **Intuition about speed is often wrong.** Developers guess the slow path from how the code looks. The time often goes to a query, a network hop or a serialisation step that they did not consider.
- **Clever code looks like careful work.** Reviewers credit a clever data structure and ignore a plain loop, so the complex version is merged without a number.
- **No target exists.** With no latency or throughput budget written down, "fast enough" has no definition, so nobody can say when to stop.
- **Profiling is skipped because it is slow to set up.** Without a benchmark harness or production tracing, a guess is cheaper than a measurement.
- **Fear of a later rewrite.** Teams assume that speed cannot be added afterwards. For code behind a stable interface it usually can, so the complexity is paid early for a need that often never comes.

## What it costs
<!--meta block=cost-->

- **The added complexity stays.** The cache needs invalidation, the denormalised copy needs syncing, and the hand-tuned loop needs a comment that the next reader must trust.
- **The real bottleneck survives.** Speeding up code that takes 2% of a serial request cannot lower latency by more than 2%.
- **Changes slow down.** Code tuned for one access pattern resists the next feature, because its structure assumes that the pattern stays the same.
- **More code can hold subtle bugs.** Caches, threads and hand-managed memory bring faults that are hard to reproduce, and code that did not need them now carries them.
- **The speed-up can be negative.** A change that is faster in a micro-benchmark can lose on the real workload because of cache misses, contention or extra allocation.

## Getting out
<!--meta block=mitigation-->

Write the plain version first, per [Keep It Simple (KISS)](../principles/kiss.md), and put a number on "fast enough" before you tune it. A latency budget, such as a p99 of 300 ms for one endpoint, tells you when to stop. Work it out from the response time that the user must see, minus the time that other steps need. A load test with production-like data and traffic tells you whether you are inside it.

Treat a choice that is costly to reverse differently: a partition key, a wire protocol, a service boundary. Estimate its load, or load-test a small version, before you commit.

When the budget is missed, start with [distributed traces](../patterns/distributed/resilience/distributed-tracing.md) of the slowest requests. They show time spent waiting on queries and network calls. If the time is spent computing inside one process, take a CPU profile there, for example as a flame graph. A CPU profile does not show time spent waiting, so on its own it misses a slow query. If threads wait for a lock, take an off-CPU or lock profile. Fix the largest cost first, change one thing, and measure again. Keep a change that adds complexity only if the budgeted number improves by more than the run-to-run variation.

Make the measurement cheap, so that a guess is no longer the easy choice. Keep tracing on in production, with a continuous profiler such as Grafana Pyroscope beside it. Its documentation gives an overhead of about 2 to 5%. The evidence then exists before anyone proposes a change.

In review, ask for the measurement behind each piece of speed work, and do not merge it without one. For a choice that is costly to reverse, an estimate is enough. Put the number in a comment or the commit message. Add a benchmark that fails if the gain disappears, with a limit wider than the run-to-run variation. When old tuned code has no recorded number, measure the endpoint with it and with a plain version. Remove it if the plain version still meets the budget, or if the gain is within run-to-run variation.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Index the query the trace names** — Your endpoint's p99 is 900 ms against a 300 ms budget. Before you touch code, take [traces](../patterns/distributed/resilience/distributed-tracing.md) of the slowest requests: about 700 ms goes to one unindexed query. Add the index and measure again. The p99 is about 200 ms after an afternoon of work. Put both numbers in the commit message, and stop, because the budget is met.
- **Write it plain, then tune what is slow** — You build a feature with plain loops and no cache, per [Keep It Simple (KISS)](../principles/kiss.md). A load test misses the latency budget, and a trace and a CPU profile show where the time goes. You tune only that part and measure again. The rest stays plain, so the next feature does not have to work around code tuned for an old access pattern.
- **Record the number beside the clever code** — A profile justifies a lookup table, and you write the measured gain next to it. You also add a benchmark that fails if the gain disappears. A later reader sees what the complexity buys. If the benchmark fails and you cannot restore the gain, you delete the table instead of keeping it out of fear.

### Bad
<!--meta polarity=bad-->

- **A lookup table on a 900 ms endpoint** — A team rewrites an order-total loop with a lookup table to save 0.2 ms per request. The endpoint's p99 is 900 ms against a 300 ms budget, so the change makes no visible difference. The table stays: 140 extra lines and a stale-data bug two months later. The team spent the week on a guess, and nobody took a trace.
- **A hand-rolled cache added to be safe** — You put an [in-process cache](../patterns/caching/in-process-cache.md) in front of a lookup. The lookup was already well inside its latency budget. Every write now has to invalidate the cache, and readers can see stale data. You pay in staleness bugs and invalidation code for a speed-up no requirement asked for.
- **A lock-free structure for contention nobody measured** — You replace a plain locked queue with a [lock-free](../patterns/concurrency/lock-free.md) structure because contention looks likely. Nobody measured the wait on the lock, and a later profile shows that the time goes to a different function. The code is now harder to read and to check for correctness, and the endpoint is no faster.
- **A denormalised table nobody asked for** — You copy order fields into a second table so a read skips a join. No trace shows the join is slow. Every write now has to keep both copies in step, and they can drift apart. You gain nothing you can measure and pay in extra write code.

## Use cases
<!--meta block=usecases-->

- **Reviewing a change that adds speed work** — A pull request adds a cache, a denormalised table or a lock-free structure with no number attached. Ask for the profile or trace that justifies it, and do not merge without one. For a choice that is costly to reverse, accept an estimate or a small load test.
- **An endpoint misses its latency budget** — Your p99 sits above its written budget. Take [traces](../patterns/distributed/resilience/distributed-tracing.md) of the slowest requests before you rewrite code, because the time often goes to a query or a network hop. Fix the step that takes the most time first. If that step is computing rather than waiting, take a CPU profile of it.
- **Starting a new service or feature** — No real traffic exists yet. Write the code plain, per [You Are Not Going to Need It (YAGNI)](../principles/yagni.md), and write down a latency budget now. Speed work waits until a load test misses that budget. The exception is a choice that is costly to reverse, such as a partition key: estimate its load now.
- **Cleaning up hand-tuned old code** — Complex code sits where the profiler shows little time spent. Each tuned structure assumes an access pattern that can have changed. Measure the endpoint with it and with a plain version. Remove it if the plain version still meets the budget, or if the gain is within run-to-run variation.

## In production
<!--meta block=wild-->

- **[Donald Knuth, Structured Programming with go to Statements](https://www.gwern.net/doc/cs/algorithm/1974-knuth.pdf)** — 1974; calls premature optimization "the root of all evil", but still tunes the critical 3%. {#wild-knuth-1974}
- **[XFree86 4.0 server](http://lkml.indiana.edu/hypermail/linux/kernel/0008.2/0171.html)** — 2000; a kernel developer reported that removing hand-unrolled loops (Duff's Device) made it half a megabyte smaller, and also faster. {#wild-xfree86-2000}
- **[Brendan Gregg, flame graphs](https://www.brendangregg.com/flamegraphs.html)** — released 2011; a profile view that shows which code paths use the most CPU time. {#wild-flame-graphs-2011}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Spaghetti Code](./spaghetti-code.md) — Hand-tuned shortcuts tangle the control flow further, so the code gets harder to follow and to change

**Mitigated by**

- [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) — Measure first: a trace names the slow step before anyone rewrites code
- [You Aren't Gonna Need It (YAGNI)](../principles/yagni.md) — Skip the speed-up until a requirement or a measurement asks for it
- [Keep It Simple (KISS)](../principles/kiss.md) — Simple code is the default, and a hand-tuned structure has to show its gain

**Threatens**

- [Lock-Free](../patterns/concurrency/lock-free.md) — Complex lock-free structures are built for a contention nobody measured
- [Double-Checked Locking](../patterns/concurrency/double-checked-locking.md) — A subtle memory-model trick added to save a lock that was never the bottleneck
- [In-Process Cache](../patterns/caching/in-process-cache.md) — A hand-rolled cache adds staleness and invalidation to a path that was fast enough

<!-- relationships:end -->
