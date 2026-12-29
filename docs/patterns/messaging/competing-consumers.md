---
title: Competing Consumers
description: Many consumers pull from one channel to share load
area: messaging
owner: Oleksandr Derechei
tags: [messaging, load-balancing, throughput]
status: stable
aliases: [worker pool, queue workers, consumer group, work queue pattern, parallel consumers]
solves: [my backlog keeps growing because one worker cannot drain it fast enough, jobs sit unprocessed for hours before anything gets to them, I need to process more per second but I am not allowed to change the producer, I ran a second copy of my worker and now both grab the same job, traffic doubles at peak and I want to add capacity without a code change]
asks: [How do I run several identical copies of a background processor against the same queue?, What is it called when many workers take jobs from a shared line and each job goes to just one?, I have too many tasks for one helper program; how do I let more helpers share the pile?, "How many stateless instances should poll the queue, and what happens when a visibility timeout expires mid-job?"]
favourite: true
---

# Competing Consumers

A pool of interchangeable consumers pulls from one shared channel. Each message goes to one worker at a time, and the pool's combined throughput sets the pace.

## What it is
<!--meta block=description-->

Jobs arrive faster than one worker finishes them, so the queue only grows. **Competing consumers** starts identical, stateless copies of the worker on one channel, and the broker hands each message to a free copy. A message left unacknowledged when its lease expires returns for another copy, so delivery is at-least-once. To add capacity, start another copy. Amazon SQS works this way. In a Kafka consumer group, each copy owns whole partitions, so the partition count caps the working copies.

## Explained
<!--meta block=explain-->

When identical copies of a worker read one [queue](./message-queue.md), capacity is the number of copies you start, and each job goes to one free copy. A copy that dies mid-message lets the message go back to the queue for another copy. Choose it over one faster worker when jobs are independent and arrive faster than one process can finish them.

- **Lost order.** Related messages can run on different copies at once; a partition key keeps them together but caps copies at the partition count.
- **Repeat delivery.** A message can arrive twice, so make each handler safe to repeat.
- **Poison messages.** A message that always fails burns capacity, so cap the attempts, then move it to a dead-letter queue.

**Example.** Each job takes 2 s and 4 arrive every second. One worker finishes 0.5 a second, so after 1 hour 12,600 jobs wait. Eight copies match arrivals, and 10 leave 25% headroom. The cost shows with a malformed job. With a cap of 5 attempts, it uses 10 s of worker time, then goes to the dead-letter queue.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a pool drain a queue that grows too fast for one worker? The queue leases each job to one free worker at a time, so capacity is the number of copies you start."
flowchart LR
    Prod["Producer"]:::ext
    Q[("Shared job queue")]
    subgraph Pool["Consumer pool — each job is leased to one member at a time"]
        C1["Worker 1"]
        C2["Worker 2"]
        C3["Worker 3"]
    end
    Prod -->|"1 enqueue job"| Q
    Q -->|"2 lease to whichever worker is free"| C1
    Q -->|"2 lease"| C2
    Q -->|"2 lease"| C3
    C1 -->|"3 process, then ack — the job leaves the queue"| Q
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Static pool** — A fixed number of consumer instances, sized for expected peak load. Simple to operate, wasteful when load is bursty.
- **[Partitioned / keyed consumption](./sequential-convoy.md)** — Messages are hashed to a partition or shard by key, and exactly one consumer owns each partition at a time. Per-key order holds while unrelated keys still spread across the pool (Kafka partitions, Kinesis shards).
- **[Publish-Subscribe](./pubsub.md)** — Layer competing consumers under pub/sub. Each subscriber group receives every message, and the consumers inside a group compete for it. That is [fan-out](./fan-out.md) across groups and load-sharing within one.
- **Exclusive delivery via lease / visibility timeout** — The broker hides a delivered message from other consumers for a lease window. If a consumer crashes before acking, the message reappears for another.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Scales throughput horizontally** by adding consumer instances, with no producer changes.
- **Consumers hold no state between messages**, so any one can crash and another copy takes its redelivered in-flight message.
- **The channel itself absorbs load spikes** as a buffer while the pool catches up, until its size or retention limit is reached. Wait time grows with depth.
- **Failed processing just means the message goes back** for another consumer to try.

### Cons
<!--meta polarity=con-->

- **No ordering guarantee across the pool** — two related messages can be processed out of sequence by different consumers.
- **Most brokers give at-least-once delivery**, so a redelivered message runs twice. The second run must not apply its effect again, which is what [idempotency](./idempotency.md) is for.
- **A poison message that always fails** can bounce between consumers, burning capacity, until an attempt cap sends it to a [dead-letter channel](./dead-letter-channel.md).
- **Uneven message cost, or a large prefetch**, can leave one consumer holding a slow backlog while another sits idle.
- **Restoring order costs parallelism**: a partition key keeps related messages in sequence. The partition count then caps how many consumers can work at once.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A single consumer cannot keep up** with the rate messages arrive on a channel.
- **The work is naturally parallel** — messages do not depend on each other's outcome.
- **You want to scale processing capacity** by deployment, without touching the producer.

### Avoid when
<!--meta polarity=avoid-->

- **Messages must be processed in strict global order** — use a single consumer. If order matters only within a key, partition by key instead.
- **Every consumer needs to see every message** — that is fan-out, not sharing; reach for [Publish-Subscribe](./pubsub.md) instead.
- **Processing is not safely repeatable** — redelivery under at-least-once delivery will corrupt state.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Size the pool from the arrival rate** — Each job takes 2 s and 4 arrive every second. One worker falls 3.5 jobs further behind each second. Start 10 identical copies on the queue. Eight of them just match arrivals, and the other 2 leave 25% headroom for spikes. The producer changes nothing, so you add capacity by deployment alone.

- **Cap the attempts, then dead-letter** — A malformed job fails on every try. Cap it at 5 attempts and route it to a [dead-letter channel](dead-letter-channel.md) after the last one. It then costs 10 s of worker time in all, not 2 s of some worker on every return. A person inspects it while the pool keeps draining real work.

- **Make the handler safe to repeat** — A copy can crash after doing the work but before it acknowledges. The lease expires and another copy runs the message again. Record each message id in the same transaction as the work, as [idempotency](idempotency.md) describes. Put a unique key on the id, so two copies that run at once cannot both apply it.

  ```typescript
  async function handle(msg: Message): Promise<void> {
    await db.transaction(async (tx) => {
      // unique key on id: a second insert waits for the first run to commit, then returns false
      if (!(await tx.processed.insertIfNew(msg.id))) return; // a redelivery: skip
      await tx.orders.apply(msg.body);
    });
    await msg.ack(); // a crash before this means redelivery, not a second apply
  }
  ```

- **Partition by key where order matters per key** — Updates for one account must apply in sequence, but different accounts are independent. Hash each message by account id to a partition, and let one consumer own each partition at a time. Order holds within an account, and unrelated accounts still spread across the pool. The price is a ceiling: you can run no more working copies than partitions.

### Bad
<!--meta polarity=bad-->

- **A pool on a strictly ordered stream** — Messages must apply in strict global order, and you run several copies anyway. Two related messages land on different copies and finish out of sequence, so an older change can overwrite a newer one. Use a single consumer. Partition by key only if messages with different keys can run in any order.
- **Competing where every reader needs every message** — Two services each need every event, and you attach both as copies on one queue. The broker hands each message to only one of them, so each service sees part of the stream. That is fan-out: give each service its own group with [publish-subscribe](pubsub.md), and let copies compete only inside a group.
- **A handler that cannot run twice** — The handler adds to a balance and keeps no record of what it already processed. A copy dies before acknowledging, its lease expires, and another copy adds the amount again. Under at-least-once delivery a redelivery is normal, so the balance drifts with every crash. Record each message id, under a unique key, in the same transaction as the work.
- **A large prefetch on uneven jobs** — Each copy pulls a large batch ahead, and some jobs take far longer than others. One copy holds a slow backlog while another sits idle, so adding copies stops helping. Lower the prefetch so a free copy takes the next job.

## Use cases
<!--meta block=usecases-->

- **A backlog that only grows** — Jobs arrive faster than one worker finishes them, and the queue depth climbs every hour. Start more copies of the worker on the same queue until the drain rate matches arrivals, plus headroom for spikes.
- **Slow work handed off by a web tier** — Your front end puts slow work on a queue so requests return fast, as in [web-queue-worker](../architecture/web-queue-worker.md). A pool of identical workers drains it, so you widen processing without touching the request path.
- **Bursty, independent heavy jobs** — Video transcodes or code submissions to grade arrive in bursts and do not depend on each other. Spread them across identical workers on one queue. A worker that crashes mid-job lets its message return for another copy.
- **A producer you cannot change** — Another team owns the producer, and your side cannot keep up. Add consumer copies on your end: capacity changes by deployment, and the producer never learns the pool size.
- **One slow group under a broadcast** — Several services each receive every event, and one of them falls behind. Run competing copies inside that service's subscriber group: fan-out across groups, load-sharing within one.
- **A database table used as the queue** — Your work items sit in a table and workers claim rows with a lease. No broker returns the claim of a crashed worker. Let the claim query also take rows with an expired lease, or run a [sweeper](../distributed/coordination/sweeper.md) that releases them.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the whole idea: identical workers, one queue"
async function worker(queue: Queue) {
  while (true) {
    const job = await queue.receive();   // the queue picks one free worker
    if (!job) continue;                  // nothing waiting, ask again (back off or long-poll in practice)
    try {
      await handle(job);
      await queue.ack(job);              // done — it leaves the queue
    } catch {
      await queue.nack(job);             // back to the queue; set the broker's attempt cap, or a bad job returns forever
    }
  }
}

// Capacity is the number of copies you start. Nothing here knows about the others.
for (let i = 0; i < workerCount; i++) worker(jobQueue);
```

```typescript summary="TypeScript — replicas claiming KYC tasks from one Postgres queue"
interface Task { id: string; flowId: string; type: "verify_id" | "check_list"; attempts: number; }
interface TaskQueue {
  claim(leaseMs: number, maxAttempts: number): Promise<Task | null>; // binds $1 and $2
  complete(id: string, attempt: number): Promise<void>;
  release(id: string, attempt: number): Promise<void>; // returns the task for another consumer
}
const claimSql = `
  UPDATE task SET status = 'processing', locked_at = now(), attempts = attempts + 1
  WHERE id = (
    SELECT id FROM task
    WHERE ((status = 'pending' AND run_after <= now())
        OR (status = 'processing' AND locked_at < now() - $1 * interval '1 millisecond')) -- $1 = leaseMs: reclaim an expired lease
      AND attempts < $2   -- $2 = maxAttempts: past the cap, leave the row for a dead-letter sweep
    ORDER BY run_after
    FOR UPDATE SKIP LOCKED       -- the whole pattern: a locked row is invisible
    LIMIT 1)
  RETURNING id, flow_id, type, attempts`;
// $2 = the attempts value of this claim. A newer claim raises it, so a late copy matches no row.
const completeSql = `UPDATE task SET status = 'done'
  WHERE id = $1 AND status = 'processing' AND attempts = $2`;
const releaseSql = `UPDATE task SET status = 'pending', run_after = now() + interval '10 seconds'
  WHERE id = $1 AND status = 'processing' AND attempts = $2`;

async function runConsumer(queue: TaskQueue, handle: (t: Task) => Promise<void>) {
  while (true) {
    const task = await queue.claim(30_000, 5); // lease 30s, give up after 5 attempts
    if (!task) continue;                    // nothing waiting, poll again (back off or long-poll in practice)
    try { await handle(task); await queue.complete(task.id, task.attempts); } // done — leaves the queue
    catch { await queue.release(task.id, task.attempts); }     // let a sibling retry it
  }
}
// N interchangeable replicas on the same table — capacity is replica count.
for (let i = 0; i < workerCount; i++) runConsumer(taskQueue, runKycStep);
```

## In the wild
<!--meta block=wild-->

- **Kafka** — consumer groups give each partition to one member, so partitions cap the pool; share groups, production-ready in 4.2 (2026), lift that cap. {#wild-kafka-consumer-groups}
- **RabbitMQ** — work queues, current in 4.x: each message goes to one worker, manual ack redelivers a dead worker's job, `prefetch_count=1` skips busy workers. {#wild-rabbitmq}
- **Celery** — Python task queue, 5.x current: workers compete for tasks on a RabbitMQ or Redis broker, scaled by more processes or `--concurrency`. {#wild-celery}
- **Sidekiq** — Ruby: workers compete on Redis queues; the default fetch loses a killed worker's job, and the paid Pro version's super_fetch recovers it. {#wild-sidekiq}
- **Amazon SQS** — since 2006: many workers poll one queue, and a visibility timeout hides each in-flight message from the other workers. {#wild-amazon-sqs}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Consumer count / concurrency** — The number of consumer instances or threads that pull from the channel. It is the main throughput dial. Size it above the average arrival rate, with headroom to drain the backlog a peak leaves. Queue-depth autoscaling can set it (Kubernetes Event-driven Autoscaling (KEDA) scalers, Lambda polling SQS).
- **Prefetch / batch size** — How many unacked messages one consumer holds at a time (RabbitMQ basic.qos prefetch_count, Celery worker_prefetch_multiplier). A higher value raises per-consumer throughput but spreads work less evenly. Kafka's max.poll.records only caps the records one poll returns. There, the partition assignment decides the spread.
- **Visibility timeout / lease** — How long a delivered message is hidden from the rest of the pool before it reappears (SQS VisibilityTimeout). Kafka's dial is different in kind: max.poll.interval.ms is a poll deadline whose breach costs the consumer its whole partition assignment, not one message.
- **Max delivery attempts** — The redelivery count after which a message is diverted to a dead-letter path (SQS redrive policy maxReceiveCount).
- **Partition / shard count** — The partition count in a keyed model (Kafka partitions, Kinesis shards). It caps the pool; see the trade-offs.

### Signals to watch
<!--meta polarity=signal-->

- **Queue depth / consumer lag** — Backlog waiting versus drain rate (Kafka consumer-group lag, SQS ApproximateNumberOfMessages). It shows first whether the pool keeps up.
- **Per-consumer throughput spread** — Distribution of completed work across instances; a wide spread means the sharing is not working, whatever the total says.
- **In-flight / unacked count** — Messages leased but not yet acked. A number that stays high often points at slow handlers, a prefetch set too high, or a handler that never acks or releases its message.
- **Redelivery rate** — How often messages come back after a nack or a lease expiry — a proxy for handler failures and for duplicate work.
- **Dead-letter depth and arrival rate** — Messages that exhausted their attempts; every one is work that silently did not happen.

### Failure modes under load
<!--meta polarity=failure-->

- **Lease shorter than processing** — A visibility timeout below real processing time redelivers the message while the first consumer still works on it. Two consumers then do the same work, and both can write.
- **Prefetch starvation** — A prefetch set too high lets one consumer pull the whole backlog into its buffer. The other consumers sit idle, so adding instances stops adding throughput.
- **Idle consumers past partition count** — In a keyed model, consumers beyond the partition count get no partition. They sit idle however deep the backlog is.
- **Poison message churn** — A message that always fails bounces through the pool, consuming a slot on every pass, until an attempt cap dead-letters it.
- **Rebalance stalls** — A member joining, leaving or missing its poll deadline triggers a reassignment. Consumption on the affected partitions pauses until it settles, so frequent restarts keep throughput low.

### Readiness checklist
<!--meta polarity=check-->

- Handlers are idempotent, and that was tested by replaying the same message rather than assumed
- The lease was set from an observed p99 processing time under load, not from a default
- Work distribution across the pool was watched with a full backlog, not only with an empty one
- A dead-letter path exists with an attempt cap, and its depth is alerted on
- In a keyed model, the partition count is at least the consumer count you plan to run
- Consumers shut down by finishing or releasing the message in hand, so a deploy does not cause extra redeliveries

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Streaming](../../themes/streaming.md) — Scale a stream across parallel workers {#fluency-streaming}
- [Scalability](../../themes/scalability.md) — Scale work across parallel consumers {#fluency-scalability}
- [Long-Running Tasks](../../themes/long-running-tasks.md) — Drain the queue with a pool of workers {#fluency-long-running-tasks}
- [Workload Composition](../../themes/workload-composition.md) — Turn a backlog into throughput by adding workers {#fluency-workload-composition}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) — Many consumers drain the leveling queue
- [Messaging Bridge](./messaging-bridge.md) — A bridge uses it to scale relaying across brokers
- [Publish-Subscribe](./pubsub.md) — Fan out to groups, share within a group
- [Idempotency](./idempotency.md) — Parallel consumers must handle redelivery
- [Fan-Out](./fan-out.md) — A queue per fan-out branch, each drained by a pool.
- [Dead Letter Channel](./dead-letter-channel.md) — A message that fails every attempt burns a pool slot on every pass until an attempt cap diverts it
- [Design to Scale Out](../../principles/scale-out.md) — Competing consumers is horizontal scale on the asynchronous path
- [Priority Queue](./priority-queue.md) — Split the pool per class when some work must clear before the rest
- [Sequential Convoy](./sequential-convoy.md) — Partition by category key when scaling out breaks the order a handler depends on
- [Resequencer](./resequencer.md) — Competing consumers give up message order, which a resequencer can rebuild afterwards
- [Polling Consumer](./polling-consumer.md) — Competing consumers often poll, so each worker takes work only when it has capacity
- [Web-Queue-Worker](../architecture/web-queue-worker.md) — The worker tier is the usual home for this: one queue, many identical consumers.
- [Producer-Consumer](../concurrency/producer-consumer.md) — The in-process base shape the competing workers share.
- [Splitter](./splitter.md) — A splitter is what turns one big message into the many that a pool can share.
- [Sweeper](../distributed/coordination/sweeper.md) — When the queue is a table, no broker returns an expired claim. A sweeper can, or the claim query itself.
- [Backpressure](../concurrency/backpressure.md) — A bigger pool raises the drain rate; backpressure still caps intake when the pool cannot keep up.
- [Big Compute](../architecture/big-compute.md) — Batch pools use it to spread tasks over compute nodes
- [Pipe-and-Filter](../architecture/pipe-filter.md) — Each consumer can be one copy of a pipeline filter scaled out
- [Thread Pool](../concurrency/thread-pool.md) — A thread pool is the in-process form of competing consumers
- [Microservices Design](../../themes/microservices-design.md) — How a service drains work another service queued
- [Autoscaling](../distributed/routing/autoscaling.md) — Size the pool from queue depth automatically
- [Message Router](./message-router.md) — Running several router copies on one channel is a use of competing consumers

**Requires**

- [Message Queue](./message-queue.md) — Needs a queue to read from: the copies of the worker all pull from one shared queue
- [Stateless Service](../distributed/routing/stateless-service.md) — Copies must be stateless so any one takes any message

**Prevents**

- [Busy Front End](../../hazards/busy-front-end.md) — Gives offloaded work a throughput dial that does not touch the request path
- [Head-of-Line Blocking](../../hazards/head-of-line-blocking.md) — Competing consumers mean a stuck item holds one worker, not the whole lane.
- [Monolithic Persistence](../../hazards/monolithic-persistence.md) — Replaces a polled jobs table, whose idle workers load the shared database with reads

**Exposed to**

- [Poison Message](../../hazards/poison-message.md) — Can fall into poison message when each redelivery ties up a worker and repeats the failure

**Demonstrated by**

- [Web Crawler](../../designs/web-crawler.md) — many stateless consumers draw from one queue, balancing load and surviving individual worker crashes
- [Facebook News Feed](../../designs/fb-news-feed.md) — scaling worker count against queue depth is exactly the competing-consumers throughput lever
- [LeetCode](../../designs/leetcode.md) — bursty grading work is spread across many identical workers draining one shared queue
- [YouTube](../../designs/youtube.md) — central processing unit (CPU)-bound transcode work fanned out across many equivalent consumers is the pattern in action
- [ChatGPT](../../designs/chatgpt.md) — pull-based workers draining a single queue is exactly how competing consumers scales throughput across a worker pool
- [Job Scheduler](../../designs/job-scheduler.md) — execution throughput to 10k/sec comes from many consumers pulling off one queue in parallel
- [Instagram](../../designs/instagram.md) — fan-out on write is drained by a worker fleet off one queue, so one author's post spreads across machines in jobs of 10,000 followers
- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — a claim whose lease turns a crashed consumer into the same case as an exhausted retry

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — The managed broker handles lease and redelivery.
- [Message brokers & streams](../../comparisons/message-brokers.md) — How each broker product shapes the consumer-scaling story.

<!-- relationships:end -->
