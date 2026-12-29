---
title: Outbox
description: Writes the event and the state change in one local transaction
area: distributed-data
owner: Oleksandr Derechei
tags: [messaging, decoupling, durability]
status: stable
aliases: [transactional outbox, outbox table, transactional messaging, dual write fix]
solves: [my database commit succeeded but the event never reached the broker, the broker was down for a second and we silently lost the notification, "I published a message and then the transaction rolled back, so downstream believes something that never happened", other services are missing updates and I cannot tell which ones got dropped, I need the write and the message to happen together but they are two different systems]
asks: [How do I save an order and reliably publish its Kafka event without a distributed transaction?, What is the technique of storing messages in your own database first and letting a relay send them afterwards?, "How do I make sure a message always gets sent after I save something, even if the program crashes?", "Should a polling relay or change data capture publish unsent rows, and how do consumers deduplicate its repeats?"]
favourite: true
---

# Outbox

Commits the state change and its event in one local transaction, then a relay publishes the event at least once. The write and its notification cannot drift apart, even when the broker is down at commit.

## What it is
<!--meta block=description-->

A service's database and its message broker share no transaction. Saving a change and announcing it can therefore fail apart: the event is lost, or it announces something rolled back. An outbox is a table in the service's own database. The service writes the message in the same transaction as the change, and a relay publishes it afterwards, retrying until it lands.

## Explained
<!--meta block=explain-->

A separate relay process reads unsent outbox rows, publishes them to the broker, and marks them sent, retrying until they land. Without the outbox you face two bad branches. Commit then publish, and a crash between them loses the message with no error anywhere. Publish then commit, and a rollback announces something that never happened. Choose it over publishing straight from the request handler when a lost message is a correctness bug. The relay can retry a database row for hours, while a handler gets one attempt.

- **At-least-once delivery.** A relay that dies after publishing but before marking publishes again. Give every message an id so consumers skip repeats.
- **Growing table.** It sits on the write path. Delete sent rows and index the unsent ones.
- **Order per key only.** Pick the key, such as the order id, on purpose.

**Example.** A service takes 200 orders a second. For order 8812 it inserts the order row and an outbox row, with its own message id 55021, in one transaction. A relay polls every 500 ms for up to 100 unsent rows, publishes them and marks them sent. That ceiling is 200 rows a second, the write rate, so a burst grows the backlog; size batch or interval for peak load. If it crashes after publishing but before marking, it publishes message 55021 again on restart, and the consumer skips that handled id. The table gains 17.3 million rows a day, so a nightly job deletes sent rows older than a day. An index on unsent rows speeds the poll.

## How it works
<!--meta block=structure-->

```mermaid caption="How does the order's event reach another service without a distributed transaction? Steps 1 and 2 commit together or not at all; the relay picks up from there, and marks the row only once the broker has taken it — which is why a crash between 4 and 6 delivers twice."
flowchart LR
    Svc["Order Service"]
    subgraph Tx["One atomic transaction"]
        Orders[("Orders table")]
        Outbox[("Outbox table")]
    end
    Relay["Relay"]
    Broker[("Broker")]:::ext
    Consumer["Shipping Service"]:::ext
    Svc -->|"1 write order"| Orders
    Svc -->|"2 insert event"| Outbox
    Relay -->|"3 read unpublished"| Outbox
    Relay -->|"4 publish"| Broker
    Broker -->|"5 deliver"| Consumer
    Relay -->|"6 mark published"| Outbox
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens to an outbox row when the broker is down? It commits with the service's write in one local transaction, and the relay, running independently, marks it done only after the broker acks."
sequenceDiagram
    autonumber
    participant Svc as Service
    participant DB as Local database
    participant Rel as Relay
    participant MQ as Broker
    Svc->>DB: insert business row + outbox row, one transaction
    DB-->>Svc: commit
    Rel->>DB: poll unpublished outbox rows
    alt broker reachable
        Rel->>MQ: publish message
        MQ-->>Rel: ack
        Rel->>DB: mark row published
    else broker down
        Rel--xMQ: publish fails
        Note over Rel,DB: row stays unpublished, retried next poll
    end
```

## Variations
<!--meta block=variations-->

- **Polling relay** — A process periodically queries the outbox for unpublished rows and publishes them. It marks or deletes each row once the broker has taken it. It sees only committed rows, so a rolled-back write publishes nothing. Simple to build and reason about, at the cost of polling latency and steady read load on the table.
- **Transaction log tailing ([change data capture (CDC)](./change-data-capture.md))** — A connector like Debezium tails the database's [write-ahead log](./write-ahead-log.md) or binlog. It turns each outbox insert into a broker message with no polling and near-zero added latency.
- **[Event Sourcing](../../architecture/event-sourcing.md)** — When every write is already an appended event, the event store doubles as the outbox — there is no separate table.
- **Shared versus per-aggregate outbox table** — One outbox table serves the whole service, or each aggregate type gets its own. A table per type keeps a busy aggregate type from slowing the relay of the others.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Solves the dual-write problem** with a single local transaction (atomic, consistent, isolated, durable) — no distributed transaction coordinator needed.
- **Gives at-least-once delivery** while the relay runs and unpublished rows are kept: a broker outage at commit time loses nothing, only delays it.
- **Recovery is just retrying unpublished rows** — no special failure-handling logic in the request path.
- **Works with any relational database and any broker**. It is a pattern, not a product.

### Cons
<!--meta polarity=con-->

- **Adds a table**, a relay process, and one more moving part to deploy and monitor.
- **Delivers at-least-once, not exactly-once** — consumers must dedupe or tolerate replays.
- **Polling relays add publish latency** and steady read load. Shorten the interval only as far as the table can carry it, or move to log tailing and operate the connector.
- **The outbox table grows unbounded** without its own archiving or cleanup job.
- **Ordering holds only per key.** One global stream serialises unrelated aggregates. A per-row key drops the sequence you wanted. Choose the aggregate key on purpose.
- **A row the broker keeps rejecting stalls its key** in an ordered relay. Cap retries, park the row as failed and alert. Decide whether later rows for that key wait.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A service must update** its own data and reliably announce that change to other services or a broker.
- **You need at-least-once delivery** that survives a crash or a broker outage right after commit.
- **The database and the message** broker are separate systems with no shared transaction between them.

### Avoid when
<!--meta polarity=avoid-->

- **Nothing outside the service's own** transaction needs to know about the change.
- **An occasional missed notification** is acceptable and the extra table and relay are not worth running.
- **Delivery volume and stakes** are low enough that a direct, synchronous call is simpler and fast enough.
- **The log or event store** is already the source of truth. Prefer [event sourcing](../../architecture/event-sourcing.md) when every write is an appended event. Prefer [change data capture](./change-data-capture.md) alone when a connector can read the database log without a table.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Order and its message in one transaction** — A checkout service inserts order 8812 and an outbox row carrying message id 55021 in one transaction. If the broker is down at commit, the row waits and the relay publishes it once the broker is back. If the transaction rolls back, no row exists, so nothing announces an order that never happened.

  ```typescript
  await db.transaction(async (tx) => {
    await tx.insert("orders", { id: 8812, status: "placed" });
    await tx.insert("outbox", {
      messageId: 55021, key: "8812", type: "OrderPlaced",
    });
  }); // no broker call here: the relay publishes later
  ```

- **Relay sized for peak, table kept short** — You write 200 rows a second. A relay that polls every 500 ms for 100 rows only keeps pace. Raise the batch to 500, a ceiling of 1,000 rows a second. After a one-minute relay outage, 12,000 rows wait, and the spare 800 a second clears them in 15 seconds. Index unsent rows and delete sent rows after a day, because the table gains 17.3 million rows daily.

- **Messages ordered by the order id** — Key each outbox row by its order id. The relay publishes in sequence per key, and the broker groups by that same key. Events for one order arrive placed, then paid, then shipped, while unrelated orders publish side by side.

- **A rejected row parked, not retried forever** — The broker keeps rejecting one row, and in an ordered relay that row stalls its key. The other keys go on. Cap the retries, mark the row failed and alert. Then decide whether later rows for that key wait for a fix or publish and reorder.

### Bad
<!--meta polarity=bad-->

- **Outbox row written in its own transaction** — The service commits the order, then inserts the outbox row in a second transaction. A crash between the two loses the message with no error anywhere, which is the same [dual write](../../../hazards/dual-write-inconsistency.md) you started with.
- **Consumers that assume each message arrives once** — The relay publishes message 55021, then crashes before marking it sent, and publishes it again on restart. A consumer with no dedupe applies the order twice. Give every message an id and have consumers skip ids they have handled, through [idempotency](../../messaging/idempotency.md) or an [inbox](inbox.md).
- **An outbox for a change nobody reads** — You add an outbox table and a relay to a service whose changes no other service consumes. You now run a relay and a growing table and buy nothing, because no second system needs keeping in step.
- **An outbox beside an event store** — Your service already appends every write as an event to an [event store](../../architecture/event-sourcing.md). An outbox table copies each event into a second place to relay and clean. Publish from the event store instead.

## Use cases
<!--meta block=usecases-->

- **Checkout announcing a placed order** — Your checkout service saves the order in its own database and must tell other services through a broker. The database and the broker share no transaction, so the outbox makes the announcement commit or roll back with the order.
- **Each step of a saga** — Each local step of a [saga](saga.md) commits its state change and the event that starts the next step together. A crash between steps then cannot strand the saga with its state saved and its next step never told.
- **A client webhook for a state change** — A know your customer (KYC) flow commits each state transition and its webhook event in one transaction. The [identity verification design](../../../designs/persona-identification.md) covers such a flow.
- **A read model that must not miss an event** — A [command query responsibility segregation (CQRS)](../../architecture/cqrs.md) read model is built from the write side's events. The relay drains the outbox to feed it.
- **A front end that writes, then queues work** — In a [web-queue-worker](../../architecture/web-queue-worker.md) setup, the front end saves a record and enqueues a job. A crash between the two leaves a record with no job. Writing the job as an outbox row closes that gap.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the order and the message about it, in one commit"
// One transaction, two rows: the change, and the message announcing it.
await db.transaction(async (tx) => {
  await tx.orders.insert(order);
  await tx.outbox.insert({
    id: randomUUID(),     // the message id consumers dedupe on
    key: order.id,        // the broker keeps order within this key
    topic: "order.placed",
    payload: JSON.stringify(order),
    published: false,
  });
});                       // both rows land, or neither does; the database numbers seq

// Elsewhere, on its own schedule: deliver whatever has not gone yet, lowest seq first.
// A publish that throws ends this run. The relay in the next sketch isolates a bad row.
for (const row of await db.outbox.unpublishedBySeq(100)) {
  await broker.publish(row.topic, row.payload, { key: row.key, messageId: row.id });
  await db.outbox.markPublished(row.id);   // crash here and it is sent again
}
```

```typescript summary="TypeScript — a flow transition, its webhook event, and a relay"
// Same local transaction: flow state change + outbox row
async function clearFlow(tx: Transaction, flowId: string, personaId: string) {
  await tx.query(
    "update flow set state = $1 where id = $2",
    ["cleared", flowId],
  );
  // outbox also has a seq bigserial column the database assigns; the UUID id gives no write order.
  // Its attempts and failed columns default to 0 and false.
  await tx.query(
    `insert into outbox (id, flow_id, topic, payload, published)
     values ($1, $2, $3, $4, false)`,
    [randomUUID(), flowId, "persona.cleared",
     JSON.stringify({ flowId, personaId, state: "cleared" })],
  );
  // Both rows commit together, or neither does. Nothing can leave the
  // flow cleared while the client is never told.
}

// Relay: runs independently, drains unpublished rows.
// One transaction, so the row claim (for update skip locked) holds until
// the rows are marked; a second relay instance skips the claimed rows and
// takes later ones, so per-key order holds only with one relay per key.
// deliver throws Rejected when the receiver refuses the message itself.
// Limit of this toy: once 100 rows wait for receivers that are down, they fill every
// batch and no other flow is sent. Production skips a failed flow until a retry time.
const MAX_REJECTIONS = 5;
async function relayOnce(db: Db, webhooks: WebhookSender) {
  await db.transaction(async (tx) => {
    const rows = await tx.query(
      `select * from outbox where published = false and failed = false
       order by seq limit 100 for update skip locked`,
    );
    const stalled = new Set<string>();         // flows with an undelivered row
    for (const row of rows) {
      if (stalled.has(row.flow_id)) continue;  // keep this flow's order
      try {
        await webhooks.deliver(row.topic, row.payload, { messageId: row.id });
      } catch (err) {
        stalled.add(row.flow_id);              // the rest of the batch goes on; the next poll retries
        // Only a rejection counts, so an outage parks nothing. Alert on failed rows:
        // once a row is parked, the later rows of its flow go out without it.
        if (err instanceof Rejected) {
          await tx.query(
            `update outbox set attempts = attempts + 1,
             failed = (attempts + 1 >= $2) where id = $1`,
            [row.id, MAX_REJECTIONS],
          );
        }
        continue;
      }
      await tx.query(
        "update outbox set published = true where id = $1",
        [row.id],
      );
    }
  });
}
```

## In the wild
<!--meta block=wild-->

- **Debezium** — Outbox Event Router since 2019; reads each outbox insert from the database log and keys the Kafka message by aggregate id. {#wild-debezium}
- **Spring Modulith** — Event Publication Registry since 2023; stores each event in the business transaction, and `@Externalized` events go to Kafka or another broker. {#wild-spring-modulith}
- **MassTransit** — v9 is commercial, and maintenance of open-source v8 ends after 2026; `AddEntityFrameworkOutbox` saves messages in the business write's Entity Framework Core transaction. {#wild-masstransit}
- **`DotNetCore.CAP`** — Open-source event bus for C#; writes messages to a local table in the business transaction, then relays them to the broker. {#wild-cap}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Relay poll interval** — For a polling relay, how often it scans for unpublished rows. Shorter cuts publish latency but raises steady read load on the outbox table; log-tailing (CDC) sidesteps the tradeoff entirely.
- **Fetch batch size** — Rows drained per relay iteration (the row limit in the poll query). Larger batches amortize round-trips but hold locks longer and enlarge the replay window on a mid-batch crash.
- **Ordering and dedup keys on the published message** — The broker orders messages within a key. Kafka uses the partition key, and an SQS first in, first out (FIFO) queue uses MessageGroupId. SQS FIFO also dedupes on MessageDeduplicationId, over a 5-minute interval. Too wide a group queues unrelated aggregates behind each other. Too narrow loses per-aggregate order. After 5 minutes SQS accepts the same id again, so consumers still dedupe. Debezium's router (`io.debezium.transforms.outbox.EventRouter`) routes on the `aggregatetype` column and keys on `aggregateid`.
- **Cleanup / retention cadence** — How aggressively a job deletes or archives already-published rows, which sets the steady-state size of the table the relay polls. Keep sent rows only as long as replay and audit require.
- **Delivery retry / backoff** — How many times the relay retries a rejected row before parking it, and how long it waits between attempts. The wait keeps a short broker outage from making the relay retry in a tight loop.

### Signals to watch
<!--meta polarity=signal-->

- **Outbox backlog depth** — Count of rows with published = false, without the rows parked as failed. Steady growth means the relay is not keeping up with write volume.
- **Publish lag** — Time between a row insert and its mark-published. The end-to-end latency other services see; dominated by poll interval for a polling relay.
- **Outbox table size / dead-row count** — Total rows and published rows not yet deleted. In PostgreSQL, also count the dead row versions that vacuum has not reclaimed. Rising size often means that the cleanup job or vacuum is behind, which makes poll scans more expensive.
- **Broker delivery error rate** — Failed publishes per interval. A sustained rise is what precedes an exploding backlog.

### Failure modes under load
<!--meta polarity=failure-->

- **Relay falls behind** — Write bursts outrun the relay and backlog grows without bound; downstream services see ever-later events. Scale the relay or shard the outbox by aggregate.
- **Duplicate delivery** — The relay crashes after publishing but before marking the row published; on restart it republishes. At-least-once is inherent — consumers must dedupe.
- **Table bloat stalls polling** — Cleanup lags and, without an index on unpublished rows, the poll query scans millions of published rows. Each poll gets slower, so the backlog grows.
- **Concurrent relays double-publish** — Two relay instances with no row claim select the same unpublished rows and both deliver them. The duplicate rate then rises when you add relays to handle more volume.

### Readiness checklist
<!--meta polarity=check-->

- A partial index on published = false keeps the poll query fast as the table grows
- The relay scans in sequence order and publishes with the aggregate key as the ordering key, so write order holds per key only. A transaction that commits late can be passed over, so consumers tolerate a gap or a reorder
- The cleanup job is itself monitored — a silently dead one looks exactly like a healthy one until the poll slows down
- Consumers dedupe on message id — the pattern is at-least-once, never exactly-once
- Only one relay can claim a given row (row lock that skips locked rows, lease, or single instance). Instances that skip locked rows give up per-key order unless each owns a range of keys
- Backlog depth and publish lag are monitored with an alert on sustained growth

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Consistency & Replication](../../../themes/consistency-and-replication.md) — Make the event and the write atomic {#fluency-consistency-and-replication}
- [Multi-Step Processes](../../../themes/multi-step-processes.md) — Emit step events atomically with the state change {#fluency-multi-step-processes}
- [Microservices Design](../../../themes/microservices-design.md) — Commit the state change and its event together {#fluency-microservices-design}
- [Data Platform](../../../themes/data-platform.md) — Close the gap between the store and the broker {#fluency-data-platform}

<!-- fluency:end -->

## Check yourself
<!--meta block=selfcheck-->

> **Which failure does the outbox remove?**
>
> The dual write, where the database commits but the broker publish is lost, see [pro 1](outbox.md#tradeoffs-pro-1).

> **Why must consumers of an outbox be idempotent?**
>
> Delivery is at least once, so a relay retry can replay an event, see [con 2](outbox.md#tradeoffs-con-2).

> **What grows without bound if you forget it?**
>
> The outbox table, unless a job archives or deletes published rows, see [con 4](outbox.md#tradeoffs-con-4).

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Event Sourcing](../../architecture/event-sourcing.md) — Append the event, publish reliably
- [Saga](./saga.md) — Publish each saga step reliably via the outbox
- [Message Queue](../../messaging/message-queue.md) — A relay drains the outbox to the broker
- [Asynchronous Request-Reply](../routing/async-request-reply.md) — Async request-reply needs it so an accepted job is never left unqueued
- [Claim Check](../../messaging/claim-check.md) — Relay the reference, not the payload
- [Minimize Coordination](../../../principles/minimize-coordination.md) — The outbox removes the coordination a dual write would otherwise need
- [Functional Partitioning](../routing/functional-partitioning.md) — Publishing across a functional boundary is the case it exists for: two stores, one atomic write
- [Web-Queue-Worker](../../architecture/web-queue-worker.md) — The front-end-writes-then-enqueues sequence is the classic place this gap opens.
- [Publish-Subscribe](../../messaging/pubsub.md) — The outbox makes publishing atomic with the write
- [CQRS](../../architecture/cqrs.md) — The relay that drains an outbox is how a command query responsibility segregation (CQRS) read model stays fed without a lost event
- [Event-Carried State Transfer](../../messaging/event-carried-state-transfer.md) — An outbox is the safe way to emit state-carrying events.
- [Optimistic Concurrency Control](./optimistic-concurrency-control.md) — A version-checked write can carry the event row
- [Domain Event](../../ddd/domain-event.md) — The outbox row is usually a domain event raised by the change.
- [Write-Ahead Log](./write-ahead-log.md) — Log tailing reads the outbox insert from it
- [Dead Letter Channel](../../messaging/dead-letter-channel.md) — Park a repeatedly rejected row as failed
- [Event-Driven Architecture](../../architecture/eda.md) — The usual way to publish events reliably
- [Message Flow](../../../themes/message-flow.md) — The claim check, routing and bridge steps on a channel publish through it so a message never outruns the state it points at.
- [Unit of Work](../../enterprise/unit-of-work.md) — A unit of work can write the outbox row in its commit transaction
- [Aggregate](../../ddd/aggregate.md) — Each outbox row is written by one aggregate's save

**Alternative to**

- [Change Data Capture](./change-data-capture.md) — The outbox publishes events that the service wrote on purpose; change data capture alone publishes raw row changes

**Requires**

- [Idempotency](../../messaging/idempotency.md) — Delivery is at least once, so consumers must dedupe the replayed messages the relay can send twice

**Often confused with**

- [Inbox](./inbox.md) — Opposite direction: outbox publishes reliably, inbox receives reliably

**Prevents**

- [Dual-Write Inconsistency](../../../hazards/dual-write-inconsistency.md) — Removes the second write, so nothing is lost in the gap
- [Distributed Monolith](../../../hazards/distributed-monolith.md) — Records the event in the same transaction as the state change, so a synchronous call that needs no answer can become an event
- [Monolithic Persistence](../../../hazards/monolithic-persistence.md) — Keeps events reliable after data is split across stores. The outbox makes a split safer but does not start one

**Exposed to**

- [Retry Storm](../../../hazards/retry-storm.md) — Can fall into retry storm when a relay that republishes after a failure floods a recovering broker
- [Poison Message](../../../hazards/poison-message.md) — A row the broker keeps rejecting stalls its key

**Demonstrated by**

- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — a case study that keeps the guarantee without a second table: the relay reads an append-only record of flow events and remembers its position in each flow
- [CamelCamelCamel](../../../designs/camelcamelcamel.md) — the price tracker writes a change notice with each price row, and a single notifier polls the notices to send alerts

**Implemented by**

- [Messaging & Eventing](../../../capabilities/messaging.md) — Change data capture can read the outbox table and publish its rows, so you do not write the relay.
- [Databases](../../../capabilities/databases.md) — A change stream off the primary, or Debezium, can relay outbox inserts

<!-- relationships:end -->
