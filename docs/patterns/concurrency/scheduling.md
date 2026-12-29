---
title: Scheduling
description: Run work at a chosen time or interval instead of the moment it is requested
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, asynchrony, resource-management]
status: stable
aliases: [job scheduling, cron, cron job, delayed job, scheduled task, task scheduler]
solves: [this report needs to run every night at 2am without anyone kicking it off, "we need to retry the failed payment in five minutes, not right now", a burst of work should be spread over the next hour instead of firing all at once, "some jobs must run later, after a delay, not the instant they are requested", cleanup should happen on a fixed interval no matter what else is going on]
asks: ["How do I make a program start automatically every Monday morning, even if the server restarted over the weekend?", What is it called when software keeps a list of future jobs and starts each one when its hour comes?, How can I tell the computer to do something tomorrow instead of now?, "Three replicas each fire the same nightly batch, and daylight saving skips or doubles it; how should timed triggers work?"]
---

# Scheduling

A scheduler decouples when work runs from when it is requested. It holds jobs and releases them at a fixed time, on a repeating interval, or after a delay. Periodic, deferred, retried and time-spread work all have one home.

## What it is
<!--meta block=description-->

Not all work should run the moment it is requested: some is periodic, some deferred, some must be spread out. A scheduler stores each job, usually in a queue sorted by due time, and releases it at a fixed time, on an interval or after a delay. A timer ticks, the scheduler wakes, and due jobs go to a worker.

## Explained
<!--meta block=explain-->

Scheduling runs a job at a chosen time or on a repeating interval, from a store that remembers what is due, so work happens without a person starting it. Choose it over a loop that sleeps inside your service when jobs must survive a restart, run once even with several copies of the service, or be changed without a deploy.

- **Clock pitfalls** Local clocks skip or repeat an hour at daylight-saving changes; store times in UTC and decide what a local-time job does.
- **Lost or doubled runs** Memory-only jobs vanish at restart, and two copies can both fire; use durable storage, one leader or lock, and safe-to-repeat jobs.
- **Herds** Many jobs at midnight arrive together; add a random delay to each.
- **Overlap** A run still going at the next due time needs a rule: allow both, skip the new run, queue it or replace the old.

**Example.** A report job runs daily at 02:30 local time. On the spring day the clock jumps from 02:00 to 03:00, so 02:30 never happens and the report is skipped. On the autumn day 02:30 happens twice and the report goes out twice. The service also runs on 3 copies, and each fires the job at 02:30, so three reports are sent unless one copy holds a lock. If 500 jobs each need 2 s of CPU on 4 cores, firing them all at midnight is 500 x 2 / 4 = 250 s of saturation. A random delay of up to 10 minutes spreads them out, at the cost of runs that no longer start exactly on time.

## How it works
<!--meta block=structure-->

```mermaid caption="What happens between the request and the run? Step 2 is the whole difference: the job is written down instead of executed. Only the tick at step 3 decides its moment has come. The store has to outlive a restart."
flowchart LR
    App["Application"]:::ext
    subgraph Sched["One component owns the clock"]
        S["Scheduler loop"]
        J[("Job store, sorted by due time")]
    end
    Q[("Work queue")]
    W["Worker"]
    App -->|"1 submit a job with its due time"| S
    S -->|"2 store it, do not run it"| J
    S -->|"3 on each tick, take what is now due"| J
    S -->|"4 release the due jobs"| Q
    Q -->|"5 a worker picks one up and runs it"| W
    W -->|"6 report the outcome, or ask to run again later"| S
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Cron / calendar schedules** — Fire at fixed recurring wall-clock times — "every day at 2am", "the first of the month". Expressive for human-meaningful cadences, but the place where timezone and daylight-saving pitfalls live.
- **Delay queues** — Run a job after N seconds rather than at a named time; a message becomes visible to consumers only once its per-message delay has elapsed. Ideal for "retry in five minutes" and deferred side effects.
- **Interval / rate schedules** — Fire every N units, such as every 30 seconds or every hour, rather than at a calendar time. Fixed-rate keeps the cadence and may bunch runs after a stall; fixed-delay waits N after each finish and drifts. Simpler than cron when only cadence matters.
- **Distributed scheduling with a [single leader](../distributed/coordination/leader-election.md)** — Across replicas, elect one node (or hold a [distributed lock](../distributed/coordination/distributed-lock.md)) so a scheduled job fires once instead of once per replica. This cuts duplicate runs to rare cases; a failover can still miss or repeat one, so keep handlers safe to repeat. Costs a lock or election store.
- **Durable [workflow schedulers](../distributed/coordination/workflow-orchestration.md)** — Beyond a plain timer: multi-step, retried, resumable workflows whose state and pending timers survive a restart. Heavier to run, but the fit when a delayed step must not be lost and later steps depend on it; a durable delay queue covers a single step.
- **Aging and fair shares** — When more jobs are due than workers can take, choose who runs next by waiting time, not arrival alone. Raise a job's priority each interval it waits, or reserve a share of workers per class, so a stream of short jobs cannot starve a long one.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Work runs at the right time** with no human kicking it off.
- **Defers and smooths load** — bursts can be spread over time instead of firing at once.
- **Enables retries-with-backoff and durable multi-step workflows**.
- **Decouples the request from its execution** — the caller returns immediately.

### Cons
<!--meta polarity=con-->

- **Clock, timezone, and daylight-saving pitfalls** — the same schedule can skip or double a run.
- **Missed or duplicate runs** when a node dies or clocks skew across replicas.
- **Needs durable storage**, or queued jobs vanish on a restart.
- **Running it across replicas** needs [leader election](../distributed/coordination/leader-election.md) or a lock to fire once.
- **Jobs sharing one instant** cause a [thundering herd](../../hazards/thundering-herd.md), like at midnight.
- **Overlapping runs need a policy** — allow both, skip the new run, queue it or replace the old one.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Work is periodic** (a nightly report, an hourly cleanup) and should fire on a cadence.
- **Work is deferred or retried later** — "do this in five minutes", not right now.
- **You need durable, resumable multi-step workflows** whose timers survive a restart.
- **You want to spread a burst of work** over time instead of firing it all at once.

### Avoid when
<!--meta polarity=avoid-->

- **The work must run immediately and synchronously** in the request path.
- **A plain event trigger already does the job** — react to the event, do not schedule.
- **The operational weight of a durable scheduler** is not worth it for a trivial one-off timer.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A nightly report stored in UTC, fired by one copy** — Your report service runs on 3 copies and sends a daily report. Store the due time in UTC, so no daylight-saving change skips or repeats the run. Let only the copy that holds a lock or wins [leader election](../distributed/coordination/leader-election.md) fire it, so one report goes out instead of three. Keep the job safe to repeat, because a failover can still fire it twice.
- **A failed call retried in five minutes from a delay queue** — A call to a partner fails, and you want to try again later, not now. Put the job on a delay queue with a five-minute delay. The message stays hidden until the delay passes, then a worker picks it up. The caller returns at once, and the retry survives a restart because the queue is durable. Pair it with [retry with backoff](../distributed/resilience/retry-backoff.md) so each later attempt waits longer.
- **A random delay on 500 midnight jobs** — 500 jobs each need 2 s of CPU on 4 cores. Fired together at midnight, they saturate the machine for 250 s. Add a random delay of up to 10 minutes to each job. The same 250 s of work now spreads over 600 s, so the [herd](../../hazards/thundering-herd.md) thins out instead of landing at once. You pay with runs that no longer start exactly on time.
- **A multi-step workflow whose delayed step must not be lost** — An order flow sends a reminder after a delay, and later steps depend on that reminder. Run it on a durable workflow scheduler, which keeps the workflow state and its pending timer in storage. A restart in the middle resumes the flow at the waiting step instead of dropping it.

### Bad
<!--meta polarity=bad-->

- **A daily job at 02:30 local time** — You schedule a report for 02:30 in local time. On the spring change the clock jumps from 02:00 to 03:00, so 02:30 never happens and the report is skipped. On the autumn change 02:30 happens twice, so the report goes out twice. Store times in UTC, and decide on purpose what a local-time job does on those two days.
- **A sleep loop inside every copy of the service** — Each copy of your service runs a loop that sleeps until 02:30, then sends the report. With 3 copies, three reports go out every night. The schedule lives only in memory, so a restart at 02:29 loses that night's run. A deploy is the only way to change the time. Move the jobs to durable storage and fire each one from a single holder of a lock.
- **A job that outgrows its interval with no overlap rule** — A cleanup job runs every hour and once took 10 minutes. Data grows until a run takes 70 minutes. The next run starts while the last one is still working, and the two fight over the same rows. Pick an overlap rule before that day comes: allow both, skip the new run, queue it or replace the old one.
- **A timer that polls for what an event already says** — You schedule a job every minute to check whether new uploads arrived, then process them. The upload already raises an event that could start the work at once. The schedule adds up to a minute of delay and runs empty most of the time. React to the event, and keep the scheduler for work that has no event to start it.

## Use cases
<!--meta block=usecases-->

- **Periodic upkeep on a cadence** — You run a nightly report or an hourly cleanup that no person should have to start. A cron or interval schedule fires it from a durable store. Keep the job safe to repeat, because a daylight-saving change or a dead node can still skip or double a run.
- **A sweep for work that never happened** — A job was due but its worker died, so nothing marks it as failed. A scheduled sweeper finds the overdue rows and puts them back to work.
- **A deadline that moves** — An auction closes at a set time, and each late bid pushes the close back. Store the end time on the auction, move it on each bid, and scan an index on it every second. The online auction design does this instead of keeping a timer for each auction.
- **One-off dates and repeating cadences in one service** — Your users book jobs for a future date and also set repeating ones. Both reduce to the same question: what is due in the next window. The job scheduler design builds on that question.
- **Fair turns for waiting work** — Short jobs keep jumping ahead, and one long job never gets a worker. Raise the rank of a job as it waits, or reserve a share of workers for each class, so no job [starves](../../hazards/starvation.md).
- **Batch tasks waiting on a shared cluster** — Thousands of batch tasks share a cluster, and firing them all at once floods it. A job scheduler releases them over time, with a random delay or a rate limit, so the cluster sees steady load. In [big compute](../architecture/big-compute.md) it also picks the machine for each task.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a tiny delay scheduler"
// Memory-only: jobs are lost on restart. Real code adds a store, a lock and a worker pool.
type Job = { dueAt: number; task: () => void };

class DelayScheduler {
  private jobs: Job[] = [];          // kept sorted by dueAt (a heap in real code)
  private timer: ReturnType<typeof setTimeout> | null = null;

  // Schedule `task` to run after `delayMs`.
  schedule(task: () => void, delayMs: number): void {
    this.jobs.push({ dueAt: Date.now() + delayMs, task });
    this.jobs.sort((a, b) => a.dueAt - b.dueAt);
    this.arm();                      // re-arm for the new earliest job
  }

  private arm(): void {
    if (this.timer) clearTimeout(this.timer);
    const next = this.jobs[0];
    if (!next) return;
    // setTimeout overflows past 2^31-1 ms (about 24.8 days), so cap the wait and re-arm.
    const wait = Math.min(Math.max(0, next.dueAt - Date.now()), 2 ** 31 - 1);
    this.timer = setTimeout(() => this.fireDue(), wait);
  }

  private fireDue(): void {
    const now = Date.now();
    while (this.jobs.length && this.jobs[0].dueAt <= now) {
      const job = this.jobs.shift()!;
      try { job.task(); }      // runs inline here; a worker pool would take it
      catch { /* one failing task must not stop the rest */ }
    }
    this.arm();                      // schedule the next tick
  }
}
```

## In the wild
<!--meta block=wild-->

- **cron & Kubernetes CronJob** — Unix cron since 1975; Kubernetes CronJob, stable since 1.21, creates a Job per tick and sets overlap with `concurrencyPolicy`. {#wild-cron}
- **Quartz Scheduler** — Java library, 2.5.x current; cron triggers, misfire handling and a clustered database (JDBC) mode where one node fires each trigger. {#wild-quartz}
- **Temporal** — 1.0 since 2020; a durable workflow engine whose timers, retries and multi-step workflows survive process restarts. {#wild-temporal}
- **Apache Airflow** — 3.0 since 2025; schedules directed acyclic graphs (DAGs) of data tasks on time or asset (data-aware) triggers, with retries and backfills. {#wild-airflow}
- **Amazon SQS delay queues** — Since 2011; a per-message timer hides a message from consumers for up to 15 minutes, which fits a short retry delay. {#wild-sqs-delay}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **tick / poll interval** — how often the scheduler checks for due jobs; keep it well under the lag you can tolerate
- **max concurrency** — how many due jobs may run at once
- **retry policy** — max attempts and backoff for failed jobs
- **jitter** — random spread added to shared schedules to avoid a herd
- **misfire policy** — whether runs missed during downtime are skipped, run once or replayed
- **overlap policy** — allow, skip, queue or replace a run still going when the next is due

### Signals to watch
<!--meta polarity=signal-->

- **scheduling lag** — gap between a job's due time and when it actually ran
- **due-queue depth** — jobs past due and waiting for a worker
- **missed / duplicate run count** — runs skipped after a crash or fired twice across replicas

### Failure modes under load
<!--meta polarity=failure-->

- **missed runs after a crash** — jobs vanish on restart without a durable store
- **duplicate runs** — every replica fires the same job without leader election or a lock
- **thundering herd** — many jobs share one instant (for example midnight) and stampede the system
- **clock skew** — drift between nodes fires jobs early or late

### Readiness checklist
<!--meta polarity=check-->

- persist jobs durably so restarts do not drop them
- make handlers idempotent — runs can duplicate
- add jitter to schedules many jobs share
- single-fire across replicas via a leader or lock
- alert on scheduling lag
- compare due times against one clock, the store's, not each node's

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Gen AI at Scale](../../themes/genai-scale.md) — Push bulk generation into off-peak windows and retry flaky calls later {#fluency-genai-scale}
- [Operating a Live System](../../themes/operating-a-live-system.md) — Maintenance on a clock rather than in a calendar {#fluency-operating-a-live-system}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Retry with Backoff](../distributed/resilience/retry-backoff.md) — A scheduler is what re-runs a failed job later, on a backoff
- [Producer-Consumer](./producer-consumer.md) — The scheduler produces due jobs onto a queue that workers drain
- [Leader Election](../distributed/coordination/leader-election.md) — Elect one leader so a scheduled job fires once, not once per replica
- [Sweeper](../distributed/coordination/sweeper.md) — one of the most common jobs on a schedule is the sweep for work that failed by not happening
- [Big Compute](../architecture/big-compute.md) — Job schedulers are the control point of a big compute cluster.
- [Web-Queue-Worker](../architecture/web-queue-worker.md) — Scheduled jobs can run on the worker tier of this style, fed onto the same queue.
- [Workflow Orchestration](../distributed/coordination/workflow-orchestration.md) — Durable workflow form of a schedule, with resumable steps
- [Distributed Lock](../distributed/coordination/distributed-lock.md) — A lock lets one copy fire the job
- [Message Queue](../messaging/message-queue.md) — A delay queue holds a message until due
- [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) — Spreads bursts over time with delay or jitter

**Prevents**

- [Starvation](../../hazards/starvation.md) — Aging and fair scheduling promote work that has waited

**Exposed to**

- [Thundering Herd](../../hazards/thundering-herd.md) — Many jobs on one cron instant fire together; jitter spreads them

**Demonstrated by**

- [Job Scheduler](../../designs/job-scheduler.md) — one-off future dates and repeating cadences both reduce to the same question — what is due in the next window
- [Online Auction](../../designs/online-auction.md) — A once-a-second sweep of an index on end_at serves the close rate without a timer per auction

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — A managed broker holds the message until its scheduled time, so no scheduler process of yours has to stay alive to fire it.
- [Compute](../../capabilities/compute.md) — A managed scheduler is the cron table sold as a service.
- [Workflow orchestrators](../../comparisons/workflow-orchestrators.md) — Airflow and Prefect are the batch schedulers that run this pattern; the workflow-orchestrators comparison picks between them.

<!-- relationships:end -->
