---
title: Message brokers & streams
description: "Kafka, RabbitMQ, NATS, Pulsar, Redpanda and the managed queues: choose by whether a message is deleted once read or kept for replay"
area: comparisons
owner: Oleksandr Derechei
tags: [messaging, asynchrony, cloud]
status: stable
aliases: [kafka, rabbitmq, nats, pulsar, redpanda, sqs, sns, kinesis, message queue, event streaming, amqp, amazon mq, service bus, pub/sub, event hubs, kafka vs rabbitmq]
solves: [I cannot tell whether a simple queue is enough or we need a log that keeps events, we don't want to operate a broker cluster ourselves, our queue library locks us into one cloud, consumers need to replay events from last week but they are already gone, the team wants a heavy event streaming cluster and I cannot tell whether we need it]
asks: ["How do I choose between RabbitMQ, Kafka and a managed cloud service for passing work between my backend services?", What is the difference between middleware that deletes an item after acknowledgement and one that retains records for many readers?, "Which tool should I use to pass messages between my programs, and what is the difference between the popular ones?", "Should we run Pulsar or NATS JetStream ourselves, or pay for SQS, given our retention, ordering and routing needs?"]
---

# Message brokers & streams

The brokers you can run and the services that rent you the same shapes. They are compared on what outlives the version numbers: messages deleted or kept, how it scales, what it costs to operate, and its license.

## What this compares
<!--meta block=description-->

Several products hide behind the words "we need a queue". Kafka, RabbitMQ, NATS, Pulsar and Redpanda are brokers you install and operate. SQS (Simple Queue Service), Service Bus and Pub/Sub sell you the same shapes as a service. A queue deletes a message on acknowledgement, and a log keeps records for a retention window. If you pick a queue and later need replay, the records are already gone. The other differences are routing, operating effort, protocols and ownership.
## Explained
<!--meta block=explain-->

A message broker is a middleman that holds messages so the sender and the receiver need not be running at the same moment. One distinction decides most of the choice. A queue gives each message to one consumer and deletes it once handled, so it holds work. A log keeps records for a retention window and gives each reader its own position. So a consumer written next month can start from the oldest record still kept. Choose a queue to hand out work and a log when several teams read the same records.

- **Delivery is at least once.** NATS core is at most once. Write every consumer to survive seeing a message twice.
- **A log orders only inside one partition.** Choose the key and the partition count before traffic grows.
- **Self-hosting adds operating work.** Patching, disks and rebalances need an operator, so start on the managed version.
- **A bad message can block the rest.** Set a retry limit and a dead-letter destination; with JetStream or Kafka consumer groups, your code moves it.

**Example.** A topic has 6 partitions, and each consumer handles 1,500 messages a second. Six consumers, one per partition, handle 9,000 a second. A group assigns whole partitions, not messages. So at 6,000 a second, 4 consumers fall short: two of them get 2 partitions, or 2,000 a second each. When traffic reaches 12,000, you need 8 consumers. Only 6 can read, because a partition has one reader in a consumer group, so 2 sit idle and the ceiling stays at 9,000. The fix is more partitions, chosen before you need them, since changing the count later reshuffles which key goes where. Kafka share groups, production-ready since 4.2, lift the cap but give up per-partition order.

## The contenders
<!--meta block=contenders-->

- **Apache Kafka** — A partitioned, append-only log under Apache-2.0, from the Apache Software Foundation. Records outlive the read for the retention window, 7 days by default. Each consumer group holds its own offsets, so replay is routine. Rent it as Amazon Managed Streaming for Apache Kafka (MSK), Google's managed Kafka or Confluent Cloud, owned by International Business Machines (IBM) since March 2026.
- **RabbitMQ** — The classic AMQP (Advanced Message Queuing Protocol) broker under MPL-2.0, owned by Broadcom since the VMware acquisition. Each release series gets free fixes for about nine months; after that, fixes need a commercial license. For 4.4, the free window ends on 31 July 2027. Queues delete a message on acknowledgement. Streams keep it for replay by offset. It also speaks MQTT (Message Queuing Telemetry Transport) and STOMP (Simple Text Oriented Messaging Protocol). Rent it as CloudAMQP or Amazon MQ, which lists AMQP but not MQTT or STOMP. Do not create a stream on Amazon MQ: AWS does not support them and warns of data loss.
- **NATS** — A small pub/sub core under Apache-2.0, hosted by the CNCF (Cloud Native Computing Foundation). From 15 January 2027, a release gets free patches for 30 days after the next minor release. The core server stores nothing; JetStream adds durable streams and replay. Rent it as Synadia Cloud.
- **The cloud's own services** — AWS splits the job across SQS (queues), SNS (Simple Notification Service) (fan-out), EventBridge (routing) and Kinesis Data Streams (logs). Azure splits it across Service Bus, Event Grid and Event Hubs. Google Cloud combines queue and log in Pub/Sub. Kinesis also has queues: one hands the records of an on-demand stream to any free worker and tracks each until it is acknowledged. All are proprietary, billed by usage or by reserved capacity, and leave you no cluster to patch.
- **Redpanda** — The Kafka API without the JVM (Java virtual machine): one C++ binary from Redpanda Data. Most Kafka clients connect unchanged. Since 26.3 (November 2026) it ships as binaries only, under the Redpanda Community Edition License. You can run it free, also in production, on up to 50 cores across your organization. You cannot sell it as a streaming service, host it for others or ship it inside your product. Older releases keep the Business Source License and become Apache-2.0 after four years. Rent it as Redpanda Cloud.
- **Apache Pulsar** — An Apache-2.0 broker from the Apache Software Foundation that separates serving from storage. Brokers stay stateless and segments live in BookKeeper, so retention grows without the serving tier. Start on 5.0, the long-term release of October 2026. Its scalable topics resize themselves, but need the v5 client (Java only so far) and cannot replicate across regions. Multi-tenancy is built in, and so is geo-replication for partitioned topics. Rent it as StreamNative Cloud.

## How they compare
<!--meta block=matrix-->

| Criterion | Kafka / Redpanda | RabbitMQ | NATS | Pulsar | Cloud-native services |
| --- | --- | --- | --- | --- | --- |
| After a consumer reads it | Kept for the retention window, 7 days by default; replay inside it | Queues delete on acknowledgement; streams keep it for replay | Core drops it; JetStream keeps it | Deleted once every subscription acks, unless a retention policy keeps it | SQS and Service Bus delete. Kinesis keeps up to 365 days, Event Hubs 7 (Standard) or 90 (Premium), Pub/Sub up to 31 with retention set |
| Adding throughput | More partitions; a consumer group cannot exceed them. An Apache Kafka share group can | More consumers, until the queue fills one CPU core; then more queues or a stream | More subscribers in one queue group; in JetStream, more workers on one consumer | A 5.0 scalable topic splits itself, for Java clients only; other topics need more partitions or a Shared subscription | More consumers on SQS, Service Bus and Pub/Sub; more shards on Kinesis; more throughput or processing units on Event Hubs |
| Ordering | Per partition, never across the topic; none in a share group | Per queue, one consumer only | Per stream in JetStream, with one worker | Per partition, or per key with Key_Shared; none in Shared | SQS first in, first out (FIFO) groups; Service Bus sessions; Pub/Sub ordering keys; Kinesis per shard when read directly, best effort through a Kinesis queue; Event Hubs per partition |
| Delivery guarantee | At least once; transactions give exactly-once between topics only | At least once; a quorum queue drops a message after 20 failed deliveries unless you set a dead-letter exchange. Since 4.3, a nack does not count and can loop forever | At most once in core, at least once in JetStream | At least once; transactions for exactly-once inside Pulsar | At least once. SQS FIFO deduplicates within 5 minutes; Pub/Sub offers exactly-once on pull subscriptions in one region |
| Running it yourself | A JVM cluster, disks and rebalances; Redpanda is one C++ binary. Both keep one copy by default, so set three | A cluster to run; classic queues, the default, hold one copy, so declare quorum queues | One small binary; a JetStream stream keeps one copy by default, so set three | Brokers plus a BookKeeper cluster and a metadata store | Nothing to run; you pay for that. |
| Routing done by the broker | None; consumers filter | Exchanges match binding keys and headers | Subject wildcards | None built in; consumers filter, or you write a broker plugin | EventBridge and Event Grid rules; filters on SNS, Service Bus topics and Pub/Sub |
| Client protocols | The Kafka protocol, implemented by many vendors | AMQP, MQTT, STOMP | Its own, with clients for Go, Java, Python, C#, Rust and others; MQTT 3.1.1 with JetStream enabled | Its own; MQTT through a plugin. The open-source Kafka plugin is archived | Vendor SDKs; Service Bus speaks AMQP 1.0; Event Hubs speaks Kafka, except in its Basic tier |
| License and owner | Apache-2.0, Apache Software Foundation; Redpanda has its own closed-source license, Redpanda Data | MPL-2.0, Broadcom | Apache-2.0, CNCF | Apache-2.0, Apache Software Foundation | Proprietary, one vendor each |

## Choosing between them
<!--meta block=choosing-->

Start by running no broker. At a few thousand jobs a day, a job table in the database you already have is enough. Run by a library such as Oban or River, it commits with the business data and adds nothing to your on-call rotation. If Redis already runs, Redis Streams with consumer groups covers a small queue. It holds entries in memory, so it is no log for replay at scale. Move off the job table when polling latency or lock contention shows in your metrics; set the threshold from your own baseline.

Default to your cloud's own queue next. SQS, Service Bus and Pub/Sub give you [competing consumers](../patterns/messaging/competing-consumers.md), dead-letter destinations and retries as configuration. Leave that default when you must replay records a consumer has read, or run the same design on another cloud. Leave it too when routing, latency or tenant isolation decides, as described below. For replay alone, try your cloud's own log first: Kinesis, Event Hubs, or Pub/Sub with retention set. Check that its retention cap, in the table, covers the history you need.

Choose Kafka when the log is the integration backbone — several teams reading the same records at their own pace, replay treated as routine. Start on a managed Kafka, and self-host when the managed bill is higher than what an operator costs you. If one team reads and nobody replays, your cloud's queue is enough.

Choose RabbitMQ when routing beats volume. Binding keys, header matching and per-queue policies rewire who receives what without redeploying producers. High volume means more queues or, outside Amazon MQ, a stream. Apache Artemis, an Apache-2.0 broker for AMQP, MQTT and STOMP, is not compared here.

Choose NATS when footprint and latency dominate — edge nodes, or request-reply between services. Run three servers where one must be able to fail. Enable JetStream only where a message must survive a restart, and give each stream three copies.

Choose Redpanda for the Kafka API without a JVM cluster, if you accept a closed-source broker that is free up to 50 cores. Choose Pulsar when tenants must stay isolated in one platform, or regions must replicate without you writing the mirroring. Staff for BookKeeper.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A job table before any broker.** — A small app runs a few thousand jobs a day. You write each job as a row in the database you already run. The job commits in the same transaction as the business data, so a crash cannot save one without the other.
- **The cloud's own queue as the default.** — A photo printer on AWS makes previews of 200,000 uploads a day. Each takes 2 seconds, so 5 workers keep up on average. You pick SQS and skip patching, disks and rebalances. You set a limit of 5 receives and a [dead-letter](../patterns/messaging/dead-letter-channel.md) queue as configuration, so one corrupt photo cannot stall the rest.
- **A log for records several teams read.** — Three teams read the same order records, each at its own pace. You choose a log, so each consumer group keeps its own position. A consumer written next month starts from the beginning of the retention window.
- **Partitions sized before the traffic arrives.** — You expect 12,000 messages a second, and one consumer handles 1,500. You create at least 8 partitions at launch, because a group reads each partition with one consumer only.

### Bad
<!--meta polarity=bad-->

- **A queue, then a request for replay.** — You pick a queue for order events. Six months later, a new service needs every past event. The queue deleted each message on acknowledgement, so the records are gone. Pick a log if anyone will need history, and set its retention to cover that history.
- **More consumers than partitions.** — A topic has 6 partitions and traffic grows to 12,000 messages a second. You scale to 8 consumers at 1,500 a second each. Only 6 can read, because a partition has one reader in a group. Two sit idle, and the ceiling stays at 9,000 a second. Add partitions before you need them.
- **A consumer that assumes each message arrives once.** — A consumer sends a receipt email per message. Delivery is at least once, so a redelivery after a timeout sends it twice. Write every consumer to survive seeing a message twice.
- **No retry limit on a bad message.** — One message fails to parse, and the consumer retries it forever. Every message behind it waits, so the backlog grows while the workers stay busy. Set a retry limit and a dead-letter destination, so the rest flow. JetStream has only the limit, off by default: store its limit advisories and copy out the messages they name. Kafka consumer groups have neither: count tries in your code, then write the record to another topic.

## Use cases
<!--meta block=usecases-->

- **A burst outruns a slower consumer.** — Traffic spikes faster than the downstream service can work. A broker buffers the burst, so the producer keeps accepting work and the consumer drains it at its own rate. See [load leveling](../patterns/distributed/resilience/load-leveling.md).
- **Background work for a pool of workers.** — Each task needs one worker, and any worker will do. A queue gives each message to one consumer and deletes it once handled, so you add workers to raise throughput. See [competing consumers](../patterns/messaging/competing-consumers.md).
- **The sender and the receiver run at different times.** — A producer writes during the day and a nightly job reads the work. The broker holds the messages in between, so neither side has to be up when the other is.
- **One event, several subscribers.** — An order event must reach billing, shipping and search. All five brokers here deliver one event to many subscribers, and so do Pub/Sub and Service Bus topics. You add one without changing the producer. On AWS, put SNS in front of SQS. See [publish-subscribe](../patterns/messaging/pubsub.md).
- **Order matters per customer or per account.** — Messages for one key must be handled in sequence. Use the customer or account as the key, because a log orders only inside one partition. Other brokers scope it per queue, per stream or per message group. See [sequential convoy](../patterns/messaging/sequential-convoy.md).
- **The same design must run on another cloud.** — A managed cloud queue ties you to one provider. Move to a broker that runs anywhere, such as Kafka, RabbitMQ, NATS, Pulsar or Redpanda. Start on a managed version where one exists.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) — Cloud queues give dead-letter destinations and retries as configuration, the default the choosing section starts from.
- [Idempotency](../patterns/messaging/idempotency.md) — Delivery is at least once on every contender but NATS core, so each consumer must survive a repeat.

**Specializes**

- [Messaging & Eventing](../capabilities/messaging.md) — The capability page names the four shapes; this one picks the product that gives you them.

**Implements**

- [Message Queue](../patterns/messaging/message-queue.md) — Every product compared here sells this pattern; the page is about which one to run.
- [Publish-Subscribe](../patterns/messaging/pubsub.md) — Every contender can fan out; they differ in where the filtering happens.
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — Queue-shaped contenders scale this way; log-shaped ones cap it at the partition count, except with a Kafka share group, Pulsar Shared subscription or Kinesis queue.
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — The buffer between producer and consumer is what you are choosing a product for.
- [Sequential Convoy](../patterns/messaging/sequential-convoy.md) — Each broker scopes ordering differently: per partition, per queue or per message group.
- [Fan-Out](../patterns/messaging/fan-out.md) — Every contender fans one publish out to many subscriptions or queues.

<!-- relationships:end -->
