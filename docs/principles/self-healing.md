---
title: Design for Self-Healing
description: "Build the recovery in, so a fault clears without an operator"
area: principles-systems
owner: Oleksandr Derechei
tags: [resilience, availability, error-handling]
status: stable
aliases: [auto-remediation, self-repair, auto-healing, automatic recovery, self-recovery]
solves: [we restart the service every night to keep it healthy, every week someone gets paged at 3am to do the same three steps, one dropped connection turns into a failed customer order, jobs get stuck half-done and nobody notices until a customer complains, the runbook is twelve steps long and the first one is restart the worker]
asks: ["How do I make my application detect a failure, fix itself and log what happened, with no human involved?", Which design guideline says software should bounce back from faults alone instead of relying on someone following a runbook?, How can I make my app fix its own problems while everybody is asleep?, How do we automate remediation of transient faults and stalled workers while alerting on recovery rate so causes stay visible?]
---

# Design for Self-Healing

Treat failure as the normal operating condition and make recovery a property you design, not a task you assign. A system that detects its own faults, responds in proportion and reports what it healed stays available because it recovers fast. It does not rely on the hope that nothing breaks.

## What it says
<!--meta block=description-->

Assume every dependency will fail, and put the recovery in the system, not in a runbook. Microsoft's Azure guide names the principle and its three parts: detect, respond, record. Earlier works argue for fast recovery: Recovery-Oriented Computing (Patterson and others, 2002) and crash-only software (Candea and Fox, 2003). Write code that expects a dropped connection, a slow call or a dead worker, so most such faults need no operator. A platform restart does not repair half-done work; your code must.

## Explained
<!--meta block=explain-->

Self-healing means your application expects each dependency to fail and carries the recovery in code. It has three steps: detect the fault, respond to it, and record it so you can remove the cause. Do not rely on redundant hardware alone. Extra machines do not finish a half-written order, remove a bad message that blocks a queue, or limit the wait for a slow call. Retry only what a retry can fix. Make the work safe to repeat first, so a second attempt gives the same result and not a duplicate charge. Stop calling a dependency you know is down. Build healing per path: a nightly report may earn only a retry and an alert.

- **Hidden faults.** Quiet recovery hides a real fault, so count every heal and alert on the rate.
- **Extra load.** Recovery adds load when capacity is already short, so cap attempts, add random delay and give operators a switch.
- **Broken paths.** Rarely used recovery paths can stop working unnoticed, so run them on a schedule, or delete them and page a human.

**Example.** Checkout calls a tax service that answers in 80 ms but takes 8 s on a random 5% of calls. With a 1 s timeout, checkout retries a timed-out lookup up to 3 times with growing delays. The lookup is a read, so a repeat is harmless. The payment service checks an idempotency key (a unique request id), so a retry does not charge twice. A circuit breaker opens when half of at least 20 calls in 10 s fail. At 5% slow calls it stays closed, so pages are slower, with almost no errors. The retry rate reaches about 5%, and an alert at 2% warns the team. If the service dies, the breaker opens and checkouts fail fast.

## Why it helps
<!--meta block=rationale-->

You cannot choose how often networks, disks and other people’s services fail. You can shorten each failure, and availability falls with every minute that one lasts. Users rarely notice a fault that the system clears in two hundred milliseconds. The same fault waiting on a person costs the minutes it takes to notice, page, log in and act. It costs them again on every recurrence.

Spend the effort on the faults that you have. Plan for a regional outage, but also read your incident log for small, local faults. Examples are a reset connection, a brief timeout, one instance out of file handles or a message delivered twice. The code for frequent faults runs often under real load, so you soon learn whether it works. A regional failover almost never runs, so you learn that only if you rehearse it.

## Applying it
<!--meta block=applying-->

Design the response to each fault you expect. The list is a menu, with one fixed order: make the work safe to repeat before you add a retry.

- Make the work [safe to repeat](../patterns/messaging/idempotency.md) before you make its recovery automatic. A request can arrive twice from a retry, a redelivery or a restarted worker. The second arrival must give the same result as the first. Without that, your recovery can charge a customer twice.
- Retry only what a retry can fix. Set a timeout on each call first, so a slow call becomes a fault you can detect. After a reset connection or a brief timeout, the second attempt often succeeds. A payload rejected as invalid never succeeds, and each retry adds one more failure. [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) adds a growing delay and jitter (a random delay), so clients do not all call a recovering dependency at the same moment. Retries at several layers multiply, so retry at one layer only. A retry budget (a cap on all retries of one process) also limits the extra load. Cap the attempts, and keep the total retry time below the caller's timeout.
- Report health from a real check, not from the process being alive. A [Health Endpoint](../patterns/distributed/resilience/health-endpoint.md) that answers 200 while the connection pool is exhausted keeps a broken instance in rotation. Check the dependencies that the instance cannot serve without, so the load balancer can stop sending it traffic. Let the platform restart an instance only on a check of the instance itself, because a restart cannot repair a shared dependency. Keep a minimum number of instances in rotation even when their checks fail, or a shared outage empties the fleet.
- Stop calling a dependency you already know is down. A [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) turns a queue of hanging calls into an immediate error. It then sends a few trial requests to learn whether the dependency is back, so the callers do not all return at once.
- Contain the damage as well as repairing it. A [Bulkhead](../patterns/distributed/resilience/bulkhead.md) gives each dependency its own pool, queue and threads. A fault then uses up one compartment, and the paths that do not need that dependency keep serving.
- Sweep for the work that failed by not happening. A job does not start, a lease (a time-limited claim on a job) expires, or a payment stays “pending” for an hour. None of these raises an error that code can catch. A [Sweeper](../patterns/distributed/coordination/sweeper.md) scans for such work on a schedule. An age alert on pending work also finds it, but a person must then act.
- Count every heal and put a threshold on the rate. A retry that succeeded is still an event. A rising rate of successful retries shows that a dependency is getting worse while there is still time to act.

Choose from that list for each path, not for each service. Checkout may earn every item on it. A nightly report may earn only a retry and an alert, and stopping there is the right answer, not a gap.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Retry a slow tax call, but only what a retry can fix** — A tax service takes 8 s on 5% of checkout calls. With a 1 s timeout, you retry up to 3 times with growing delays, never a rejected payload. The lookup is a read, so a repeat is harmless; the payment call carries the idempotency key. A breaker that trips on failure rate stays closed, so orders load slower, almost without errors. A 2% retry-rate alert warns you.
- **Give a nightly report only a retry and an alert** — A nightly report that fails can run again in the morning with nobody harmed. You give it one bounded retry and an alert, and you spend no breaker or fallback code on it. Each healing path is code you must maintain, so you build it where a failure costs users something.
- **Find a dead worker's jobs on a schedule** — A worker dies holding a job, and no error fires because the worker is gone. A sweeper finds jobs claimed too long ago and puts each back on the queue, a few times at most. Each job is safe to repeat, so a slow worker still holding one causes no duplicate. Most jobs finish late instead of never. An owner gets the count of requeued jobs and each job that still fails.
- **Run the rare recovery paths on a schedule** — A failover path that runs once a year can be broken when you need it. You trigger it on a schedule, so a broken path shows up on a quiet afternoon instead of during an outage. A path you will not rehearse, you delete, and you page a human for that fault instead.

### Bad
<!--meta polarity=bad-->

- **Retrying a call that can never succeed** — A dependency rejects a payload as invalid, and the caller retries it anyway. Every attempt fails the same way, so the retries only add load and delay the real error. Retry only timeouts and other faults a second try can clear, and return a rejection at once.
- **Retrying a payment before it is safe to repeat** — A charge call times out after the payment service already took the money. The retry charges the customer a second time, so the heal itself causes the incident. Make the work safe to repeat first, with an idempotency key that the payment service checks, and only then add the retry.
- **Healing quietly with no counter** — Retries hide a fault, so the dashboard stays green. The retry rate climbs from near 0 to 5%, and nobody sees it until retries can no longer hide the fault. Count every heal and alert on the rate, so a quiet recovery still reaches an owner.
- **Uncapped retries against a dependency that is down** — A dependency goes down and every caller retries at once. With no cap and no random delay, the retries add load when capacity is already short. They can keep the dependency from coming back. Cap attempts, add random delay, stop calling a dependency you know is down, and give operators a switch.

## Use cases
<!--meta block=usecases-->

- **A connection that drops now and then** — Your service loses a database or network connection a few times a day. If the work is safe to repeat, a bounded retry clears most of these faults. The user gets a slower request instead of an error, and nobody is paged.
- **A dependency that answers slowly instead of not at all** — Some calls take eight seconds, and each one holds one of your threads. A timeout turns the slow call into a fault you can detect. A circuit breaker stops further calls once a large share of them fail.
- **Writes that must not happen twice** — Your orders or charges travel over a network that can lose the reply. Make each write safe to repeat before you add any retry, so recovery does not create a duplicate order or a second charge.
- **One failing part that could take down the rest** — Your service shares threads or connections across several dependencies. Isolate each into its own compartment, so a fault in one uses up only its own threads and connections and the rest keep serving.
- **Instances that go bad and need routing around** — A broken instance in rotation fails its share of requests. Expose a health check on each instance, so the load balancer can move traffic to healthy ones without waiting for a human.
- **Planning recovery for a new service** — List how each dependency can fail before you build any healing path. A proportionate response per failure keeps you from writing breakers and fallbacks for paths that need only a retry and an alert.

## Taken too far
<!--meta block=overreach-->

Recovery that succeeds without a record looks the same as a healthy system. Suppose a retry hides a race condition in a downstream service for six months. In that time the same faulty code is copied to three more places, and one fix becomes four. Count every heal, and accept that some faults must not be healed at all. Where a wrong result costs more than a rejected request, [Fail Fast](./fail-fast.md) is the better answer.

Retries to a saturated service add to its load, and instances that restart at the same moment take capacity away from the rest. Three retries at one layer mean up to four times the calls. Bound the recovery: cap the attempts, add random delay, and limit how many instances recover at the same time. Give operators a switch that stops the automatic recovery. Without it, an operator takes a node out of rotation during an incident, and the system puts it back. The switch must hold until the operator releases it.

A rarely used healing path, such as a failover, can stop working and nobody notices. A credential expires, a permission was never granted, or the standby is three schema versions behind. Run such a path on a schedule, weekly instead of once a year, or delete it and page a human. Build it only if a paged human cannot restore the service within the downtime that your availability target allows. A path that you never run has a recovery time that nobody has measured, and it is a second system to maintain.

## Sources and cases
<!--meta block=wild-->

- **[Kubernetes liveness and readiness probes](https://kubernetes.io/docs/concepts/workloads/pods/probes/)** — in version 1.0, 2015; failed liveness restarts the container by default, and failed readiness stops its Service traffic. {#wild-kubernetes-probes}
- **[Ironies of Automation](https://en.wikipedia.org/wiki/Ironies_of_Automation)** — Lisanne Bainbridge, 1983; automating routine work leaves operators unpractised for the rare failure the automation cannot handle. {#wild-ironies-of-automation}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Idempotency](../patterns/messaging/idempotency.md) — Retries are only safe once the work is repeatable
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — A timeout turns a slow call into a detectable fault
- [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) — The breaker is how a system stops calling a dependency that is already down
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — A bounded retry clears a brief fault, such as a reset connection, with no operator; count each one
- [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) — Recovery starts with detection: the endpoint shows the load balancer which instance cannot serve
- [Sweeper](../patterns/distributed/coordination/sweeper.md) — Work that failed by not happening raises no error; a sweep on a clock or an age alert finds it
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Separate pools per dependency let one part recover while the paths that do not need it keep serving
- [Fail Fast](./fail-fast.md) — Failing fast shows the fault early; where a wrong result costs more than a rejected request, reject the request and do not heal
- [Analyse Failure Modes](./failure-mode-analysis.md) — Enumerate the failures first, then design a proportionate response to each
- [Make Everything Redundant](./redundancy.md) — Redundancy gives a recovery something to fail over to
- [Fault Injection](../patterns/distributed/resilience/fault-injection.md) — Break a dependency on purpose, so the recovery path runs before you need it
- [Fallback](../patterns/distributed/resilience/fallback.md) — A reduced answer when retries cannot heal the call
- [Health Modeling](../themes/health-modeling.md) — A health verdict is what tells the system when to act.

**Prevents**

- [Cascading Failure](../hazards/cascading-failure.md) — Bounded retries, circuit breakers and separate pools can stop one failed dependency from taking down its callers

<!-- relationships:end -->
