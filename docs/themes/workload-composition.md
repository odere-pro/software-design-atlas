---
title: Workload Composition
description: "Splitting a workload into parts that scale alone, with a write path that does not hold the caller for the store commit"
area: themes-operating
owner: Oleksandr Derechei
tags: [scalability, decoupling, asynchrony, separation-of-concerns]
status: stable
aliases: [workload decomposition, queue-fronted writes, async write path, decoupling by load]
asks: [How do I cut an application into a web front end and workers so each can grow separately?, What is the approach of dividing an app by where load differs and buffering slow saves behind a queue?, One slow part makes my whole app slow; how do I split it so each part grows alone?, "Request threads block on slow database commits; how do I combine stateless front ends, buffered writes and per-component readiness checks?"]
---

# Workload Composition

How to cut one application into components that scale on their own signals, so a slow database does not stall the front end's writes.

## The question
<!--meta block=description-->

When one process handles requests from start to finish, one slow dependency can hold up all of them. Composition cuts the workload where load differs, so each part scales and is replaced alone. Three properties keep the parts independent: no per-user state kept between requests, slow writes behind a buffer, and per-component health. The price: a write becomes a promise, messages can arrive twice, logs sit in several places, and each buffered write depends on a queue.

## Explained
<!--meta block=explain-->

Workload composition means cutting an application where load differs. Where each request holds a thread until its slowest call finishes, a slow database can use up the threads and stall every request. So put slow writes in a buffer, a queue that holds work until a worker takes it. The front end then answers a write in milliseconds, while the queue accepts messages. Reads still wait for the store. Front ends keep no per-user state between requests, so any copy can serve any request. Each copy reports whether it is ready, so the load balancer stops sending traffic to one that is not. Choose this split where load patterns really differ; elsewhere it is mostly overhead. Keep a write synchronous when the caller must know the result at once.

- **Receipt, not result.** The caller learns only that the work was accepted. Give it an identifier and a place to check.
- **Redelivery.** Most queues can deliver a message more than once. Make each handler give the same result the second time.
- **Scattered logs.** One request leaves logs in several components. Carry one correlation identifier through all of them.
- **Poison message.** A message that always fails can return repeatedly. Cap attempts, then move it to a dead-letter queue.

**Example.** A comment service has 150 threads and takes 100 posts a second. In a slow period each database write takes 2 s. That needs 100 x 2 = 200 threads, so the pool of 150 runs out. With a queue, the front end returns after 10 ms and holds about 1 thread. If workers manage only 50 writes a second, the backlog grows by 50 a second. After 10 minutes it is 30,000 posts, a 10-minute wait. Refuse new posts once the oldest message is too old, but keep the accepted ones, which have receipts. A handler that stores each post's idempotency key, an id that repeats share, in the same transaction as the post skips a redelivered message.

## The tradespace
<!--meta block=tradespace-->

The tension is between answering now and answering with the result. A request that waits for the write to commit can usually tell the user what happened. In a blocking server it also holds a thread for that time. A request that hands the write to a buffer returns in milliseconds and can only say the work was accepted. While the queue has room, the system can accept writes under a load that would use up every thread if requests waited for the commit. The write can still fail later, and the user does not always see it at once. So show it as pending until a check with the receipt id returns done or failed. Workers record that status, and a consumer of the dead-letter queue records its messages as failed.

Each cut adds a cost or moves one; none removes the work. Statelessness moves session data into a shared store, which costs a network trip, or into a token, which makes requests larger. Buffering leaves the write for the store to do later, and adds a queue to run, size and watch. Independent scaling means several policies to tune instead of one.

Making handlers safe to repeat is easy to skip and expensive to add later, because you must then audit every write path. Design it in where each handler writes.

```mermaid caption="How does a split write path answer the caller at once while each part scales on its own signal?"
flowchart LR
    C["Caller"]
    LB["Load balancer: routes only to ready instances"]
    FE["Front ends: scale on request rate, refuse writes when messages wait too long"]
    Q[("Queue: watched by age of the oldest message")]
    W["Workers: scale on backlog per worker"]
    S[("Store: its capacity caps the workers")]
    C -->|"1 write request"| LB
    LB -->|"2 route"| FE
    FE -->|"3 enqueue with idempotency key and correlation id"| Q
    FE -.->|"4 receipt id, in milliseconds"| C
    Q -->|"5 one worker takes each message"| W
    W -->|"6 repeat-safe write"| S
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Stateless Service](../patterns/distributed/routing/stateless-service.md) {#tour-stateless-service}

This is what lets the front end scale alone. If no instance holds something the others lack, you can add, replace or remove instances without moving sessions. Drain an instance before you remove it, or its requests in progress can fail.

**Runs as:** Spring Session, AWS Lambda, Kubernetes.

### [Idempotency](../patterns/messaging/idempotency.md) {#tour-idempotency}

A worker can write and then die before it acknowledges the message. The queue then delivers the message again, so without a repeat-safe handler a crash can duplicate data. Repeats also start earlier: a caller retries a request, or a front end retries a send. Have the caller create one key per request, carry it in the message, and store it in the same transaction as the write. A producer setting that drops repeated sends does not cover a repeat by the worker.

**Runs as:** Stripe API, Powertools for AWS Lambda, Kafka idempotent producer.

### [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) {#tour-load-leveling}

A queue between the front end and the store lets the request return once the message is stored. No thread waits for the store to commit. A burst becomes a longer queue instead of timeouts, if the workers clear it in time. Overload that lasts only moves the failure into the queue. Bound its length or age, alarm on the age of the oldest message, and refuse new work past the bound.

**Runs as:** Amazon Simple Queue Service (SQS), Amazon SQS, Apache Kafka, Azure Service Bus, Celery.

### [Competing Consumers](../patterns/messaging/competing-consumers.md) {#tour-competing-consumers}

Several workers read the same queue and each message goes to one of them at a time, so more workers clear a backlog faster. The gain stops when the store is at capacity or, in a Kafka consumer group, when each partition has its own worker. Parallel workers lose overall order, so partition by key where order matters.

**Runs as:** Kafka, Amazon SQS, RabbitMQ, Azure Service Bus, Celery.

### [Autoscaling](../patterns/distributed/routing/autoscaling.md) {#tour-autoscaling}

Separated components have different loads, so give them different policies. The front end tracks request rate and must react quickly, because users are waiting. The worker tracks the backlog per worker and can react more slowly, while the oldest message stays within its age limit. Cap workers at what the shared store can absorb, since more workers raise its load.

**Runs as:** Amazon EC2 Auto Scaling, Kubernetes Horizontal Pod Autoscaler, Virtual Machine Scale Sets, Kubernetes Event-driven Autoscaling (KEDA), Karpenter.

### [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) {#tour-health-endpoint}

Each instance answers two questions. Liveness asks whether the process works, and repeated failures restart it. Readiness asks whether it can take traffic, and repeated failures take it out of rotation. Check only what the instance needs. A front end that only queues writes can stay ready while the store behind the queue is down. If every instance checks a shared store, one outage can fail them all at once. Workers get no traffic from the load balancer, so watch the age of the queue's oldest message instead.

**Runs as:** Kubernetes, Application Insights, Spring Boot Actuator, Application Load Balancer, AWS Elastic Load Balancing.

### [Correlation Identifier](../patterns/messaging/correlation-identifier.md) {#tour-correlation-identifier}

Splitting the workload also splits its logs. Create an id where the request enters, carry it in the message, and log it in each component, so one search finds the whole request. It does not replace the idempotency key: a retry can enter with a new correlation id. Return the correlation id to the caller, so support can find the request. If the result comes back on a reply queue, the same id matches it to its request.

**Runs as:** OpenTelemetry, AWS X-Ray, Jakarta Messaging, Application Insights, RabbitMQ.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Move | Reach for |
| --- | --- | --- |
| To add and remove instances without moving sessions | Keep state outside the instance | [Stateless Service](../patterns/distributed/routing/stateless-service.md) |
| A write that does not hold the caller while the store commits, when a receipt is enough | Buffer it | [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) |
| Backlog to drain faster, when the store has room for more writes | Parallel consumption | [Competing Consumers](../patterns/messaging/competing-consumers.md) |
| A redelivered message not to write twice | Same result twice | [Idempotency](../patterns/messaging/idempotency.md) |
| Each component to scale on the signal that drives its load | Separate policies | [Autoscaling](../patterns/distributed/routing/autoscaling.md) |
| A failing instance taken out of rotation | Report readiness | [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) |
| One request followed across the pieces it was split into | Carry one id | [Correlation Identifier](../patterns/messaging/correlation-identifier.md) |

## Related areas
<!--meta block=siblings-->

- [Scale Units & Stamps](./scale-units-and-stamps.md) — Composition decides what the pieces are; the scale unit decides how they are bundled and deployed together.
- [Long-Running Tasks](./long-running-tasks.md) — The same buffer-and-worker shape, followed through to progress reporting and results the client collects later.
- [Scalability](./scalability.md) — This page splits a workload by load pattern; that one covers the ways to add capacity to each part.
- [Health Modeling](./health-modeling.md) — Here each instance reports its own health; that page combines such reports into one state for the whole workload.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Long-Running Tasks](./long-running-tasks.md) — Hands the buffered write on to progress reporting and result retrieval.
- [Scaling Writes](./scaling-writes.md) — Queues buffer the writes it scales past one primary

<!-- relationships:end -->
