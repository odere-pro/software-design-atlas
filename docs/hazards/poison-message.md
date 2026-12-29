---
title: Poison Message
description: "One message that fails its consumer on every attempt, so each retry blocks an ordered queue or wastes a worker"
area: hazards
owner: Oleksandr Derechei
tags: [messaging, error-handling, backpressure]
status: stable
aliases: [poison pill, poisoned message, stuck message, bad message, redelivery loop, dead letter loop, message that keeps failing]
solves: [one message keeps failing with the same error every few seconds and the queue behind it is not moving, the oldest message in the queue gets older while the worker logs the same exception again and again, a consumer crashes or runs out of memory each time it picks up one particular message, retries never end for one bad message and they keep using worker capacity that good messages need]
asks: [How do I stop a malformed event from being redelivered forever and holding up everything after it?, "What do you call a queue item that can never succeed because its content is broken, however often you try?", One broken item keeps coming back and nothing after it gets done; what is going on?, A null field makes our consumer throw at the same partition offset and lag climbs; when should we park it?]
---

# Poison Message

A poison message is one message that fails its consumer on every attempt. Without an attempt limit, the broker keeps redelivering it, and it blocks the queue or uses capacity on attempts that cannot succeed.

## What it is
<!--meta block=description-->

A poison message fails because of its content, such as a malformed date or a missing field, not because of a brief outage. You see one message id fail with the same exception every few seconds. An ordered queue stops behind it; in a worker pool, depth barely moves. The defining trait is that retrying cannot help, because the fault stays until someone changes the message or the code. Without an attempt limit, the retries go on.

## Explained
<!--meta block=explain-->

The consumer throws on a date the parser rejects or a field the code assumes is there. The broker sees no acknowledgement, so it delivers the message again. A failure from a brief outage clears on retry, but this one does not. Each retry takes a worker, and in an ordered queue the messages behind it wait. The worst form crashes the whole consumer process, so its error handling never runs. The cure is to park the message: move it to a separate queue, the dead letter channel, where a person can inspect it. Park it on the first try when the error is permanent, like a parse failure. Put an attempt limit on everything else. Alert on parked messages, and on one message id that reaches its third delivery.

**Example.** A payments partition takes 400 messages a second, in order, and its consumer can process 500. One message has a null amount, and the consumer throws on it and retries every 5 s. With no attempt limit, 240,000 messages wait behind it after 10 minutes. With a limit of 5 attempts, the fifth fails at 20 s and the consumer parks the message. By then 8,000 messages wait, and the spare 100 a second clears them in 80 s. These payments are independent, so parking one breaks no order that matters. An alert on the parked message pages the owner. A consumer that classifies the null as a validation error parks it on the first try.

## How it happens
<!--meta block=causes-->

It starts with a default that is right most of the time: a failed message goes back on the queue and is tried again. That works when the cause is a brief outage. Nothing in that loop tells a permanent failure from a brief one. A message that can never succeed is retried at the same pace as one that will succeed in a second.

```mermaid caption="Why does one bad message never leave? Each failed attempt returns it to the queue, and nothing counts the attempts or tells a permanent failure from a brief one."
flowchart LR
    Q["Queue"] -->|"deliver"| C["Consumer"]
    C -->|"throws, no ack"| R["Broker requeues"]
    R -->|"redeliver after a timeout"| Q
    C -->|"same error each time"| L["Error log fills"]
    Q -.->|"wait behind it, if ordered"| M["Healthy messages"]
```

- Retry on every error with no limit, so a permanent failure and a transient one get the same treatment.
- No step that classifies errors, so nothing moves aside a malformed payload that fails parsing every time.
- Messages accepted without checks at the producer or the edge, so a bad payload enters the queue with no schema or type validation.
- A schema or code change on one side of the queue. Old messages become unreadable, or old consumers cannot read new ones during a rollout.
- A broker that does not count deliveries, or that cannot move a message aside. A Kafka consumer group keeps no delivery count. Share groups, production-ready since Kafka 4.2 in 2026, count per record.
- A consumer that the message crashes, for example by using all its memory, so no code runs that can give up on it.
- Ordered delivery from a single partition or queue, where the consumer cannot skip the failing message without breaking the order.

## What it costs
<!--meta block=cost-->

- **Everything behind it waits.** In an ordered queue or a Kafka partition, the consumer cannot move past the failing message. One bad record stops that whole stream.
- **Capacity is wasted on a sure failure.** Each redelivery takes a worker, and the retries compete with good messages for it.
- **One error fills the logs.** The same exception can repeat thousands of times a day, which hides other errors and uses log storage.
- **Retries add load to dependencies.** If the handler calls another service before it fails, each attempt calls it again. Many poison messages together can feed a [retry storm](./retry-storm.md).
- **The backlog keeps growing.** Producers keep writing while an ordered stream is stuck, and an [unbounded queue](./unbounded-queue.md) fills memory or disk until it fails too.
- **Recovery needs a person.** Someone must read why it fails, fix the code or the data, and replay the message. To discard it instead can lose a real order.

One small, fixable fault in a payload can stop a whole ordered stream. With no attempt limit, the outage lasts until someone notices and acts.

## Getting out
<!--meta block=mitigation-->

Count attempts and stop at a limit; 3 to 5 is common. At the limit, move the message to a [dead letter channel](../patterns/messaging/dead-letter-channel.md) with the attempt count. Log each error with the message id, because not every broker stores the error with the message. The main queue moves on, and the message waits where a person can inspect it. Make the consumer [idempotent](../patterns/messaging/idempotency.md) from the start, because each redelivery can repeat a partial write. Set the redelivery timeout above your longest normal processing time, or slow healthy messages reach the limit too.

Let the broker count, because a count in the consumer's memory is lost in a crash. Then check which failures your broker counts, and what it does at the limit. SQS (Simple Queue Service) moves the message after `maxReceiveCount` receives, but only if you configure a dead-letter queue. Azure Service Bus moves it to a built-in dead-letter queue when `MaxDeliveryCount` is exceeded, 10 by default. A RabbitMQ quorum queue drops it at `delivery-limit`, 20 by default since 4.0, unless you configure a dead letter exchange. A Kafka share group skips the record after 5 attempts, and by default parks it nowhere. Have your consumer park it on the last attempt, without running the handler. A crash adds an attempt to every message the consumer held. After a crash, take one message at a time until the bad one is parked.

A Kafka consumer group keeps no count, so store one yourself. Write and commit the attempt number before the handler runs, or a crash loses it. When the stored number is at the limit, park the message without running the handler.

Then tell the two kinds of failure apart. A parse or validation error is permanent until the message or the code changes, so park the message on the first attempt. A timeout or a 503 from a dependency is transient, so retry it with [backoff](../patterns/distributed/resilience/retry-backoff.md) before giving up. When many messages fail on the same dependency, pause the consumer, or the limit parks healthy messages too.

Where order matters, parking one message lets the later messages for its key run ahead, so park the whole key. The consumer must do it, at once on a permanent error, or on the last delivery the broker allows, without running the handler. Save the key as parked in a durable store, then move all its messages aside. After the fix, process them in order straight from the side queue until none is left for that key. Pause the key's consumer while you check this and unmark the key.

Prevent the next one. Validate against a schema where the message enters, so the producer refuses most bad data before it reaches the queue. Version formats under a compatibility rule that a schema registry checks, as [message encoding](../patterns/messaging/message-encoding.md) describes, so old readers keep working through a rollout.

Page a person when the dead letter channel holds any message. To catch a message earlier, log its id and delivery count before the handler runs, and alert when one id reaches its third delivery. Alert also when the oldest message is older than your users can accept. On an SQS standard queue, the oldest-message age leaves out a message received three or more times. Give the dead letter channel an owner, and keep its messages for longer than the owner needs to act. On an SQS standard queue, count that time from when the message was first sent. After the fix, replay the other dead letters into the main queue. The consumer must be idempotent here too, so a message that half succeeded before cannot apply twice.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Count attempts outside the consumer** — Let the broker count deliveries, because a message that crashes the consumer also wipes a count held in memory. Configure the move, so that after 5 attempts the message goes to a [dead letter channel](../patterns/messaging/dead-letter-channel.md). The cost: the parked message waits until someone fixes and replays it.
- **Park permanent errors on the first try** — Classify the exception before you retry. A null amount or a date the parser rejects fails on every delivery, so send it to the dead letter channel at once. Retry only transient failures, with [backoff](../patterns/distributed/resilience/retry-backoff.md). A validation error then costs one attempt instead of five, and no repeat dependency calls. The cost: a transient error you misclassify gets parked and needs a manual replay.
- **Make the consumer safe to run twice** — If a consumer writes part of a change before it throws, each redelivery can repeat that part. The replay after the fix can repeat it once more. Make the consumer [idempotent](../patterns/messaging/idempotency.md) from the start, so each message applies its change once. Without it, the retries and the replay write duplicate changes.
- **Validate at the producer and alert** — Reject a message with a missing field before it enters the queue, so no consumer sees it. Alert on any dead letter, on one message id that reaches its third delivery, and on the oldest-message age.

### Bad
<!--meta polarity=bad-->

- **Retry with no attempt limit** — The consumer throws on a null amount, and the broker redelivers it every 5 s without end. In an ordered partition, everything behind it waits. This is [head-of-line blocking](head-of-line-blocking.md) with a permanent cause. The queue stays blocked until a person acts.
- **Count attempts inside a consumer that crashes** — The consumer keeps its own attempt counter in memory and parks a message after 5 failures. A message that crashes the process wipes the counter too. The limit is never reached, and the message crashes each restarted consumer in turn. Let the broker count, or store and commit the attempt number before the handler runs.
- **Back off on a parse failure** — Backoff spaces out attempts, but it cannot repair a malformed date. Each retry still takes a worker, and repeats any dependency call made before the failure. Across many poison messages, that load feeds a [retry storm](retry-storm.md). The message fails the same way every time, so backoff only delays the parking. With no limit, the retries do not end.
- **Alert on queue depth alone** — In a worker pool, one message that fails every few seconds leaves depth nearly flat. A depth alarm stays quiet while the message takes a worker on every attempt. The oldest-message age can climb, but an SQS standard queue leaves this message out of it. Alert on one message id that reaches its third delivery.

## Use cases
<!--meta block=usecases-->

- **An ordered queue or single partition** — One bad message blocks every message behind it. In a [sequential convoy](../patterns/messaging/sequential-convoy.md), it blocks only its own group. Keep the attempt limit low, because every retry delay adds to that wait. Parking one message breaks the order for its key. Where that order matters, park the key's later messages too.
- **A pool of competing consumers** — In [competing consumers](../patterns/messaging/competing-consumers.md), each redelivery takes a worker and repeats the failure. Alert on one message id that reaches its third delivery, because queue depth barely moves.
- **A pub/sub subscriber** — A [subscriber](../patterns/messaging/pubsub.md) that keeps failing on one event gets it again until retention or the retry policy runs out. The event is then dropped. Give the subscription an attempt limit and a dead letter channel, so the event is parked, not lost.
- **A polling consumer over a task table** — A [polling loop](../patterns/messaging/polling-consumer.md) picks the failed task again after every attempt. Raise the attempt count when you claim the task, and commit it before the work runs, or a crash rolls it back. At the limit, move the task to a dead state, as the [persona identification](../designs/persona-identification.md) design does after 8 attempts.
- **A consumer that calls a dependency per message** — Each redelivery repeats the call if it comes before the failure. One bad message then adds steady load to a service that did not cause the failure. Park permanent errors on the first try to keep that load off.
- **A queue whose backlog has no cap** — Behind a stuck message in an ordered partition, the backlog grows with every second of retrying. It becomes an [unbounded queue](unbounded-queue.md). An attempt limit ends the wait, and spare consumer capacity then clears the backlog.

## In production
<!--meta block=wild-->

- **[Enterprise Integration Patterns](https://www.enterpriseintegrationpatterns.com/patterns/messaging/InvalidMessageChannel.html)** — Hohpe and Woolf, 2003; named the Invalid Message Channel, where a receiver moves a message it cannot process {#wild-eip-dead-letter-2003}
- **[Amazon SQS dead-letter queues](https://aws.amazon.com/about-aws/whats-new/2014/01/29/amazon-sqs-announces-dead-letter-queues)** — 2014; a redrive policy moves a message aside after `maxReceiveCount` receives {#wild-sqs-dlq-2014}
- **[incident.io outage](https://incident.io/blog/intermittent-downtime)** — 2022; one Pub/Sub event crashed the app each time it was redelivered, for 13 minutes of downtime {#wild-incident-io-2022}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Unbounded Queue](./unbounded-queue.md) — The backlog behind a stuck message grows until an unbounded queue fills memory.
- [Retry Storm](./retry-storm.md) — Each redelivery repeats any dependency call made before the failure, and adds to a retry storm.

**Often confused with**

- [Head-of-Line Blocking](./head-of-line-blocking.md) — A poison message is one common cause of a stuck queue head.

**Mitigated by**

- [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) — Move the message aside after a few attempts so the queue moves on.
- [Idempotency](../patterns/messaging/idempotency.md) — Redelivery and replay both need consumers that can take a message twice.
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Retry only transient failures, with backoff, and stop at a limit.
- [Message Encoding](../patterns/messaging/message-encoding.md) — A schema registry's compatibility check refuses a format change before it publishes messages no consumer can read

**Threatens**

- [Message Queue](../patterns/messaging/message-queue.md) — Any queue with redelivery and no attempt limit can hold one.
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — Each redelivery ties up a worker and repeats the failure
- [Sequential Convoy](../patterns/messaging/sequential-convoy.md) — Ordered processing makes one bad message block every later message in its group
- [Publish-Subscribe](../patterns/messaging/pubsub.md) — A subscriber that keeps failing on one event gets it again until retention or the retry policy runs out
- [Polling Consumer](../patterns/messaging/polling-consumer.md) — Without an attempt limit, the polling loop picks it up again after every failed attempt.
- [Persona Identification & Sanction Check](../designs/persona-identification.md) — worked example: a Postgres task table with attempts and a dead status parks the poisoned task after 8 attempts
- [Outbox](../patterns/distributed/coordination/outbox.md) — An ordered outbox relay can stall on one such row
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — Without an attempt limit, one bad message blocks an ordered queue, or keeps taking a worker in an unordered one
- [Content-Based Router](../patterns/messaging/content-based-router.md) — A router that cannot parse a body is where it blocks the queue

<!-- relationships:end -->
