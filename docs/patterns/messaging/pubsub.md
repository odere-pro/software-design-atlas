---
title: Publish-Subscribe
description: Publishers and subscribers never know about each other
area: messaging
owner: Oleksandr Derechei
tags: [messaging, decoupling, asynchrony]
status: stable
aliases: [pub/sub, publish-subscribe, pubsub, event bus, message bus]
solves: [every time another team needs to know about orders I have to edit and redeploy my service, my checkout function has a hard-coded list of six other services to notify, one non-essential downstream being down fails the whole request, I do not know who needs to react to this event and I do not want to have to know, the notify step keeps growing and now it is the slowest part of my request]
asks: [How do I broadcast one announcement to many independent listeners without the sender keeping their addresses?, What do you call it when a sender posts to a topic and everyone signed up gets a copy?, How can one program tell lots of others that something happened without knowing who they are?, "Several services each need their own copy of a domain event, even ones that are offline; what broker setup fits?"]
favourite: true
---

# Publish-Subscribe

Publishers broadcast to a topic and subscribers listen to it, but neither ever holds a reference to the other — decoupled in identity, in number, and in time.

## What it is
<!--meta block=description-->

A publisher that calls each interested service waits on all of them and must know every address. Publish-subscribe has it announce an event to a named topic instead, and a broker delivers a copy to every subscriber. The publisher holds no addresses and does not wait, adding a consumer needs no publisher change, and with durable subscriptions consumers need not be online. The cost is that who consumes an event moves from code into topic names, schemas and configuration.

## Explained
<!--meta block=explain-->

A broker gives each subscription its own copy of every event, and each subscriber acknowledges what it has handled. A durable subscription also keeps the events its consumer has not acknowledged, so that consumer can be down and catch up, within the broker's retention limit. The publisher never learns who reads or when, so you add an eleventh consumer without touching it. Choose it over direct calls when the set of consumers is unknown or growing, and use a [queue](message-queue.md) instead when each message needs just one worker.

- **Dual write.** Publishing and the database write are two steps, so a crash between loses an event; use an outbox table in the same transaction.
- **Dropped messages.** A non-durable subscription loses messages while nobody listens and tells the publisher nothing, so make it durable when loss matters.
- **Schema drift.** A renamed field breaks consumers the publisher cannot list, so version the topic schema and check compatibility before release.

**Example.** A signup service publishes user.signed_up at 50 a second. Three consumers need it: email, customer relationship management (CRM) and fraud. Called directly one after another, they take 100, 150 and 250 ms, so signup waits 500 ms, and a CRM outage fails the signup. Published to a topic, signup returns after one publish, and a durable CRM subscription catches up after its outage. A fourth consumer, analytics, subscribes next month with no change to the publisher, and deliveries rise from 150 to 200 a second. The cost is that nothing in the signup code now says who consumes the event, so keep a list of subscribers.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one announcement reach services the publisher has never heard of? Step 1 addresses the topic and nothing else; each subscription holds its own copy, so a fourth subscriber joins at step 2 without step 1 changing."
flowchart LR
    Pub["Order Service"]
    subgraph Brk["Broker — neither side holds a reference to the other"]
        Topic[("order.placed topic")]
        SubP[("Payments subscription")]
        SubS[("Stock subscription")]
        SubA[("Analytics subscription")]
    end
    Pay["Payments Service"]:::ext
    Stock["Stock Service"]:::ext
    Anl["Analytics Service"]:::ext
    Pub -->|"1 publish order.placed"| Topic
    Topic -->|"2 one copy per subscription"| SubP
    Topic -->|"2"| SubS
    Topic -->|"2"| SubA
    SubP -->|"3 deliver, then ack"| Pay
    SubS -->|"3"| Stock
    SubA -->|"3"| Anl
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Topic-based or [content-based](./content-based-router.md)** — Subscribe to a named channel, or to a condition on message content that the broker checks. Content filtering, as in Amazon EventBridge rules, is more expressive but costs the broker more to evaluate.
- **Broker-mediated or broker-less** — A central broker matches and routes messages, or publishers and subscribers discover each other directly over multicast. Broker-less, as in ZeroMQ's `PUB`/`SUB` sockets, removes a hop. It pushes discovery and fan-out onto every node and gives up durability, replay and backpressure.
- **Durable or ephemeral subscriptions** — A durable subscription is remembered and replayed from where a subscriber left off, even after downtime; an ephemeral one only sees messages published while it is connected.
- **[Competing Consumers](./competing-consumers.md) groups** — Group subscribers so the topic still broadcasts once per group, but only one member within a group handles each message — broadcast and load-sharing at the same time.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Publishers and subscribers are decoupled** in space and synchronization, and in time when subscriptions are durable: neither needs the other to exist or respond, or to run at the same moment.
- **New subscribers attach without any change** to the publisher or its deploy.
- **Broadcast to an unknown or changing number** of listeners is a first-class operation, not a loop over a hard-coded list.
- **A broker can buffer, batch, and smooth bursts** that would overload a direct caller, when subscriptions are durable, though each subscriber still receives its own full copy of the burst.

### Cons
<!--meta polarity=con-->

- **Delivery guarantees are yours now** — at-least-once delivery, ordering and exactly-once effects no longer come with a function call. An [outbox](../distributed/coordination/outbox.md) makes publishing atomic with the write, and an [inbox](../distributed/coordination/inbox.md) dedupes on receipt. Ordering holds only per key or partition.
- **Consumers are hidden** — who consumes a topic and why lives in configuration and tribal knowledge, not in code a compiler can check.
- **Debugging a request means tracing across processes** and topics instead of stepping through a call stack — carry a [correlation identifier](./correlation-identifier.md) on every message so the hops can be stitched back into one story.
- **The broker is critical infrastructure** — its availability, throughput, and retention now bound the whole system.
- **Publisher changes break unseen consumers** — every subscriber decodes the payload, so one renamed field can fail code you do not own.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **An unknown or growing number** of services need to react to the same event.
- **You want to add consumers without redeploying** or even informing the producer.
- **Producer and consumers run in different processes**, services, or teams and should not share a deploy.

### Avoid when
<!--meta polarity=avoid-->

- **There is exactly one consumer and it lives in-process** — a direct call or [Observer](../gof/behavioral/observer.md) is simpler and traceable.
- **The workflow needs a response before continuing** — publishing is one-directional and carries no return channel, so a synchronous answer needs a request-reply arrangement instead.
- **Each message must go** to exactly one of several workers, not to all of them — that is [Message Queue](./message-queue.md) semantics, not broadcast.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A signup event on a topic instead of three calls** — Signup publishes user.signed_up at 50 a second, and email, CRM and fraud subscribe. Called directly, they made signup wait 500 ms, and a CRM outage failed signup. Now signup returns after one publish. A durable CRM subscription catches up after an outage shorter than broker retention. Keep a list of subscribers.

- **Publishing through an outbox** — Write the event row in the same transaction as the business row, and let a relay publish it with the row's id. A crash between the write and the publish then loses nothing. The relay can publish a row twice, so each subscriber keeps an inbox of handled ids and drops a repeat.

  ```typescript
  // The order row and its event commit together, or neither does.
  await db.transaction(async (tx) => {
    await tx.insert("orders", order);
    await tx.insert("outbox", { topic: "order.placed", payload: JSON.stringify(order) });
  });
  // A relay publishes unsent rows, then marks them sent.
  // A crash between the two lines publishes the row again.
  for (const row of await db.query("select * from outbox where sent = false")) {
    await broker.publish(row.topic, row.payload, { id: row.id });
    await db.update("outbox", row.id, { sent: true });
  }
  ```

- **Consumer groups for broadcast and load-sharing at once** — Run the email consumer as several instances in one group. The topic delivers each event once per group, and one member handles it. Delivery is at-least-once, so the email consumer drops an event id it already handled. You scale email by adding members without touching the publisher.

- **A versioned schema checked before the producer ships** — Every subscriber decodes the publisher's payload, and the publisher cannot list them. Version the topic's schema and run a compatibility check in the producer's release. A renamed field then fails that check instead of a consumer in production. No build failure would have caught it.

### Bad
<!--meta polarity=bad-->

- **A fraud check on a subscription that forgets** — You attach the fraud consumer through a non-durable subscription. It redeploys, and every signup published while it was down is dropped. The publisher is never told, so the gap shows up later as unchecked accounts. Make the subscription durable whenever a lost message would matter.
- **Publishing a question and waiting for the answer** — Checkout publishes a price request to a topic and blocks until some subscriber replies. Publishing carries no return channel, so you build reply topics and timeouts by hand, and checkout still waits on a consumer it cannot name. Call the pricing service directly, or use a request-reply arrangement.
- **A topic for work that one worker should do** — You publish each image-resize job to a topic with three worker subscribers. Every worker receives every job, so each image is resized three times and the results race to overwrite each other. Put the jobs on a message queue, or put the workers in one consumer group, so each job reaches exactly one worker.
- **A broker between two classes in one process** — You route an event through a broker to its only listener, which lives in the same process. You gain a network hop and a piece of infrastructure to run, and you lose a call stack you could step through. Use a direct call or an in-process Observer.

## Use cases
<!--meta block=usecases-->

- **Syncing a folder to every device** — A file sync service publishes a change event to a topic per user folder. Each device holding that folder subscribes, so a new phone joins without the upload path changing. It loads the folder's current state first, because the topic only carries later changes.
- **Live comments on a busy stream** — One comment is published to a channel and reaches every server holding a subscriber. The set of servers churns all the time, and the writer never needs to know it.
- **Routing chat messages across servers** — Each chat server subscribes to the channels of the users connected to it. A sender's server publishes once, so you can add chat servers without any server tracking the others.
- **Price-change alerts to independent notifiers** — A price tracker publishes each price change to a topic. Email, push and other notifiers subscribe on their own, so a new channel ships without a change to the tracker.
- **Live quotes per symbol to browsers** — Publishers write to one channel per symbol, and the servers that front browser streams subscribe only to symbols someone is watching. Subscriptions then follow live demand instead of a fixed list.
- **Order events to other teams' services** — Your order service publishes order.placed, and services owned by other teams subscribe without a shared deploy. Each team ships on its own schedule, so a compatibility check on the topic's schema runs in your release.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal in-memory broker"
type Handler<T> = (payload: T) => void;

class Broker {
  private topics = new Map<string, Set<Handler<unknown>>>();

  subscribe<T>(topic: string, handler: Handler<T>): () => void {
    const handlers = this.topics.get(topic) ?? new Set();
    handlers.add(handler as Handler<unknown>);
    this.topics.set(topic, handlers);
    return () => handlers.delete(handler as Handler<unknown>);
  }

  publish<T>(topic: string, payload: T): void {
    for (const handler of this.topics.get(topic) ?? []) {
      handler(payload); // synchronous in-process call: the publisher waits, and a throwing handler stops delivery; a real broker decouples this
    }
  }
}

const bus = new Broker();
const unsubscribe = bus.subscribe<string>("order.placed", (id) =>
  console.log(`ship ${id}`),
);
bus.publish("order.placed", "order-42");
```

## In the wild
<!--meta block=wild-->

- **Apache Kafka** — open-sourced 2011; each consumer group keeps its own offset on a partitioned topic, so groups read independently and can replay. {#wild-kafka}
- **Amazon Simple Notification Service (SNS)** — since 2010; pushes each message to every subscribed SQS queue, Lambda function, HTTP endpoint or email, filtered per subscription. {#wild-sns}
- **Google Cloud Pub/Sub** — generally available 2015; each subscription gets its own copy and its own ack deadline, extendable for one message. {#wild-gcp-pubsub}
- **MQ Telemetry Transport (MQTT)** — OASIS standard 2014; devices subscribe with + and # wildcards, and a retained message gives a new subscriber the last value. {#wild-mqtt}
- **NATS** — JetStream generally available 2021; core NATS is in-memory subject-based pub/sub with wildcards, and JetStream adds durable, replayable streams on top. {#wild-nats}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Subscription durability** — Whether the broker remembers a subscriber position across disconnects (durable) or delivers only while connected (ephemeral).
- **Retention window** — How long published messages stay available. Some brokers keep them until every durable subscription acks them (Apache Pulsar, a Java Message Service (JMS) durable subscriber). Others keep them for a time window (Kafka retention.ms or retention.bytes); size that window above the longest subscriber outage you accept.
- **Message time-to-live** — The age past which an undelivered message is discarded rather than held for a lagging consumer.
- **Acknowledgement deadline** — How long a subscriber has to acknowledge (ack) a delivered message before the broker redelivers it.
- **Per-subscription concurrency / consumer-group size** — How many consumers share one subscription to spread its load.
- **Max delivery attempts and retry backoff** — How many times, and how far apart, the broker redelivers an unacknowledged message before it moves to the dead-letter destination.
- **Delivery guarantee level** — At-most-once, at-least-once or exactly-once delivery per subscription, as in the three MQTT Quality of Service (QoS) levels; each stronger level costs more round trips.

### Signals to watch
<!--meta polarity=signal-->

- **Per-subscription backlog / consumer lag** — Messages published but not yet consumed by a given subscription; the first number to alert on for each consumer.
- **Oldest unacknowledged message age** — How long the slowest subscription has fallen behind the head of the topic. Alert before it reaches the retention window or the message time-to-live, because past that point messages are lost.
- **Redelivery / negative-ack rate** — Messages redelivered after a missed or negative ack, signaling failing or slow handlers.
- **Broker storage for retained messages** — Disk used by the retention window; a stuck durable subscription holds messages back, so disk use keeps growing.
- **Dead-letter queue depth and growth rate** — Messages parked after exceeding the attempt limit; a rising count points to a poison message or a failing handler.

### Failure modes under load
<!--meta polarity=failure-->

- **Slow or offline subscriber pins retention** — On a broker that keeps messages until they are acked, a durable subscription that stops consuming holds every message behind it. The broker cannot discard them and disk fills.
- **Fan-out amplification** — One published message multiplies into a delivery per subscription; a publish burst hits every subscriber at once; cap per-subscription buffers or delivery rates, and size broker capacity as subscribers times publish rate.
- **Retention expiry data loss** — On a broker that keeps messages for a time window, a subscriber down longer than the window permanently loses the messages published while it was gone.
- **Silent drop to an absent ephemeral subscriber** — A message published while nothing is listening on a non-durable subscription is discarded, and the publisher gets no signal that anything was missed.
- **Duplicate or reordered delivery** — At-least-once redelivery double-applies non-idempotent handlers, and ordering is not preserved across partitions, where the broker splits a topic into them. An ordered topic type, such as an Amazon SNS first in, first out (FIFO) topic, trades throughput for strict order.

### Readiness checklist
<!--meta polarity=check-->

- Subscribers are idempotent (handling a message twice changes nothing), because at-least-once delivery means duplicates.
- Per-subscription lag and backlog are monitored and alerted
- The retention window exceeds the longest tolerable subscriber downtime
- Each subscription durability (durable or ephemeral) is a deliberate choice
- Messages that go stale carry a relevance timestamp, and consumers check it before acting
- Every subscription has a dead-letter destination and an attempt limit, so one poison message cannot park it
- Each topic has a documented, versioned message schema

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Streaming](../../themes/streaming.md) — Fan a stream out to many subscribers {#fluency-streaming}
- [Real-Time Updates](../../themes/realtime-updates.md) — Broadcast updates to connected servers via a broker {#fluency-realtime-updates}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Competing Consumers](./competing-consumers.md) — Fan out to groups, share within a group
- [Domain Event](../ddd/domain-event.md) — Publish domain events to interested parties
- [Wire Tap](./wire-tap.md) — An extra subscriber can observe the flow without the others noticing
- [Correlation Identifier](./correlation-identifier.md) — Carry a correlation id on every message, so a request can still be followed across the hops the topic decoupled
- [Dead Letter Channel](./dead-letter-channel.md) — A subscription needs an attempt cap and somewhere for the poison message to go
- [Outbox](../distributed/coordination/outbox.md) — The outbox makes publishing atomic with the write
- [Inbox](../distributed/coordination/inbox.md) — The inbox makes receiving atomic with processing
- [Long Polling](./long-polling.md) — A parked long-poll request is one kind of subscriber waiting on a topic.
- [Server-Sent Events](./server-sent-events.md) — An open server-sent events (SSE) stream is a push channel from a topic to a browser.
- [WebSocket](./websocket.md) — A WebSocket is the last hop that delivers a topic's events to a client.
- [Event-Carried State Transfer](./event-carried-state-transfer.md) — A topic carrying full state lets consumers build replicas.
- [Idempotency](./idempotency.md) — Redelivery after a missed acknowledgement means every subscriber must tolerate a repeat.
- [Microkernel / Plugin](../architecture/microkernel.md) — A plug-in host can give its plug-ins a bus to talk over; events still cross the core
- [Content-Based Router](./content-based-router.md) — A content-based subscription is this router's predicate, run by the broker for each subscriber
- [Scatter-Gather](./scatter-gather.md) — Scatter-gather's Auction form uses it to broadcast a request and collect bids

**Specializes**

- [Observer](../gof/behavioral/observer.md) — Pub/Sub is Observer across process boundaries

**Part of**

- [Event-Driven Architecture](../architecture/eda.md) — Event-driven systems are wired with pub/sub

**Often confused with**

- [Producer-Consumer](../concurrency/producer-consumer.md) — One-to-one hand-off vs. broadcast
- [Message Queue](./message-queue.md) — Broadcast to many vs. one consumer per message
- [Fan-Out](./fan-out.md) — Pub/sub is how you wire it; fan-out is the one-to-many delivery shape it produces.
- [Recipient List](./recipient-list.md) — Subscribers choose what they receive; with a recipient list the sender computes the list.

**Exposed to**

- [Poison Message](../../hazards/poison-message.md) — Can fall into poison message when a subscriber keeps failing on one event and gets it again until retention or the retry policy runs out

**Demonstrated by**

- [WhatsApp](../../designs/whatsapp.md) — decoupling publishers from subscribers is exactly what lets message routing scale across 1,200 independent chat servers
- [Facebook Live Comments](../../designs/fb-live-comments.md) — one comment published to a channel reaches every server holding a subscriber, decoupling the writer from an unknown, churning set of readers
- [Online Chess](../../designs/online-chess.md) — decoupling the claiming worker from the connection-holding node through a channel is publish/subscribe doing exactly its job
- [Dropbox](../../designs/dropbox.md) — sync is a publish/subscribe fan-out of change pings to every gateway, which pushes them to the user's devices
- [Online Auction](../../designs/online-auction.md) — coordinating real-time bid updates across many servers is a direct pub/sub deployment
- [Robinhood](../../designs/robinhood.md) — publishers and the server-sent events (SSE)-fronting subscribers stay decoupled through one broadcast channel per price processor

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — A managed topic is this pattern as a product.
- [Message brokers & streams](../../comparisons/message-brokers.md) — The brokers that give you fan-out, compared on filtering, replay and ops burden.

<!-- relationships:end -->
