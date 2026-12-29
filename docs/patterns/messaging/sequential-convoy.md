---
title: Sequential Convoy
description: Keeps order inside each group while groups run in parallel
area: messaging
owner: Oleksandr Derechei
tags: [messaging, throughput, isolation]
status: stable
aliases: [message sessions, session-based ordering, message groups, ordered processing per key, FIFO message groups]
solves: [two workers processed the same order's updates out of sequence and corrupted it, i need one customer's messages in order but cannot afford a single consumer, adding consumers to the queue broke the ordering our state machine depends on, one stuck message is blocking every other customer's work]
asks: [How do I process events for each account strictly in sequence while different accounts are handled at the same time?, What is the messaging pattern where related messages line up in their own lane and other lanes keep moving?, How can many workers share a job list but still do each person's jobs in the right order?, How do I pick a partition key so one order's events stay serialised across competing consumers?]
---

# Sequential Convoy

Partitions a stream by a category key and gives each category to one consumer at a time. Ordering holds per group, not across the queue, and the number of groups sets the parallelism.

## What it is
<!--meta block=description-->

A sequential convoy keeps related messages in order while unrelated ones run in parallel. It fits when order matters per entity, such as one order's events, and a single consumer cannot scale.

## Explained
<!--meta block=explain-->

You stamp each message with a key naming its group, such as an order id. The broker lets only one consumer work on a group at a time, in arrival order, while other consumers take other groups. Choose it over a single consumer, which keeps order but cannot scale. Choose it over competing consumers when two workers must not apply events of one order at the same time.

- **Key choice.** The key sets both order and parallelism. Pick the smallest entity whose events must be ordered: too wide makes one lane.
- **Poison message.** A message that always fails blocks its group. Count attempts and move it to a dead-letter queue (a side queue).
- **Lock timing.** Too short a lock redelivers work in progress; too long freezes the group behind a dead consumer. Renew while the handler works.

**Example.** An order produces 4 events: created, item added, item amended, cancelled. Each takes 100 ms to handle, so one group moves at most 10 messages a second. With 8 consumers each holding one group, you handle up to 80 a second across 8 orders, and each order stays in sequence. Competing consumers could apply amended before added. The cost: if amended always fails, 5 attempts hold that order for 5 x 100 ms = 0.5 s, plus the waits between attempts. Then amended goes to the dead-letter queue. Cancelled runs without it, which is safe only if cancelled does not need it. Keying by customer instead of order would put a customer with 50 orders in one lane.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one entity's ordering survive parallel consumers? The broker keeps each key's messages in arrival order, and the lock at step 2 gives each group exactly one consumer at a time."
flowchart LR
    P["Producer"]
    subgraph B["Broker — one queue, grouped by category key"]
        GA[("Group A, FIFO")]
        GB[("Group B, FIFO")]
        GC[("Group C, FIFO")]
    end
    CA["Consumer holding A"]
    CB["Consumer holding B"]
    CC["Consumer holding C"]
    P -->|"1 stamp the category key"| B
    GA -->|"2 exclusive lock, in order"| CA
    GB -->|"2 exclusive lock, in order"| CB
    GC -->|"2 exclusive lock, in order"| CC
```

```mermaid caption="What happens when a second consumer asks for a locked group, or the holder stalls? The second consumer is refused and takes another group; a holder that outlives its lock loses the group, and its messages come back."
sequenceDiagram
    autonumber
    participant P as Producer
    participant B as Broker
    participant C1 as Consumer 1
    participant C2 as Consumer 2
    P->>B: created, item added, item amended (order-7)
    P->>B: created (order-9)
    C1->>B: accept group order-7
    B-->>C1: exclusive lock granted
    C2->>B: accept group order-7
    B-->>C2: refused, already locked
    C2->>B: accept group order-9
    B-->>C2: lock granted, runs in parallel
    alt consumer 1 stalls past the lock duration
        B-->>B: lock expires, messages redelivered
        Note over B,C2: another consumer may reprocess — handlers must be idempotent
    end
```

## Variations
<!--meta block=variations-->

- **Broker-native sessions** — The broker owns the grouping and the locking. The producer sets a session identifier, and accepting a session grants an exclusive lease plus in-order delivery. It needs the least code and gives the strongest guarantee, but not every queue offers it, and some gate it behind a higher tier.
- **Partitioned log** — A log broker hashes the key to a partition and assigns each partition to one consumer. Ordering then holds per partition, so two keys in one partition also share a lane. Adding partitions moves some keys to other partitions, where a key's new messages can run before its old ones. Pause the producers and drain the topic before you add partitions.
- **Consumer-side coordination** — Where the broker has no notion of groups, the consumer takes a [Distributed Lock](../distributed/coordination/distributed-lock.md) on the key for each message. The lock alone does not keep order: two consumers can receive messages 1 and 2, and the holder of 2 can lock first. Number the messages and store the last number applied for each key. Under the lock, apply only the next number, put a later one back and skip an earlier one. Lease expiry, fencing and duplicate suppression also become your code.
- **Serial-to-parallel transition** — One processor drains a first queue strictly in order, splits each batch into messages and stamps the category key. It forwards them to a second, key-partitioned queue, where consumers fan out. That first stage caps the whole pipeline.
- **Sequence numbers over arrival order** — Rather than trusting arrival order, the producer numbers each message within its category and the consumer verifies the run. Add it when variable latency can reorder messages before the broker sees them. An end-of-sequence flag on the last message marks the run complete.
- **Bracketed batches** — Where strict order costs too much throughput, mark a run with a start and an end message. Consumers process the messages between them in parallel and store the results. When all have finished, one write applies the run as a unit. Use it only when messages inside a run do not depend on each other.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Ordering stops being a scaling ceiling**. Throughput grows with the number of active groups, up to the handler slots you run and, on a partitioned log, the partition count.
- **Whole classes of defect never get written**. No two workers touch one entity at once while the lock holds, so races, out-of-order updates and reordering buffers do not occur. An expired lock redelivers mid-message, so handlers still need idempotence.
- **Producers stay ignorant of consumers**. They stamp a key and enqueue; consumer count, placement and identity change underneath without them.
- **The blast radius of a stuck message** is one group rather than the whole queue. With a partitioned log it is the partition, so every key sharing it stalls too.

### Cons
<!--meta polarity=con-->

- **Per-group throughput is capped** by single-message latency, because the lane is serial by construction. To raise that ceiling, cut handler time, or apply several consecutive messages of one group in one write.
- **A poison message blocks its group** until something removes it, so delivery-attempt counting and a dead-letter path are mandatory rather than optional. Dead-lettering skips that message and breaks the group's order: park the group, or move on only where later messages tolerate the gap.
- **Lock duration is a two-sided mistake**. Too short redelivers work a slow handler was still doing; too long freezes a group behind a consumer that has already died.
- **A wrong key silently corrupts a group**. Nothing rejects a misrouted message, so producer-side key assignment needs validating and, where the consequence is severe, checking again at the consumer.
- **Operations gain a second dimension**. You now watch how many groups are active and how deep each one is, not just total queue depth. Dead-lettered groups need their own replay workflow.
- **Cost tracks active groups** when consumers autoscale on them. Each locked group occupies a handler slot, so more distinct keys need more compute at the same total volume. With a fixed number of slots, the extra groups wait instead.
- **Every group depends on one broker**, whose availability is the ceiling on the guarantee the pattern advertises.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Messages arrive in a meaningful order**, and applying them out of that order produces a wrong result rather than a slow one.
- **The stream splits into independent categories** — per order, per account, per device — with no cross-category dependency.
- **There are far more categories** than consumers, so many groups still run in parallel.
- **You already run competing consumers** and have seen events of one entity applied out of order.

### Avoid when
<!--meta polarity=avoid-->

- **Ordering does not matter**. Competing consumers gives the same throughput with none of the locking, monitoring or poison-message coupling.
- **One key is hot** — One key needs more than one message per handler latency, which is the limit of a group.
- **The natural key yields very few groups**, because parallelism is then bounded by that count no matter how many consumers you run.
- **The handlers can be made commutative**, so any order gives the same result and you need no lanes. Idempotence alone is not enough: it makes a repeat safe, not a changed order.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Keying by order id across 8 consumers** — An order emits created, item added, item amended and cancelled, and each takes 100 ms to handle. Key by order id and run 8 consumers. You handle up to 80 messages a second across 8 orders, and each order applies its events in sequence. Competing consumers could apply amended before added. The cost is a ceiling of 10 messages a second on any one order.
- **An attempt limit and a dead-letter path** — Count delivery attempts and move a message to the [dead-letter channel](dead-letter-channel.md) after 5. An always-failing amended event then holds its order for 5 x 100 ms = 0.5 s, plus the waits between attempts. Cancelled then runs without amended, so do this only where later events tolerate the gap. Otherwise stop the whole order and page someone. Without a limit, a failing order never moves. On a partitioned log its whole partition waits.
- **Renewing the lock while the handler works** — Renew the group lock while the handler runs instead of picking one fixed timeout. Keep the handler idempotent as well, because an expired lock still redelivers mid-message.
- **A serial stage feeding a keyed queue** — One processor drains an ordered source, splits each batch into messages and stamps the category key. It forwards them to a key-partitioned queue. Consumers fan out from there. That first stage caps the whole pipeline, so keep its per-item work small.

### Bad
<!--meta polarity=bad-->

- **Keying by customer instead of order** — You key by customer id to be safe. A customer with 50 orders now runs all of them in one lane, at most 10 messages a second at 100 ms each. Orders that never depended on each other wait in line. Pick the smallest entity whose events must be ordered. If one order alone needs more than 10 a second, no key fixes it. Cut handler time, or apply several events in one write.
- **A convoy on a stream where order does not matter** — You add group keys to independent messages whose order changes nothing. You now carry locking, per-group monitoring and poison-message coupling for the throughput [competing consumers](competing-consumers.md) already gave you. Use competing consumers, which need idempotent handlers but no lanes.
- **Assuming one lane per key on a partitioned log** — On a partitioned log, ordering holds per partition, not per key. Two keys hashed to one partition share a lane, so a [poison message](../../hazards/poison-message.md) on one stalls the other. Plan dead-letter handling and stall alerts per partition, not per key.
- **Trusting the producer key unchecked** — A producer stamps the wrong key on a message. Nothing rejects it, so the message joins another entity group and is applied there in order, silently corrupting that group. Validate key assignment at the producer and, where the consequence is severe, check it again at the consumer.

## Use cases
<!--meta block=usecases-->

- **Per-order event streams** — An order service emits created, amended and cancelled events, and applying them out of order gives a wrong result. Key by order id so each order stays in sequence while many orders process at once.
- **Many accounts or devices, few consumers** — A stream splits per account or per device, and no account depends on another. There are far more categories than consumers. Serializing each group still keeps every consumer busy, as long as no single key needs more than one message per handler latency.
- **Closing the ordering hole in a worker pool** — You run [competing consumers](competing-consumers.md) and found two workers applying consecutive events of one entity at once. Add a group key to restore per-entity order and keep the parallelism across entities.
- **Ordered result delivery per flow** — A know your customer (KYC) flow delivers results, and many flows run at once. A result applied before an earlier one leaves its flow in a wrong state. Key by flow, so each flow is single-file while the queue stays parallel across flows.
- **Ordered messages inside priority classes** — You serve messages by priority class and still need one entity in order. Run groups inside each priority level, so urgent work still goes first. Give all messages of one entity the same class, because order holds only within a class.
- **A broker with no notion of groups** — Your queue offers no sessions or message groups. Take a [distributed lock](../distributed/coordination/distributed-lock.md) on the key before handling a message. The lock alone does not keep order, so number the messages. Under the lock, apply only the next number and put a later one back. Lease expiry, fencing and duplicate suppression become your code.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — accept a group, hold it, renew the lease while handling, park the group on a message that keeps failing"
// deliveries is the broker's count, 1 on the first delivery: it survives a crash of this process.
type Message = { categoryKey: string; sequence: number; deliveries: number; body: unknown }
interface GroupLease {
  next(): Promise<Message | null>   // strictly in enqueue order
  complete(m: Message): Promise<void>
  // Block the group, with m still first, and page someone. No consumer gets the group until it is resumed.
  // Most brokers have no such call. Keep a blocked flag for each group, check it before handling, and set the
  // broker's own delivery limit high enough that it does not dead-letter m first.
  park(m: Message, reason: string): Promise<void>
  renew(): Promise<void>            // push the lease out while still working
  close(): Promise<void>
}
// Blocks until some unlocked group is available, then leases it exclusively.
interface SessionBroker { acceptAnyGroup(): Promise<GroupLease | null> }
const MAX_ATTEMPTS = 5
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))

async function runOneGroup(broker: SessionBroker, handle: (m: Message) => Promise<void>, heartbeatMs: number, backoffMs: number) {
  const lease = await broker.acceptAnyGroup()
  if (!lease) return
  // One renew cannot cover a handler slower than the lease: renew on a heartbeat.
  // A failed renewal means another consumer may own the group now, so stop.
  let lost = false
  const beat = setInterval(() => { lease.renew().catch(() => { lost = true }) }, heartbeatMs)
  try {
    for (let message = await lease.next(); message && !lost; message = await lease.next()) {
      let done = false
      let lastError: unknown = 'too many deliveries'
      for (let attempt = message.deliveries; attempt <= MAX_ATTEMPTS && !lost && !done; attempt++) {
        try { await handle(message); done = true } catch (err) {
          lastError = err
          // Wait longer each time, so a short outage does not use up the attempts.
          if (attempt < MAX_ATTEMPTS) await sleep(backoffMs * 2 ** (attempt - 1))
        }
      }
      if (lost) return
      // Ack outside the retry loop: a failed complete() is lease loss, so it throws
      // and stops the group instead of re-running a handler that already succeeded.
      if (done) { await lease.complete(message); continue }
      // Moving on would skip this message and break the group's order, so stop here.
      // Dead-letter it and continue only where later messages tolerate the gap.
      await lease.park(message, String(lastError))
      return
    }
  } finally { clearInterval(beat); await lease.close() }
}
```

## In the wild
<!--meta block=wild-->

- **Azure Service Bus message sessions** — Standard and Premium tiers; accepting a session locks it to one consumer, which receives its messages in order. {#wild-service-bus-sessions}
- **Apache Kafka partitions** — current; records with the same key hash to one partition, which exactly one consumer in a group reads in order. {#wild-kafka-partitions}
- **Amazon SQS first in, first out (FIFO) queues** — since 2016; one consumer at a time holds each message group, in order. {#wild-sqs-fifo}
- **Apache Pulsar Key_Shared subscriptions** — since 2.4, 2019; sends each key to one consumer of a shared subscription, so a lane holds one key. {#wild-pulsar-key-shared}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Category key** — The unit of both ordering and parallelism. Too coarse puts unrelated messages in one lane and caps concurrency at the number of keys. Too fine splits dependent events across groups and loses their order.
- **Session lock duration** — Set it above p99 handler time, and renew mid-handler for long operations.
- **Max concurrent sessions per consumer** — Caps how many groups one instance holds at once, which is what bounds its memory and its connection use.
- **Max delivery attempts** — How long a failing message may block its group before it is dead-lettered or the group is parked. Wait longer between attempts, so a short outage does not use them all.

### Signals to watch
<!--meta polarity=signal-->

- **Active session count** — The real parallelism, and the number consumer scaling should track.
- **Per-session backlog depth** — Aggregate queue depth looks healthy while one category starves — only the per-session number shows it.
- **Session lock renewals and expiries** — Rising expiries often mean that the lock duration is below actual handler time, or that consumers die. Every expiry is a redelivery.
- **Dead-lettered messages by category** — A cluster in one category usually means bad data for one entity rather than a broken handler.

### Failure modes under load
<!--meta polarity=failure-->

- **One group stalls, the rest look fine** — A poison message holds its lane while aggregate metrics stay green.
- **Lock expiry storms under load** — Handlers slow down, locks start expiring, redelivered messages add load, and handlers slow further.
- **Session count spike becomes a cost spike** — When consumers autoscale on active groups, each new group adds a handler slot. With fixed slots, groups wait instead.
- **Duplicate application after a redelivery** — An expired lock hands the group on mid-message, so a non-idempotent handler applies the same change twice.

### Readiness checklist
<!--meta polarity=check-->

- The category key is the smallest entity whose events genuinely depend on each other.
- Handlers are idempotent, because lock expiry redelivers.
- A dead-letter path exists and someone is paged when a group stops moving.
- Lock duration is measured against p99 handler time, not guessed.
- Producers are validated to set the key, and the consumer rejects an implausible one.
- Dashboards show active sessions and per-session depth, not just total queue depth.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Long-Running Tasks](../../themes/long-running-tasks.md) — Process each entity's messages in order while different entities run in parallel. {#fluency-long-running-tasks}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Competing Consumers](./competing-consumers.md) — Restores the per-entity ordering that parallel consumers give away
- [Distributed Lock](../distributed/coordination/distributed-lock.md) — Where the broker has no sessions, lock on the category key and check message numbers, because the lock alone does not keep order
- [Priority Queue](./priority-queue.md) — Sessions inside a priority level, so ordering holds within each class
- [Idempotency](./idempotency.md) — Lock expiry redelivers, so handlers must repeat safely
- [Message Queue](./message-queue.md) — A queue with ordered groups carries the convoy

**Alternative to**

- [Resequencer](./resequencer.md) — Avoids disorder up front by letting one consumer at a time work on each key's messages

**Requires**

- [Dead Letter Channel](./dead-letter-channel.md) — A poison message blocks its whole ordered group, so it needs somewhere to go

**Prevents**

- [Head-of-Line Blocking](../../hazards/head-of-line-blocking.md) — Confines head-of-line blocking to one key's lane instead of the whole queue; inside the lane it remains.
- [Race Condition](../../hazards/race-condition.md) — One consumer per group at a time removes the concurrent-update race while the lock holds; an expired lock redelivers mid-message.

**Exposed to**

- [Poison Message](../../hazards/poison-message.md) — Can fall into poison message when ordered processing makes one bad message block every later message in its group

**Demonstrated by**

- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — a case study that shows the cost of an ordered lane: one stuck message blocks every later one in its lane, up to that lane's attempt limit

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — First in, first out (FIFO) message groups and broker sessions keep one related run in order while others proceed in parallel.
- [Message brokers & streams](../../comparisons/message-brokers.md) — How far each broker's ordering reaches decides how you key a convoy.

<!-- relationships:end -->
