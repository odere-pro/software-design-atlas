---
title: Job Scheduler
description: "Fire 10k jobs a second within two seconds of their scheduled time, at least once, even when workers crash mid-run"
area: designs-advanced
owner: Oleksandr Derechei
tags: [scalability, asynchrony, durability, latency]
status: stable
aliases: [task scheduler, cron service, distributed scheduler]
solves: [I need to run thousands of tasks at exact future times and they keep firing a minute or two late, my recurring reminders work but finding which ones are due right now means scanning every row, when a worker crashes mid-task nobody retries the work and it silently never runs, a flaky task got retried and the same email went out to the customer three times, all of this hour's writes pile onto one database partition and it falls over under load]
asks: [How do I build a service where users register work to run once later or on a repeating timetable?, Design a system where developers submit tasks with a cron expression and the platform launches each run on time., How would I build something that starts lots of chores by the clock and never forgets one?, "How do I combine an hourly-bucketed executions table, a minute poller and a delay queue to launch runs punctually?"]
---

# Job Scheduler

A job scheduler stores what to run and when, then starts each run close to its time. A task is the reusable unit of work ("send an email"). A job binds a task to a schedule, and a run is one due instance of a job.

## Understanding the problem
<!--meta block=description-->

The hard part of a job scheduler is starting thousands of runs a second within seconds of their time. It must never lose a run when a worker or the scheduler dies, and it must keep one hour's writes off one database partition.

## Explained
<!--meta block=explain-->

A job scheduler stores each due run as its own row, keyed by the run's hour. Once a minute a poller copies the next few minutes of rows into a delay queue, which hides each message until its due second. A worker that dies never confirms its message, so the queue shows it to another worker. Choose this over a loop that queries every second, where a slow query makes runs late.

**Example.** A run is due at 10:03:20. The 09:58:30 poll covers 10:02:30 to 10:03:30 and sends it with a 290-second delay. A worker takes it on time and crashes. The queue shows it again, and a second worker reruns the task.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Create a job that runs once now, once at a UTC time, or on a UTC cron schedule. Cron runs at most once a minute. A repeat with the same idempotency key returns the same job.
2. List your own runs from the last 30 days, filtered by status and time range, at most 100 a page.
3. Each run hands its task the job id and scheduled time, the same on every repeat.

Out of scope: changing or cancelling a job, deploying task code, access control, and chains of dependent jobs.

### Non-functional
<!--meta requirement=nfr-->

- **Precision** — 99% of first attempts start within 2&nbsp;s after their time, never before.
- **Durability** — every accepted run starts at least once; one whose worker dies restarts within 60&nbsp;s. A failing run retries 3 times within 3 minutes, then fails. A recurring job keeps its cadence whatever one run's outcome.
- **Availability** — create and list succeed 99.9% of a month. Losing a machine or zone delays no run not yet started. The list trails the truth by at most 10&nbsp;s.
- **Scale** — at peak, 10,000 run starts, 1,000 creates and 1,000 list calls a second; 350M runs a day. Runs last 2&nbsp;s on average, 10 minutes at most. One user owns at most 400 runs a second.
- **History** — list p99 under 500&nbsp;ms; each run's record kept for 1 year.

## Right-sizing
<!--meta block=sizing-->

- **Runs** — 350M ÷ 86,400&nbsp;s = **4,050/s** mean. Peak is **10,000/s**, 2.5× (conv-peak-daily), as cron jobs cluster on the hour in working hours.
- **Writes** — a run inserts its row, then writes its outcome; the user index copies both: **4 write units**, rows under 1&nbsp;KB. A create puts a job and a counter: 2. Peak: **20,000/s** on table and on index, plus 2,000 for creates, under the 40,000/s default (ddb-ondemand-table). A new table takes 4,000/s, so pre-warm both to 22,000/s.
- **Shards** — the current hour takes 10,000 outcomes and up to 10,000 same-hour next runs: 20,000/s. One partition accepts at most 1,000 writes a second (ddb-partition-write, ceiling), so **40 shards** each run at half of it.
- **One user** — two index writes a run on a 1,000/s partition: 500 runs/s, so a cap of 400.
- **Cursor** — near creates read it up to 1,000/s. Next runs of cadences up to 5 minutes, assumed 10% of starts, add 1,000/s. Total: **2,000 strong reads/s**, under one item's 3,000 (ddb-partition-read, ceiling).
- **Poll** — every **60&nbsp;s**, **300&nbsp;s** ahead. A peak poll reads 10,000 × 60 = **600,000 rows** and as many jobs. Sending in batches of 10 at 2,000 calls/s (assumed) takes **30&nbsp;s**. So runs reach the queue 300 − 60 − 30 = **210&nbsp;s** early, less the read time.
- **Queue** — delayed: 10,000 × 300 = **3M** messages of 1&nbsp;KB, **3 gigabytes (GB)**. Unconfirmed: 10,000 × 2&nbsp;s = **20,000**. A standard queue allows about 120,000, which binds once runs average **12&nbsp;s**.
- **Workers** — 20,000 runs at once at peak, 8,100 at mean. At 50 I/O-bound runs per vCPU (assumed): **400 vCPU** at peak, 162 at mean. The fleet runs twice that over three zones, and never under 400 vCPU. A lost zone leaves 4/3 of the need, for due runs and the lost third's reruns.
- **Storage** — 30 days of runs: 10.5B × (300&nbsp;B row + 150&nbsp;B index entry) = **4.7 terabytes (TB)**. One-off jobs, kept 30 days: 400/s mean × 2.6M&nbsp;s × 1&nbsp;KB = **1&nbsp;TB**; recurring jobs are assumed few. A year of runs in the table is **57&nbsp;TB**.
- **List** — 100 index entries × 150&nbsp;B = 15&nbsp;KB, **2 read units** (eventual).

## Core entities
<!--meta block=entities-->

- **Job** — keyed by a hash of the user and the idempotency key; never changed.
- **Run** — `status` (`PENDING`, `DONE`, `RETRYING`, `FAILED`) and `attempt`. A running run reads `PENDING`, saving a write.
- **Message** — the run key, task, parameters and schedule, about 1&nbsp;KB.

```text summary="Keys of the three tables"
Jobs  PK job_id  user_id, task_id, schedule, parameters, first_run_at,
                 expires_at (one-off: run_at + 30 days)
      PK user_id#cron  count
      PK user_id#due_minute  count, expires_at (end of minute)
Runs  PK hour#shard  hour = run_at rounded down; shard = hash(job_id) mod 40
      SK run_at#job_id  user_id, status, attempt, made_by, expires_at (TTL = run_at + 30 days)
  index PK user_id  SK run_at; projects job_id, status, attempt
Cursor  PK "scheduler"  polled_to, done_to, leader, lease_until
```

## The interface
<!--meta block=interface-->

```http summary="HTTP — create a job, list your runs"
POST /jobs
Authorization: Bearer …  # every call; verified, names user_id
Idempotency-Key: 7f3c9a1e  # required
{ "task_id": "send_email",
  "schedule": { "cron": "0 10 * * *" },  # or { "at": "2026-12-01T09:00:00Z" }; omit to run now
  "parameters": { "to": "a@example.com" } }
→ 202 Accepted  { "job_id": "job_8f21", "first_run_at": "2026-11-14T10:00:00Z" }
→ 200 OK  202's body; the key already made this job
→ 400 Bad Request  bad cron, more than once a minute, or "at" in the past
→ 404 Not Found  unknown task_id
→ 429 Too Many Requests  over your per-user cap (dive 5)

GET /runs?status=FAILED&from=2026-11-01T00:00Z&to=2026-11-13T00:00Z&page_token=…
→ 200 OK  { "runs": [{ "job_id", "run_at", "status", "attempt" }], "next_page_token" }
→ 400 Bad Request  "from" more than 30 days back
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The board: once a minute, a poll fills the delay queue, which releases each run at its second."
flowchart TB
    Client["Client"]
    API["Job service"]
    Jobs[("Jobs table")]
    Runs[("Runs table · hour#shard")]
    Cursor[("Cursor")]
    Poller["Poller · leader + standby"]
    Queue["Delay queue"]
    Workers["Worker fleet"]
    DLQ["Dead-letter queue"]
    Archiver["Archiver"]
    Archive[("Run archive")]
    Client -->|"POST /jobs, GET /runs"| API
    API -->|"put job"| Jobs
    API -->|"insert first run; query user index"| Runs
    API -->|"read polled_to"| Cursor
    API -.->|"due before polled_to"| Queue
    Poller -->|"lease; polled_to, done_to"| Cursor
    Poller -->|"query due window"| Runs
    Poller -->|"read definitions"| Jobs
    Poller -->|"send with delay"| Queue
    Poller -.->|"runs due each second, to scale"| Workers
    Queue -->|"visible at due second"| Workers
    Workers -->|"outcome; next run"| Runs
    Workers -->|"read polled_to"| Cursor
    Workers -->|"retry; next run if due soon"| Queue
    Workers -.->|"attempts exhausted"| DLQ
    Runs -.->|"TTL deletes"| Archiver
    Archiver -->|"batches of 1,000"| Archive
```

### Components & communication {#architecture-h3-1}

- **Client** — the caller, for FR-1 and FR-2.
- **Job service** — stateless, three zones; forced by FR-1 and FR-2. Without it, nothing checks a create.
- **Jobs table** — definitions; forced by FR-1. Without it the poller has nothing to send. Rejected: parameters on each run row, which pass 1&nbsp;KB and double its writes.
- **Runs table** — runs, user index, expiry, change stream; forced by durability and FR-2.
- **Cursor** — one strongly consistent item; forced by durability.
- **Poller** — fills the queue ahead; forced by precision.
- **Delay queue** — per-message delay up to 15 minutes, redelivery; forced by precision and durability. Without it the poller must fire each run on its second.
- **Worker fleet** — runs tasks; forced by FR-1, FR-3 and scale. A `task_id` names a handler in the worker image.
- **Dead-letter queue** — parks spent runs; forced by durability. Without it nothing is left to replay.
- **Archiver** and **Run archive** — forced by history.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — Job service, both tables, the queue for a near run (dive 2).
- FR-2 — the user index (dive 6).
- FR-3 — the message carries `job_id` and `run_at` (dive 3).
- Precision — Poller → Delay queue → Worker fleet (dive 1).
- Durability — the cursor rule (dive 2); leases, next runs, retries in 3 minutes if four attempts total under 115&nbsp;s (dive 3).
- Availability — leader lease, standby Poller, spare workers (dive 4).
- Scale — shards, per-user cap, queue split (dive 5); fleet scaled ahead (dive 1).
- History — user index, expiry, Archiver (dive 6).

## Deep dives
<!--meta block=deepdives-->

### 1 · Starting on the second → NFR: precision

**Poll every minute, five minutes ahead; a delay queue keeps time.**

- **Delay.** Each run gets a delay of `run_at` − now, rounded down. An early worker waits out the fraction.
- **Capacity.** The fleet never drops below the peak's 400 vCPU, so a spike waits for no new host. The poller publishes each coming second's due runs, so the fleet adds its zone spare early.
- **Clocks.** Hosts sync to a time service, so skew is milliseconds.
- **Rejected:** an append-only log, with no per-message delay. An in-memory sorted set, which can lose acknowledged entries on failover. Messages that expire into a second queue: a long delay at the head blocks the rest.

### 2 · No run falls between writers → NFR: durability

**Keep one cursor; a writer that inserts a run below it sends that run itself.** Otherwise a run created a minute ahead lands in a polled window and is lost.

Each poll sets `polled_to` = now + lookahead, queries `[done_to, polled_to)` on every shard with strong reads, sends the runs, then sets `done_to` = `polled_to`. Other writers insert, then read `polled_to`: they see the new value and send the run, or the later query sees the row. A writer reads the cursor only for a run due within the lookahead plus 1&nbsp;s of clock skew. Past the item's read ceiling, the poller writes several cursor copies before it queries; a writer reads any one. A poller that crashes resumes from `done_to`, sending some runs twice.

The Job service puts a job before its first run. If the poller's eventual read misses the job, a strong read finds it.

If the Job service crashes midway, the client repeats the call. The service re-inserts a missing first run and, if it is still `PENDING`, redoes the check. From 30 days after `first_run_at`, when runs expire, it does neither. Rejected: a per-run "queued" mark, one more write per run.

### 3 · Crashes, failures and repeats → NFR: durability

**Use the queue's visibility lease, and write the next run when a run starts.** A received message stays hidden for 30&nbsp;s, extended by a heartbeat every 10&nbsp;s, so a dead worker's run reappears in that time. Per message, a worker:

1. On a recurring job's first attempt, redelivered too, insert the next run if absent, with this message's id as `made_by`. If the row has this id and is due before `polled_to`, send it.
2. Run the task with its run key, the pair `job_id` and `run_at`.
3. On success, write `DONE` and delete the message.
4. On an exception, send a copy with `attempt` + 1 and a delay of 5, 15 or 45&nbsp;s. Then write `RETRYING` and delete the original. A crash between duplicates a run, never drops it.
5. When the third retry fails, or on a message's fifth delivery, write `FAILED`. Then dead-letter the message.

`RETRYING` and `FAILED` are conditional writes, so a duplicate never overwrites `DONE`. A second message for a run finds another id in `made_by` and sends nothing, so duplicates die out.

The waits total 5 + 15 + 45 = 65&nbsp;s, leaving 180 − 65 = 115&nbsp;s for four attempts, about 28&nbsp;s each. A worker crash spends its lost work and up to 30&nbsp;s of that. Slower attempts miss the 3 minutes.

Rejected: a lease row in the store, a write per renewal.

**Each task must make a repeat harmless.** It commits its run key in one transaction with its effect, or sets values instead of adding ([idempotency](../patterns/messaging/idempotency.md)). Rejected: a deduplication table in the scheduler, a read per run that still leaves a gap before the effect.

### 4 · The poller is not a single point → NFR: availability

**Run two pollers in two zones; a lease in the cursor picks the leader.**

The leader writes `lease_until` = now + 30&nbsp;s conditionally and renews it every 10&nbsp;s. The standby takes over once it lapses: at most 40&nbsp;s, inside the 210&nbsp;s slack. Every cursor write requires `leader` = self, so a paused old leader only sends duplicates. The store and queue keep copies across zones. Rejected: splitting shards across pollers.

The spare workers cover a lost zone. After a failover, hosts for a cron peak still have about 210 − 40 = 170&nbsp;s to start, and need 120&nbsp;s (assumed).

### 5 · Holding 10,000 runs a second → NFR: scale

**[Shard](../patterns/distributed/routing/sharding.md) each hour 40 ways by a hash of the job id.** An hour key alone makes a [hot key](../hazards/hot-key.md). A hash, unlike a random suffix, sends a repeated insert to the same key.

- **Queue quota.** If runs average over 12&nbsp;s, split the delay queue by task type.
- **Per-user cap.** A user can hold 200 recurring jobs and 200 one-off runs due in one minute, so at most 400 share a second. The Job service counts before the job put, so a retry after a crash between them counts twice. A minute's count expires; a recurring slot is lost for good.
- **Creates.** The [stateless](../patterns/distributed/routing/stateless-service.md) Job service writes to the store. Rejected: a buffering queue; past the write quota, raise it.

### 6 · A year of history → NFR: history

**Serve the list from a per-user index, and move runs out after 30 days.** It answers a page in one read and normally trails the table by under a second. A status filter applies after the read: a call returns matches among 100 entries, so a rare status takes many calls.

The store streams each expiry to the Archiver, which writes batches of 1,000 to [object storage](../patterns/distributed/routing/object-storage.md), one prefix a day. The stream keeps records 24 hours, so an Archiver down for longer loses history. Rejected: a year in the table (57&nbsp;TB).

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Job service** — Elastic Container Service (ECS) on three c8g.large behind an Application Load Balancer, or Kubernetes.
- **Jobs table** — DynamoDB on-demand, or TiDB.
- **Runs table** — DynamoDB on-demand with a global secondary index, time to live (TTL) and Streams. Or TiDB: its change feed sends TTL deletes to Pulsar.
- **Cursor** — one DynamoDB item; or etcd.
- **Poller** — ECS on two c8g.xlarge, or Kubernetes.
- **Delay queue** — SQS standard, or Apache Pulsar with delayed delivery.
- **Worker fleet** — ECS on c8g.xlarge, at least 100, 200 at peak; or Kubernetes.
- **Dead-letter queue** — SQS standard, or a Pulsar topic.
- **Archiver** — Lambda on the stream, filtered to TTL deletes; or a Pulsar consumer.
- **Run archive** — S3 with a 365-day expiry rule, or Ceph.

### Cost
<!--meta polarity=cost-->

- **About $45,000 a month** — at 350M runs a day; AWS list prices as of 2026-11.
- **Store, $30,000** — 10.6B runs × 4 × $0.625 per million (ddb-wru) = $26,500. Creates cost $1,300, and reads $1,000 (ddb-rru), $660 of it jobs. Storage is 5,700&nbsp;GB × $0.25 (ddb-gb) = $1,400.
- **Workers, $12,600** — 108 × $0.15952 × 730&nbsp;h (ec2-c8g-xlarge): 200 hosts two hours a day, else 100 (assumed).
- **Delay queue, $1,300** — 0.3 requests a run, batched by 10, × 10.6B × $0.40 per million (sqs-standard).
- **The rest, $1,400** — archive $930 (s3-std-gb, s3-put, lambda); poller $230; Job service $200.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — three engineers, six weeks to step 1, two more for steps 2 and 3.
- **Run** — one engineer, on shared on-call.
- **Watch** — start lag p99 or oldest visible message over 2&nbsp;s; `done_to` under 150&nbsp;s ahead; dead letters; throttled writes. Also over 100,000 unconfirmed messages, and the Archiver's `IteratorAge` over 1 hour, or missing.
- **Pages someone** — Lag: compare fleet and due count, scale by hand. Poll behind: check the lease, restart the poller. Throttles: find the hot shard or user, raise the quota.

## How it grows
<!--meta block=growth-->

- **Step 1 · One poller** — The board without the standby poller and the archive; meets FR-1 to FR-3 at 10,000 runs/s.
- **Step 2 · A standby poller** — Replacing a dead poller outlasts the 210&nbsp;s slack, so runs go late. Add one in another zone and the lease. About $120 a month.
- **Step 3 · An archive** — On day 30 expiry starts deleting runs the 1-year history needs.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The biggest flaw: write cost.** Four write units a run are most of the cost.

### What it buys
<!--meta polarity=pro-->

- **Precision without fast queries.** A poll inside the slack can be slow.
- **No missed run.** One cursor splits runs between writers and poller.

### What it gives up
<!--meta polarity=con-->

- **Duplicates.** Every task must handle repeats.
- **Slow failures.** Four attempts that total over 115&nbsp;s miss the 3 minutes.
- **Fan-out reads.** The poller queries every shard of each hour.
- **A per-user ceiling.** The user index caps one user's run rate.
- **Portability.** On the open stack, Pulsar counts no redelivery after a crash, so a run that kills its worker never stops.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A run key on a money transfer** — The task commits run key and transfer in one transaction. A second worker finds the key and skips.
- **Bounded retries** — A run that keeps failing moves to the [dead-letter queue](../patterns/messaging/dead-letter-channel.md).

### Bad
<!--meta polarity=bad-->

- **A task that adds to a balance** — A redelivery credits it twice.
- **Writing the next run when this one finishes** — A dead-lettered run never finishes, so its job stops. An overrun delays the next.

## Use cases
<!--meta block=usecases-->

- **Future reminders** — Next Tuesday at 9:00 is one run.
- **Nightly batches** — A failure never blocks the next.
- **Session-expiry sweeps** — No crash skips one.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — keeps jobs and runs apart, and answers on crashes, timing and retries.
- **Senior** — proposes a poll ahead plus a delay queue, handles a worker crash, and says why tasks must be idempotent.
- **Staff+** — closes the gap between late writers and the poller, sizes shards from writes, makes the poller redundant, and prices it.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Hot Key](../hazards/hot-key.md) — one partition would take every run write of the current hour, so a hash of the job id shards the hour 40 ways

**Demonstrates**

- [Message Queue](../patterns/messaging/message-queue.md) — a delay queue makes each job visible only at its run time, decoupling the durable database poll from precise execution
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — interchangeable workers drain the queue; each run goes to one, and to another after a crash
- [Idempotency](../patterns/messaging/idempotency.md) — at-least-once delivery forces task code to be safe to run more than once via idempotency keys and conditional writes
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — a failed run goes back to the queue with a growing delay (5, 15, 45 s) before it is given up on
- [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) — jobs that exhaust their retry budget move to a dead-letter queue instead of looping forever
- [Sharding](../patterns/distributed/routing/sharding.md) — a hash of the job id spreads one hour's run writes across 40 partitions
- [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) — each in-flight job is leased via Simple Queue Service (SQS) visibility timeout plus a heartbeat, so a crashed worker's job frees itself
- [Autoscaling](../patterns/distributed/routing/autoscaling.md) — the worker pool scales ahead on the poller's count of runs due each second; queue depth reacts only after a spike
- [Scheduling](../patterns/concurrency/scheduling.md) — a job runs at its appointed time or cron cadence rather than when submitted, which is the whole design
- [Object Storage](../patterns/distributed/routing/object-storage.md) — Run rows older than 30 days age into cheap object storage, kept a year, so the hot tables stay small
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — The create path is a stateless tier that scales out while the database absorbs the writes directly

<!-- relationships:end -->
