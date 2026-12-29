---
title: Operating a Live System
description: "The changes a running system needs, made through a pipeline or the automation it deploys, never by a manual change on the live machine"
area: themes-operating
owner: Oleksandr Derechei
tags: [operations, lifecycle, availability, maintainability]
status: stable
aliases: [day-2 operations, ops automation, runbook automation, toil reduction, production operations]
asks: ["How do I rotate credentials, raise quotas and resize servers without anyone logging in to production by hand?", "What is the discipline of automating routine upkeep after launch, when nothing new is being released?", "My app is already running for real users, so what regular chores does it need to stay healthy?", "Which recurring production tasks deserve full automation, and which rare ones, such as restores, need a written procedure we rehearse?"]
---

# Operating a Live System

The work a running system needs outside its releases, such as rotations and replays, and how to do it without logging in to production.

## The question
<!--meta block=description-->

A system nobody touches still changes: keys expire, quotas fill, a message nothing can process arrives, demand drops overnight and returns at eight. None of it is a release, and all of it happens while the system serves. Automate what a signal or a clock can do, and rehearse the rest.

## Explained
<!--meta block=explain-->

Operating a live system means making the routine changes a running system needs, such as renewing keys, resizing, replaying failed messages and raising quotas. Send a person's change through the same automated path as a deployment, never by hand on a live machine. Deploy your automation's rules and limits that way too. Nobody reviews a hand change before it lands, it leaves no version to roll back to, and the next deployment often undoes it. Split the work by how often it happens. Frequent changes get full automation: resizing on a signal, running maintenance on a clock, and scanning for work that silently never happened. Rare and dangerous ones get a written procedure that you rehearse, because a restore script that nobody has run may not work. Automation can act on a wrong signal, so a person still checks the signals it trusts. Urgent changes tempt people to bypass the pipeline, so build a fast path inside it. Long-lived, widely shared credentials are the hardest to rotate, so give out [narrow credentials that expire on their own](../patterns/security/least-privilege.md).

**Example.** Forty copies of a service share one database login. Rotating it by hand means adding a second login, restarting in 4 batches of 10 at 2 minutes each, then retiring the old one. That takes 8 minutes. If you retire the old login after batch 3, the 10 copies not yet restarted cannot open new connections. Instead, a secrets service such as HashiCorp Vault can give each copy its own login, which expires after 15 minutes unless renewed. The secrets service's own database login still needs rotation, but in one place. The cost is that the secrets service becomes critical. If it is down for 15 minutes and the database enforces the expiry, no copy can open a new connection.

## The tradespace
<!--meta block=tradespace-->

The first trade is between acting automatically and acting correctly. An automated response is fast, consistent and available at three in the morning. It also acts on whatever signal it was given, even a wrong one. Give it a ceiling, a cooldown and an alarm when it fires repeatedly. A person is slower, above all at that hour, but can notice that the signal is wrong.

The second is between the pipeline and the console. A change that goes through the pipeline is reviewed, recorded and repeatable. It is also slower, and an urgent change is when the console tempts people most. The answer is a fast path, such as a recorded flag change, that skips the slow checks. It never skips the audit record, or the rollback where the change has one.

The third is what to automate at all. Every automated procedure is code to maintain, and one that runs rarely is code nobody has exercised. Automate the frequent operations. Rehearse the rare ones, which costs an operator's time on a schedule.

```mermaid caption="How does a change reach the live system, whatever triggers it? Automation acts within deployed limits. A person's change enters the pipeline, and its fast path skips slow checks, never the record."
flowchart TB
    S["Signal: backlog grows"] -->|"resize"| R["Automation: acts within deployed limits"]
    C["Clock: key renewal or sweep due"] -->|"renew or retry"| R
    R -->|"act, recorded"| A
    H["Person: replay, quota raise, new limit"] -->|"change request"| P{"Change pipeline: urgent?"}
    P -->|"no"| F["Full checks"]
    P -->|"yes"| Q["Fast path: slow checks skipped"]
    F -->|"apply, recorded"| A["Live system"]
    Q -->|"apply, recorded"| A
    X["Console hand edit"] -.->|"no review, often undone at next deploy"| A
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Autoscaling](../patterns/distributed/routing/autoscaling.md) {#tour-autoscaling}

When load varies and the copies are interchangeable, nobody should be resizing by hand. Resizing on a signal can absorb a growing backlog or a morning ramp, and it stops you paying for peak capacity at quiet hours. New capacity takes time to start, so set the signal to fire early enough. A quota can block the resize, so check that yours covers the peak.

**Runs as:** Amazon EC2 Auto Scaling, Kubernetes Horizontal Pod Autoscaler, Virtual Machine Scale Sets, Kubernetes Event-driven Autoscaling (KEDA), Karpenter.

### [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) {#tour-dead-letter-channel}

Messages that fail every allowed attempt end up somewhere visible instead of blocking the queue or vanishing. The system stops trying, and a person inspects, corrects and replays. Alert on the channel, and build the replay tooling before the first message arrives. A replay cannot be undone, so try one message first. Replay is safe only if processing a message twice has the same effect as once. Replayed messages may also arrive out of order.

**Runs as:** Amazon SQS redrive policy, RabbitMQ dead-letter exchanges, Service Bus, Kafka Connect, Pub/Sub.

### [Feature Flag](../patterns/distributed/routing/feature-flag.md) {#tour-feature-flag}

Often the fastest lever an operator has, if the flag was built in beforehand. Turning off a costly feature or a failing integration becomes a value change, not a release. That matters most when a build is too slow to help. Record the flip like a deployment, or an incident review will not find it.

**Runs as:** OpenFeature, LaunchDarkly, Unleash, AWS AppConfig feature flags.

### [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) {#tour-health-endpoint}

The readiness check that a router polls can also be a manual control. Let a recorded flag make it report not ready, and new traffic goes elsewhere with no edit to routing rules. Leave the liveness check alone, because failing it restarts the copy. A load balancer inside one region can drain single copies this way. Emptying a region for maintenance needs a router that chooses between regions, such as DNS failover. Fail the region check this router polls. Keep the copies ready until traffic has moved, because clients can use a cached DNS answer until it expires. Before you start, check that the remaining healthy regions can carry the load, and silence alerts for the planned work.

**Runs as:** Kubernetes, Application Insights, Spring Boot Actuator, Application Load Balancer, AWS Elastic Load Balancing.

### [Valet Key](../patterns/distributed/routing/valet-key.md) {#tour-valet-key}

Rotating a key that all clients share, such as one for stored files, means changing every client before the old key is retired. Hand each client a signed URL instead, for one object and one action, that expires on its own. Keep its life short, because it is hard to withdraw. The key that signs the URLs still rotates on a schedule. A service that logs in to a database needs a different lever: a short-lived login for each copy, with only the rights it needs.

**Runs as:** Amazon S3 pre-signed URLs, Ceph, Azure Shared Access Signatures, CloudFront signed URLs and cookies.

### [Scheduling](../patterns/concurrency/scheduling.md) {#tour-scheduling}

Retention trimming, certificate renewal, index maintenance and report generation must happen at a time rather than in response to a request. A scheduler makes them repeatable, instead of a task someone remembers to do. A run can still be missed or start twice, so alert on a missed run and make each job safe to repeat.

**Runs as:** cron & Kubernetes CronJob, Amazon EventBridge, Quartz Scheduler, SQS, Temporal.

### [Sweeper](../patterns/distributed/coordination/sweeper.md) {#tour-sweeper}

Some failures raise no error: a job that was never picked up, a reservation that was never released, a callback that never arrived. A sweeper periodically scans for work that should have completed by now, then retries it, releases it or tells a person. Make each worker renew a time limit on its record while it works. Take a record only if that limit has passed and nothing changed since the scan. Alert when the sweeper itself stops.

**Runs as:** BullMQ, Amazon EventBridge, Redis, Azure Functions, PostgreSQL autovacuum.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Operation | Reach for |
| --- | --- | --- |
| Capacity to track demand without anyone watching | Resize on a signal | [Autoscaling](../patterns/distributed/routing/autoscaling.md) |
| Somewhere for messages that keep failing | Inspect and replay | [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) |
| To switch off, during an incident, a feature that already has a flag | Flip a value | [Feature Flag](../patterns/distributed/routing/feature-flag.md) |
| To drain a region behind a router that chooses between regions | Fail the region's own check, keep its copies serving | [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) |
| Clients to reach stored files without a shared key to rotate | A signed URL per client that expires | [Valet Key](../patterns/distributed/routing/valet-key.md) |
| Service logins that need no fleet-wide rotation | A short-lived login per copy | A secrets service that applies [Least Privilege](../patterns/security/least-privilege.md) |
| Maintenance that happens at a time, not on request | Put it on a clock | [Scheduling](../patterns/concurrency/scheduling.md) |
| A quota raised before it fills | Alert on use, request the raise early | A reviewed change; no pattern here covers it |
| To find work that never happened and raised no error | Scan for the gap | [Sweeper](../patterns/distributed/coordination/sweeper.md) |

## Related areas
<!--meta block=siblings-->

- [Continuous Validation](./continuous-validation.md) — How to prove that a release or a recovery step works. This page covers the changes between releases.
- [Health Modeling](./health-modeling.md) — Supplies the signals these operations react to, and the verdict that decides whether one is needed at all.
- [Securing Availability](./securing-availability.md) — Why one shared long-lived credential can stop everything at once, and which controls limit that.
- [Observability](./observability.md) — The logs, metrics and traces to read when automation has not solved the problem.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Continuous Delivery](./continuous-delivery.md) — Hand-run changes go through the same automated path as a release.
- [Securing Availability](./securing-availability.md) — The shared long-lived key that fails everything at once is the one this theme's short-lived credentials replace.
- [Health Modeling](./health-modeling.md) — Its health verdicts are the signals these operations act on.

<!-- relationships:end -->
