---
title: Idempotency
description: The same request applied twice has the same effect as once
area: messaging
owner: Oleksandr Derechei
tags: [resilience, error-handling]
status: stable
aliases: [idempotent receiver, idempotency key, idempotent consumer, deduplication, dedupe, exactly-once processing]
solves: [a customer pressed the pay button again after the request timed out and was charged twice, my consumer picked up the same message after a crash and sent the confirmation email twice, I do not know whether the first attempt went through so I am scared to retry anything, double-clicking submit creates two orders and support has to clean it up by hand, replaying the queue after the outage duplicated every side effect downstream]
asks: [How do I make a payment endpoint safe to call again when the client never got a response?, What is the property called where repeating an operation changes nothing beyond the first time?, How do I stop something from happening two times when the same message is sent again?, "With at-least-once delivery, should I store processed message ids under a unique constraint in the same transaction as the effect?"]
favourite: true
---

# Idempotency

The same request, retried once or replayed a hundred times over, has one effect. A timeout, a redelivered message or a double-click then does not double the outcome.

## What it is
<!--meta block=description-->

An operation is **idempotent** when applying it many times has the same effect as applying it once. A caller that times out cannot tell whether the work happened, so it retries. Most brokers also deliver at least once, so expect repeats. A read is safe to repeat as it is. A write needs an idempotency key, by which the server recognises and discards duplicates. The other way is a repeatable form, such as set balance to 100.

## Explained
<!--meta block=explain-->

An operation is idempotent when running it twice has the same effect as running it once. You make a write safe to repeat by sending a unique key with each logical request. The server does the work the first time it sees the key, stores the result, and returns that stored result for every repeat. Some operations can be rewritten to be naturally repeatable: set the balance to 100, not add 10. Choose a key when the operation cannot be reshaped, such as charging a card.

- **Two writes.** A crash between key and effect splits them. Commit both in one transaction; for an outside effect, send the key with the call.
- **Racing duplicates.** Two can both pass a read-then-write check, so claim the key atomically, such as with a unique constraint.
- **Key store growth.** Expire entries only after your longest retry or redelivery window has passed, and alert on the store's size.

**Example.** A warehouse consumer reads message m-310, reserve 2 units of product 7. It reserves, crashes before acknowledging, and the broker redelivers. Without a check, stock drops by 4. With a table of processed message ids, the reservation and the insert of m-310 commit in one transaction. The second try hits the unique constraint and is skipped, so stock drops by 2. The cost is the table. The broker redelivers for at most 4 days, so keep ids for 7. At 5,000 messages a day that is 35,000 rows, and an expiry job must trim it.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a retry after a timeout avoid charging the card twice? The key is claimed at step 2 before any money moves, and step 6 still finds it from a different instance because the store is shared rather than local."
flowchart LR
    Client["Client"]
    subgraph Fleet["Any instance, one shared store"]
        A1["API instance"]
        A2["API instance"]
    end
    Keys[("Key → result store")]
    Card["Card network"]:::ext
    Client -->|"1 pay, carrying a key"| A1
    A1 -->|"2 claim the key atomically"| Keys
    A1 -->|"3 charge, only if the claim was new"| Card
    A1 -->|"4 file the answer against the key"| Keys
    Client -->|"5 retry, same key"| A2
    A2 -->|"6 find the key, replay the answer"| Keys
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What does each arrival get once the claim is atomic? The claim itself decides: a new key runs the work, a key still running gets a retry-later, and a finished key replays its stored result."
flowchart TB
    Req["Request arrives with an idempotency key"] -->|"claim the key atomically"| Claim{"Claim outcome"}
    Claim -->|"new"| Exec["Execute the operation once"]
    Exec -->|"store the result against the key"| Return["Return the result"]
    Exec -->|"fails, no effect"| Release["Release the claim for a real retry"]
    Exec -->|"times out, effect unknown"| Unknown["Re-run with the same key downstream, or reconcile first"]
    Claim -->|"held, no result yet"| Busy["Reply retry later, 409"]
    Claim -->|"held, result stored"| Stored["Replay the stored result"]
```

## Variations
<!--meta block=variations-->

- **Idempotency key** — The client generates a token for one logical operation and sends it on every attempt. The server persists key → result and returns the stored result on repeats.
- **Natural idempotency** — Design the operation so repetition is harmless by construction: a `PUT` that sets absolute state, or a `DELETE` of something already absent. Request for Comments (RFC) 9110 (2022) marks `GET`, `HEAD`, `PUT`, `DELETE`, `OPTIONS` and `TRACE` idempotent. A client may resend them after a lost response. `POST` and `PATCH` are not, which is why write APIs add an explicit key.
- **Bounded dedup window** — Keep the key → result mapping only for a TTL (time to live), not forever. Storage stays bounded, at a small risk of accepting a very late duplicate as new.
- **[Idempotent consumer](../distributed/coordination/inbox.md)** — A message consumer tracks processed message IDs instead of trusting the broker's delivery guarantee. Redelivery after a crash or rebalance then does not apply an event twice.
- **Request fingerprinting** — Persist a hash of the request payload alongside the key. A repeat with the same key and a different body is a client mistake, so reject it instead of replaying. The Internet Engineering Task Force (IETF) Idempotency-Key header draft uses `422` for this and `409` for a repeat that arrives while the first still runs.
- **Key propagation** — Pass the same key to the downstream API, so an effect you do not own is deduplicated there too. Stripe's Idempotency-Key header is one example. Where the downstream takes no key, reconcile instead.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Makes retries safe inside the dedup window** — clients can retry on timeout instead of guessing. The key claim must be atomic and the store shared.
- **Removes duplicate side effects** from redelivered messages, replays, and double-clicks.
- **Underpins recovery techniques like Saga compensation** and outbox replay that depend on re-running steps.
- **Shrinks the failure surface** — inside the dedup window, "did it work?" needs no separate check. After expiry, or for an effect outside your store, it still does.

### Cons
<!--meta polarity=con-->

- **A key/result store is another piece of infrastructure** — schema, storage, and cleanup to maintain.
- **Turning a naturally non-idempotent operation** (an increment, a "send once" email) into an idempotent one is real design work, not a flag to flip.
- **A dedup window trades storage against risk** — too short, and late duplicates slip through. Too long, and the store grows larger and costs more. Size it from the longest redelivery you have measured, and alert on store growth rather than assuming expiry ran.
- **Two duplicates racing before the first finishes can both execute** — claim the key atomically before the work starts. A unique constraint or a conditional put does this.
- **The key and the effect are two writes** — a crash between them leaves a key with no effect, or an effect no key matches. Commit both in one transaction where the store allows, and reconcile where it does not.
- **Every write now depends on the key store** — an outage forces a choice between rejecting writes and risking duplicates.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Clients or infrastructure may retry the same request** — timeouts, network blips, ambiguous failures.
- **The operation has a real-world** cost if it runs twice: a payment, an order, a provisioning call.
- **Consumers read from a queue or broker** whose delivery guarantee is at-least-once, not exactly-once.

### Avoid when
<!--meta polarity=avoid-->

- **The operation is already naturally idempotent** — a plain read, or a write that only ever sets an absolute value.
- **Duplicates are cheap and harmless** — a non-critical analytics ping, a log line.
- **You would be adding a key/result** store purely out of caution, with no retry path that could ever trigger a duplicate.
- **The downstream can refuse a stale write itself** — by comparing a version. A repeat then fails, because the first write changed the version. Use a [conditional write](../distributed/coordination/conditional-write.md) there instead of a key store. A [fencing token](../distributed/coordination/fencing-token.md) alone can accept a repeat from the current lock holder.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Charge a card behind a client-made key** — The client generates one key per logical charge and sends it on every attempt. The server stores key and result, so a retry after a timeout gets the first charge back instead of a second charge. Store a hash of the body beside the key, and reject a repeat whose body differs, because that is a client mistake, not a retry.

- **Claim the message id with the effect** — An order consumer reads an at-least-once queue. It inserts the message id into a table with a unique constraint, inside the transaction that applies the order. A redelivery fails the insert and is skipped. A crash before commit rolls back both writes, so the retry starts clean.

  ```typescript
  async function handle(msg: Message, db: Db) {
    await db.transaction(async (tx) => {
      // unique constraint on messageId: a repeat claims nothing
      const claimed = await tx.insertIgnore("processed", { messageId: msg.id });
      if (!claimed) return; // already applied
      await tx.applyOrder(msg.order);
    });
    await msg.ack();
  }
  ```

- **Rewrite the write as an absolute value** — Send "set the balance to 100" instead of "add 10". A repeat lands on the same state, so you need no key store and no dedup window. A late retry can still overwrite a newer write, so carry a version and let the store refuse a stale one. Reach for a key only when the operation cannot be reshaped this way.

- **Pass the key on to the API you call** — Your service forwards the same key to a downstream payment API that accepts one. Your local transaction cannot cover that outside call, so the downstream deduplicates its own effect. Where a downstream takes no key, reconcile its records against yours instead of trusting the retry.

### Bad
<!--meta polarity=bad-->

- **Check the key, then do the work** — The handler reads the store, finds no key, runs the effect and records the key last. Two duplicates that arrive together both pass the read and both run, so the customer is charged twice. Claim the key atomically first, with a unique constraint or a conditional put.
- **Record the key and the effect in two writes** — The service applies the effect, then writes the key to a separate store. A crash between the two leaves an effect that no key matches, so the retry runs it again. The reverse order replays a success that never happened. Commit both in one transaction where the store allows, and reconcile where it does not.
- **Expire keys before redelivery ends** — The key store trims entries sooner than the broker stops redelivering. A late duplicate finds no key and is applied as new, so the guard fails on the slow case it exists for. Keep keys past the longest redelivery you have measured, such as 7 days against a broker that redelivers for 4, and alert on store size.
- **Add a key store where duplicates cost nothing** — A team puts every analytics ping behind a key lookup. The ping was harmless to repeat, and now every write depends on the store. A store outage forces you to reject writes or accept duplicates, a choice the ping never needed. Let such writes repeat, and keep keys for operations that cost something if run twice.

## Use cases
<!--meta block=usecases-->

- **Submitting a long-running job** — The client posts work and polls for the result. A timeout on the submit leaves it unsure whether the job exists, so it resends. A key on the submit turns the resend into a lookup of the first job instead of a second job.
- **Steps and compensations in a saga** — A coordinator re-runs each step and each compensation until it lands. Every re-run must leave the same state as one run, or a recovery adds a second reservation or a second refund.
- **A provider retrying its webhook** — A payment provider resends a callback until you acknowledge it. Claim each event's id with a unique constraint in the transaction that applies it, so a slow acknowledgement never marks an order paid twice.
- **An offline client syncing on reconnect** — A mobile app queues writes while offline and resends them all when the network returns. Give each write its key when you queue it, and the server deduplicates on that key. The client can then retry freely without tracking what already landed.
- **Counting events from a redelivering stream** — A click aggregator reads from a broker that delivers at least once. Enforce a key before the count is written, or every redelivery inflates the total that billing reads.
- **Hedging a slow call** — You send a second copy of a request when the first runs long, to cut tail latency. Both copies can run, so hedge only an operation that is safe to apply twice.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — one key per payment, the first answer replayed to every retry"
// The caller sends the SAME key on every attempt of one logical payment.
async function pay(key: string, amount: number): Promise<Receipt> {
  // One atomic step: claim the key, or discover somebody already has.
  const claim = await store.claimIfNew(key, amount);  // the amount is kept with the claim
  if (!claim.isNew) {
    if (claim.amount !== amount) throw new KeyReused();  // same key, different request: answer 422
    if (!claim.result) throw new RetryLater();  // first attempt still running: answer 409
    return claim.result;                        // a repeat — hand back the first answer
  }

  let receipt: Receipt;
  try {
    receipt = await charge(amount, key);        // same key downstream, so a re-run charges once
  } catch (err) {
    await store.release(key);                   // safe after a timeout too, because charge takes the same key
    throw err;
  }
  // A crash between charge and saveResult strands the claim until its lease expires; see production-failure-5.
  await store.saveResult(key, receipt);         // now every later copy finds this
  return receipt;
}
```

```typescript summary="TypeScript — deduping a redelivered vendor callback"
interface StoredResult { status: number; body: unknown; }

class IdempotencyStore {
  // A Map stands in for the real backing store. In production this must be a
  // shared, durable store (Redis, DynamoDB) with a TTL — a process-local Map
  // is not seen by other instances and is lost on restart, so duplicates slip through.
  private results = new Map<string, Promise<StoredResult>>();

  async execute(key: string, handler: () => Promise<StoredResult>): Promise<StoredResult> {
    // In one process, get and set with no await between them are atomic, so a concurrent duplicate finds the pending promise and shares one run. Across instances, use a unique constraint or a conditional put.
    const existing = this.results.get(key);
    if (existing) return existing;
    const pending = handler();
    this.results.set(key, pending);
    // A throw or a 5xx is not an answer, so a retry runs. That is safe here because the handler sets an absolute verdict.
    const forget = () => this.results.delete(key);
    pending.then((r) => { if (r.status >= 500) forget(); }, forget);
    return pending;
  }
}

// An identity-check vendor may send one callback twice. The key is our flow id plus the vendor's request id.
const store = new IdempotencyStore();
const { flowId, providerRequestId, verdict } = parseCallback(req);
const key = `idVendor:${flowId}:${providerRequestId}`;
const result = await store.execute(key, () => applyVerification(flowId, verdict));
res.status(result.status).json(result.body);
```

## In the wild
<!--meta block=wild-->

- **Stripe API** — every API v1 `POST` takes an `Idempotency-Key` header. Stripe replays the first saved response to retries for at least 24 hours. {#wild-stripe}
- **Powertools for AWS Lambda** — since 2021. Its idempotency utility claims a DynamoDB record per key, rejects a concurrent repeat, then replays the saved result. {#wild-powertools-lambda}
- **Kafka idempotent producer** — `enable.idempotence`, since 0.11 (2017). Producer ids and per-partition sequence numbers let the broker drop retried batches within one producer session. {#wild-kafka-idempotent-producer}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Dedup window / key TTL** — How long the key-to-result mapping is retained before it expires. It must cover the maximum retry or redelivery window, and a longer one makes the store larger. Take the longer of the client retry schedule and the broker's redelivery limit, and add margin.
- **Key scope / granularity** — What one idempotency key spans — one logical operation. A client-supplied key is not globally unique. Build the stored key from tenant or user, endpoint and the client token, so keys never collide across users or endpoints.
- **Atomicity mechanism** — The primitive that claims the key: a unique constraint, a conditional put or a compare-and-set. With it, two concurrent duplicates cannot both find the key free.
- **Store durability** — Where the key-to-result mapping lives and how durable it is. It must be a shared, distributed store — a process-local one does not survive multiple instances or a restart. Losing it reopens the door to duplicate side effects on the next retry.
- **In-flight claim lease** — How long a claimed key with no result counts as running before another attempt may re-claim it. Until then a duplicate gets a retry-later reply (409). Set it above the slowest first attempt, or a second attempt runs beside the first. A crash may come after the effect, so a re-claim must send the same key downstream or reconcile first.

### Signals to watch
<!--meta polarity=signal-->

- **Duplicate-hit rate** — How often an incoming request matches an already-stored key — the retries and redeliveries the mechanism is actually catching.
- **Dedup store size / growth** — Row or key count over time. Growth without a limit often means a TTL that never fires or cleanup that is not running.
- **Concurrent-duplicate rate** — Requests bearing the same key that arrive before the first has recorded its result — the race the atomic check must win.
- **Check-and-record latency** — Time the dedup lookup and write add to every mutating request, since it sits on the critical path of each write.
- **Fingerprint-mismatch rate** — How often a repeat carries a stored key with a different request body. Non-zero means a client reuses keys.

### Failure modes under load
<!--meta polarity=failure-->

- **Non-atomic check-and-record** — If the read and the write are separate steps, two concurrent duplicates can both find no key and both execute. The result is a double charge under load.
- **Process-local dedup store** — An in-memory key store is not shared across instances and is lost on restart. A retry routed elsewhere sees no key and applies the side effect again.
- **Key reused with a different payload** — Treating a reused key as a replay when the request body differs returns the wrong stored result. Without a fingerprint check nobody notices the mismatch.
- **The window is the wrong size** — If it is short, a retry after the key expired counts as new. The effect then applies twice. If it is long, or never cleaned, the key store can grow until it fills its storage.
- **Result recorded out of step with the operation** — The key and the operation commit separately. A crash between the two leaves a key with no effect, or an effect with no key.
- **Failed first attempt stored as the answer** — If an error or 5xx is kept under the key, every retry replays the failure. If nothing is kept, the retry re-runs the work. Decide per outcome (success, 4xx, 5xx, timeout) which are stored and which release the key. After a timeout, release it only if the downstream takes the same key.

### Readiness checklist
<!--meta polarity=check-->

- Two duplicates were fired concurrently at a running instance, and exactly one effect landed — the race proven, not reasoned about.
- A retry was routed to a different instance, and to the same instance after a restart, and both found the key.
- Somebody has agreed what happens to a duplicate that arrives after the window — accepted risk, not a surprise discovered in an incident.
- A duplicate of a finished request returned the original stored response, and the operation ran once.
- Two different operations from one tenant, and one client token from two tenants, each ran without colliding on a key.
- A repeat carrying the same key and a different body was rejected, not replayed.
- An alert on dedup-store growth fired when expiry was switched off in a test.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [System Design Interview](../../themes/system-design-interview.md) — Make retried requests safe {#fluency-system-design-interview}
- [Resilience](../../themes/resilience.md) — Make retries and redelivery safe {#fluency-resilience}
- [API Design](../../themes/api-design.md) — Make retries safe so an ambiguous timeout can't double an effect {#fluency-api-design}
- [Dealing with Contention](../../themes/dealing-with-contention.md) — Make the retry safe so a duplicate write is harmless {#fluency-dealing-with-contention}
- [Multi-Step Processes](../../themes/multi-step-processes.md) — Make each step safe to retry {#fluency-multi-step-processes}
- [Long-Running Tasks](../../themes/long-running-tasks.md) — Make at-least-once redelivery safe {#fluency-long-running-tasks}
- [Microservices Design](../../themes/microservices-design.md) — Make a repeated call apply once {#fluency-microservices-design}
- [Workload Composition](../../themes/workload-composition.md) — Accepted work runs later from a queue and can run twice, so make each job safe to repeat {#fluency-workload-composition}
- [Data Platform](../../themes/data-platform.md) — At-least-once delivery makes it mandatory, not optional {#fluency-data-platform}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Fallacies of Distributed Computing](../../principles/fallacies-of-distributed-computing.md) — The fallacies say why repeated calls happen
- [Design for Self-Healing](../../principles/self-healing.md) — Safe repeats are what let automatic recovery retry
- [Dead Letter Channel](./dead-letter-channel.md) — Dedupe redeliveries; divert true failures
- [Competing Consumers](./competing-consumers.md) — Parallel consumers must handle redelivery
- [Principle of Least Astonishment](../../principles/least-astonishment.md) — Repeating a call surprises nobody when the effect is identical
- [Timeout / Deadline](../distributed/resilience/timeout-deadline.md) — The unknown-outcome retry is exactly the repeat this pattern makes safe
- [Conditional Write](../distributed/coordination/conditional-write.md) — The atomic check-and-record is a conditional write: claim the key, or discover somebody already has
- [Asynchronous Request-Reply](../distributed/routing/async-request-reply.md) — The submit of a long-running operation is the classic place a key is required rather than advised
- [Minimize Coordination](../../principles/minimize-coordination.md) — Idempotency is what lets you stop coordinating over duplicates
- [Unique ID Generation](../distributed/coordination/unique-id-generation.md) — The key a consumer deduplicates on has to be generated somewhere, usually by the client
- [Command-Query Separation](../../principles/command-query-separation.md) — Queries are repeatable by construction, commands need their own guard.
- [Event-Carried State Transfer](./event-carried-state-transfer.md) — Version-checked upserts are idempotent handling of repeated state events.
- [Optimistic Concurrency Control](../distributed/coordination/optimistic-concurrency-control.md) — Optimistic retries replay work, so effects must be idempotent
- [Fencing Token](../distributed/coordination/fencing-token.md) — A fencing token rejects a write from an older lock holder. An idempotency key detects a repeat of the same request.
- [Publish-Subscribe](./pubsub.md) — Each topic subscription needs it, because the broker redelivers messages.
- [Message Queue](./message-queue.md) — The queue redelivers, so repeats must be harmless.
- [Aggregator](./aggregator.md) — An aggregator that tallies messages double counts a redelivery unless its input is deduplicated.
- [Fan-Out](./fan-out.md) — Fan-out multiplies redelivery, one branch per consumer.
- [Polling Consumer](./polling-consumer.md) — Pull consumers redeliver after a timeout, so this is the property they need.
- [Fail Fast](../../principles/fail-fast.md) — Idempotent work makes fail-then-retry safe.
- [Message brokers & streams](../../comparisons/message-brokers.md) — The broker comparison shows how each product delivers, and how often repeats happen.
- [Workflow orchestrators](../../comparisons/workflow-orchestrators.md) — Orchestrators retry and replay steps, so every step they run needs it.
- [Big Data](../architecture/big-data.md) — Applies to lake loads: a rerun overwrites its partition
- [CQRS](../architecture/cqrs.md) — Event projections in CQRS are the common place it is needed
- [Event-Driven Architecture](../architecture/eda.md) — Event delivery is the common source of duplicates
- [Web-Queue-Worker](../architecture/web-queue-worker.md) — Queued workers are where redelivery after a crash or lease expiry makes this necessary.
- [Correlation Identifier](./correlation-identifier.md) — A retried call still needs a fresh correlation id so a late reply cannot match it
- [Routing Slip](./routing-slip.md) — Slip steps run twice under at-least-once delivery
- [Sequential Convoy](./sequential-convoy.md) — Ordered groups still redeliver after lock expiry
- [Domain Event](../ddd/domain-event.md) — Domain event handlers are where repeat safety is needed
- [Content-Based Router](./content-based-router.md) — A content-based router can redeliver after a crash between consume and publish
- [Two-Phase Commit](../distributed/coordination/two-phase-commit.md) — Two-phase commit retries commit and abort until each participant acknowledges
- [Stateless Service](../distributed/routing/stateless-service.md) — Any instance can serve a retry because the key store is shared
- [Sweeper](../distributed/coordination/sweeper.md) — Re-runs stuck claims after the lease expires
- [Workflow Orchestration](../distributed/coordination/workflow-orchestration.md) — A workflow engine reruns the step in flight after a crash
- [Resequencer](./resequencer.md) — A resequencer drops duplicates it sees, but a replay after a restart can still reach the consumer

**Alternative to**

- [Distributed Lock](../distributed/coordination/distributed-lock.md) — A lock is the price of work that is not idempotent

**Enables**

- [Retry with Backoff](../distributed/resilience/retry-backoff.md) — Safe retries require idempotent operations
- [Saga](../distributed/coordination/saga.md) — Steps and compensations must be replay-safe
- [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) — The queue that levels load redelivers; repeats must be harmless
- [Messaging & Eventing](../../capabilities/messaging.md) — The broker will not make duplicate delivery go away — this is the part you still owe.
- [Messaging Bridge](./messaging-bridge.md) — What the receiving side needs before anything relays messages to it
- [Outbox](../distributed/coordination/outbox.md) — Idempotent consumers are what make an outbox relay's repeats harmless
- [Inbox](../distributed/coordination/inbox.md) — Safe repeats are what let an inbox accept a resend after a crash
- [Compensating Transaction](../distributed/resilience/compensating-transaction.md) — Compensating steps are re-run until they land, which only works if repeats are harmless
- [Hedged Request](../distributed/resilience/hedged-request.md) — Hedging is one more reason an operation must be safe to run twice.
- [Change Data Capture](../distributed/coordination/change-data-capture.md) — A change-data-capture stream redelivers changes after a restart, so its consumers repeat work
- [Recipient List](./recipient-list.md) — Needed wherever a recipient list may re-send a copy

**Prevents**

- [Dual-Write Inconsistency](../../hazards/dual-write-inconsistency.md) — The counter-move for the duplicates every relay produces
- [Poison Message](../../hazards/poison-message.md) — Safe replay of dead letters depends on idempotent handling.
- [Busy Front End](../../hazards/busy-front-end.md) — Lets a worker tier fed by an at-least-once queue run a redelivered job without doing it twice
- [Retry Storm](../../hazards/retry-storm.md) — It prevents the duplicate effects of a storm, not its traffic: a write that is retried many times applies once.

**Demonstrated by**

- [Ad Click Aggregator](../../designs/ad-click-aggregator.md) — an idempotency key enforced before the write is the whole defence against double-counting
- [Facebook News Feed](../../designs/fb-news-feed.md) — the design shows why at-least-once messaging forces idempotent handlers — a repeated entry write replaces the same item
- [WhatsApp](../../designs/whatsapp.md) — at-least-once delivery with client acks only stays correct because redelivery is idempotent
- [Facebook Live Comments](../../designs/fb-live-comments.md) — receiving a comment twice is a no-op, the idempotent-merge property that makes at-least-once delivery safe
- [Dropbox](../../designs/dropbox.md) — resume-after-failure only works because repeating a chunk operation converges rather than corrupting or duplicating
- [Ticketmaster](../../designs/ticketmaster.md) — a retried payment webhook is made safe by an idempotency key that folds duplicate deliveries into one effect
- [Robinhood](../../designs/robinhood.md) — the dedup key makes retries safe across a boundary that may already have acted on the first attempt
- [Payment System](../../designs/payment-system.md) — the double-charge-on-timeout scenario is the canonical motivation for idempotent writes
- [Job Scheduler](../../designs/job-scheduler.md) — correctness under retries depends entirely on making a repeated execution harmless
- [Gopuff](../../designs/gopuff.md) — a rapid-delivery checkout replays its whole serializable transaction on abort, and the key is what makes the replay safe
- [YouTube](../../designs/youtube.md) — A video pipeline keyed on the upload event replays safely because the trigger is idempotent
- [Strava](../../designs/strava.md) — an offline-first client retries its sync freely because the upload is keyed by the id the phone made, so a repeat changes nothing
- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — a case study that prices the pattern's limit: at-least-once transport plus an idempotent effect is exactly-once in effect only where both ends are yours

<!-- relationships:end -->
