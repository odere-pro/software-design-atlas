---
title: Retry Storm
description: "Callers retry a failing service, and the retries multiply its load and keep it down"
area: hazards
owner: Oleksandr Derechei
tags: [resilience, availability, error-handling, latency]
status: stable
aliases: [retry amplification, retry avalanche, retry flood]
solves: [traffic entering the system is flat but calls to the failing dependency keep climbing, the outage outlived its cause and the errors never stopped, "the service recovers for a few seconds then falls over again, over and over", every client tried again at the same moment and multiplied the load]
asks: [How do I stop my services from hammering a sick backend with repeated attempts after a short blip?, What is it called when repeated attempts at every layer turn one request into nine calls and prolong an outage?, Why does trying again and again make a broken server stay broken for longer?, Gateway and service each make three attempts without jitter; why does the dependency stay saturated after the fault clears?]
---

# Retry Storm

A failure makes every caller try again, often at the same moment. A service that was only struggling then gets several times the load that it was already unable to serve. The retries, not the original fault, keep it down.

## What it is
<!--meta block=description-->

A retry storm happens when a dependency starts to fail and its callers all try again. The struggling service then receives several times its normal traffic. You recognise it by the traffic: calls at the dependency climb while user traffic is flat, and the outage outlives its cause. It resembles a [thundering herd](./thundering-herd.md), but here each round of retries causes the next failures.

## Explained
<!--meta block=explain-->

Each retry is sensible alone, but attempts multiply down a chain: three tries at each of two layers make nine calls for one user request. Clients that failed together and wait the same time also return together. The amplified load fills the queues, calls time out, and their callers retry again. While the load stays above what the dependency can serve, this loop continues after the fault clears, so the outage outlives its cause. Watch calls per user request, not calls per second. Start with [retry with backoff](../patterns/distributed/resilience/retry-backoff.md), jitter and an attempt cap. Then retry at one layer only, set a retry budget, and use a [circuit breaker](../patterns/distributed/resilience/circuit-breaker.md) while the dependency is down. You pay with a few lost recoveries and longer waits, and you get a load that you can predict.

- **Lost recoveries.** A retry budget caps retries as a share of successful traffic. Once failures use it up, calls that a retry could save fail.
- **Errors surface higher.** A brief failure at a layer with retries off reaches the user instead of being retried.

**Example.** A dependency handles 1,000 calls a second and normally gets 200 a second, one per user request. A gateway and a service behind it each try 3 times, so one user request becomes 9 calls. A 5 s blip fails everything and the load jumps to 200 x 9 = 1,800 a second. That exceeds 1,000, so calls queue until they time out and are retried. The failures continue after the blip. Now let only the service retry, with 3 attempts and jittered backoff. The load is 200 x 3 = 600 a second at worst, under the limit, so the dependency recovers.

## How it happens
<!--meta block=causes-->

Two separate effects overload the dependency: amplification sends more calls, and synchronization sends them at the same time. The habits below decide how large each effect is.

Amplification is the product of the attempts at each layer that retries: 3 attempts at each of 2 layers make 9 calls. It can cause a storm alone. Synchronization comes from a delay that every client computes identically, so the retries arrive as one spike.

Read it as an incentive problem. A retry raises this client's success rate today. Its cost lands on a shared dependency, during another team's incident. A review of one service can miss it, and a load test against a healthy dependency does not show it.

```mermaid caption="Why does the outage continue after its cause is gone? A brief fault starts the loop once and clears. The retries that it started then cause the next failures."
flowchart LR
    T["Brief fault, then it clears"] -.->|"enters once"| M["Calls fail"]
    M -->|"retried: attempts multiply per layer"| R["Offered load multiplies"]
    R -->|"queues fill, calls time out"| M
```

- Immediate or fixed-interval retries: every failed call comes back inside the same short window, so the load arrives as a spike.
- Backoff without jitter: clients that failed at the same instant compute the same delay and return at the same instant. A longer interval only moves the spike.
- Retries at several layers — the SDK, the service client, the gateway — multiply instead of adding. Three attempts at each of three hops make up to 27 calls for one user request.
- Retrying the wrong failures, or too soon: callers retry a permanent rejection, which can never succeed. They also retry an overload response at once, without waiting out its retry delay or backing off.
- Timeouts shorter than the dependency's slowed response, with no cancellation: the caller gives up and retries while the first attempt still runs. The dependency then serves both.
- No deadline carried downstream: each hop retries inside its own timeout. Work continues after the user has given up.

## What it costs
<!--meta block=cost-->

- **The outage outlives its cause.** The dependency spends its returning capacity on retries. While retry load stays above capacity, it never gets the quiet interval that it needs to drain its backlog. That self-sustaining state is a [metastable failure](./metastable-failure.md).
- **Recovering instances fail again.** When an instance returns, the waiting attempts can overload it, so it serves briefly and then fails.
- **Much of the load can be wasted work.** An attempt whose caller has given up can still cost the dependency a full query. With short timeouts, much of its work can produce answers that no one reads.
- **The damage spreads past the dependency.** Retries occupy threads, connections and load-balancer capacity that unrelated calls share. Requests that never touch the failing service then start to fail.
- **Retried writes can duplicate.** When a response is lost after the operation succeeded, the caller sees a failure. Every retry of a non-idempotent write therefore risks a second effect.

You also pay in capacity planning. To absorb a storm, you must provision for the amplified rate: several times the peak, held permanently, for load that exists only while you fail. That multiple grows with the number of layers that retry, not with your traffic. The request rate at a dependency also stops measuring demand, so a capacity model fitted to incident traffic asks for too much.

## Getting out
<!--meta block=mitigation-->

To stop a retry storm, make each retry later than the last and spread the callers out, as [retry with backoff](../patterns/distributed/resilience/retry-backoff.md) does. Grow the delay exponentially and add a random part to it, which spreads the spike. Cap the number of attempts, which limits its size.

Then limit the total load. Retry at one layer and switch retries off at every other one, so the hops do not multiply a failure. Usually pick the layer directly above the failing dependency, because it repeats only the failed call. Set a retry budget, a cap on retries as a share of successful traffic. Set each timeout above the dependency's normal slowest responses, and cancel a call that times out. Cancelling saves load only if the dependency then stops the work. Pass the caller's [deadline](../patterns/distributed/resilience/timeout-deadline.md) downstream, so no hop retries after it. Retry only a transient error, on a call that is safe to repeat. Send one [idempotency](../patterns/messaging/idempotency.md) key with the first attempt of a write and all its retries, so the receiver can drop a duplicate. When an overload response carries a retry delay, wait that long plus a random extra, so callers refused together do not return together. When it carries none, use your jittered backoff. The cap, the budget and the deadline still apply.

When the dependency is down, stop retrying with a [circuit breaker](../patterns/distributed/resilience/circuit-breaker.md). Callers fail fast, and the dependency can drain its backlog.

At the dependency, refuse excess work quickly instead of queueing it, through [load shedding](../patterns/distributed/resilience/load-shedding.md) or a [rate limiter](../patterns/distributed/resilience/rate-limiter.md). A rejected call usually costs less than a served one, so more capacity goes to requests that can still succeed. Enough rejected calls can still overload the dependency, so callers must back off. For each dependency, always chart calls per user request and the share of calls that are retries.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Retry at one layer only** — A gateway and a service behind it each tried 3 times, so one user request made 9 calls. Let only the service retry, with 3 attempts and jittered [backoff](../patterns/distributed/resilience/retry-backoff.md), because its retry repeats only the failed call. A 5 s blip then peaks at 600 calls a second against a limit of 1,000, and the dependency recovers. The cost: the gateway no longer retries a brief failure of the service itself.
- **Cap retries with a retry budget** — Allow retries only as a fixed share of successful traffic. Choose the share in advance, so the worst case stays under what the dependency can serve. When everything fails, successes drop and the allowance drops with them. The cost: once failures use up the allowance, some calls that a second try could have saved fail.
- **Stop retrying while the dependency is down** — Put a [circuit breaker](../patterns/distributed/resilience/circuit-breaker.md) in front of the failing dependency. Once it opens, callers fail fast and send no retries, so the dependency gets the quiet it needs to recover. The cost: most calls through it fail until the breaker closes.
- **Watch calls per user request** — Chart calls at the dependency divided by user requests, not calls per second. A climb in that ratio while user traffic stays flat points to a storm. A release that adds calls also raises the ratio, so let callers count their retries and chart that share too. Run [fault injection](../patterns/distributed/resilience/fault-injection.md) to see the ratio move.

### Bad
<!--meta polarity=bad-->

- **Every layer retries three times** — A gateway and a service each try 3 times, so one user request becomes 9 calls. A 5 s blip fails everything and load at the dependency jumps from 200 to 1,800 calls a second against a 1,000 limit. Failures continue after the blip, because calls queue until they time out and are retried.
- **A fixed delay with no jitter** — Clients that failed together wait the same time and return together. Each retry round lands as one spike on the struggling service, so it fails again and the next round lines up the same way.
- **Retrying a message that can never succeed** — A [poison message](poison-message.md) fails on every attempt, whatever the delay. Retrying it without a cap keeps adding load to the storm and never clears the queue. Cap attempts and move the message aside.
- **A proxy that retries on top of the application** — An [ambassador](../patterns/distributed/routing/ambassador.md) proxy on each instance adds its own retries. The application already retries, so the two policies multiply. Pick one of them to own retries.

## Use cases
<!--meta block=usecases-->

- **Reviewing a call chain** — Count the attempts at each layer and multiply them. Multiply by the calls that one request normally makes, then by the requests a second. At one call a request, two layers at 3 tries turn 200 requests a second into 1,800 calls. Check that worst case against what the dependency can serve.
- **An outage that outlived its cause** — The fault cleared but failures went on. If calls per user request are high and user traffic is flat, check the share of calls that are retries. When retries are most of the extra calls, cut them. Open the [breaker](../patterns/distributed/resilience/circuit-breaker.md) or switch off retries at every layer but one, so the dependency can drain.
- **Setting deadlines and retries together** — Carry the caller's [deadline](../patterns/distributed/resilience/timeout-deadline.md) downstream so no hop retries after the user has given up. Attempts that time out together still retry together, so pair the deadline with jitter.
- **Designing saga steps that retry** — Each [saga](../patterns/distributed/coordination/saga.md) step's retries and its compensations both hit a service that is already failing. Give each step and each undo a cap, backoff and an idempotency key. The added load is then limited, and a retried write does not run twice. When an undo reaches its cap, park it and alert an operator.
- **An outbox relay after a broker outage** — An [outbox](../patterns/distributed/coordination/outbox.md) relay that sends its whole backlog at once floods the broker as it comes back. Back off while the broker is down, then drain the backlog at a capped rate.
- **Protecting a dependency from its callers** — Put a [rate limiter](../patterns/distributed/resilience/rate-limiter.md) at the dependency so it refuses excess calls cheaply instead of queueing them. Make callers wait out any retry delay in the refusal, plus jitter, and use jittered backoff when it has none. Otherwise each refusal returns at once as another retry.

## In production
<!--meta block=wild-->

- **[Amazon DynamoDB disruption, N. Virginia region](https://aws.amazon.com/message/5467D2/)** — 2015; storage servers kept retrying membership requests, holding the metadata service overloaded until AWS paused requests. {#wild-dynamodb-2015}
- **[Marc Brooker, Exponential Backoff And Jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)** — 2015, AWS Architecture Blog; shows jitter, not longer backoff, is what spreads synchronized retries. {#wild-brooker-jitter-2015}
- **[AWS SDK retry token bucket](https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter)** — since 2016; each client retries freely only while it holds tokens, which limits load in a long failure. {#wild-aws-sdk-retry-bucket}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Poison Message](./poison-message.md) — A message that cannot succeed keeps feeding the storm.
- [Metastable Failure](./metastable-failure.md) — A retry storm that outlives its trigger becomes a metastable failure.
- [Cascading Failure](./cascading-failure.md) — Retries holding threads and connections spread a dependency's failure to callers that never touch it.
- [Thundering Herd](./thundering-herd.md) — A herd released after an outage is the first wave; the retries after its failures are the storm.
- [Unbounded Queue](./unbounded-queue.md) — Retries pile into an unbounded queue until memory runs out

**Mitigated by**

- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Jitter spreads the retries out, and a cap on attempts limits how many there are
- [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) — While the breaker is open, callers fail fast instead of retrying
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — The dependency refuses excess cheaply instead of queueing it
- [Analyse Failure Modes](../principles/failure-mode-analysis.md) — Failure mode analysis counts retry load in advance
- [Fault Injection](../patterns/distributed/resilience/fault-injection.md) — Causing a fault under load shows the multiplied retries before a real outage does
- [Fallacies of Distributed Computing](../principles/fallacies-of-distributed-computing.md) — Expect the network to fail, and give each call a deadline and a cap on its attempts
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — A caller's retries stop at its deadline, but attempts that time out together still retry together.
- [Dealing with Contention](../themes/dealing-with-contention.md) — Optimistic retries on one hot row are a local retry storm; the contention theme says when to lock instead.
- [Idempotency](../patterns/messaging/idempotency.md) — Idempotency keys make retried writes safe to repeat
- [Load Shedding](../patterns/distributed/resilience/load-shedding.md) — Rejecting excess work cheaply keeps a recovering service alive

**Threatens**

- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — Optimistic writers on a hot row are a common trigger
- [Saga](../patterns/distributed/coordination/saga.md) — Each step's retries and its compensations multiply load on a service that is already failing
- [Outbox](../patterns/distributed/coordination/outbox.md) — A relay that republishes after a failure floods a recovering broker
- [Ambassador](../patterns/distributed/routing/ambassador.md) — Retries added by a per-instance proxy multiply the offered load
- [Compensating Transaction](../patterns/distributed/resilience/compensating-transaction.md) — Compensation retries against a service that is already down add to the retry load; this pattern's undos need a cap and backoff.
- [Service Mesh](../patterns/distributed/routing/service-mesh.md) — A mesh retries in every proxy, so per-hop retries multiply load on a failing service

<!-- relationships:end -->
