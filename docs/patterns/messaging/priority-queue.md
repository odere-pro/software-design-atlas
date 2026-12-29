---
title: Priority Queue
description: "Serves queued work by importance, not by arrival order"
area: messaging
owner: Oleksandr Derechei
tags: [messaging, latency, resource-management, throughput]
status: stable
aliases: [priority messaging, priority message queue, message prioritization, priority lanes, queue per priority]
solves: [our biggest customer's jobs sit behind a backlog of free-tier work, urgent requests wait in the same line as overnight batch jobs and miss their deadline, we promised premium users faster processing but everything goes through one queue, a flood of low-value work is starving the work that actually matters]
asks: [How do I let password reset emails jump ahead of thousands of waiting report exports?, "What do you call a waiting line where the most critical messages are handled first, whenever they came in?", How can I make the most important jobs go first when there is a long line?, How do I stop low-class messages starving when consumers always drain the high-class RabbitMQ queue first?]
---

# Priority Queue

Classifies each message by how much it matters, and serves the important classes first. A backlog of bulk work then does not hold up an urgent message.

## What it is
<!--meta block=description-->

A priority queue serves urgent messages before the rest. The producer classifies each message, and the consumers take the urgent class first or keep capacity for it. Only the order changes, not the work. It stops a password reset waiting behind thousands of exports.

## Explained
<!--meta block=explain-->

Build it as one queue with a priority field, which needs a broker that sorts. Or build one queue per class, which works on a broker that does not sort and lets each class have its own consumers. Choose it over a plain queue when a password reset must not wait behind 10,000 report exports. Priority reorders an overload and does not shrink it. The queues hold a burst until the consumers catch up; a steady excess needs more consumers.

- **Starvation.** When urgent work fills a shared pool, the low queue is not served. Reserve capacity for it, or promote aging messages if capacity allows.
- **Priority inflation.** Callers tend to mark their own work urgent. Keep a written rule for each class and a time target for the urgent one.
- **Queue count.** Queues multiply with classes, so use two or three.

**Example.** Ten workers finish 10 one-second jobs a second. Password resets (high) arrive at 4 a second and exports (low) at 8, so the pool is 2 a second short. Resets take the next free worker, and exports get the other 6 a second. The export backlog grows by 2 a second: 1,200 waiting after 10 minutes. Priority did not remove the overload; it chose who waits. Promoting exports that waited over 60 s only moves the shortfall onto the resets. With 12 workers the backlog stops growing but never drains. With 14 it drains in 10 minutes. From then on, aging bounds the export wait while capacity stays above arrivals.

## How it works
<!--meta block=structure-->

```mermaid caption="How does an urgent request overtake a backlog of batch work? The producer decides the class at step 1 — everything after that is routing and capacity, which is why the classification rule is the part worth arguing about."
flowchart LR
    P["Producer"]
    subgraph Q["One queue per class, holding its backlog"]
        QH[("High")]
        QL[("Low")]
    end
    CH["Consumers, high"]
    CL["Consumers, low"]
    D["Downstream service"]:::ext
    P -->|"1 classify, then route"| QH
    P -->|"1 classify, then route"| QL
    QH -->|"2 dedicated capacity"| CH
    QL -->|"3 its own dedicated capacity"| CL
    CH -->|"4 process"| D
    CL -->|"4 process"| D
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Why can a shared pool leave the low queue unserved? Strict priority polls the high queue first, which keeps the urgent promise and leaves the low queue waiting for as long as high-priority work keeps arriving."
sequenceDiagram
    autonumber
    participant P as Producer
    participant QH as High queue
    participant QL as Low queue
    participant W as Shared consumer pool
    P->>QL: enqueue 5,000 batch jobs
    P->>QH: enqueue 1 urgent job
    W->>QH: poll high first
    QH-->>W: urgent job
    W->>QH: poll high again
    alt high queue empty
        W->>QL: poll low
        QL-->>W: batch job
    else high queue still filling
        Note over W,QL: low queue is never polled — starvation
    end
```

## Variations
<!--meta block=variations-->

- **Single queue, priority field** — Every message goes to one channel carrying a priority value, and the broker orders by it. The least infrastructure to run and the least routing to reason about. It depends on the broker supporting priority ordering. It gives you no way to size capacity per class, because there is only one queue to consume.
- **Queue per class, dedicated pools** — One queue per priority level, each with its own consumers, sized or tiered independently. Pick this when the classes have separate performance targets, or when a problem draining one class must not touch another.
- **Queue per class, shared pool** — One pool serves every queue. It drains the highest class first and takes from the next only when the higher ones are empty. One pool is simpler to run than several, and it fits when the tasks are similar in kind. The price is starvation: while urgent work fills the pool, the low queue is not served.
- **Aging** — Raise a message's priority as it waits, so low-priority work eventually reaches the front instead of being deferred forever. This is the standard counter to starvation. It needs a broker that lets you change a queued message's priority. Without that, a sweeper that re-enqueues aged messages into a higher class has the same effect.
- **[Competing Consumers](./competing-consumers.md) per class** — Each pool is itself a set of interchangeable workers on one queue. Add workers to one pool, and that class drains faster without a change to the others.
- **Weighted polling of a shared pool** — Most polls go to the high queue, and every Nth poll goes to the low one. Low work then keeps a share of the polls however much urgent work arrives. The price is that urgent work loses that share when it needs the whole pool.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Differentiated service levels become enforceable**. Faster handling for one client class is guaranteed by the routing, provided urgent arrivals stay within the capacity serving that class.
- **Bulk work stops delaying critical work**. With dedicated pools, a flood of batch jobs delays only the batch queue. In a shared pool, an urgent job still waits when every consumer is busy with batch jobs.
- **Reliability and performance effort can be concentrated**. You can afford to over-provision, monitor tightly and alert aggressively on one class rather than on everything.
- **Dedicated pools contain a failure**. A poison message or a stuck consumer in one lane leaves the others draining, unless they all wait on the same slow downstream service.

### Cons
<!--meta polarity=con-->

- **Starvation is built in**. When urgent work fills a shared pool with strict priority, low work can wait indefinitely. Reserve a slice of capacity for it, or use aging. Aging bounds the wait only while total capacity exceeds arrivals.
- **It adds no capacity**. The queues hold a burst until the consumers catch up. In a shared pool, a steady excess makes the lowest queue grow without end, so add consumers or shed low-class work. With dedicated pools, the queue of the overloaded class grows, so add consumers to that pool.
- **Each queue costs money and attention**. Each class needs its own alerts and its own share of the consumers. On Amazon SQS every request is billed, so polling one more queue also adds to the bill.
- **The classification rule needs a permanent owner**. Callers tend to call their own work urgent, and a priority field that everyone sets to high is a plain queue with extra steps.
- **Static pool sizing goes out of date**. The mix of work changes, and a pool sized for the old mix misses its target. Scale each pool on the depth of its own queue.
- **Ordering within a class is not guaranteed** once several consumers share it. Where it must be, you need [Sequential Convoy](./sequential-convoy.md) inside the priority level.
- **Priority is not preemptive**. It orders only what is still queued. In-flight jobs and a consumer's prefetch buffer are not overtaken, so keep jobs short and prefetch small.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You owe different clients different** service-level guarantees, and the paying tier must see better latency than the free one.
- **The workload mixes genuinely urgent tasks** with genuinely deferrable ones, and today they share a channel.
- **A named target exists for the urgent class** — "processed within ten seconds" — so you can tell whether the pattern is working.
- **Background work can be scheduled** into quiet periods rather than competing for consumers at peak.

### Avoid when
<!--meta polarity=avoid-->

- **All the work is equally important**. A single queue with enough consumers is cheaper to run and easier to reason about.
- **The real problem is capacity, not ordering**. If every class is missing its target, add consumers first; priority only changes who waits.
- **Nobody will own the classification**. Without a rule someone enforces, priority drifts to uniform and you have paid for queues you do not use.
- **Low-priority work has a hard deadline too**. Strict priority cannot promise both, and you need reserved capacity per class instead.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Password resets ahead of report exports** — Route resets to a high queue with its own consumers, and exports to a low one. A batch of 10,000 exports then delays only the exports, and no reset waits behind them. Give the reset class a time target, such as processed within ten seconds, so you can tell whether the split works.

- **A dedicated pool per customer tier** — Give the paying tier its own queue and consumers. Scale each pool on the depth of the queue it serves instead of sizing it once. A poison message or a stuck consumer in the free lane leaves the paid lane draining. You pay for this isolation with capacity that sits idle when one tier is quiet.

- **Aging to bound the low-class wait** — A shared pool drains the high queue first, so steady urgent load can leave exports waiting forever. Promote any export that has waited over 60 s. First give the pool more capacity than the arrivals need: under overload, aging only moves the shortfall onto the urgent class.

  ```typescript
  function next(now: number): Job | undefined {
    const aged = low.find((j) => now - j.enqueuedAt > 60_000);
    if (aged) return take(low, aged);
    return high.shift() ?? low.shift();
  }
  ```

- **The class queues as the burst buffer** — Each class queue already works as a [leveling queue](../distributed/resilience/load-leveling.md). It holds the backlog while the consumers take jobs at their own rate, so you need no extra queue in front. Give each queue a length limit, and decide what the producer does when it is full: wait, or drop the message. A burst then waits in the queues, and the urgent class leaves first.

### Bad
<!--meta polarity=bad-->

- **Every caller marks its work urgent** — With no written rule for each class, every team sets the field to high. A priority field that everyone sets to high is a plain queue with extra steps, and you still pay for the extra queues. Name an owner for the classification rule, and give the urgent class a time target.
- **Priority as a fix for too few workers** — Ten workers finish 10 jobs a second while 12 arrive. Resets take the next free worker, but the export backlog grows by 2 a second, to 1,200 after 10 minutes. Priority chose who waits; it did not remove the overload. Add more than 2 workers: with exactly 12 the backlog stops growing but never drains.
- **Strict priority for a low class with a deadline** — A recurring batch with its own deadline shares a pool that serves live flows first. While live work fills the pool, the batch is not served and misses that deadline. Reserve capacity for the batch class instead. In [persona identification](../../designs/persona-identification.md), every fourth job that a worker takes comes from the low class, so live work leads and the rechecks still run.
- **Expecting urgent work to overtake running jobs** — Priority orders only what is still queued. When every consumer is busy with a long export, the next reset waits until one is free. A large prefetch buffer makes it worse, because the exports in it also run first. Keep jobs short and prefetch small.

## Use cases
<!--meta block=usecases-->

- **Paid and free tiers with different promises** — Your paying customers are promised better latency than free ones. A queue per tier makes that promise hold through routing, as long as paid arrivals stay within the capacity serving them.
- **User actions sharing a channel with bulk work** — A sign-up email and a nightly import travel through the same queue today. Split them, and give the urgent queue its own consumers. A stuck bulk item then no longer blocks urgent work, which is the [head-of-line blocking](../../hazards/head-of-line-blocking.md) of a single queue.
- **Background work that can wait for quiet hours** — Reindexing or report builds can run when traffic drops. Put them in a low class and keep each job short, so a running build frees its consumer quickly. If the peak can last for hours, reserve a slice of capacity for them, because aging needs capacity to spare.
- **Shedding load with the cheapest work first** — When you must turn traffic away, a [rate limiter](../distributed/resilience/rate-limiter.md) on the low classes drops deferrable work first. The urgent class keeps its target while the overload lasts, as long as urgent arrivals alone stay within the capacity serving them.
- **Live flows beside a recurring batch with a deadline** — Both classes have a deadline, so strict priority can fail one of them. Give each class its own reserved pool, sized for the arrivals of that class. The batch then avoids [starvation](../../hazards/starvation.md).

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a shared pool that drains high before low, with aging to bound the wait"
type Job = { id: string; enqueuedAt: number }
const AGING_THRESHOLD_MS = 60_000
// receive() leases the oldest job. ack() removes it from the queue; release(), or a
// lease that runs out after a crash, gives it back in its old place.
interface Lease { job: Job; ack(): Promise<void>; release(): Promise<void> }
interface Queue { receive(): Promise<Lease | null>; send(job: Job): Promise<void> }

// One pass of the shared-pool loop: always offer the high queue first, and
// only fall through to low when high has nothing left. The worker acks after the work.
async function drainOnce(high: Queue, low: Queue): Promise<Lease | null> {
  const urgent = await high.receive()
  if (urgent) return urgent
  return low.receive()
}

// The counter-move to starvation: run this on a timer. A job leaves low at most one
// timer interval after the threshold. Its whole wait is bounded only while the pool
// has capacity to spare. A crash between send and ack leaves the job in both queues,
// so the work must be safe to run twice.
async function promoteAged(low: Queue, high: Queue, now: number): Promise<number> {
  let promoted = 0
  for (;;) {
    const oldest = await low.receive()
    if (!oldest) return promoted
    if (now - oldest.job.enqueuedAt < AGING_THRESHOLD_MS) {
      await oldest.release()
      return promoted
    }
    await high.send(oldest.job)
    await oldest.ack()
    promoted += 1
  }
}
```

## In the wild
<!--meta block=wild-->

- **RabbitMQ priority queues** — Classic queues declared with `x-max-priority` sort by priority. Quorum queues serve 32 strict levels since 4.3 (2026), also on Amazon MQ. {#wild-rabbitmq-priority}
- **Celery** — Current; `task_routes` sends tasks to named queues and `-Q` binds workers to them, giving each class a dedicated pool. {#wild-celery-routing}
- **Sidekiq weighted queues** — Current; `-q critical,2` checks a queue twice as often, the poll-ratio knob, and an unweighted list drains in strict order. {#wild-sidekiq-weighted-queues}
- **Amazon SQS** — No message priority; AWS advises separate queues for prioritization, the queue-per-class form a cloud queue takes. {#wild-amazon-sqs}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Number of priority classes** — Each class is another queue to monitor and staff. Start at two or three; add another only when a class has its own written target. On a RabbitMQ classic queue, each `x-max-priority` level costs memory and CPU.
- **Consumers per class** — Size each pool against its own class target, and scale it on that queue depth rather than a fixed count.
- **Aging threshold** — How long low-priority work waits before it is promoted. It bounds the wait only while the pool has capacity to spare. Set it below the deadline of the low class, minus its time in the high queue and its processing time. With no deadline, pick the longest wait the business accepts and compare it with the age of the oldest message.
- **Poll ratio for a shared pool** — Strict priority always polls high first. Serving low on every Nth poll gives the low class a minimum share, and urgent work loses that share under load.

### Signals to watch
<!--meta polarity=signal-->

- **Age of the oldest message per class** — It says whether the high-priority promise is kept, and it is the first place starvation shows. Alert before it reaches the class target. In the low queue, age well past the aging threshold means that promotion is not running. If promotion runs and age climbs in the high queue, the pool is short of capacity.
- **Queue depth per class** — When one queue grows and the others stay flat, its pool is too small or a consumer is stuck.
- **End-to-end latency percentiles per class** — Track them separately, because a blended percentile hides the difference the pattern exists to create.
- **Share of traffic marked high priority** — When it climbs toward all traffic, the classification no longer separates anything.

### Failure modes under load
<!--meta polarity=failure-->

- **Low-priority starvation** — High-priority work that fills a strict-priority shared pool leaves the low queue unserved for as long as it lasts.
- **Priority inflation** — Most callers mark their work urgent, and the system works like a single queue with extra infrastructure.
- **Overload arrives in priority order** — When arrivals exceed the capacity of a shared pool, the lowest class falls behind first. A higher class keeps up only while its arrivals, added to those of every class above it, fit the capacity.
- **Idle dedicated capacity** — Dedicated pools cannot lend each other workers, so the high pool sits idle while the low queue backs up.

### Readiness checklist
<!--meta polarity=check-->

- Each class has a named, measurable target rather than a relative label.
- Someone owns the classification rule and can refuse a request to mark work urgent.
- Starvation is bounded by aging or reserved capacity, not left to load.
- Pools scale on the depth of the queue they serve.
- The queues have room for a burst, and consumer capacity exceeds the sustained arrival rate.
- Per-class latency and oldest-message age are on a dashboard, not computed on request.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Long-Running Tasks](../../themes/long-running-tasks.md) — Let urgent work jump ahead of a backlog of bulk work. {#fluency-long-running-tasks}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Queue-Based Load Leveling](../distributed/resilience/load-leveling.md) — The class queues are the buffer: they hold the burst, and priority decides which one is served first
- [Competing Consumers](./competing-consumers.md) — Each priority class is drained by its own pool of interchangeable workers
- [Rate Limiter](../distributed/resilience/rate-limiter.md) — Limit the low classes first, so shedding load costs the cheapest work
- [Sequential Convoy](./sequential-convoy.md) — Keep per-entity order inside a class when the class alone is not enough
- [Bulkhead](../distributed/resilience/bulkhead.md) — Dedicated pools per class are bulkheads: a stuck lane cannot drain the others, at the cost of idle capacity.

**Variant of**

- [Message Queue](./message-queue.md) — A queue whose service order is business importance rather than arrival

**Often confused with**

- [Priority Inversion](../../hazards/priority-inversion.md) — Inversion is an urgent task that waits for a lock a low one holds. A priority queue orders waiting messages and does not prevent that.

**Prevents**

- [Noisy Neighbour](../../hazards/noisy-neighbour.md) — Per-tier pools keep one tenant's load from slowing another tier's lane
- [Head-of-Line Blocking](../../hazards/head-of-line-blocking.md) — A priority lane with its own consumers stops a stuck bulk item from blocking urgent work.

**Exposed to**

- [Starvation](../../hazards/starvation.md) — Can fall into starvation when low-priority items are never served while high-priority work keeps arriving

**Demonstrated by**

- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — Every fourth job a worker takes comes from the low class, so live work leads and cannot starve the rechecks

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — Managed queues give you the queue-per-class form; RabbitMQ and Amazon MQ also sort by message priority

<!-- relationships:end -->
