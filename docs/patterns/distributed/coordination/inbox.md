---
title: Inbox
description: "Persists a received message and applies its effects in one local transaction, then acknowledges safely"
area: distributed-data
owner: Oleksandr Derechei
tags: [messaging, decoupling]
status: stable
aliases: [idempotent receiver, transactional inbox, received event log, inbound outbox, inbox pattern, message deduplication table]
solves: [I received a message but my database commit rolled back and I cannot tell if I already processed it, a message arrived twice and both times updated my state so now I have duplicate orders, "my service crashed mid-process and the message came again, and I cannot tell what I already applied", the broker confirmed delivery but my write failed and now I have lost or orphaned messages, I need recording a message as received and applying its change to succeed or fail together]
asks: [How do I make sure a redelivered message is recognised and skipped after my consumer crashes before acknowledging it?, What do you call the table where a consumer saves each incoming message id together with its work?, How do I stop my program doing the same job again when it is told about it a second time?, How do I commit the message id under a unique constraint with my business update before sending the ack?]
favourite: true
---

# Inbox

The receiving half of the dual-write problem, closed by making the record of a message and the work it asks for a single commit. The acknowledgement waits for that commit, so a crash costs a redelivery — which the record recognises — rather than a lost or doubled effect.

## What it is
<!--meta block=description-->

A service's database and its message broker share no transaction. If the service acknowledges a message first, a crash loses the work. If it does the work first, a crash before the acknowledgement runs the work twice. An inbox closes that gap: the service saves the message id and the work in one transaction. It acknowledges only after the commit, so a redelivery is recognised and skipped.

## Explained
<!--meta block=explain-->

An inbox is a table in your service's own database that records each message you have received. You write that record in the same transaction as the work the message asks for. You acknowledge the message to the broker only after that transaction commits. If you crash before the commit, the broker sends the message again and the work happens once. If you crash after the commit but before the acknowledgement, the resend finds its id already in the table and is skipped. Choose it when the sender promises at-least-once delivery and a repeat effect, such as a second shipment, is costly. At-least-once means that a message can arrive twice but is not lost. The broker's own dedup window does not cover a crash between the effect and the acknowledgement.

- **Handlers can still run twice.** Make them safe to repeat, and test with a staged duplicate.
- **The table grows.** Delete rows once the dedup window has passed.
- **Sender-supplied ids.** Reject two different bodies under one id, or the second is silently dropped.

**Example.** Message m-901 says order 55 is paid. Your handler inserts m-901 into the inbox and marks order 55 paid in one transaction, commits, then crashes before acknowledging. The broker sends m-901 again, the insert hits the unique id and is skipped, and the handler acknowledges without marking the order twice. A nightly job deletes rows older than the 7-day dedup window. At 100 messages a second, the table holds 60.5 million rows after each run and about 69 million before the next.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a message the broker may deliver twice land its effect once? Steps 2 and 3 commit together or not at all, and the acknowledgement in step 4 only goes out after they do."
flowchart LR
    Broker[("Broker")]:::ext
    Svc["Consumer service"]
    subgraph Tx["One atomic transaction"]
        Inbox[("Inbox table")]
        Orders[("Orders table")]
    end
    Cleanup["Cleanup job"]
    Broker -->|"1 deliver"| Svc
    Svc -->|"2 record message id"| Inbox
    Svc -->|"3 apply the effect"| Orders
    Svc -->|"4 ack, only after commit"| Broker
    Cleanup -->|"5 age out old rows"| Inbox
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens when the broker redelivers a message the service already committed? The insert collides on the unique id, nothing is re-applied, and the service acknowledges."
sequenceDiagram
    autonumber
    participant MB as Broker
    participant Svc as Service
    participant DB as Local database
    MB->>Svc: deliver message (at-least-once)
    Svc->>DB: insert inbox row + business row, one transaction
    DB-->>Svc: commit
    Note over Svc,MB: service crashes before the ack, so the message stays unacknowledged
    MB->>Svc: redeliver after visibility window
    Svc->>DB: insert inbox row + business row, one transaction
    DB-->>Svc: insert collides on the unique id, nothing re-applied
    Svc->>MB: ack, effects already applied
```

## Variations
<!--meta block=variations-->

- **Synchronous processing** — The handler processes the message immediately, inside the same request. The message and result commit together. Fast and simple, but if processing is slow it blocks the connection and handler timeouts become hazardous.
- **Deferred processing** — The handler commits the message to the inbox, acknowledges it and returns. A background job polls for unprocessed rows and locks each one, so two workers cannot take the same row. The job applies the effect and sets processed = true in one transaction, or a crash between them repeats the effect. A slow effect then no longer causes a handler timeout.
- **Per-aggregate inbox** — Each aggregate type, such as orders or payments, gets its own inbox table. Dedup and polling for a busy type then do not slow the others. Partitioning one shared table on the aggregate id is a different choice, which only spreads the load. Neither choice orders messages, so ordering still comes from the broker.
- **[CDC (Change Data Capture)](./change-data-capture.md)** — A tool like Debezium tails the database's [write-ahead log](./write-ahead-log.md). It turns each inbox insert into a message on a processing topic, so no job polls the table. That topic can repeat a message too. Its consumer sets the processed mark in the same transaction as the effect, and skips a row that is already marked.
- **Broker-side deduplication** — Some brokers drop a duplicate send inside a window. SQS (Simple Queue Service) FIFO (first in, first out) queues deduplicate on a message deduplication id over a five-minute interval. That covers a publisher that retried its send. It does not cover a send repeated hours later, or a receiver that crashes after the effect and before the acknowledgement. The receiver still needs its own dedup.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Solves the dual-write problem** from the receiving side with a single local transaction — no distributed transaction coordinator needed.
- **Guarantees at-least-once reception**, provided the broker retries unacknowledged messages. You acknowledge only after the commit, so a crash before the acknowledgement leads to redelivery, not loss.
- **A redelivered message is recognised** inside the retention window by its recorded id and skipped. Effects committed in that transaction land once, even while the broker keeps retrying. Effects outside it, such as a call to another service, still need idempotent handling.
- **Works with any relational database** and any broker that redelivers unacknowledged messages. It is a pattern, not a product.

### Cons
<!--meta polarity=con-->

- **Adds a table**, a cleanup job, and one more moving part to deploy and monitor.
- **Delivery stays at-least-once**. The broker can still deliver a message twice, and the inbox makes only its database effect happen once. The work reruns when an attempt rolls back, or when a duplicate arrives after cleanup. Effects outside the transaction must therefore be idempotent. A duplicate after cleanup repeats the database effect too, so keep rows past the maximum redelivery age.
- **Deferred processing buys timeout safety** with a poller that adds latency and steady read load. Shorten its interval only as far as the table can carry it. Or tail the log instead, and accept operating the connector.
- **The inbox table grows unbounded** without its own archiving or cleanup job.
- **The dedup key has to be the sender's**, so you inherit whatever it guarantees. If two distinct messages share an id, the second is dropped with no error. Check uniqueness at the boundary, and key on a combination the sender cannot repeat (flow, step, request id).

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A service must receive** and reliably process messages from a broker or event stream.
- **A lost message or a repeated effect** costs you, and your handlers can be made safe to repeat.
- **The database and the message** broker are separate systems with no shared transaction between them.

### Avoid when
<!--meta polarity=avoid-->

- **Your handler's effects are already** idempotent, such as a cache invalidation or an upsert, and the handler acknowledges only after its work commits. A redelivery then repeats the work with no harm.
- **A missed or doubled message costs nothing**. The message is a hint, such as a cache refresh or a metrics sample, so plain at-least-once handling is enough.
- **The extra table and cleanup/poller** complexity outweigh the reliability benefit for your domain and scale.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Payment message recorded with the order update** — Message m-901 says order 55 is paid. You insert m-901 into the inbox and mark order 55 paid in one transaction, then acknowledge. A crash before the acknowledgement brings m-901 back. The insert hits the unique id, so order 55 is paid once. Write the shipping request as an [outbox](outbox.md) row in the same transaction. The shipping service skips a repeated request id. A nightly job deletes rows past the 7-day dedup window.
- **Slow handler moved behind a poller** — Your handler takes longer than the broker's timeout allows. You write the message to the inbox, commit, acknowledge and return. A background job polls for unprocessed rows, and commits each effect together with its processed mark. The timeout stops causing redeliveries. The poller adds latency and read load. Shorten its interval only as far as the table carries it, or tail the log and operate the connector instead.
- **Saga step keyed on flow, step and request id** — A [saga](saga.md) participant receives step commands from many flows. You key the inbox on all three together, so two distinct messages rarely share a key. If they do, you compare the bodies and reject the second message with an alert, so none is dropped in silence.
- **Outside call made safe to repeat** — Your handler also calls another service, which the local transaction cannot cover. If you crash after that call but before the commit, the inbox row rolls back and the redelivery calls again. Make the call [idempotent](../../messaging/idempotency.md), and test it with a staged duplicate that lands in exactly that gap.

### Bad
<!--meta polarity=bad-->

- **Acknowledging before the commit** — The handler acknowledges the message, then starts the transaction. A crash between the two leaves the broker with nothing to resend and the database with no record of the work. The message is lost, which is the failure the inbox exists to prevent. Acknowledge only after the commit.
- **Trusting the broker's dedup window instead** — A team skips the inbox because its queue drops duplicate sends within a window. That catches a publisher that retried its send. It misses a receiver that applied the effect and crashed before acknowledging. It also misses a repeat send after the window has passed. In both cases the second shipment still goes out.
- **Inbox table with no cleanup job** — The inbox ships without archiving. At 100 messages a second the table gains 8.6 million rows a day and never shrinks, so every insert and dedup lookup gets slower. Delete rows once the dedup window has passed, and run that job from the first release.
- **Dedup key the sender can reuse** — The inbox keys on an id the sender reuses across distinct messages. The second message hits the unique id and is skipped as a repeat, and its work never happens. Nothing errors, so nobody notices. Assert uniqueness at the boundary, and reject two different bodies under one id.

## Use cases
<!--meta block=usecases-->

- **A shipping service consuming payment events** — Your service reads order-paid messages from a [message queue](../../messaging/message-queue.md) and ships goods. A second shipment costs real money, and the broker resends anything unacknowledged, so the effect must land once per message.
- **A database and a broker with no shared transaction** — Your service writes to its own database and acknowledges to a separate broker. A crash between the two either loses the message or repeats the work, which is the [dual-write inconsistency](../../../hazards/dual-write-inconsistency.md) on the receiving side.
- **Vendor callbacks in a verification flow** — An external vendor calls back with results and may send the same callback twice. You record the vendor's request id in the same transaction as the effect, so the second copy hits the unique id and is skipped. The result is never applied twice.
- **A redelivered batch of messages** — Your consumer receives messages in batches and the broker can resend a whole batch. One inbox row per batch member lets the retry apply only the members it still owes.
- **The receiving end of an outbox** — The sender publishes through an [outbox](outbox.md), which promises at-least-once delivery. The inbox is the matching guard on your side, turning that repeat-prone stream into effects that land once.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the inbox row and the work in one commit, then the ack"
// inbox has a unique index on the sender's message id.
async function onMessage(msg: Message) {
  await db.transaction(async (tx) => {
    const first = await tx.inbox.insertIfNew(msg.id);
    if (!first) return;                  // seen before — do nothing at all
    await tx.orders.markPaid(msg.orderId);   // the work, same commit
  });

  // Only now. Crash before this line and the sender simply sends again,
  // the inbox row is already there, and the order is not marked paid twice.
  await msg.ack();
}
```

```typescript summary="TypeScript — deduping a vendor callback on the sender's request id"
class BodyMismatch extends Error {}
// inbox has a unique index on (flow_id, step, provider_request_id);
// payload is jsonb.
// The collision — not a preceding SELECT — is what makes this safe when
// two copies of the same callback arrive at once.
async function onVendorCallback(tx: Transaction, cb: VendorCallback) {
  const claimed = await tx.query(
    `insert into inbox (flow_id, step, provider_request_id, payload, received_at)
     values ($1, $2, $3, $4, now())
     on conflict (flow_id, step, provider_request_id) do nothing
     returning flow_id`,
    [cb.flowId, cb.step, cb.providerRequestId, JSON.stringify(cb)],
  );
  if (claimed.rows.length === 0) {
    // Same key: a true duplicate only if the body matches too.
    const { rows } = await tx.query(
      `select payload = $4::jsonb as same from inbox
       where flow_id = $1 and step = $2 and provider_request_id = $3`,
      [cb.flowId, cb.step, cb.providerRequestId, JSON.stringify(cb)],
    );
    if (!rows[0].same) throw new BodyMismatch("one request id, two bodies");
    return;                                 // duplicate — no-op
  }

  // Same transaction as the claim: dedupe key, flow transition and
  // client webhook event commit together, or none of them do.
  await tx.query("update flow set state = $1 where id = $2",
    [nextState(cb), cb.flowId]);
  await tx.query(
    `insert into outbox (id, flow_id, topic, payload, published)
     values ($1, $2, $3, $4, false)`,
    [randomUUID(), cb.flowId, `persona.${cb.step}`, JSON.stringify(cb.result)],
  );
}
// Commit first, then ack. Crash before the ack? The vendor retries, the
// insert collides, and the flow does not advance twice.
async function onDelivery(db: Db, d: Delivery<VendorCallback>) {
  try {
    await db.transaction((tx) => onVendorCallback(tx, d.body));
  } catch (err) {
    if (!(err instanceof BodyMismatch)) throw err;  // no ack: the vendor retries
    // No retry can succeed. Park the message, alert on new rows, then ack.
    // A unique index on the payload's hash keeps a redelivery to one row.
    await db.query("insert into dead_letter (payload, reason) values ($1, $2) on conflict do nothing",
      [JSON.stringify(d.body), err.message]);
  }
  await d.ack();
}
// cleanupInbox: delete inbox rows older than the deduplication window.
```

## In the wild
<!--meta block=wild-->

- **NServiceBus Outbox** — NServiceBus 10; checks each incoming message id, then stores the id in the same database transaction as the handler's business data {#wild-nservicebus-outbox}
- **MassTransit** — v9 commercial, open-source v8 maintained through 2026; `UseEntityFrameworkOutbox` saves each `MessageId` in an `InboxState` table with the consumer's changes {#wild-masstransit}
- **Eventuate Tram** — current, Java Virtual Machine; `SqlTableBasedDuplicateMessageDetector` inserts each message id into `received_messages` inside the handler's transaction, and a key collision skips it {#wild-eventuate-tram}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Handler timeout** — For synchronous processing, the consumer's own deadline on handler work. Keep it below the broker visibility window, so an overrunning handler rolls back before the broker redelivers. Set it from the slowest handler runs you measure plus headroom, then check the broker redelivery rate after each change. Deferred processing sidesteps this entirely.
- **Broker visibility window** — How long the broker hides a received message before auto-redelivering if not acknowledged. Keep it longer than handler latency plus acknowledgement latency. A shorter window redelivers messages that are still being processed. A longer window delays redelivery after a consumer crash.
- **Processor poll interval** — For deferred processing, how often the background job scans for unprocessed rows. Shorter cuts end-to-end latency but raises steady read load; CDC sidesteps polling entirely.
- **Dedup retention window** — How long a processed row is kept before a job deletes or archives it. A duplicate that arrives later than that is not caught. Set it from the broker's maximum redelivery age, not from a round number of days.

### Signals to watch
<!--meta polarity=signal-->

- **Inbox backlog depth** — Count of rows with processed = false, which exist only in deferred processing; synchronous rows are written already processed. Alert on the age of the oldest unprocessed row against your processing-latency target, not on count alone. Steady growth means the processor is not keeping up or handlers are failing.
- **Processing latency** — Time between message arrival and processed = true. The end-to-end latency; dominated by handler latency and the processor poll interval.
- **Handler error rate** — Failed processing attempts per interval. In synchronous processing, errors leave messages unacknowledged. In deferred processing, they leave rows unprocessed.
- **Broker redelivery rate** — Messages the broker redelivered due to unacknowledged or visibility window timeout. High redelivery creates duplicate-detection pressure on the inbox and its handlers.

### Failure modes under load
<!--meta polarity=failure-->

- **Handler timeout cascade** — A slow handler overruns the visibility window, so the broker redelivers the message. The extra deliveries slow the handler more, and more messages time out. Deferred processing breaks this cycle.
- **Inbox backlog starvation** — Handler failures or a rejecting downstream service stall processing. In synchronous mode, messages stay unacknowledged and the broker redelivers more of them. In deferred mode, unprocessed rows pile up in the table.
- **Idempotency key collision** — A flaw in the sender's key generation gives two different messages the same id. The second is dropped with no error, unless the handler compares the bodies.
- **Table bloat stalls polling** — Cleanup lags and, without an index on unprocessed rows, the poll query scans millions of processed rows. Each poll gets slower, so the backlog grows.

### Readiness checklist
<!--meta polarity=check-->

- Handlers are demonstrably idempotent — same message id produces same result, no matter how many times delivered
- A partial index on processed = false keeps the processor's poll query fast as the table grows
- The cleanup job is itself monitored — a silently dead one looks exactly like a healthy one until the poll slows down
- A handler that overruns the window has been exercised — the redelivery it causes lands on the dedup key rather than on a second effect
- Inbox backlog depth and processing latency are monitored with alerts on sustained growth or degradation
- The dedup key is the sender's. A message whose key repeats with a different body is rejected, parked in a dead letter table and raises an alert

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Consistency & Replication](../../../themes/consistency-and-replication.md) — Make the receipt and the write atomic {#fluency-consistency-and-replication}
- [Multi-Step Processes](../../../themes/multi-step-processes.md) — Apply a received step exactly once {#fluency-multi-step-processes}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Message Queue](../../messaging/message-queue.md) — Source of messages; broker must support acknowledgement
- [Saga](./saga.md) — Receive saga steps reliably via the inbox
- [Publish-Subscribe](../../messaging/pubsub.md) — The inbox makes receiving atomic with processing
- [Change Data Capture](./change-data-capture.md) — A CDC connector can replace the inbox's processing poll
- [Domain Event](../../ddd/domain-event.md) — Receives domain events and applies each one once

**Requires**

- [Idempotency](../../messaging/idempotency.md) — A handler must be safe to repeat, since duplicate delivery is inherent

**Often confused with**

- [Outbox](./outbox.md) — Opposite direction: outbox publishes reliably, inbox receives reliably

**Prevents**

- [Dual-Write Inconsistency](../../../hazards/dual-write-inconsistency.md) — Recording the message and applying its effect in one local transaction leaves no gap between the two

**Demonstrated by**

- [WhatsApp](../../../designs/whatsapp.md) — the server records a message's id and its sequence number in one transaction, so it recognises a retried send; its own Inbox table only holds undelivered copies
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — the receive-side guard generalised past callbacks: a create or submission writes its inbox row in the same commit as its change

<!-- relationships:end -->
