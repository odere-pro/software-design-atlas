---
title: Dead Letter Channel
description: "Undeliverable messages land somewhere visible, not lost"
area: messaging
owner: Oleksandr Derechei
tags: [messaging, error-handling, isolation]
status: stable
aliases: [DLQ, dead letter queue, dead-letter topic, DLT, DLX, dead letter exchange, parking lot queue, poison queue]
solves: [one malformed message keeps getting redelivered and nothing behind it ever moves, my consumer crash-loops on the same record forever and I have to purge the whole queue, messages that fail just vanish and we only find out weeks later from an angry customer, I have no idea which orders failed to process or why, a single record with a bad schema takes down the worker every time it restarts]
asks: [How do I set aside a queue item after five failed attempts so someone can inspect and replay it?, What is the name for the side queue where a broker puts things a consumer gave up on?, "Where should a job go when it keeps failing, so the others can carry on and nobody forgets it?", What should we alert on and fix before redriving events that exhausted maxReceiveCount or were rejected without requeue?]
favourite: true
---

# Dead Letter Channel

Undeliverable messages go to a channel of their own, so they are not lost and do not block the queue behind them. A person, or an automated repair, can then see exactly what failed and why.

## What it is
<!--meta block=description-->

A **dead-letter channel** is a side channel for a message the system cannot deliver or process. Its retries ran out, its time-to-live expired, a queue limit was hit, or a consumer rejected it. It is kept off the main path, so the queue keeps moving and a person can inspect and replay it after the fix. SQS (Simple Queue Service) and RabbitMQ route it natively, but only RabbitMQ records the reason (an `x-death` header); on SQS, the consumer logs it.

## Explained
<!--meta block=explain-->

A dead-letter channel is a side queue for a message the consumer cannot process after a set number of attempts. The main queue keeps moving, and the failed message waits in the side queue for a person to inspect. Its error travels with it only when the consumer or the broker attaches it. Without a side queue you have two bad options. You drop the message and learn of it from an angry customer, or you retry it forever while every message behind it waits. Choose it when some failures are permanent, such as a field the consumer cannot read, and silent loss is not acceptable.

- **Unwatched queue.** A side queue nobody watches only hides the loss, so name an owner and alert on depth and oldest-message age.
- **Blind replay.** Replaying before finding the cause fails again, so fix it first and make consumers safe to run twice.
- **Early dumping.** With no retry stage or a limit of one, messages that would have worked land there; cap attempts above one, add a delay.

**Example.** One consumer reads 200 orders a minute. One order has a date it cannot parse. Retried in place forever, it blocks the queue, and after 1 hour 12,000 orders are waiting behind it. Set a cap of 5 attempts, with waits of 1, 2, 4 and 8 seconds between them. The bad order then moves to the dead-letter queue about 15 seconds after its first failure, and the other 200 a minute keep flowing. The cost is the follow-up. An alert fires when the side queue holds anything older than 15 minutes, and someone fixes the date handling and replays that one order.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does a message go that will never process? Step 4 takes it out of the hot path instead of dropping it, so the queue keeps moving and the message is still there at step 5 for someone to fix."
flowchart LR
    P["Producer"]:::ext
    subgraph Hot["The hot path — one message must not block it"]
        Q[("Main channel")]
        C["Consumer"]
    end
    D["Downstream"]:::ext
    DLQ[("Dead letter channel")]
    OP["Operator"]:::ext
    P -->|"1 send"| Q
    Q -->|"2 deliver"| C
    C -->|"3 processed"| D
    C -->|"4 after N attempts, divert with the failure reason"| DLQ
    DLQ -->|"5 alert and inspect"| OP
    OP -->|"6 fix the cause, replay"| Q
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **[Retry with Backoff](../distributed/resilience/retry-backoff.md), then dead-letter** — Exhaust a bounded retry policy first, so only failures that survive every attempt get diverted. Retry absorbs transient errors; the channel catches the rest.
- **Per-reason quarantine** — Route to separate dead-letter channels by failure category, such as schema violation, business rule or timeout. Each category then gets its own repair path instead of one mixed pile.
- **Broker-native redrive** — SQS redrive policies move a message after a receive count, with no routing code of your own. RabbitMQ's `x-dead-letter-exchange` does so on rejection, time-to-live (TTL) expiry, a full queue or a delivery limit. A RabbitMQ rejection is still your consumer's `basic.reject` or `basic.nack` with `requeue=false`. Kafka has no broker feature: the client writes the dead-letter topic, through Kafka Connect, Kafka Streams' `errors.dead.letter.queue.topic.name` (since 4.2) or Spring Kafka's `DeadLetterPublishingRecoverer`.
- **[Idempotent](./idempotency.md) replay** — The producer gives each message a stable key, and the consumer records each finished step under it from the first run. A replay then skips the steps already done. A key first added at replay protects nothing, because the first run never recorded it.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Undeliverable messages stay visible and inspectable instead** of being silently dropped.
- **Keeps the main channel flowing** — with a bounded retry in front, one poison message cannot block every message behind it (ordered groups aside).
- **Gives operators a concrete replay point**: once the cause is fixed and consumers are idempotent, requeue the message.
- **Concentrates failure signal in one place**, which makes alerting and metrics straightforward.

### Cons
<!--meta polarity=con-->

- **Another channel to monitor** — dead letters that nobody watches just accumulate and go stale. Alert on depth and on the age of the oldest message, or you have moved the loss rather than stopped it.
- **No ordering guarantee** once a message is pulled from the main flow and replayed later. If order carries meaning, quarantine the whole key rather than the one message.
- **Blind replay without root-cause analysis** just reproduces the same failure a second time.
- **Adds moving parts**: routing rules, a retention policy, and a remediation process someone must own.
- **Replaying a message that was half processed** the first time re-applies its side effects. The replay path needs [idempotent](./idempotency.md) consumers before it is safe to use.
- **Without a bounded** [retry](../distributed/resilience/retry-backoff.md) in front of it, the channel fills with messages that would have succeeded on the next attempt. The permanent failures are then hard to find among them.
- **A cap on receives counts every receive**, not only failures. A visibility timeout shorter than the processing time can therefore send healthy messages to the dead-letter channel.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Consumers can permanently fail on some messages** — malformed payloads, unknown message types, schema drift.
- **One bad message must not be allowed** to block or repeatedly crash the consumer behind it.
- **Failures need to be visible** to a human or an alerting system, not silently discarded.

### Avoid when
<!--meta polarity=avoid-->

- **Every failure is genuinely transient** and a bounded [retry](../distributed/resilience/retry-backoff.md) already resolves it.
- **There is no process or owner** to triage the channel — messages pile up there and nobody reads them.
- **Occasional message loss is acceptable and cheaper** than building the remediation tooling.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Cap attempts at five, then divert the order.** — A consumer reads 200 orders a minute, and one carries a date it cannot parse. Leave a delay between attempts. After the fifth failure the consumer moves the order to the dead-letter queue with its error. The rest keep flowing instead of 12,000 piling up in an hour. Alert when the side queue holds anything older than 15 minutes, so a person fixes the date handling and replays that one order.
- **Split dead letters by failure reason.** — Route schema violations, business-rule rejections and timeouts to separate dead-letter channels. Each category then gets its own owner and its own fix. One mixed pile forces whoever triages it to sort every message by hand.
- **Give each message its idempotency key at creation.** — An order that failed halfway may already have charged the card. The consumer sends the key with the payment call and records each finished step under it, from the first run. A replay then skips the charge and goes on to shipping. A key first added at replay is too late: the first run never recorded it. Test it: fail an order after the charge, replay it twice, count one charge.
- **Quarantine the whole key when order carries meaning.** — Messages for one account must apply in sequence. If you move only the failing one, later messages for that account run ahead of it. Divert every message for that key until the failure is fixed. Other keys keep flowing, and the account replays in its original order.

### Bad
<!--meta polarity=bad-->

- **A dead-letter queue nobody watches.** — The broker diverts failed messages, but no one owns the queue. No alert fires on its depth or on its oldest message. Weeks later a customer reports a missing order, and the message has aged past retention. You moved the loss out of sight instead of stopping it. Name an owner and alert on depth and oldest-message age.
- **A receive limit of one with no retry stage.** — Every brief network error or slow dependency sends a message straight to the dead-letter channel. The channel fills with messages that would have succeeded on the next attempt. The few broken messages are hard to find among them, so people stop looking. Put a bounded retry with a delay in front.
- **Replaying the whole queue before finding the cause.** — An operator requeues every dead letter the moment the alert fires. The unchanged consumer fails on them again, so they return to the side queue, and the burst lands on top of live traffic. Half-processed messages apply their side effects twice. Fix the cause, make the consumer safe to run twice, then replay in small batches while watching replay success rate.
- **A visibility timeout shorter than the processing time.** — The receive cap counts every receive, not only failures. When a slow but healthy message outlives its visibility timeout, the broker hands it out again and the count climbs. After enough receives the message lands in the dead-letter queue although nothing was wrong with it. Set the timeout above the longest normal processing time.

## Use cases
<!--meta block=usecases-->

- **A producer changes its schema without warning.** — Consumers suddenly meet payloads they cannot decode. Divert those messages with their decode error, so the consumer keeps processing the valid ones and the team sees exactly which payloads broke.
- **A router receives a message no rule matches.** — Make the dead-letter channel the router's default branch. An unmatched or malformed message then lands somewhere visible instead of vanishing or being forced down the wrong route.
- **A pool of workers shares one queue.** — A message that crashes its worker returns to the queue and crashes the next worker in turn. A receive cap with a dead-letter channel stops that message circulating through the whole pool.
- **A video transcode job crashes the worker every time.** — A corrupt upload will never transcode, however often you retry it. Quarantine the job for inspection, so the other uploads keep moving through the pipeline.
- **A batch is split into items and one item fails.** — Divert the failing item alone, with its error. The rest of the batch completes, and you fix and replay one item instead of rerunning the whole batch.
- **A Kafka Connect sink meets records it cannot convert.** — Set errors.tolerance=all and errors.deadletterqueue.topic.name. Failing records go to that topic instead of failing the task. Turn on errors.deadletterqueue.context.headers.enable so each record carries why it failed.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — parking a KYC task that ran out of attempts"
interface Task {
  id: string;
  flowId: string;
  type: "verify_id" | "check_list" | "deliver_webhook";
}

const MAX_ATTEMPTS = 5;

async function runTask(task: Task): Promise<void> {
  // start() adds 1 to the stored count before the work, so a run that kills its worker counts too.
  // A sweep sets a task back to pending when the lease of its worker runs out.
  const attempt = await tasks.start(task.id);
  if (attempt === null) return;                  // not pending: running elsewhere, done or parked
  if (attempt > MAX_ATTEMPTS) return park(task, "the last attempt gave no result");
  try {
    await handle(task);                          // e.g. call idVendor
    await tasks.complete(task.id);
  } catch (err) {
    if (attempt === MAX_ATTEMPTS) await park(task, String(err));
    else await tasks.retryLater(task.id);        // back to pending after a backoff
  }
}

// 'dead' is a parking state, not a delete: the row keeps its flow_id and last error.
// Once the cause is fixed, an operator resets the count and runs it again.
async function park(task: Task, reason: string): Promise<void> {
  await db.tx(async (tx) => {                    // all or nothing: after a crash, the sweep brings the task back
    await tasks.park(tx, task.id, { reason, at: new Date() });
    await flows.transition(tx, task.flowId, "dead");
    // a relay reads the outbox after the commit and sends each event, the alert included
    await outbox.append(tx, task.flowId, { type: "operator.alert", taskId: task.id });
    if (task.type !== "deliver_webhook") {       // a failed webhook must not queue another webhook
      await outbox.append(tx, task.flowId, { type: "verification.failed" });
    }
  });
}
```

## In the wild
<!--meta block=wild-->

- **Amazon SQS redrive policy** — since 2014; moves a message to the dead-letter queue after `maxReceiveCount` receives; a redrive moves it back. {#wild-sqs-redrive}
- **RabbitMQ dead-letter exchanges** — current; `x-dead-letter-exchange`, with an optional `x-dead-letter-routing-key`, republishes a dead message and adds an `x-death` header recording why. {#wild-rabbitmq-dlx}
- **Kafka Connect** — since Kafka 2.0 (2018), sink connectors only; `errors.deadletterqueue.topic.name` sends records failing conversion or transformation to a topic. {#wild-kafka-connect-dlq}
- **Azure Service Bus dead-letter subqueue** — current; every queue and subscription has one, and a message moves there after `MaxDeliveryCount` deliveries, 10 by default. {#wild-azure-service-bus-dlq}
- **Google Cloud Pub/Sub dead-letter topics** — current; a subscription forwards a message to a separate topic after its max delivery attempts, 5 to 100. {#wild-pubsub-dead-letter-topics}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Max delivery attempts** — The receive or redelivery count after which a message goes to the dead-letter channel (SQS maxReceiveCount, broker delivery-limit). There is no universal default. Pick a count whose retries, with the delay between them, outlast the transient outages you expect. Only persistent failures then reach the channel.
- **Dead-letter retention** — How long a dead letter is kept before the broker deletes it (SQS MessageRetentionPeriod, RabbitMQ x-message-ttl). On SQS standard queues the clock counts from when the message first entered the source queue. On SQS first-in-first-out queues it restarts when the message reaches the dead-letter queue.
- **Redrive / replay policy** — The mechanism and batch size for moving messages back to the source once the cause is fixed (SQS redrive-to-source). Size the batch and rate to leave headroom over live traffic, and ramp up while watching replay success rate and consumer lag.
- **Per-reason routing** — Each extra channel needs its own alert and owner, so split only where remediation differs.

### Signals to watch
<!--meta polarity=signal-->

- **Dead-letter depth** — Message count in the channel — the headline health signal; sustained growth means failures are accumulating faster than they are triaged.
- **Age of oldest dead letter** — How long the oldest quarantined message has waited — a proxy for triage backlog and for retention running out.
- **Dead-letter arrival rate** — Messages entering the channel per interval; a sharp spike points to a shared cause. Examples are a bad deploy, a schema change or a downstream outage.
- **Replay success rate** — How many redriven messages complete on the second pass; a low rate says the root cause was not actually fixed.

### Failure modes under load
<!--meta polarity=failure-->

- **Retention shorter than triage** — A retention window below the realistic time-to-fix deletes quarantined messages before the cause is diagnosed and they can be replayed.
- **Redrive storm** — Replaying a large backlog in one batch sends every stored failure back through the consumers at once, on top of live traffic.

### Readiness checklist
<!--meta polarity=check-->

- Depth and oldest-message age are alerted on, and the alert has a named owner
- The retention window is longer than your measured time-to-diagnose. Where the expiry clock counts from the original enqueue time, it is longer than the source queue's retention plus that time-to-diagnose
- Consumers on the replay path are idempotent, verified by replaying the same message twice
- Failure context — reason, attempt count, timestamp — travels with each dead-lettered message, or is logged under its message id
- A replay has been rehearsed outside an incident, so nobody first learns the redrive command during one

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Resilience](../../themes/resilience.md) — Quarantine what can't be processed {#fluency-resilience}
- [Long-Running Tasks](../../themes/long-running-tasks.md) — Quarantine messages that keep failing {#fluency-long-running-tasks}
- [Data Platform](../../themes/data-platform.md) — Park the message that will never succeed {#fluency-data-platform}
- [Operating a Live System](../../themes/operating-a-live-system.md) — A manual operation designed for on purpose {#fluency-operating-a-live-system}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Retry with Backoff](../distributed/resilience/retry-backoff.md) — Exhausted retries go to the dead-letter channel
- [Messaging Bridge](./messaging-bridge.md) — A bridge parks per-message rejections here
- [Idempotency](./idempotency.md) — Dedupe redeliveries; divert true failures
- [Sweeper](../distributed/coordination/sweeper.md) — without a broker to provide one, the dead state is a column and a sweep is what moves work into it
- [Content-Based Router](./content-based-router.md) — The default branch of a router: unmatched or malformed messages land here
- [Fail Fast](../../principles/fail-fast.md) — Gives the fast failure somewhere visible to land
- [Publish-Subscribe](./pubsub.md) — Each subscription gets its own dead-letter destination, not one shared per topic
- [Competing Consumers](./competing-consumers.md) — The cap is what stops a poison message circulating through the whole pool
- [Message Encoding](./message-encoding.md) — An undecodable payload is the most common thing a dead-letter channel catches
- [Compensating Transaction](../distributed/resilience/compensating-transaction.md) — Holds failed compensations, so a half-undone saga waits for manual handling instead of failing silently
- [Message Router](./message-router.md) — Unroutable messages arrive from the router's no-match path.
- [Message Translator](./message-translator.md) — Unconvertible messages arrive here from a translator.
- [Splitter](./splitter.md) — Isolated per-item failures from a split are what it receives.
- [Recipient List](./recipient-list.md) — A recipient list's empty result is a message nobody will see, so it lands here.
- [Resequencer](./resequencer.md) — The record of a gap that never fills lands here, so the resequencer can release the rest
- [Polling Consumer](./polling-consumer.md) — A polling consumer is where the redelivery loop starts; this channel catches the message at the attempt cap.
- [Content Enricher](./content-enricher.md) — Messages an enricher cannot complete arrive here
- [Routing Slip](./routing-slip.md) — A slip route's failed step is a source of dead letters
- [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) — A leveling queue's redelivery loop ends here once a message reaches its attempt cap.
- [Message brokers & streams](../../comparisons/message-brokers.md) — Every broker compared on message-brokers needs a dead-letter destination for messages that keep failing.
- [Outbox](../distributed/coordination/outbox.md) — Parked outbox rows are a common source
- [Pipe-and-Filter](../architecture/pipe-filter.md) — Pipeline stages use it to set a poison record aside so the run continues
- [Message Flow](../../themes/message-flow.md) — The routing, slip and aggregation steps on a channel send it what they cannot deliver or complete.
- [Aggregator](./aggregator.md) — Holds the groups an aggregator timed out or evicted at its ceiling
- [Claim Check](./claim-check.md) — A claim-check message whose payload was swept can be dead-lettered by its key and replayed once the store recovers
- [Actor Model](../concurrency/actor-model.md) — Actor runtimes route undeliverable messages to one
- [Fan-Out](./fan-out.md) — Fan-out gives every branch its own dead-letter queue.

**Enables**

- [Sequential Convoy](./sequential-convoy.md) — Somewhere for the message that is holding up an entire ordered group

**Requires**

- [Message Queue](./message-queue.md) — Needs a queue to divert to, since it is a side queue for messages that keep failing

**Prevents**

- [Poison Message](../../hazards/poison-message.md) — The dead letter channel exists to hold the messages that always fail.
- [Head-of-Line Blocking](../../hazards/head-of-line-blocking.md) — A dead-letter channel moves a repeatedly failing head aside so the lane keeps moving.
- [Unbounded Queue](../../hazards/unbounded-queue.md) — Moves a poison message aside so the queue behind it drains

**Demonstrated by**

- [Web Crawler](../../designs/web-crawler.md) — messages that repeatedly fail are shunted aside so they stop blocking the pipeline
- [Job Scheduler](../../designs/job-scheduler.md) — poison jobs are quarantined for inspection so the main execution pipeline keeps flowing
- [YouTube](../../designs/youtube.md) — The poison transcode job is the classic dead-letter case
- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — dead-lettering applied at two scales — a task out of attempts and a whole delivery lane

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — Managed brokers ship this as a per-queue setting.

<!-- relationships:end -->
