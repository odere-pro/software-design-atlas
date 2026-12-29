---
title: Messaging & Eventing
description: "Queues, topics, event buses and streams — a queue is consumed, a stream is replayed"
area: capabilities
owner: Oleksandr Derechei
tags: [messaging, decoupling, asynchrony, cloud]
status: stable
aliases: [message brokers, eventing, queues and topics, pub/sub, message queue, event streaming, message bus]
solves: [I know the AWS queue service but not what it is called on Azure or Google Cloud, we cannot rebuild our report data because the queue deleted every message once it was read, the same order got processed twice even though the broker is fully managed, publishes started failing because the payload outgrew the message size limit, our messaging bill went up in step with every subscriber we added]
asks: ["How do I choose between a managed queue, a topic, an event bus and a stream for my cloud application?", "Which cloud services pass notes between programs, and what does each provider call its version?", What can I rent in the cloud to hold messages until my other program is ready for them?, "What are the Azure and Google equivalents of SQS, SNS, EventBridge and Kinesis, and how do retention and ordering differ?"]
---

# Messaging & Eventing

Four shapes of managed messaging: queue, topic, event bus and stream. The page covers what each shape is for, what each cloud calls it, and why a queue is consumed while a stream is only read.

## What the cloud gives you here
<!--meta block=description-->

Every cloud sells the same job here: a durable place to put a message. The sender and the receiver then need not be healthy at the same instant. It comes as a queue, a topic, an event bus or a stream. A queue is consumed and a stream is read. If you pick a queue for records you need again, you usually cannot replay them.

## Explained
<!--meta block=explain-->

A queue stores each message until a consumer acknowledges it or its retention ends. A stream keeps each record for a retention window. Pick the shape by who will read the records. A task with one owner goes on a queue and an announcement with many listeners goes on a topic. Rules that pick a target from what the event says belong on an event bus. If a reader you have not met yet may need the records, take a stream, because most queues delete a message once it is handled. A stream is an ordered log that readers move through at their own pace. The retention window limits how far back you can replay.

- **Duplicates are normal** Delivery is at least once by default. Check a deduplication key in a store you own, because a broker's window is bounded.
- **Strict ordering lowers throughput** Require it per key, not globally.
- **Fan-out often bills per delivery** One event to twenty subscriptions is then twenty deliveries. A stream billed by capacity avoids that, within read limits.
- **No broker joins your database transaction** Use an outbox, as choosing explains.

**Example.** An order service emits 1,000 events a day. A month later, analytics wants the last 30 days. Through a queue, every event was deleted once handled, so it gets 0 events. Through a stream with 7 days of retention it gets 7,000. With 30 days of retention it gets all 30,000. The cost is storage for 30,000 events, plus a consumer that must tolerate seeing any of them twice. Without a deduplication key, a crash before the consumer saves its position counts some orders twice.

## The capabilities
<!--meta block=capabilities-->

- **[Point-to-point queue](../patterns/messaging/message-queue.md)** — A durable line of work items. Each message goes to one consumer at a time and is deleted when that consumer acknowledges it. Adding consumers divides the backlog rather than duplicating the work.
- **[Publish-subscribe topic](../patterns/messaging/pubsub.md)** — A named channel that copies every published message to every subscription attached to it. Reach for it when the message is an announcement rather than a task, and the publisher must not learn who is listening.
- **[Event bus with content routing](../patterns/messaging/content-based-router.md)** — A topic with a matching engine in front of it. Rules read the event's attributes, and on some buses its body, and decide which targets receive it. A new consumer becomes a configuration change instead of a publisher deploy. The provider's own events, such as a file landed, are published there too.
- **Append-only stream with replay** — An ordered log of records, partitioned for throughput and retained for a set window. Every reader tracks its own position. Reach for it when a second reader may appear later, because the record survives being read.
- **Lease-based redelivery** — The broker hands a message to one consumer and hides it for a lease. When no acknowledgement arrives before the lease expires, the message returns to the queue. This is where at-least-once comes from: a consumer that dies before acknowledging sees the message again.
- **[Dead-letter destination](../patterns/messaging/dead-letter-channel.md)** — A separate queue or topic that receives a message once delivery has failed a set number of times. One poison message stops blocking the consumer and lands where you can read it.
- **[Subscription filters](../patterns/messaging/message-router.md)** — A predicate attached to a subscription so the broker delivers only the messages that match it. Your consumer no longer wakes for the rest. Some services still bill delivery of the messages a filter drops.
- **Ordering and deduplication modes** — Two opt-in guarantees. Ordering holds within one key, partition or session. Deduplication discards a republished message inside a bounded window. Some services join them; others set them separately or offer only ordering.
- **Delayed and scheduled delivery** — Publishing a message now that becomes visible to consumers only after a delay or at a chosen time. It covers retry backoff and reminders with no scheduler of your own. Check the longest delay first: one large provider's queue stops at 15 minutes.
- **Managed Kafka** — The Kafka protocol operated for you. A full managed Kafka keeps existing clients, connectors and stream-processing jobs working unchanged. A Kafka-compatible endpoint covers only the client protocol. Transactions and Kafka Streams can be preview features there, on the higher tiers only. Reach for it when portability means the client library; the topic and partition layout stays yours.
- **Stateful workflow orchestration** — A managed state machine that calls services in order, waits, retries and runs compensating steps. The provider persists the position of every run. Reach for it when the coordination must survive a restart: a [saga](../patterns/distributed/coordination/saga.md) becomes a definition the provider runs, not retry code. Some providers also sell a short-run mode that can run the same flow twice, so check which mode you create.
- **Device-facing broker** — A broker that speaks Message Queuing Telemetry Transport (MQTT) over long-lived connections. It is sized for many small clients that connect intermittently, not for a few servers. It carries an identity and credentials for each device, which you otherwise build and rotate yourself.

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS | Azure | Google Cloud | Open source |
| --- | --- | --- | --- | --- |
| Point-to-point queue | Amazon SQS | Azure Service Bus queues; Azure Queue Storage for basic work queues | Pub/Sub with one pull subscription; Cloud Tasks for HTTP task dispatch | [RabbitMQ](../comparisons/message-brokers.md) |
| Publish-subscribe fan-out | Amazon SNS | Azure Service Bus topics, not on the Basic tier | Pub/Sub | RabbitMQ, NATS JetStream |
| Event bus with content routing | Amazon EventBridge | Azure Event Grid | Eventarc, on event attributes only, not the payload | Knative Eventing, on event attributes only |
| Append-only stream with replay | Amazon Kinesis Data Streams | Azure Event Hubs | Managed Service for Apache Kafka; Pub/Sub with topic retention and seek | Apache Kafka |
| Dead-letter destination | SQS and SNS dead-letter queues | Service Bus dead-letter queue | Pub/Sub dead-letter topic | RabbitMQ dead-letter exchanges |
| Ordered delivery | SQS FIFO queues | Service Bus sessions, not on the Basic tier | Pub/Sub ordering keys | Kafka partitions |
| Filtering on the subscription | SNS filter policies, on attributes or the body | Service Bus subscription rules, on properties only | Pub/Sub subscription filters, on attributes only | RabbitMQ bindings |
| Delayed and scheduled delivery | Amazon EventBridge Scheduler; SQS delay queues and message timers up to 15 minutes | Service Bus scheduled messages | Cloud Tasks schedule time, up to 30 days | Apache Artemis scheduled messages |
| Delivery to an HTTP endpoint you own | EventBridge API destinations | Event Grid webhook subscriptions | Pub/Sub push subscriptions | Knative Eventing |
| Enterprise broker: sessions, transactions, Java Message Service (JMS) | Amazon MQ with the ActiveMQ engine, or RabbitMQ 4 for JMS without XA transactions | Azure Service Bus; JMS 2.0 needs the Premium tier | no first-party equivalent | Apache Artemis |
| Managed Kafka | Amazon MSK | Event Hubs Kafka endpoint: the client protocol only, not on the Basic tier | Managed Service for Apache Kafka | Apache Kafka |
| Stateful workflow orchestration | AWS Step Functions | Azure Durable Functions, Logic Apps | Workflows | [Temporal](../comparisons/workflow-orchestrators.md) |
| Device-facing MQTT broker | AWS IoT Core | Azure Event Grid MQTT broker; Azure IoT Hub, not a full MQTT broker | no first-party equivalent | Eclipse Mosquitto, EMQX (source-available) |
| Mobile push notification | Amazon SNS mobile push | Azure Notification Hubs | Firebase Cloud Messaging | Gorush |
| Transactional email | Amazon SES | none for new customers: Azure Communication Services Email closed to them on 23 October 2026 and retires on 30 September 2028 | no first-party equivalent | Postfix |
| Message routing and transformation flows | AWS Step Functions, Amazon EventBridge Pipes | Azure Logic Apps | Application Integration | Apache Camel, Spring Integration |
| Change data capture | AWS DMS; DynamoDB Streams for DynamoDB tables | Azure Cosmos DB change feed, for Cosmos DB only, without deletes by default; Azure SQL change event streaming, in preview | Datastream, to BigQuery or Cloud Storage, not to a broker | Debezium |
| Event store database | no first-party equivalent | no first-party equivalent | no first-party equivalent | KurrentDB (source-available) |
| Schema registry | AWS Glue Schema Registry | Azure Schema Registry in Event Hubs | Pub/Sub schemas, for Pub/Sub only; the Managed Service for Apache Kafka registry is in preview | Apicurio Registry |

## Choosing between them
<!--meta block=choosing-->

Ask one question before you compare products: will a reader you have not met yet need these records? If it might, you need retention, which lets a consumer written later start from an earlier point. A stream is the shape built for that, and some topics and buses now offer replay as an option. If it will not, ask a second question: is this message a task with exactly one owner, or an announcement with an audience?

| If you need… | Choose | Because |
| --- | --- | --- |
| Each job handed to one free worker | Queue | The acknowledgement deletes the message, so [competing consumers](../patterns/messaging/competing-consumers.md) divide the backlog instead of repeating it |
| Several unrelated services to react to one fact | Topic | Every subscription gets its own copy, and the publisher never learns who is listening |
| To route on what is inside the message | Event bus whose rules can read the body, such as EventBridge or Event Grid. On Google Cloud, a Pub/Sub message transform on the subscription can filter on the body | The matching rules live in the bus, so a new consumer is configuration rather than a publisher deploy |
| To feed history into a consumer that does not exist yet | Stream | Records survive being read, and each reader keeps its own position in the log |
| To absorb a burst your database cannot take | Queue in front of the workers | [Load leveling](../patterns/distributed/resilience/load-leveling.md) lets work arrive faster than the workers process it, for a while |
| Per-customer order, at volume | Stream partitioned by customer, or a queue with one message group, session or ordering key per customer | Order holds within one key while other customers proceed in parallel. One global order does not scale |
| Somewhere for messages that keep failing | Dead-letter destination | One poison message stops blocking the consumer and becomes a thing you can inspect and replay |

By default the broker gives you at-least-once delivery, and you still owe idempotency. A consumer that completes its work and dies before acknowledging is handed the same message again. Give every message a stable key, and check the keys you have applied before you act. Record the key and the change in one transaction, or a crash between them repeats or loses the change. A broker's own deduplication window is bounded. It is 5 minutes on SQS (Simple Queue Service) FIFO (first in, first out). On Service Bus it is 10 minutes by default and 7 days at most. Your retries, replays and redeployments can arrive after it closes. See [idempotency](../patterns/messaging/idempotency.md).

No broker joins your database transaction, so a state change plus a publish is two operations that can disagree. If you commit the row and crash before the publish, nothing downstream hears about it. Write the event into your own database in the same commit and relay it from there: that is the [outbox](../patterns/distributed/coordination/outbox.md). The relay can be a change data capture tool that reads your database and writes to your broker, such as Debezium. Check both ends: DynamoDB Streams reads only its own tables, and Datastream does not write to a broker.

Watch the queue depth. A managed queue accepts far more than your consumers can drain. The backlog then becomes an [unbounded queue](../hazards/unbounded-queue.md), where a message can wait an hour. Messages that outlive the retention period are deleted unseen. SQS keeps them 4 days by default and 14 at most. Alarm on queue depth and oldest-message age, not only on error rate, and apply [backpressure](../patterns/concurrency/backpressure.md) at the producer when depth stops falling. A backlog released after an outage arrives as fast as your consumers can pull it. That is a [thundering herd](../hazards/thundering-herd.md) aimed at whatever those consumers call next.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A stream for records a later reader will want** — An order service writes 1,000 events a day to a stream that retains 30 days. A month later, analytics joins and replays all 30,000 events without asking the order team for anything. You pay for the storage, and the new consumer must tolerate duplicates.
- **A deduplication key checked in your own store** — Delivery is at least once. A consumer that crashes before saving its position sees the same order again. Check each message key against a table you own, and record the key in the same transaction as the change. The order then counts once. The broker's own window, 5 minutes on SQS FIFO, misses later retries and replays.
- **Ordering required per key, not globally** — On an SQS FIFO queue, use the order number as the message group. The queue then keeps that order's events in sequence. Other orders proceed in parallel on other consumers. The cost is that one order's events cannot be processed in parallel.
- **The message written in the same commit as the data** — A checkout service saves the order and an outbox row in one transaction. A relay reads committed rows and publishes them to the broker. A crash can no longer leave a saved order that no one downstream hears about.

### Bad
<!--meta polarity=bad-->

- **A queue used for events someone may replay** — An order service sends its events through a queue, and each one is deleted once handled. A month later, analytics asks for the last 30 days and gets 0 events. Pick a stream when an unknown future reader is likely.
- **Strict ordering across every message** — You require one global order for all events, so only one consumer can make progress at a time. At 50 milliseconds an event, that reader handles 20 events a second, whatever you add. Most systems only need order within one key, such as one order or one account.
- **High-volume fan-out billed per delivery** — A parcel carrier publishes 10 TiB of scan events a month to one Pub/Sub topic with twenty subscriptions. Pub/Sub bills each delivery, so 200 TiB at $40 per TiB costs $8,000 a month. Publishing costs $400. Where consumers can pull, price one stream billed by capacity, within its read limits. At 10 GiB a month the deliveries cost about $8, so keep the topic.
- **Publishing to the broker outside the database transaction** — A checkout service commits an order, then publishes it. If the publish fails, the warehouse never learns about the order. If you publish first and the commit rolls back, the warehouse ships an order that does not exist.

## Use cases
<!--meta block=usecases-->

- **A task with one owner** — An image resize job needs one worker per upload. Put it on a queue, where the acknowledgement deletes the message and competing workers divide the backlog. Delivery is still at least once, so make the resize safe to run twice.
- **An announcement with many listeners** — A signup must reach billing, email and analytics. Publish once to a topic, and the broker delivers a copy to every subscription. The sender never needs to know who listens.
- **A burst the consumer cannot absorb** — A ticket shop takes 600 orders a minute for 10 minutes when a sale opens. Its database can write 200 a minute. Put a queue between them. It holds 4,000 orders when the rush ends, and the workers clear them in 20 more minutes. Tell buyers that the order is accepted, not yet confirmed.
- **Messages that keep failing** — A malformed message fails every retry, and in an ordered queue it blocks the work behind it. Attach a dead-letter destination and a retry count. Service Bus sets both by default; SQS sets neither. The rest of the queue keeps moving while you inspect the failure.
- **Work due at a later time** — A reminder must go out an hour after checkout. Set a schedule time on the message, as Service Bus scheduled messages and Cloud Tasks support, and the broker holds it until then. An SQS delay stops at 15 minutes, so use EventBridge Scheduler there.

## What does not port
<!--meta block=portability-->

- **Maximum message size differs widely**: the limit is 64 kilobytes on Azure Queue Storage and 10 megabytes on Pub/Sub. A payload that publishes today can fail after a port with nothing else changed. Put the body in object storage and send the key. That is the [claim check](../patterns/messaging/claim-check.md), and it keeps the design movable.
- **Ordering is a mode with a ceiling, not a flag**: ordered delivery means a distinct queue type or an ordering key set at publish time. It carries throughput limits the unordered path does not have. On Pub/Sub, each ordering key takes at most 1 megabyte a second. You cannot turn a standard SQS queue into a FIFO queue, or add sessions to an existing Service Bus queue. Plan a new queue and a cutover.
- **Retention sets your maximum replay**: a stream keeps records for a set window. Kinesis keeps them 24 hours by default and 365 days at most. The Event Hubs Standard tier keeps them 1 hour by default and 7 days at most. A Pub/Sub topic keeps acknowledged messages only if you turn retention on, for 31 days at most. A longer window can cost more, so set it to the replay you need. Land a copy in object storage if you need history beyond it.
- **Dead-lettering is automatic on some services and wiring on others**: Service Bus gives every queue a dead-letter queue. By default it moves a message there after 10 deliveries. On SQS and Pub/Sub you create the target and attach a policy. Without that policy, the broker redelivers a poison message until retention expires, then deletes it unseen.
- **Lease lengths differ**: the default lease is 30 seconds on SQS, 1 minute on Service Bus and 10 seconds on Pub/Sub. One lease lasts at most 5 minutes on Service Bus and 10 on Pub/Sub, and you can renew it. On SQS the limit is 12 hours in total, and an extension does not reset it. A long job under a short lease is the common failure. The message is redelivered while the first consumer is still working, and the work runs twice. Extend the lease while the job runs, and split a job that outlasts the SQS limit.
- **Fan-out billing differs**: Pub/Sub charges for the bytes delivered to each subscription. SNS standard topics do not charge for deliveries to SQS or Lambda, but each queue bills its own requests. SNS FIFO topics bill each message once per subscription. In provisioned mode Kinesis bills shards, plus the data read through enhanced fan-out. In on-demand mode it bills the data that each reader retrieves. Price your own [fan-out](../patterns/messaging/fan-out.md) on the target before you move.
- **One provider's topic is another's stream**: AWS sells SNS for topics and Kinesis for streams, and Azure sells Service Bus and Event Hubs. Pub/Sub on Google Cloud does both jobs once you turn on retention. Map on two properties, never on the name: is the record deleted on acknowledgement, and can each reader go back on its own. A stream reader moves its offset; a Pub/Sub subscription seeks to a time or a snapshot.
- **Exactly-once is always scoped**: where a provider offers it, the guarantee holds inside a stated scope. On Pub/Sub that is a pull subscription whose subscribers connect in one region. It does not cover the side effects your consumer performs against other systems. Read the scope, then write the consumer as if the guarantee were absent.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Claim Check](../patterns/messaging/claim-check.md) — Keeps large payloads under each provider's message size limit, so the design ports.
- [Backpressure](../patterns/concurrency/backpressure.md) — The producer-side response when queue depth stops falling.

**Generalizes**

- [Message brokers & streams](../comparisons/message-brokers.md) — The product decision inside this capability: which broker or stream to actually run.
- [Workflow orchestrators](../comparisons/workflow-orchestrators.md) — The orchestration slice of this capability, product by product.

**Requires**

- [Idempotency](../patterns/messaging/idempotency.md) — Managed brokers deliver at least once; deduplication stays yours to write.

**Implements**

- [Message Queue](../patterns/messaging/message-queue.md) — Managed queues are this pattern with the broker operated for you.
- [Publish-Subscribe](../patterns/messaging/pubsub.md) — Topics and subscriptions, with fan-out handled by the broker.
- [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) — A dead-letter queue or topic is configuration, not code, on managed brokers.
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — Consumer groups and visibility timeouts implement the competition for you.
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — A queue between producer and consumer is what the managed service is for.
- [Fan-Out](../patterns/messaging/fan-out.md) — A topic delivers one publish to every subscriber, which is this pattern as a hosted primitive.
- [Content-Based Router](../patterns/messaging/content-based-router.md) — An event bus matches each event against rules and picks its destination; some read only attributes, not the body.
- [Sequential Convoy](../patterns/messaging/sequential-convoy.md) — First in, first out (FIFO) message groups and broker sessions keep one related run in order while others proceed in parallel.
- [Scheduling](../patterns/concurrency/scheduling.md) — Delay and schedule fields on a message move the timer into the broker.
- [Event-Driven Architecture](../patterns/architecture/eda.md) — An event bus carries the events and routes them to consumers for you.
- [Producer-Consumer](../patterns/concurrency/producer-consumer.md) — A managed queue is the buffer between the producers and the consumers.
- [Message Router](../patterns/messaging/message-router.md) — A subscription filter makes the broker deliver only the messages that match.
- [Splitter](../patterns/messaging/splitter.md) — Integration flows and the Apache Camel library cover the step that splits one message into many.
- [Content Enricher](../patterns/messaging/content-enricher.md) — Integration flows and the Apache Camel library cover the step that adds data to a message in flight.
- [Message Translator](../patterns/messaging/message-translator.md) — Integration flows and the Apache Camel library cover the step that converts a message between formats.
- [Wire Tap](../patterns/messaging/wire-tap.md) — The Apache Camel and Spring Integration libraries ship the step that copies messages to a side channel.
- [Recipient List](../patterns/messaging/recipient-list.md) — The Apache Camel library ships the step that sends a message to a computed list of recipients.
- [Polling Consumer](../patterns/messaging/polling-consumer.md) — Integration flows and the Apache Camel library cover the step that pulls messages on a schedule.
- [Messaging Bridge](../patterns/messaging/messaging-bridge.md) — Integration flows and the Apache Camel library cover the step that connects two messaging systems.
- [Outbox](../patterns/distributed/coordination/outbox.md) — Debezium reads committed rows and publishes them, the relay half; some change feeds read only their own database.
- [Event Sourcing](../patterns/architecture/event-sourcing.md) — An event store database keeps the append-only log of events per entity.
- [Priority Queue](../patterns/messaging/priority-queue.md) — One managed queue per class, or a broker priority field, is this pattern on a cloud
- [Message Encoding](../patterns/messaging/message-encoding.md) — A schema registry holds the versioned schemas producers and consumers encode against.
- [Saga](../patterns/distributed/coordination/saga.md) — A managed workflow state machine runs the saga's steps and compensations as a definition.
- [Change Data Capture](../patterns/distributed/coordination/change-data-capture.md) — AWS DMS and Debezium stream a database's row changes into a broker; Datastream writes to BigQuery or Cloud Storage
- [Correlation Identifier](../patterns/messaging/correlation-identifier.md) — RabbitMQ and JMS brokers carry a correlation id from request to reply
- [Fan-In](../patterns/messaging/fan-in.md) — Durable Functions documents fan-out/fan-in; Step Functions joins Parallel and Map branches
- [Batching](../patterns/concurrency/batching.md) — Kafka producers batch records per partition before each send
- [Workflow Orchestration](../patterns/distributed/coordination/workflow-orchestration.md) — Step Functions and Durable Functions save each step, so a crash resumes the run
- [Long Polling](../patterns/messaging/long-polling.md) — SQS ReceiveMessage can wait up to 20 s for a message, a long poll on the queue.
- [Aggregator](../patterns/messaging/aggregator.md) — Apache Camel and Spring Integration ship this step; an event bus matches each event alone and keeps no group.
- [Resequencer](../patterns/messaging/resequencer.md) — Apache Camel and Spring Integration ship this step; Amazon EventBridge orders events only for Custom Event Bus FIFO subscribers.
- [Routing Slip](../patterns/messaging/routing-slip.md) — Apache Camel and Spring Integration ship this step; a managed workflow holds the route centrally instead.
- [Scatter-Gather](../patterns/messaging/scatter-gather.md) — A managed workflow runs the branches in parallel and joins their results.

<!-- relationships:end -->
