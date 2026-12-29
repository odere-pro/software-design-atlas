---
title: Resilience
description: "Staying up, or degrading gracefully, when parts fail and failures cascade between services"
area: themes-operating
owner: Oleksandr Derechei
tags: [resilience, isolation, availability]
status: stable
aliases: [fault tolerance, reliability, graceful degradation, failure handling, stability patterns, fault isolation]
asks: ["How do I combine timeouts, retries, circuit breakers and bulkheads so one dead dependency does not sink my whole service?", "What is the general name for designing software to keep working, perhaps with fewer features, during partial outages?", How can I keep my website running when one of the services it needs stops working?, "Which protections should wrap each remote call, and in what order, to stop an outage spreading through our call graph?"]
favourite: true
---

# Resilience

Parts of any system will fail — disks, networks, dependencies, deploys. Resilience is the discipline of staying up, or degrading gracefully, when they do, instead of letting one failure cascade into an outage.

## The question
<!--meta block=description-->

At scale, failure is certain: disks fail, networks drop packets, dependencies crawl, deploys go wrong. Resilience designs so a failure degrades the system instead of taking it down. Does a hung call tie up every thread? Does a caller hammer a dependency that is already down? Does a redelivered message run twice? Timeouts, retries, circuit breakers, bulkheads and fallbacks are the main levers. Decide each in design, not during an incident.

## Explained
<!--meta block=explain-->

Resilience means designing each call so that one failing part does not take the rest down with it. Bound every wait with a timeout, so no call waits forever. If a call is safe to repeat, retry it a few times, because many failures are brief. Grow the pause each time and add random jitter, so clients do not retry in step. If failures keep coming, a circuit breaker counts them and then answers at once without calling. After a pause, the cooldown, it lets a trial call test the dependency. When a call fails, a fallback returns a cached or reduced answer, if one is safe to show. Give each dependency its own share of threads, called a bulkhead, so a slow one cannot take the threads that other calls need. Retried or redelivered work can run twice, so make it safe to repeat. If multi-step work can stop halfway, write an undo for each step.

**Example.** A checkout service has 50 threads for all its work and takes 100 payments a second. Each carries a key, so the payment service can drop a repeat. That service dies. Each call waits 1 s and is tried 3 times back to back, so a payment holds a thread for 3 s. At 100 a second, that needs 300 threads. The 50 are gone in half a second; nothing else runs. A breaker set to 10 failures opens just over 1 s in, as the first calls time out; new attempts then fail at once. Until then, a bulkhead of 10 threads for payments keeps 40 free. Queue the refused payments, and send them once a trial call succeeds.

## The trade-space
<!--meta block=tradespace-->

The main choice is **how long to wait for a dependency, and how often to try again**, before you give up. Waiting longer, or trying again, recovers many transient failures: a dropped packet, a short blip, a garbage collection pause. The price is a held thread, connection or worker for each wait, which is capacity the next request lacks. Waiting too long can let one slow dependency starve everything upstream. Giving up too soon aborts calls that would have succeeded.

Retry only temporary errors, on operations that are safe to repeat, and at one layer, since attempts multiply at every layer. [Idempotency](../patterns/messaging/idempotency.md) makes a write safe to repeat, often by storing a key for each request. If failures keep coming, [fail fast](../principles/fail-fast.md); the price is rejecting calls that might have worked. Set up the bulkhead before anything fails, since one added mid-incident does not free stuck threads. The price is capacity that often sits idle. When part of the answer is optional, a [Fallback](../patterns/distributed/resilience/fallback.md) returns a cached or simpler answer instead of an error; alert on how often it fires. When a read is late, not failed, a [Hedged Request](../patterns/distributed/resilience/hedged-request.md) sends a second copy to another replica, at the cost of extra load.

Detection is its own question. A [Heartbeat](../patterns/distributed/coordination/heartbeat.md) lets others learn that a node is alive when no request is waiting on it. Its timeout cannot tell a crash from a long pause or a broken link, so confirm before a drastic action. [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) gets an unhealthy instance pulled out of rotation, even one that still answers requests. Report only the instance's own faults there, such as a full disk or a deadlock. A check on a shared database fails on every instance at once. Some balancers then pull the whole fleet. Handle a shared dependency with a breaker and a fallback instead.

Some failures leave work to repair. Once a majority of observers agrees that a primary is gone, [Failover](../patterns/distributed/coordination/failover.md) blocks its writes and promotes a standby. Writes not yet copied to the standby can be lost. A [Compensating Transaction](../patterns/distributed/resilience/compensating-transaction.md) undoes a half-finished change, but others can see the half-done state until then. A [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) parks messages that keep failing, and someone must inspect and replay them.

```mermaid caption="What does a caller do when a call to a dependency fails?"
flowchart TB
    Gate{"Does the breaker allow the call, and is a thread free?"} -->|"Yes"| R
    subgraph Pool["Bulkhead: this dependency's own threads, in place before any failure"]
        R["Call the dependency"] -->|"bounded by a timeout"| T{"Good answer in time?"}
    end
    T -->|"Yes"| Done["Return the result"]
    T -->|"No: the breaker counts a timeout, connection error or server error"| Retry{"Temporary error, safe to repeat, attempts left?"}
    Retry -->|"Yes, after backoff with jitter"| Gate
    Retry -->|"No"| Fall["Fallback: cached or reduced answer, or an error if neither is safe"]
    Gate -->|"No: answer at once, no call"| Fall
```

## Patterns that implement the choice
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) {#tour-timeout-deadline}

Bound the wait of each call across a network, or one slow dependency can use up its callers' threads, connections or memory. Along a chain of calls, pass one deadline, so each call waits only for the time left. A timeout does not say whether the work ran.

**Runs as:** gRPC, Go context, Envoy.

### [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) {#tour-circuit-breaker}

After enough timeouts, connection errors or server errors, the breaker opens and rejects calls at once instead of sending them on. The failing service gets room to recover, and the caller gets a fast failure.

**Runs as:** opossum, AWS Step Functions + DynamoDB, Resilience4j, Envoy, Polly.

### [Idempotency](../patterns/messaging/idempotency.md) {#tour-idempotency}

With retries and redelivery, a write can run more than once. Give it the same effect however often it runs, for example with a key that lets the server drop repeats. Without that, retries can corrupt state.

**Runs as:** Stripe API, Powertools for AWS Lambda, Kafka idempotent producer.

### [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) {#tour-retry-backoff}

Many failures are transient: a dropped packet, a short overload. Trying again after a short, growing delay often gets past them. Random jitter spreads the retries out, so a fleet of clients does not cause the next overload together. Do not retry a permanent error, such as a bad request.

**Runs as:** AWS SDK, Polly, gRPC, Kubernetes.

### [Fallback](../patterns/distributed/resilience/fallback.md) {#tour-fallback}

When a timeout, a breaker or a full bulkhead cuts the call short, the caller still has to answer. A fallback gives a lesser answer, such as a cached value or a default. Decide it in advance. If a wrong answer costs more than none, as with an account balance, return an error.

**Runs as:** Resilience4j (Java), Polly v8 (C#), Amazon CloudFront.

### [Hedged Request](../patterns/distributed/resilience/hedged-request.md) {#tour-hedged-request}

When a replica is only slow, a retry waits for the timeout and drops the first attempt. A hedge keeps that attempt running, sends a second copy to another replica once the first is later than usual, and takes the first answer. The call must be safe to repeat. Cap the share of hedges, since extra copies add load.

**Runs as:** Envoy hedge\_policy, Finagle BackupRequestFilter, gRPC hedging policy, Apache Cassandra speculative retry.

### [Bulkhead](../patterns/distributed/resilience/bulkhead.md) {#tour-bulkhead}

Give each dependency its own share of threads, connections or calls in flight. A slow one then fills only its own share, and further calls to it are refused while other work goes on. Shares that use the same database can still fail together.

**Runs as:** Resilience4j, Polly, Envoy, failsafe-go.

### [Compensating Transaction](../patterns/distributed/resilience/compensating-transaction.md) {#tour-compensating-transaction}

When a multi-step operation across services fails partway, there is often no shared transaction to roll it back. Write an undo for each step, and run the undos of the finished steps in reverse. Run a step with no undo, such as sending an email, last.

**Runs as:** Temporal, AWS Step Functions, Camunda 8, Azure Durable Functions, Logic Apps.

### [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) {#tour-dead-letter-channel}

Some messages never succeed, however often you retry. Retried forever, they waste consumer time and, in an ordered queue, block the messages behind them. After a set number of attempts, move them to a separate channel to inspect and replay later.

**Runs as:** Amazon SQS redrive policy, RabbitMQ dead-letter exchanges, Service Bus, Kafka Connect, Pub/Sub.

### [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) {#tour-health-endpoint}

A [load balancer](../patterns/distributed/routing/load-balancer.md) or orchestrator needs to know which instance is failing. An endpoint reports the instance's own health, not that of a shared dependency. After a few failed checks the instance is pulled from rotation.

**Runs as:** Kubernetes, Application Insights, Spring Boot Actuator, Application Load Balancer, AWS Elastic Load Balancing.

### [Heartbeat](../patterns/distributed/coordination/heartbeat.md) {#tour-heartbeat}

A node that loses power says nothing, and with no request waiting on it, nobody notices. A heartbeat is a small message sent on a timer. A run of missed ones suggests, but does not prove, that the node is gone. Set the timeout above your longest normal pause, or a slow node is declared dead.

**Runs as:** Apache Cassandra, Akka Cluster, Kubernetes node leases, Kafka consumer groups, HashiCorp memberlist.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Strategy | Reach for |
| --- | --- | --- |
| Stop calling a dependency that keeps failing | Fail fast | [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) |
| Show a simpler page when an optional dependency is down | Return a smaller answer | [Fallback](../patterns/distributed/resilience/fallback.md) |
| Cut the slowest one percent of responses when a replica is briefly slow | Send a second copy of a read | [Hedged Request](../patterns/distributed/resilience/hedged-request.md) |
| Recover automatically from a transient blip | Try again, briefly, on repeat-safe calls | [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) |
| Stop a call that never answers from holding a thread | Bound every wait | [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) |
| Keep one slow dependency from taking the threads that other work needs | Partition capacity | [Bulkhead](../patterns/distributed/resilience/bulkhead.md) |
| Make retried or redelivered operations safe | Same effect every time | [Idempotency](../patterns/messaging/idempotency.md) |
| Undo a multi-step change across services that failed partway | Local steps, each with an undo | [Saga](../patterns/distributed/coordination/saga.md) to run the whole sequence, [Compensating Transaction](../patterns/distributed/resilience/compensating-transaction.md) to design each undo |
| Keep a message that always fails from blocking the queue | Quarantine after N attempts | [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) |
| Pull a failing instance that still answers requests out of rotation | Report real health | [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) |
| Learn that an idle worker or node has died when no request is waiting on it | Periodic liveness message | [Heartbeat](../patterns/distributed/coordination/heartbeat.md) |
| Resume service when a primary dies, with no one repairing it | Promote a standby | [Failover](../patterns/distributed/coordination/failover.md) |

## Related areas
<!--meta block=siblings-->

- [Handling Spikes](./spike-handling.md) — A load surge is its own kind of failure. Go there when the trigger is a spike, not a failing dependency.
- [Observability](./observability.md) — Go there to find which service or code path is at fault.
- [CAP Theorem](./cap-theorem.md) — Choosing to stay available during a partition is itself a resilience trade-off, made against consistency.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Continuous Validation](./continuous-validation.md) — Scheduled deliberate faults show its mechanisms work before an incident tests them

**Composed of**

- [Failover](../patterns/distributed/coordination/failover.md) — Blocks writes to a primary judged dead, then promotes a standby
- [Saga](../patterns/distributed/coordination/saga.md) — Local steps across services, each with an undo, so a partial failure ends in a known state

<!-- relationships:end -->
