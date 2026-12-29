---
title: Sweeper
description: Finds stuck or expired work on a timer and fixes each item
area: distributed-coordination
owner: Oleksandr Derechei
tags: [resilience, lifecycle, error-handling, resource-management]
status: stable
aliases: [reaper, janitor, scavenger, expiry sweep, watchdog, stuck-job detector, cleanup job]
solves: [a worker died holding a task and nothing ever picks it up again, abandoned checkouts keep seats locked forever, a request got stuck halfway and nobody was ever told, rows pile up in a pending state and no one notices until a customer complains, expired reservations only get cleaned up when someone happens to load the page]
asks: ["How do I write a scheduled job that finds overdue records and requeues, fails or releases each one?", What is the name for a small background process that regularly looks for forgotten items and puts them right?, Some jobs never finish and just sit there; how can the computer check for them every minute?, "How do I reclaim leases from crashed consumers with a periodic query, without stealing from ones that are only slow?"]
favourite: true
---

# Sweeper

A job that runs on a clock and queries for records sitting in a state they should have left by now. Examples are a lease whose holder died, a task that exhausted its retries, an item past its deadline. It then drives each one back onto a legal path: reclaimed, escalated, or expired.

## What it is
<!--meta block=description-->

A worker that dies mid-task sends nothing, so no event announces the failure and the task sits marked in progress. A sweeper is a small scheduled job that queries for records that should have moved on by now and applies one fix to each. It hands the task back, gives up and tells a person, or releases what it holds.

## Explained
<!--meta block=explain-->

A sweeper is a small job that runs every minute or so. It asks one question: which records should have moved on by now and have not? It applies one fix to each row the query finds. A claim on a task expires after a set time unless the worker renews it. A dead worker's claim therefore shows up as an old row. The alternatives are a check on read, or a time to live (TTL) in the store. Choose a sweep only when something must actively happen at the deadline.

- **Falls behind when busy.** Cap rows per run and let a backlog drain over several runs.
- **Silent death.** Record a heartbeat after each run and alert when it stops.
- **The limit is a trade-off.** Too short reclaims slow work, too long strands resources. Compute it from measured worker time.
- **Races live workers.** Guard writes conditionally and keep sweeps repeatable, so a renewing worker keeps its task. A worker that never renews is still reclaimed.

**Example.** Workers claim jobs by setting locked_at, and the p99 job takes 90 s. You set the limit at 5 minutes and the sweeper runs every 60 s. A worker claims job 41 at 10:00:00 and dies at once. The sweeper first sees it past the limit between 10:05:00 and 10:06:00. It runs `UPDATE ... WHERE locked_by = <seen> AND locked_at = <seen>`, which changes 1 row, so another worker takes the job. The customer waits up to 6 minutes, the cost of the limit. A limit of 60 s would have stolen jobs from healthy workers that were only slow.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a task whose worker died ever move again, when nothing raised an error? A clock-driven pass goes looking for it, and step 4's update is conditional on what step 3 read. A worker that renewed or finished since step 3 keeps its task, and a slow worker that never renews loses it."
flowchart LR
    Clock["Scheduler, every 30s"]
    subgraph Single["One runner at a time"]
        Lock[("Leader lock")]
        Sweep["Sweeper"]
    end
    Tasks[("Task table")]
    Worker["Task worker"]
    Op["Operator"]:::ext
    Clock -->|"1 fire the tick"| Sweep
    Sweep -->|"2 hold the lock"| Lock
    Sweep -->|"3 select rows past their deadline"| Tasks
    Sweep -->|"4 guarded update: hand back or mark dead"| Tasks
    Sweep -->|"5 escalate what is dead"| Op
    Worker -->|"6 claim the handed-back task"| Tasks
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Which fix does a stuck record get? The predicate that matched decides: a claim held too long is reclaimed, and work that failed too often is marked dead. A hold past its expiry is released, and a promise past its deadline is escalated to a person. Each fix is a guarded write back to the same table."
flowchart LR
    CLK["Clock — every N seconds"] -->|"fire a tick"| S["Sweeper"]
    S -->|"indexed query per predicate"| DB[("Records with state + timestamps")]
    S -->|"lease expired"| R["Reclaim — back to pending"]
    S -->|"attempts exhausted"| D["Escalate — dead state, alert, notify"]
    S -->|"hold past its expiry"| E["Expire — release the resource"]
    S -->|"promise past its deadline"| P["Escalate — tell a person"]
    R -->|"guarded write: status = pending"| DB
    D -->|"guarded write: status = dead"| DB
    E -->|"guarded write: release the hold"| DB
    P -->|"guarded write: set escalated_at"| DB
```

## Variations
<!--meta block=variations-->

- **Lease reclaim** — Find claims whose holder stopped renewing — `status = 'processing' AND locked_at < now() - lease` — and return them to the pending pool for another worker. This form lets an at-least-once queue survive worker crashes. Guard the worker's own final write on its claim as well. A slow holder that lost the task then changes zero rows instead of applying the result twice.
- **Deadline and service-level agreement (SLA) escalation** — Find records sitting in one state past the time the business promised. Escalate rather than retry: alert an operator, surface it in a support view, emit a failure event to the customer. Distinct from reclaim because the resolution is telling a human, not re-running a machine.
- **Retry exhaustion** — Find work whose attempts exceeded budget and park it in a dead state. Support can inspect it there and re-run it once the cause is fixed, so nothing is silently dropped. This is the [dead-letter channel](../../messaging/dead-letter-channel.md) implemented as a table plus a sweep, for systems with no broker to provide one.
- **Orphan collection** — Find records whose counterpart never arrived. Examples are an upload row with no blob, a blob with no row, and a reservation whose payment never came. Usually a two-sided query with a grace period long enough that in-flight work is never mistaken for an orphan.
- **Lazy expiry instead of a sweep** — There is no job at all. Store the expiry timestamp, and treat the record as expired the next time anything reads it. Correctness stops depending on a job running on time, and the cost moves into every read path. This is the right default when nothing needs to happen at the moment of expiry. The record stays marked as held until someone reads it, so this form cannot free capacity on its own.
- **Self-expiring records** — Let the store do it, with no sweep code. A time to live (TTL) removes a key, and an ephemeral node disappears with its session. A visibility timeout deletes nothing: it makes the message available again. Some stores, such as DynamoDB, delete late and still return expired items, so reads there check the expiry. An expiry event can come late or get lost, as in Redis, so do not rely on it for an escalation that must happen.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Catches the one failure class nothing else reports** — the crash, the abandonment, the callback that never came. It matters when the store cannot expire the record itself, or when something must happen at the deadline. Without it those records sit.
- **One place owns** "what should have happened by now", instead of a timer scattered into every component that could stall.
- **Its resolutions can be actions** — notify the customer, page an operator, release a hundred rows at once. A passive expiry check can never do that.
- **Needs little new infrastructure**: an indexed query on a schedule, running against data the system already stores, plus a leader lock and a heartbeat alert.
- **Inspectable and reusable** — support can run the query that finds stuck work to answer "why is this stuck?". The same query also drives an alert.

### Cons
<!--meta polarity=con-->

- **Correctness starts depending** on a job running on time. A lagging or dead sweep leaves resources held, and sweeps fall behind exactly when the system is busiest.
- **It races the live workers it inspects**. Without a guarded update it takes a task from a worker that has just renewed, or escalates the same record twice.
- **Polling cost scales with table size**, not with the amount of stuck work — an unindexed predicate turns into a full scan on a timer.
- **It is usually run as a singleton**, but a lock or [leader election](./leader-election.md) only saves duplicate runs, because conditional updates keep concurrent sweepers safe. A sweeper that dies quietly fails silently, so something must watch it.
- **The staleness threshold is a trade-off**: too short reclaims work that was only slow, too long leaves resources held after others need them.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The failure mode is silence** — a worker crashed mid-task, a human abandoned a flow, a vendor callback never arrived.
- **Something must actively happen at the deadline**: a customer told, an operator paged, a queue of held resources released.
- **Work is claimed under a lease** — the lease can outlive the process holding it, and an unreclaimed claim blocks progress.
- **An SLA is promised per state**, and a breach has to reach somebody rather than sit in a table.
- **The store cannot expire records itself** — a relational system of record with no TTL, holding the queue as a table.

### Avoid when
<!--meta polarity=avoid-->

- **A check at read time would do** — when the only question is "is this still valid?". Answer it on read and skip the job entirely.
- **The store can expire** the record itself and nobody needs to be told: a TTL, a visibility timeout, or a session-bound node costs no code. Where the store deletes late and still returns expired items, as DynamoDB does, let reads check the expiry.
- **Correctness cannot tolerate the sweep being late** — prefer a self-expiring lease, and fence the resource so a stale holder's write is rejected.
- **The predicate cannot be indexed**, and the sweep would scan a large hot table on every tick.
- **It would hide a bug** — some work fails without an error. Fix the error reporting first, or the sweeper hides the fault by running the work again.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Lease reclaim with a guarded update** — Workers claim jobs by setting locked_at, and the p99 job takes 90 s. Set the lease at 5 minutes and sweep every 60 s. When a worker dies holding job 41, the update matches the holder and timestamp the sweep read. It changes 1 row, and another worker takes the job. The customer waits up to 6 minutes, which is the price of the lease.

  ```typescript
  // One sweep tick: hand back claims whose holder stopped renewing.
  const LEASE_MS = 5 * 60_000; // from a measured p99 of 90 s, with headroom
  async function sweep(db: Db, now: Date, maxRows: number): Promise<void> {
    const stale = await db.query(
      "SELECT id, locked_by, locked_at FROM jobs WHERE status = 'processing' AND locked_at < $1 LIMIT $2",
      [new Date(now.getTime() - LEASE_MS), maxRows]); // a backlog drains over several ticks
    for (const job of stale) {
      // Guarded: a worker that renewed since the read keeps its job. locked_at is
      // timestamptz(3): a JavaScript Date drops microseconds, and = would then fail.
      await db.query(
        "UPDATE jobs SET status = 'pending', locked_by = NULL WHERE id = $1 AND status = 'processing' AND locked_by = $2 AND locked_at = $3",
        [job.id, job.locked_by, job.locked_at]);
    }
    await db.query("UPDATE sweeper_heartbeat SET last_run = $1", [now]); // alert when this stops
  }
  ```

- **Escalating a promise the business made** — A flow promises a result by a deadline, and the vendor callback never arrives. Retrying cannot fix silence. Sweep for records still waiting past the promised time, and move each to an escalated state with a guarded update. Write the message to an [outbox](outbox.md) in the same transaction, so a crash cannot lose it. The next tick skips the record, so a person gets one alert instead of one every minute.

- **Releasing abandoned holds in one indexed sweep** — In a [ticketing checkout](../../../designs/bookmyshow.md) a seat hold expires on a clock. Index held_until and release expired holds in one sweep, as a [delivery network](../../../designs/gopuff.md) does for reserved inventory. Checkout marks the hold as paying before it charges the card, and the sweep's guard skips paying and paid holds. A second, longer limit catches a hold stuck in paying: the sweep asks the payment provider, then confirms or releases.

- **Parking exhausted work instead of dropping it** — Sweep for work whose attempts exceeded budget and move it to a dead state. Support can inspect it there and re-run it once the cause is fixed. You get a [dead-letter channel](../../messaging/dead-letter-channel.md) as a table plus a sweep, with no broker to provide one. Nothing is silently dropped.

### Bad
<!--meta polarity=bad-->

- **A job that only flips an expired flag** — You sweep every minute to mark tokens expired, and nothing else happens at the deadline. Correctness now depends on the job running on time, so a late sweep lets an expired record pass as valid. Store the expiry and check it on read, as a [conditional write](conditional-write.md) does, or let the store expire it with a time to live.
- **An unguarded reclaim with a 60 s limit** — Your p99 job takes 90 s. You reclaim after 60 s with a plain update by job id. The sweep hands jobs from slow but healthy workers to a second worker, so the same job runs twice. Compute the limit from measured p99 duration and let live workers renew their lease. Guard the update on the holder and timestamp you read.
- **A sweep over an unindexed predicate** — The query that finds stuck work has no index, so every tick scans the whole hot table. Polling cost then grows with table size, not with the amount of stuck work, and the scan competes with live traffic. Index the predicate, or check on read instead of sweeping that table.
- **Escalating without a guard, in every replica** — You deploy the sweep in N replicas and each escalation is a plain write. Each replica finds the same overdue row and escalates it, so the operator is paged N times. Make each escalation a [conditional write](conditional-write.md) so only one write lands; a single elected runner ([leader election](leader-election.md)) only saves duplicate work. Record a heartbeat after each run, because a sweeper that dies says nothing either.

## Use cases
<!--meta block=usecases-->

- **A queue held as a database table** — Your jobs live in a relational table with no time to live. Workers claim rows under a lease. A crashed worker leaves its claim behind, and the job never moves. A sweep returns stale claims to the pending pool, so an at-least-once queue survives worker crashes.
- **A long-running flow that waits on someone else** — A [saga](saga.md) step waits on a vendor or a person who may never answer. Nothing arrives to wake the flow, so it cannot enforce its own deadline. A sweep turns the passed deadline into a final state, an escalation or a result marked incomplete, as in [identity verification](../../../designs/persona-identification.md).
- **A row and a blob that must both exist** — An upload writes a row, and a blob in [object storage](../routing/object-storage.md). Either can land without the other. Run a two-sided sweep with a grace period longer than a slow upload. In-flight work is then never deleted as an orphan.
- **A write that landed on only one side** — A submission succeeds but its follow-up write fails, and nothing announces the gap. A scheduled scan compares the two sides and repairs the [drift](../../../hazards/dual-write-inconsistency.md). A [payment system](../../../designs/payment-system.md) settles pending attempts against the network's records the same way.
- **Support keeps asking why a record is stuck** — Your support team runs ad hoc queries to find work that stalled. Make that query the sweep's predicate. One query then answers support, drives the alert on stuck work, and fixes each row it finds.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — every 30 seconds, hand back the tasks whose worker went quiet"
const LEASE_MS = 60_000;   // a claim not renewed within a minute is presumed dead

async function sweepOnce() {
  const stale = await tasks.find({
    status: "processing",
    lockedBefore: Date.now() - LEASE_MS,
  });

  for (const task of stale) {
    // Hands it back only if the row is unchanged since we read it,
    // so a holder that renewed or finished keeps it.
    await tasks.releaseIfUnchanged(task);
  }
}

setInterval(sweepOnce, 30_000);
```

```typescript summary="TypeScript — one tick, three predicates, every write guarded"
// A claim unrenewed for LEASE_MS is presumed dead. Each claim adds 1 to `attempts`.
const LEASE_MS = 60_000, MAX_ATTEMPTS = 5;
const ROWS_PER_TICK = 500; // caps each statement, so a backlog drains over several ticks

async function sweepOnce(db: Db): Promise<void> {
  // 1 · Reclaim expired leases. The guard is the status and `locked_at = seen`:
  //     if the holder renewed or finished since this row was selected, the
  //     update hits 0 rows and the worker keeps its task or its result.
  //     `locked_at` is timestamptz(3): a JavaScript Date drops microseconds,
  //     so a finer stored value would not equal the one read.
  const stale = await db.query(
    `SELECT id, locked_by, locked_at FROM task
      WHERE status = 'processing' AND locked_at < now() - $1::interval
      LIMIT $2`, [`${LEASE_MS} ms`, ROWS_PER_TICK]);
  for (const t of stale.rows) await db.query(
    `UPDATE task SET status = 'pending', locked_by = NULL, locked_at = NULL
      WHERE id = $1 AND status = 'processing' AND locked_by = $2 AND locked_at = $3`,
    [t.id, t.locked_by, t.locked_at]);
  // 2 · Mark exhausted work dead, once. The outer status guard makes a second
  //     sweeper a no-op. The message is an outbox row in the same statement, so
  //     a crash loses neither. A relay sends it and may repeat it after a crash,
  //     so the receiver drops repeats by the outbox id.
  await db.query(
    `WITH dead AS (
       UPDATE task SET status = 'dead'
        WHERE status = 'pending' AND id IN (
          SELECT id FROM task WHERE status = 'pending' AND attempts >= $1 LIMIT $2)
       RETURNING id)
     INSERT INTO outbox (topic, ref_id) SELECT 'operator.task_dead', id FROM dead`,
    [MAX_ATTEMPTS, ROWS_PER_TICK]);
  // 3 · Tell the customer about a missed deadline. `escalated_at IS NULL` lets
  //     one sweep stamp the flow, so it gets one outbox row.
  await db.query(
    `WITH late AS (
       UPDATE flow SET escalated_at = now()
        WHERE escalated_at IS NULL AND state = $1 AND id IN (
          SELECT id FROM flow WHERE escalated_at IS NULL AND state = $1
             AND entered_state_at < now() - $2::interval LIMIT $3)
       RETURNING id)
     INSERT INTO outbox (topic, ref_id) SELECT 'customer.flow_late', id FROM late`,
    ['awaiting_submission', '48 hours', ROWS_PER_TICK]);
}
// A lock saves N replicas sweeping N times; the guards keep an overlap safe.
setInterval(() => withLeaderLock('sweeper', () => sweepOnce(db)), 30_000);
```

## In the wild
<!--meta block=wild-->

- **BullMQ** — current; a stalled-job check every `stalledInterval` returns jobs whose worker lock expired to wait, and fails them after `maxStalledCount`: lease reclaim. {#wild-bullmq-stalled-jobs}
- **Redis** — active expiry rewritten in 6.0; a background cycle samples keys with a TTL and deletes expired ones, beside lazy deletion on read. {#wild-redis-active-expiry}
- **PostgreSQL autovacuum** — on by default since 8.3; a launcher wakes on a timer to vacuum tables past a dead-row threshold. {#wild-postgres-autovacuum}
- **Kubernetes TTL-after-finished controller** — stable since 1.23; deletes a finished Job and its pods some time after `.spec.ttlSecondsAfterFinished`, not exactly at it. {#wild-kubernetes-ttl-after-finished}
- **Amazon S3 lifecycle rules** — current; `AbortIncompleteMultipartUpload` deletes the billed parts of uploads unfinished N days after start: orphan collection with a grace period. {#wild-s3-abort-incomplete-multipart-upload}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **sweep interval** — how often the tick fires. It sets the worst-case delay after a deadline and bounds the work one tick absorbs. Keep it well above the tick's runtime, or ticks overlap.
- **staleness threshold** — the predicate's interval that presumes work abandoned: a lease age, an SLA window, an orphan grace period. Compute it from measured worker duration at the p99, so it sits above the work you expect.
- **rows per tick** — the cap on matches one pass resolves. It bounds transaction size and lock footprint. A backlog then drains over several ticks, not in one long write that blocks live workers.
- **retry budget** — how many attempts a record may burn before the sweep parks it as dead instead of reclaiming it. It trades rescuing transient failures against letting a poison record cycle forever.
- **leader-lock TTL** — how long the runner's lock lives before another replica may take the sweep. Too short and two sweepers overlap on the same rows. Too long and a crashed sweeper leaves nothing swept meanwhile.

### Signals to watch
<!--meta polarity=signal-->

- **tick duration against the interval** — how much of its period one pass takes. As it nears the interval, one busy hour brings overlapping ticks and a growing backlog.
- **backlog matching the predicate** — the count of records past the staleness threshold, from running the select without acting. Sustained growth means the sweep is not clearing what accumulates.
- **age past deadline at resolution** — now() minus the deadline when a record is acted on. This is the delay the customer or held resource felt. It diverges from the interval once sweeps run late.
- **guarded writes that affect zero rows** — the share of updates that matched nothing because the holder moved on after the select. A rising rate says the staleness threshold is too aggressive.
- **time since the last completed sweep** — the heartbeat stamped at the end of a successful pass. Alert on its age, because a sweeper that stopped raises no error of its own.

### Failure modes under load
<!--meta polarity=failure-->

- **the sweep falls behind when it matters most** — the scan and writes take longest when the table is largest and the database busiest. Ticks then queue or overlap, and expired leases go unreclaimed.
- **unindexed predicate turns into a scan** — cost tracks table size, not the amount of stuck work. A tick free at ten thousand rows saturates the database at ten million and competes with the workers it should unblock.
- **mass false reclaim** — under load, healthy workers slow past the staleness threshold, and one tick returns a wave of live tasks to pending. Guarded writes spare only holders that renewed or finished since the read. The rest lose their tasks, and duplicate work lands mid-incident.
- **backlog flush after downtime** — the first tick after an hour stopped matches everything that piled up. Expect one oversized transaction, a wave of dead-lettering and a burst of escalations to customers or the on-call operator.
- **silent death** — the sweeper stops and nothing reports it, because finding missing events was its own job. The symptoms appear hours later as stuck records and capacity nobody released.

### Readiness checklist
<!--meta polarity=check-->

- Keep in the sweeper only what needs an action at the deadline.
- Confirm the staleness predicate is index-backed at the table size you expect in a year, not the size it is today
- Guard every write on the values the row was selected with, so a holder that renewed or finished since the read keeps its row. Make long tasks renew their lease, because a slow holder that never renews loses its task
- Make each resolution idempotent — stamp the escalated-at or dead marker in the statement that selects the row, so a second pass changes nothing. Write the message to an outbox in that transaction, so a crash cannot lose it
- Run it as a singleton under a lock or leader election, and still stay correct if two instances run anyway
- The cap was chosen by draining a real backlog and counting the ticks it took, and somebody accepted that number
- Emit a heartbeat on successful completion and alert on its absence. Rehearse the first tick after an outage, including how many notifications it sends

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Long-Running Tasks](../../../themes/long-running-tasks.md) — Reclaim work whose worker died without saying so {#fluency-long-running-tasks}
- [Operating a Live System](../../../themes/operating-a-live-system.md) — Find the work that failed by never happening {#fluency-operating-a-live-system}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Scheduling](../../concurrency/scheduling.md) — the clock that runs it — interval or cron, with leader election so one replica usually takes each tick
- [Distributed Lock](./distributed-lock.md) — a lease with a time to live (TTL) is what makes an abandoned claim detectable; the sweeper is what acts on the expiry
- [Dead Letter Channel](../../messaging/dead-letter-channel.md) — where work that exhausted its retries is parked — the sweeper is what decides it is exhausted
- [Timeout / Deadline](../resilience/timeout-deadline.md) — a deadline sets the limit; the sweeper enforces it when a call never returns
- [Leader Election](./leader-election.md) — One elected runner saves duplicate sweeps; the guarded write, not the election, stops a row being escalated twice
- [Saga](./saga.md) — A stalled saga step is the canonical non-event: the sweep enforces the deadline the flow cannot enforce for itself
- [Object Storage](../routing/object-storage.md) — Orphan collection across a row and its blob is the two-sided sweep, with a grace period long enough for a slow upload
- [Design for Self-Healing](../../../principles/self-healing.md) — Sweeping heals the failures that nothing reported
- [Competing Consumers](../../messaging/competing-consumers.md) — Reclaims the stale claim a crashed pool member left.
- [Idempotency](../../messaging/idempotency.md) — Each fix must be safe to repeat, because the next tick or a second sweeper runs it again
- [Optimistic Concurrency Control](./optimistic-concurrency-control.md) — The guarded update is a version check on the row it read, so a worker that renewed keeps its task
- [Heartbeat](./heartbeat.md) — The sweeper's own heartbeat exposes a silent stop, the one failure it cannot report itself
- [Vertical Partitioning](../routing/vertical-partitioning.md) — Cleans up halves left behind when an entity is split across stores
- [Retry with Backoff](../resilience/retry-backoff.md) — The retry budget decides when reclaiming stops and the sweep parks the work as dead

**Alternative to**

- [Conditional Write](./conditional-write.md) — check-and-act on read leaves no timing dependency; a sweep is for when something must actively happen at the deadline
- [Workflow Orchestration](./workflow-orchestration.md) — A durable timer inside an orchestration engine does the same job with no scan, once you already run the engine
- [Workflow orchestrators](../../../comparisons/workflow-orchestrators.md) — When sweepers multiply for stuck rows, a workflow engine resumes the run instead.

**Prevents**

- [Dual-Write Inconsistency](../../../hazards/dual-write-inconsistency.md) — A scheduled scan finds writes that never landed on one side and repairs the drift

**Demonstrated by**

- [BookMyShow](../../../designs/bookmyshow.md) — in a later checkout hold, an expired hold already counts as free: the sweep only clears it from memory
- [Gopuff](../../../designs/gopuff.md) — reserved inventory in a delivery network is reclaimed by one sweeper expiring orders rather than by whoever notices
- [Distributed Cache](../../../designs/design-distributed-cache.md) — a cache fleet needs an active pass as well as read-time checks, or dead entries evict live ones
- [YouTube](../../../designs/youtube.md) — A video stuck mid-pipeline emits no event; the sweep is what notices
- [Robinhood](../../../designs/robinhood.md) — a submission that succeeded while its follow-up write did not announces nothing — only a scan finds it
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — the component that makes silence actionable: it turns a passed deadline into a final state, an escalation or a result marked incomplete, not an endless wait
- [Payment System](../../../designs/payment-system.md) — the payment system's reconciliation consumer is a sweeper over pending attempts, settled against the network's records

**Implemented by**

- [Compute](../../../capabilities/compute.md) — A managed scheduler runs the sweep job on a cron schedule.
- [Storage](../../../capabilities/storage.md) — Lifecycle rules on Amazon S3 and Google Cloud Storage abort uploads left unfinished past a set number of days.

<!-- relationships:end -->
