---
title: Long-Running Tasks
description: Moving slow work off the request path onto durable queues and workers
area: themes-data
owner: Oleksandr Derechei
tags: [messaging, asynchrony, throughput]
status: stable
aliases: [async jobs, background jobs, job queue, task queue, work queue, offload slow work, async request-reply]
asks: [How do I return a job id right away and let users check progress while a report is being built?, What are the ways to handle work that takes minutes when a web request must answer in seconds?, My site makes people wait a minute for a file; how can it work on that and tell them later?, "PDF exports exceed the load balancer's 30-second timeout; how do I design workers, status polling, retries and a stuck-job sweeper?"]
---

# Long-Running Tasks

Slow work, such as transcoding a video, generating a report or sending a bulk campaign, does not fit inside a request. You accept it at once with a job id, and a pool of workers drains a durable queue in the background. This theme is that pipeline, plus the failure handling at-least-once processing demands.

## The question
<!--meta block=description-->

A profile fetch returns in 100 ms. An annual PDF report takes 45 seconds, and some load balancers cut a request at 30 by default. A user who sees a spinner retries and doubles the load. Move this slow, background work off the request path: record a job, return an id at once, and let separate workers drain a durable queue. The levers include competing consumers, idempotency, a dead-letter channel, backpressure and a sweeper for stuck jobs.

## Explained
<!--meta block=explain-->

When work takes longer than a web request can wait, accept the request, record a job and return a job id in milliseconds. A separate pool of workers takes jobs from a durable [queue](../patterns/messaging/message-queue.md) (a list of jobs that survives a crash) at its own pace. The work is not done when the call returns, so show job status and let users poll it. Choose this for genuinely slow work, and keep fast queries synchronous. Several workers pulling from one queue are [competing consumers](../patterns/messaging/competing-consumers.md), and the arrangement as a whole is [web-queue-worker](../patterns/architecture/web-queue-worker.md).

- **Twice-run jobs.** A worker can die mid-job, so the job is handed out again; give each job the same effect however often it runs ([idempotency](../patterns/messaging/idempotency.md)).
- **Poison messages.** A message that always fails can retry forever, so move it to a [dead-letter channel](../patterns/messaging/dead-letter-channel.md) after a few attempts, with growing delays.
- **Backlog.** Spikes arrive faster than workers drain; cap queue length at drain rate times longest acceptable wait, and refuse new work with a clear error.

**Example.** An annual report takes 45 s to build, and the load balancer cuts requests at 30 s. The API now answers in 50 ms with a job id. 4 workers finish 4 reports per 45 s, about 5.3 a minute. Then 200 users click at once, so the backlog takes 200 / 5.3, about 38 minutes, to drain. With 12 workers it is 16 a minute and 12.5 minutes. One corrupt account fails 3 times, then goes to the dead-letter queue. Users accept a wait of 30 minutes at most, so 12 workers allow a cap of 16 x 30 = 480 jobs. The 481st request is refused.

## The tradespace
<!--meta block=tradespace-->

What you buy is decoupling. Responses are fast, a worker that crashes on one job does not take down the API, and web servers and workers scale separately. What you pay first is eventual consistency: a user may see old state until processing finishes. You also take on a queue to operate and job status to store and expose. Watch four metrics: queue depth, oldest job age, dead-letter count and oldest in-progress claim age. Two more costs come from the order of work. A [Priority Queue](../patterns/messaging/priority-queue.md) lets urgent jobs go first. One pool that takes urgent work first can starve the low class, and a pool per class idles when its class runs dry. Adding workers can break per-entity order, which a [Sequential Convoy](../patterns/messaging/sequential-convoy.md) restores per key. Accepting a job is two writes, the job record and the enqueue, and a separate broker cannot join the database's transaction. Commit both in one transaction with an [Outbox](../patterns/distributed/coordination/outbox.md) or a queue table in the same database. Or have a sweeper re-enqueue records stuck in accepted. Two case studies run work from a queue: [Job Scheduler](../designs/job-scheduler.md) starts each scheduled run at least once, and [LeetCode](../designs/leetcode.md) runs untrusted submissions.

Because redelivery is at-least-once (a job is delivered one or more times), the failure handling matters more than the queue or worker runtime. The queue can be BullMQ (on Redis, Valkey or PostgreSQL), Simple Queue Service (SQS) or RabbitMQ. Workers can run on servers, containers or, for jobs within the function's time limit, serverless functions. A Kafka consumer group fits slow jobs poorly. Parallelism stops at the partition count, and one slow job holds up its partition. A job that delays the next poll past `max.poll.interval.ms` (5 minutes by default) sets off a rebalance and a redelivery. Kafka share groups, production-ready since 4.2 (2026), lease each record instead, with no partition cap and no strict order (see [Streaming](./streaming.md)). That lease lasts 30 seconds by default, so raise it or have the worker renew it for longer jobs. A job of several steps that must each survive a crash suits a [workflow engine](../patterns/distributed/coordination/workflow-orchestration.md) such as Temporal or AWS Step Functions. It records each step and retries it as you configure, in place of the hand-built lease and sweeper. The price is an engine to operate or a managed service to pay for, and a retried step must still be safe to repeat.

```mermaid caption="Where does a slow job go between accept and done, and where does it go when it fails? The web tier returns a job id at once and workers drain a durable queue; a failed attempt or an expired lease sends the job back, a sweeper returns the job of a dead worker when no lease expires, a job that fails N times diverts to the dead-letter channel, and a queue that is too deep makes the web tier refuse new work."
flowchart LR
    C["Client"] -->|"request"| W["Web tier: validate, record and enqueue job, return its id"]
    W -->|"job id (ms)"| C
    W -.->|"backpressure: queue too deep, busy error"| C
    W -->|"enqueue job"| Q[("Durable queue")]
    Q -->|"deliver job"| P["Worker pool drains at its own pace"]
    P -.->|"attempt fails or lease expires: redeliver"| Q
    P -.->|"crash and no lease expires: sweeper returns job"| Q
    P -->|"succeeds"| S["Store result, mark job complete"]
    P -->|"fails N times"| DL[("Dead-letter channel")]
```

## Patterns that run work in the background
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Message Queue](../patterns/messaging/message-queue.md) {#tour-message-queue}

The durable buffer between the web tier and the workers. The web tier enqueues a job, typically just an id with the payload stored elsewhere, and returns at once. The queue holds the job until a worker acknowledges it. Acknowledge after the work is done: a worker that acknowledges first and then crashes loses the job.

**Runs as:** RabbitMQ, Amazon SQS, Azure Service Bus, Apache Artemis, Azure Queue Storage.

### [Polling Consumer](../patterns/messaging/polling-consumer.md) {#tour-polling-consumer}

The consumer asks the queue for the next message only when it is free. It sets its own pace, and a burst waits in the queue.

**Runs as:** Amazon SQS, Apache Kafka consumer, Azure Service Bus, Google Cloud Pub/Sub, Azure Queue Storage.

### [Competing Consumers](../patterns/messaging/competing-consumers.md) {#tour-competing-consumers}

The [worker pool](../patterns/concurrency/thread-pool.md) that drains the queue. Point several identical, stateless workers at one queue, and each job goes to a free worker. The broker hides a claimed job from the other workers. If the claim lapses it redelivers, so one job can still run twice (see Idempotency below). Adding capacity is then a deployment decision, not a code change. It helps only while the database and other shared dependencies have room.

**Runs as:** Kafka, Amazon SQS, RabbitMQ, Azure Service Bus, Celery.

### [Priority Queue](../patterns/messaging/priority-queue.md) {#tour-priority-queue}

A plain queue treats every item as equal, so a reset email waits behind ten thousand exports. The producer classifies each message and consumers take the urgent class first. A job that is already running is not interrupted, so reserve some workers for urgent work when jobs are long.

**Runs as:** RabbitMQ priority queues, Celery, Sidekiq weighted queues, Amazon SQS.

### [Idempotency](../patterns/messaging/idempotency.md) {#tour-idempotency}

A worker can finish a job and die before reporting success, so a second worker runs it again: two charges or two emails. Give each logical job an idempotency key, and keep it at least as long as the longest redelivery window. If the effect is a write in your own database, commit the key in the same transaction. A charge or an email is outside that transaction, so pass the key to the provider if it accepts one. If it does not, a crash at the wrong moment can still repeat the effect. Duplicates also start at the sender. Reuse one key for a user's repeated clicks, and let an idempotent producer drop a retried enqueue.

**Runs as:** Stripe API, Powertools for AWS Lambda, Kafka idempotent producer.

### [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) {#tour-load-leveling}

Arrivals are bursty, but worker capacity is comparatively fixed by database throughput, a rate-limited downstream or the pool size. The queue turns a spike that would overload the workers into a backlog that drains afterwards. That holds only when average arrivals stay below capacity.

**Runs as:** Amazon Simple Queue Service (SQS), Amazon SQS, Apache Kafka, Azure Service Bus, Celery.

### [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) {#tour-dead-letter-channel}

A malformed payload or a code bug fails on every retry. Left in place it wastes worker time, and a poison message can crash one worker after another. After a set number of attempts, move it to a separate channel, so healthy work keeps flowing. Inspect it there, and replay it once the cause is fixed.

**Runs as:** Amazon SQS redrive policy, RabbitMQ dead-letter exchanges, Service Bus, Kafka Connect, Pub/Sub.

### [Sequential Convoy](../patterns/messaging/sequential-convoy.md) {#tour-sequential-convoy}

Parallel consumers can break order, since two workers can take consecutive events for one order at the same moment. Sending each entity's events to one consumer at a time restores the order and still scales across keys. One hot key is limited to a single consumer. A poison message blocks its whole group, so it needs a dead-letter route; if later events depend on it, set the whole group aside.

**Runs as:** Azure Service Bus message sessions, SQS, Apache Kafka partitions, Pub/Sub, Apache Pulsar Key\_Shared subscriptions.

### [Backpressure](../patterns/concurrency/backpressure.md) {#tour-backpressure}

In a long spike the queue grows until waits stretch to hours. Set a depth limit, the drain rate times the longest wait a user accepts, and answer "system busy" above it. RabbitMQ can reject new messages at a maximum length; turn on publisher confirms to see the refusal. SQS reports an approximate depth, so there the web tier checks it first. Pair the limit with [autoscaling](../patterns/distributed/routing/autoscaling.md) on queue depth or the age of the oldest job. Central processing unit (CPU) load is a late signal, and it can stay low while workers wait on other services.

**Runs as:** TCP receive window, Reactive Streams, HTTP/2 and gRPC flow control.

### [Sweeper](../patterns/distributed/coordination/sweeper.md) {#tour-sweeper}

A worker that dies between claiming a job and finishing it throws no error. Some queues have no lease timeout, or claim jobs by a status flag, so nothing is redelivered. The job stays in-progress while its caller waits. A sweeper runs on a timer and finds claims older than the lease allows. It returns a job to the queue only if the claim has not changed since. It also counts the attempt, so a job that kills workers still reaches the dead-letter channel. Set the lease longer than the slowest job, or have the worker renew it. Otherwise a live job is handed out twice. Some job libraries, such as BullMQ, include this check.

**Runs as:** BullMQ, Amazon EventBridge, Redis, Azure Functions, PostgreSQL autovacuum.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| What you need | Strategy | Reach for |
| --- | --- | --- |
| To move slow work off the request path so the API returns fast | Accept and defer | [Message Queue](../patterns/messaging/message-queue.md) |
| Urgent jobs to pass a flood of low-value work | Serve the urgent class first | [Priority Queue](../patterns/messaging/priority-queue.md) |
| To drain a backlog faster, while shared dependencies have room | Parallelize workers | [Competing Consumers](../patterns/messaging/competing-consumers.md) |
| To absorb bursts without overloading the workers, when average load is within capacity | Buffer the rate mismatch | [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) |
| To stop a message that always fails from blocking or crashing workers | Quarantine after N attempts | [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) |
| To keep a traffic spike from growing the queue unbounded | Push back on intake | [Backpressure](../patterns/concurrency/backpressure.md) |
| One customer's jobs in order without dropping to a single worker | Order per key | [Sequential Convoy](../patterns/messaging/sequential-convoy.md) |
| Redelivered or duplicate jobs to stay correct | Same effect on every attempt | [Idempotency](../patterns/messaging/idempotency.md) |
| To recover jobs stuck in-progress after a worker died, when no lease expires | Reclaim stale claims | [Sweeper](../patterns/distributed/coordination/sweeper.md) |
| Workers that set their own pace instead of being pushed work | Pull when free | [Polling Consumer](../patterns/messaging/polling-consumer.md) |

## Related areas
<!--meta block=siblings-->

- [Handling Spikes](./spike-handling.md) — A burst that outpaces the workers is a spike; load leveling and backpressure are how a queue turns one into a backlog instead of an outage.
- [Resilience](./resilience.md) — Redelivery, dead-lettering, idempotency, and backpressure are the resilience patterns that keep an async pipeline correct when workers and dependencies fail.
- [Streaming](./streaming.md) — Streaming keeps an unbounded flow of events moving, in order within each partition. This theme runs separate jobs, each to completion.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Workload Composition](./workload-composition.md) — Supplies the buffer-and-worker split this page follows through to the client.
- [Web-Queue-Worker](../patterns/architecture/web-queue-worker.md) — Names the whole arrangement: web tier, queue and workers.

**Alternative to**

- [Workflow Orchestration](../patterns/distributed/coordination/workflow-orchestration.md) — Use it when a job is several steps that must each survive a crash.

<!-- relationships:end -->
