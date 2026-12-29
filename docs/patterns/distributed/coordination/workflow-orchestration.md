---
title: Workflow Orchestration
description: Run a long multi-step process as durable code that survives crashes by replaying its history
area: distributed-coordination
owner: Oleksandr Derechei
tags: [coordination, state-management, error-handling]
status: stable
aliases: [durable execution, process manager, orchestrator, scheduler agent supervisor, workflow engine, durable workflow, workflow as code]
solves: [a multi-step process keeps half-completing when a server crashes partway through, "I am hand-rolling retries, timeouts, and persisted state for a long-running workflow", coordinating steps across several services by hand is error-prone and I cannot see where a run is stuck, my process needs to pause for days waiting on a human or a webhook and then continue, the recovery logic for a crashed batch job is scattered across cron scripts and manual runbooks]
asks: [How do I write a week-long order process as ordinary code that resumes where it left off after a restart?, What kind of engine records each finished step and reruns the function from the top to rebuild its state?, How can my program remember which steps it already did if the computer turns off in the middle?, How do I version in-flight runs when a deploy changes the step order and deterministic replay fails?]
favourite: true
---

# Workflow Orchestration

An engine runs a long-running, multi-step process as durable code and saves the result of every step. A crash resumes where it left off, because the engine replays the recorded history instead of starting over. The engine owns state, retries, timeouts, and compensation; you write the happy path.

## What it is
<!--meta block=description-->

A server that charges the card, reserves stock and books a courier can restart halfway, and nothing remembers what already ran. With a workflow engine, a new worker replays the code after the restart. Finished steps return their saved results, so no recorded step is lost or repeated.

## Explained
<!--meta block=explain-->

A workflow engine runs a long, multi-step process as code and saves the result of every step as it finishes. If a worker crashes or is redeployed halfway, a new worker reruns the code from the top. Each finished step returns its saved result instead of running again, so the process carries on from the crash point. A step with a side effect, such as a card charge, is called an activity. The activity in flight at the crash can run again, so make it [idempotent](../../messaging/idempotency.md). Waiting for a human or a partner holds no worker or thread, because between steps the process is just a stored record. Choose it when many flows share the same needs for saved progress, retries and timers, and you would otherwise build them around every process. For a few simple flows, a state machine saved in your own database is cheaper.

- **Deterministic code.** Replay needs the same answers every time, so keep clocks, random numbers and network calls inside activities and replay-test in CI.
- **Deploys break live runs.** A changed flow shape fails runs in progress, so version every such change.
- **One more system.** You run another distributed system, or pay a managed service for it.

**Example.** An order flow charges the card, reserves stock, books a courier, waits for the warehouse and emails the customer. A worker crashes at 14:03 after the reserve step. At 14:03:05 another worker replays the code: the charge and reserve return their saved results, and booking the courier runs next, so the card is not charged again. The warehouse confirmation arrives 2 days later, and nothing runs while waiting. On day 1 you deploy a new fraud-check step before the charge. Runs already in progress lack it in their history and fail replay, so you keep the old path for 2 days until they finish.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a five-step order survive the machine running it being restarted? The engine appends each step's result to the history before the workflow asks for the next one. After a crash, the workflow code replays against that history: finished steps return their saved results, and the run resumes at the step in flight."
flowchart LR
    WF["Workflow code"]
    subgraph Eng["Durable state the engine owns"]
        Engine["Engine"]
        Hist[("Event history")]
    end
    Queue[("Task queue")]
    Worker["Activity worker"]
    Card["Payment service"]:::ext
    Replay["Replay on a new worker"]
    WF -->|"1 ask for the next step"| Engine
    Engine -->|"2 enqueue task"| Queue
    Worker -->|"3 poll task"| Queue
    Worker -->|"4 charge the card"| Card
    Worker -->|"5 report result"| Engine
    Engine -->|"6 append result"| Hist
    Hist -.->|"on crash or redeploy"| Replay
    Replay -.->|"saved results, resume at the crash point"| WF
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Durable execution (code-first)** — You write the workflow as ordinary code with awaits, loops and conditionals, and the engine rebuilds state by replaying it against the recorded history. You get real language control flow, at the price of the replay rule under trade-offs.
- **Declarative state machine (config-first)** — You describe a state machine, or a graph with branches and loops, in JSON, YAML, or a DSL (domain-specific language). The engine tracks each execution's position server-side. You get a diagram you can view and simpler operations, but some logic must be bent to fit the model.
- **Signals and durable timers** — A workflow can block on an external event, such as a human approval or a webhook callback, or on a wall-clock timer. It waits days or months on persisted state alone, and the engine rehydrates it when the event or timer fires.
- **Continue-as-New** — For workflows that loop indefinitely or accumulate a large history, the execution periodically snapshots its current state into a fresh run seeded with an empty history. This caps replay cost and keeps the persisted history from growing past the engine's size limit.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **You write the happy path**; the engine owns retries, timeouts, persisted progress, and crash recovery, so system plumbing stops leaking into business logic.
- **A crash resumes exactly where it left off** — recorded steps return from history instead of re-running.
- **A workflow can wait days** or months for an external event on persisted state alone, without holding a thread or burning resources while it waits.
- **The recorded history is a full audit trail**: you can see precisely which step a stuck process is blocked on, instead of reverse-engineering it from scattered logs.

### Cons
<!--meta polarity=con-->

- **A workflow engine is one more system** to operate or pay for: you run and monitor the engine, its history store and worker pools.
- **Code-first engines demand deterministic workflow code.** A stray timestamp, random number or direct network call in the workflow body breaks replay on recovery, so keep all three inside activities. Replay-test the workflow in CI (continuous integration), so something other than review enforces the rule.
- **The entire execution history is persisted for replay**, so a long-running or looping workflow can hit history-size limits unless it snapshots with Continue-as-New.
- **A workflow engine is overkill for one step** — each step pays round-trips through the engine plus a history write, which trivial high-frequency work never earns back.
- **A deploy that changes** a workflow's shape can wedge any in-flight execution whose recorded history no longer matches the code replaying it. Version or patch the change and keep the old path until the last old run drains, which on a month-long flow means a month of both.
- **Activities run at least once** — not exactly once, so every side-effecting step needs an idempotency key or a dedupe check downstream.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A logical operation spans several** flaky services and must complete fully or unwind — and a crash mid-flow must neither lose a step nor repeat a recorded one.
- **The process is long-running**: it waits on a human, a webhook, or a timer for anything from minutes to months before it can continue.
- **You catch yourself hand-building durable progress**, a poller with locking, retries, timeouts, and compensation around a multi-step flow.

### Avoid when
<!--meta polarity=avoid-->

- **The work is a single step** — resize an image, send one email — where a plain [message queue](../../messaging/message-queue.md) already gives you retries and durability.
- **The client waits synchronously** for the result and latency is tight; the engine's scheduling and history writes add overhead a hot path cannot spare.
- **The operations are high-frequency and low-value** — think millions of trivial calls.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Every side effect inside a step, keyed by the order** — Keep the workflow body to ordering steps, and put each charge, booking and email inside an activity. The step in flight at a crash can run twice, so key each one by the order id. The payment service then drops the repeat charge, and the customer is billed once.

  ```typescript
  // The body only orders steps; no clock, random number or network call here.
  async function orderFlow(order: Order): Promise<void> {
    // Each activity's result is saved; replay returns it instead of rerunning.
    await activities.chargeCard(order.id, { idempotencyKey: `charge-${order.id}` });
    await activities.reserveStock(order.id, { idempotencyKey: `stock-${order.id}` });
    await activities.bookCourier(order.id, { idempotencyKey: `courier-${order.id}` });
    await activities.emailCustomer(order.id, { idempotencyKey: `email-${order.id}` });
  }
  ```

- **An approval wait that holds no worker** — A large refund waits for a manager's approval, and some approvals take days. The workflow blocks on a signal and sets a durable timer beside it. While it waits, the run is only a stored record, so no thread is held. If the timer fires first, the flow takes its timeout branch and escalates, so the refund never hangs unseen.

- **Compensation the engine runs for you** — A trip booking reserves a flight, a hotel and a car, and the car service refuses. The engine runs the hotel and flight undo steps in reverse order, saving and retrying each. A retried cancel can run twice, so key each undo by the booking id. A crash mid-unwind resumes the unwind. You write each [compensation](../resilience/compensating-transaction.md); the engine owns the order and the retries of the [saga](saga.md).

- **A fresh run for a loop that never ends** — A subscription workflow bills a customer every month for years. Each cycle adds to the recorded history, so replay grows slower until the history hits the engine's size limit. Snapshot the current state into a fresh run with Continue-as-New at a cycle count set well under that limit. Each run then starts with an empty history, and replay stays short.

### Bad
<!--meta polarity=bad-->

- **A clock read in the workflow body** — You read the clock in the workflow body to decide whether a discount has expired. A crash forces a replay, the clock now returns a later time, and the branch flips. The replayed code no longer matches its recorded history, so recovery fails. Move the clock read into an activity so its answer is recorded, and replay-test the workflow in CI to catch the next one.
- **A new step shipped over live runs** — You add a fraud-check step before the charge and deploy. Runs already in progress have no fraud check in their history, so their replay fails and they wedge. Version the change and keep the old path until the last old run drains. On a month-long flow, that means running both paths for a month.
- **A one-step job routed through the engine** — You run every image resize as a one-step workflow. Each call now pays scheduling and a history write, across millions of trivial jobs. Send that work to a plain message queue.
- **The engine on a tight synchronous path** — Your client waits on the response while a short multi-call lookup runs as a workflow. The engine's scheduling and history writes add latency the request cannot spare, so the endpoint slows for no recovery benefit. Keep the hot path as a direct call. Start a workflow only for the slow, multi-step part that runs after the response.

## Use cases
<!--meta block=usecases-->

- **Hand-built progress tracking** — You keep building a status table, a poller with locking, retries and timeouts around each multi-step process. Move the flows onto an engine, so that plumbing lives in one place. A [sweeper](sweeper.md)'s scan for stalled work becomes the engine's durable timers and retries. For a few simple flows, a state machine in your own database is cheaper.
- **A process that waits on people or partners** — Your flow waits on a human, a webhook or a timer before it can continue. Run it as a workflow, so the wait costs stored state and no thread. A know-your-customer check whose steps run minutes to hours has this shape, as in [persona identification](../../../designs/persona-identification.md).
- **Steps across flaky services that must finish or unwind** — One operation spans several services that fail on their own. The engine saves each step's result, so recovery resumes at the crash point, and it unwinds the finished steps when a later one fails.
- **Finding where a stuck process stopped** — A customer asks why an order never shipped, and the answer is scattered across logs from several services. The recorded history names the step the run is blocked on. Support then reads one record instead of rebuilding the timeline by hand.
- **Polled work that grew intermediate steps** — You return a job id and let the client poll, as in [async request-reply](../routing/async-request-reply.md). Once the job gains steps that must resume after a crash or unwind on failure, run it as a workflow behind the same polling contract. The client sees no change, and the job stops losing progress.
- **A process whose order you already know** — You are tempted to let an [AI agent](../../architecture/ai-agent.md) pick the steps of a process whose order is fixed. Run it as a workflow instead. It runs the same steps the same way every time and can be replayed, which an agent loop cannot.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the hand-rolled version: one row, one tick per finished step"
const steps = ["charge", "reserve", "ship", "notify"] as const;

// Called on a schedule, or whenever the job is nudged. Safe to call again
// after a crash; the step in flight may repeat, so run() must be
// idempotent, and concurrent calls need a lock.
async function advance(jobId: string) {
  const job = await jobs.load(jobId);      // progress lives in the database
  for (const step of steps) {
    if (job.done.includes(step)) continue; // already recorded, skipped
    await run(step, job);
    await jobs.markDone(jobId, step);      // written down before moving on
  }
}
// A crash anywhere loses at most the step in flight, and the next call
// picks up from the last tick. An engine gives you this, plus the timers,
// the retries and the poller you would otherwise write around it.
```

```typescript summary="TypeScript — a durable KYC flow that survives a crash by replaying its history"
// The workflow reads like the happy path. The engine records each
// activity's result to history, so a crash replays this function and
// the completed steps return their recorded result instead of
// re-submitting anything to a vendor. A deploy that reorders or adds
// steps needs versioning.
const { verifyIdentity, screenSanctions, notifyClient } =
  proxyActivities<Activities>({
    startToCloseTimeout: "10 minutes",
    retry: { maximumAttempts: 5 }, // retries are the engine's job, not yours
  });

export async function personaFlow(
  flowId: string,
  personaId: string,
): Promise<FlowState> {
  const id = await verifyIdentity(flowId, personaId);      // recorded
  if (!id.ok) return "rejected";       // terminal — nothing to unwind

  const screen = await screenSanctions(flowId, personaId); // recorded
  if (screen.hit) return "rejected";

  await notifyClient(flowId, "cleared");                   // recorded
  return "cleared";
}

```

## In the wild
<!--meta block=wild-->

- **Temporal** — Open source since 2019, a fork of Uber's Cadence; Signals, per-activity retry policies and Continue-as-New come built in. {#wild-temporal}
- **AWS Step Functions** — Managed since 2016; Amazon States Language machines of Task, Choice, Wait and Map states, Task states carrying Retry and Catch fields. {#wild-aws-step-functions}
- **Azure Durable Functions** — An Azure Functions extension, generally available since 2018; an orchestrator function awaits activity functions and replays its history after a restart. {#wild-azure-durable-functions}
- **Conductor OSS** — Netflix archived its Conductor repo in 2023 and Orkes maintains this fork; JSON workflow definitions run against polling task workers. {#wild-conductor-oss}
- **DBOS Transact** — Open-source library since 2024; checkpoints each workflow step to Postgres, so durable execution needs no separate engine to run. {#wild-dbos-transact}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **activity timeout & retry policy** — the start-to-close timeout bounding how long one step may run, plus the retry policy (max attempts, backoff) before the step is treated as failed. Too generous and a hung step stalls the whole workflow; too tight and a slow-but-healthy step is retried needlessly
- **snapshot cadence against the history ceiling** — engines persist the full event history for replay and cap its size, often with a maximum execution age too. Step Functions Standard caps a run at 25,000 events and one year, and each state payload at 256 KiB. How many iterations or signals you accumulate before snapshotting into a fresh run sets your headroom and the replay work of a recovery
- **worker concurrency per task queue** — how many workflow and activity tasks a worker pool polls and runs at once. Too low and tasks queue behind busy workers; too high and the activities overrun the downstream services they call
- **activity heartbeat interval** — for a long-running activity, how often it reports liveness so the engine can tell a slow step from a dead worker and reschedule promptly instead of waiting out the full timeout

### Signals to watch
<!--meta polarity=signal-->

- **workflow start-to-close latency** — end-to-end time from an execution starting to completing. A lengthening tail means steps are stalling or retrying, not that throughput merely dropped
- **activity failure & retry rate** — failures and retries attributed to each activity type. A spike isolates the one flaky downstream dragging workflows into long retry loops
- **task-queue backlog / schedule-to-start latency** — how long tasks wait before a worker picks them up. Sustained growth means the worker pool is undersized for the arrival rate
- **open workflow count and age** — how many executions are in flight and how old the oldest is. A growing tail of long-lived, un-advancing workflows points at stuck steps or a signal that never arrived

### Failure modes under load
<!--meta polarity=failure-->

- **non-deterministic code breaks replay** — replay diverges from recorded history, and the execution wedges or errors on recovery
- **poison activity retries forever** — a step that deterministically fails is retried under its policy without end, pinning workers and never advancing; without a max-attempts cap or a compensation branch it silently stalls the workflow
- **history outgrows its limit** — a long loop or a firehose of signals inflates the event history until it hits the engine's size ceiling and the execution can no longer progress. Continue-as-New is the release valve
- **worker starvation on a backed-up task queue** — a burst of workflows or slow activities saturates the worker pool; new tasks pile up and schedule-to-start latency climbs while nothing is technically failing

### Readiness checklist
<!--meta polarity=check-->

- Workflow code is deterministic — all wall-clock time, randomness, and I/O live in activities, so replay reproduces the same decisions
- A step that always fails was run end to end, so somebody has watched where it stops instead of assuming it does
- Activities are idempotent and keyed, so a retry after an unacknowledged success does not double-charge or double-send
- Changes to running workflows are versioned or patched, so a deploy does not break in-flight executions' replay
- A long-running execution was replayed at its worst-case history size, so the recovery cost is measured rather than assumed

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Multi-Step Processes](../../../themes/multi-step-processes.md) — Run the steps as durable, replayable code {#fluency-multi-step-processes}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Saga](./saga.md) — An orchestrator is the durable engine that runs a saga's steps and compensations
- [Compensating Transaction](../resilience/compensating-transaction.md) — The engine owns compensation: persisting, ordering and retrying each undo step
- [Big Data](../../architecture/big-data.md) — The analytical pipeline is the recurring flow: read the sources, transform, load the store, refresh the dashboard
- [Scheduling](../../concurrency/scheduling.md) — Durable timers run work at a chosen time
- [Idempotency](../../messaging/idempotency.md) — The step in flight can rerun after a crash, so each step must be idempotent

**Alternative to**

- [Sweeper](./sweeper.md) — The engine's durable timers and retries replace the hand-rolled scan for work that stalled
- [Asynchronous Request-Reply](../routing/async-request-reply.md) — Reach for it once the work has meaningful intermediate steps that must be resumed and unwound
- [AI Agent](../../architecture/ai-agent.md) — Deterministic and reproducible, which the loop is not — choose it whenever the order is knowable
- [Routing Slip](../../messaging/routing-slip.md) — A central coordinator drives each step and records its state, which a slip leaves to the processors
- [Long-Running Tasks](../../../themes/long-running-tasks.md) — A single slow job fits a queue and workers instead.
- [Message Queue](../../messaging/message-queue.md) — A plain queue is enough for a single step

**Often confused with**

- [Container Orchestration](./container-orchestration.md) — This orchestrates the steps of a business process; container orchestration orchestrates the machines those steps run on.

**Demonstrated by**

- [Uber](../../../designs/uber.md) — a long-running process with timeouts, retries and human-in-the-loop waits is the textbook durable-execution use case
- [YouTube](../../../designs/youtube.md) — coordinating a multi-stage transcode directed acyclic graph (DAG) with fan-out and retries is the orchestrator's core job
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — durable orchestration built from two tables, the log and a task table, where every wait is a stored task with a deadline

**Implemented by**

- [Compute](../../../capabilities/compute.md) — Step Functions and Durable Functions persist each step, so a crash resumes instead of restarting.
- [Workflow orchestrators](../../../comparisons/workflow-orchestrators.md) — The engines that make a long process durable, compared with each other.
- [Messaging & Eventing](../../../capabilities/messaging.md) — Step Functions and Durable Functions save each step, so a crash resumes the run (mapping-row-12)

<!-- relationships:end -->
