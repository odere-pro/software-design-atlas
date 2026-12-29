---
title: Design for Operations
description: "Operators are users of your system, and their needs are requirements"
area: principles-systems
owner: Oleksandr Derechei
tags: [operations, maintainability, lifecycle]
status: stable
aliases: [operability, production readiness, operational readiness, operator experience]
solves: [the site is down and nobody can tell what changed, debugging production means adding log lines and redeploying, only the person who wrote it can work out why it broke, rolling back a bad release takes us the rest of the night, we have a hundred dashboards and none of them says what is actually wrong]
asks: ["How do I build a service so that the on-call team can diagnose, release and revert it easily?", What is the idea that the people on call should be treated like customers when we plan the software?, How do I make my program easy to look after for the people who keep it running?, "Which things do we build in before launch: correlation IDs, runbooks, startup config validation, actionable alerts?"]
---

# Design for Operations

Design the system for the people who will run it, not only for the people who will use it. How it is released, configured, watched and diagnosed is mostly settled while you write it. Adding these later usually costs more.

## What it says
<!--meta block=description-->

Treat the people who run your system as its users, and their needs as requirements. James Hamilton’s "On Designing and Deploying Internet-Scale Services" (2007) argues that most operations issues start in design and development. A system is operable when its output answers three questions for someone who has never read its source. Is it healthy, what changed, and what do I do? This is wider than telemetry: it covers zero-downtime release, rollback, start-up-checked configuration and two versions serving at once.

## Explained
<!--meta block=explain-->

Treat the people who run your system as users with requirements. Decide how it is released, rolled back, configured and diagnosed while you write the code. Do this, instead of adding monitoring later, if you will run the system for years or someone else will run it. Release, rollback and two versions serving at once usually cost more to add after clients depend on your interfaces.

- **Storage bill.** Telemetry costs storage even when nobody reads it, so set how long you keep it.
- **Alert fatigue.** Alerts nobody acts on teach the on-call to ignore the channel, so page only on what users feel, or soon will.
- **Stale runbooks.** No compiler checks a runbook, the written steps for an alert, so prefer a script that works or fails visibly.
- **Deep checks.** If a shared dependency fails, a liveness check on it can restart every instance, and a readiness check can stop traffic to all.

**Example.** A checkout service pages the on-call at 2 am: errors are up. With no request id, tracing one failed order across 6 services takes an hour of joining logs by timestamp. With a correlation id stamped at the edge and carried on every hop, one search finds the failure in the tax service in 5 minutes. The incident review finds two more faults. The health endpoint answered 200 on an instance that had lost its database connection. Checkout cannot serve without the database, so the team adds it to readiness, not to liveness. Nobody acted on 90 of the 140 alerts when they fired. The team deletes those and keeps the 50 that match what users feel, or soon will.

## Why it helps
<!--meta block=rationale-->

Operability often decides how long an outage lasts, because the repair waits until someone finds what failed or what changed. On a service that reports little about itself, that search means reading code, guessing at state and comparing timestamps by hand. On an instrumented service, a signal can name the failing dependency, and a deployment record can name the change. The same defect then causes a shorter outage.

Operability also affects how often you release. A team that can release and roll back in minutes can ship small changes often. When a release fails, there are few changes to check, and going back is cheap. A team that cannot do this batches a quarter of work into one release night. When that release fails, there are many changes to check and no quick way back. A risky change then waits for the next batch, which makes that batch larger and riskier.

## Applying it
<!--meta block=applying-->

Treat each operational question as a feature with an owner:

- Expose health as something a machine can ask about. A [Health Endpoint](../patterns/distributed/resilience/health-endpoint.md) reports whether the instance can serve. Liveness says whether to restart the instance. Keep that check to the process itself, so a failed check restarts only a broken instance. Readiness says whether to send the instance traffic. Make it check what this instance needs (dependencies reachable, migrations applied) with a short timeout. Put a shared dependency in readiness only when the instance can serve nothing useful without it. If that dependency fails, every instance leaves rotation together, but the check restarts none. For any other dependency, stay in rotation and serve a reduced answer.
- Read configuration from the environment and check it at start-up. A setting that changes with a restart, not a rebuild, is faster to fix during an incident. A service that refuses to start with a missing or malformed value shows the mistake before it serves traffic. A valid but wrong value still needs review.
- Stamp every request with an identifier and carry it across every hop. One [Correlation Identifier](../patterns/messaging/correlation-identifier.md) links the log lines of a single request across ten services. Without it, someone must join them by timestamp, which is slow and easy to get wrong.
- Decide what can be logged before you log it. A [Secure Logger](../patterns/security/secure-logger.md) masks the credentials and personal data that its policy names, before the line is stored. People who read the logs then do not see those values.
- Make rollback the cheap path, and let two versions coexist. If a release can only go forward, a bad one stays live until a fix is ready. If old and new can serve together, you stop a bad release by shifting traffic back. That needs additive schema changes and readers that ignore unknown fields. It also needs a new version that has written nothing the old cannot read. Split a breaking change into expand (add the new form), migrate (move data and callers to it) and contract (remove the old form). Do the contract step only when no old version serves traffic and you will not roll back to one.
- When many services need the same operational machinery, move it out of each one. A [Sidecar](../patterns/distributed/routing/sidecar.md) beside the process can run telemetry collection, credential rotation and traffic policy, so no team has to build its own. Each sidecar is another process to size, upgrade and watch, and another thing that can fail.
- Give the operator controls to use under pressure. Examples are a limit for [Load Shedding](../patterns/distributed/resilience/load-shedding.md), a switch that disables an expensive feature, and a read-only mode. Each can turn an outage into a degraded service, if you built it before the incident and have tested it since. Say in the alert’s runbook when to use it, and who can do so without approval.
- Record what changed. Stamp every signal with the code version and config version, and log each deploy and config change. The output can then answer “what changed”.

Test the result with a person who did not write the system. Can they find whether it is healthy, what changed and what to do, in the time an incident allows?

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A request id stamped at the edge** — Your checkout service pages the on-call at 2 am because errors are up. Without a request id, tracing one failed order across 6 services means joining logs by timestamp, which takes an hour. Stamp a [correlation id](../patterns/messaging/correlation-identifier.md) at the edge and carry it on every hop. One search then finds the failure in the tax service in 5 minutes.
- **Readiness checks the database, liveness stays shallow** — Your [health endpoint](../patterns/distributed/resilience/health-endpoint.md) answers 200 on an instance that has lost its database connection. Traffic keeps arriving there and fails. The service can do nothing useful without the database, so add the database to the readiness check. That instance then leaves rotation. Keep the database out of liveness, so a database outage stops traffic without restarting every instance at once.
- **Pages only on what users feel, or soon will** — You audit 140 alerts and find nobody acted on 90 of them when they fired. Delete the 90 and keep the 50 that match what users feel, or soon will. Attach a runbook to each alert you keep.
- **Configuration checked at start-up** — Your service checks every configuration value before it takes traffic. A release with a missing or malformed value fails at start, in front of the person deploying it, and never serves a request. The same mistake found hours later, on first use, can page someone who has never seen the change. A valid but wrong value still passes, so review it with the change.

### Bad
<!--meta polarity=bad-->

- **Logging everything just in case** — You emit every field of every request because someone might need it one day. Nobody reads most of it, and it still costs storage. The signal an operator needs is hard to find in it. Log what can answer an operational question, and set how long you keep it.
- **An alert for every metric** — You add an alert each time a graph looks interesting, and the count reaches 140. The on-call learns that most pages need no action and starts to ignore the channel. A page that matters can then wait until a customer complains. Page only on what users feel, or soon will, such as a disk that is almost full.
- **A liveness check that calls a shared dependency** — Your liveness probe queries the database every instance shares. The database fails for longer than the probe tolerates, and the orchestrator restarts every instance at about the same time. The outage can now outlast the database fault, because every instance must start again. A readiness check only stops traffic. Use it for a dependency that the service cannot work without, and keep liveness to the process itself.
- **Leaving rollback for after launch** — You ship interfaces first and plan to add rollback and two-versions-at-once later. Once clients depend on those interfaces, making the old and new versions serve side by side can mean reworking what already shipped. Until that is done, a bad release has no cheap way back. Decide release and rollback while you write the code.

## Use cases
<!--meta block=usecases-->

- **A system you will run for years** — Release, rollback and configuration checks often outlive the team that wrote them. Decide them while you write the code.
- **A service another team will run** — Assume that the people on call have never read your source. They must find from its output alone whether it is healthy, what changed, and what to do next.
- **One request crossing many services** — The log lines of one request are spread over several services. Carry a [correlation id](../patterns/messaging/correlation-identifier.md) on every hop, so one search finds them all.
- **Releases that must not take the system down** — Two versions serve at once during a [rolling deployment](../patterns/distributed/routing/rolling-deployment.md). Each must accept the data and messages of the other. In a [blue-green deployment](../patterns/distributed/routing/blue-green-deployment.md), you can shift traffic back to the old copy. That rollback is cheap only while the new version has written nothing the old cannot read.
- **A service that runs close to capacity** — Decide before the overload which work the system refuses first. [Load shedding](../patterns/distributed/resilience/load-shedding.md) turns away excess work past a limit you set, so the requests it accepts can still be served.

## Taken too far
<!--meta block=overreach-->

Telemetry is not free. Logging every step gives a storage bill that grows with traffic, and a chart for every metric gives dashboards nobody can scan. Once a year, for example, review the signals and dashboards that nobody has used. Delete those for which nobody, security and finance included, can name a question, unless a law or a contract makes you keep them.

Green panels are not proof of health. They show only that the checks you thought of pass, and a failure that nobody expected can leave them green. So also measure what users get, such as the share of requests that fail.

Runbooks go out of date, and a wrong instruction can be worse than none, because a tired operator follows it. Keep each runbook short and attach it to its alert. Rehearse its steps, and fix or delete a step that no longer works.

Operational machinery can become a second system to run. Remove a part when running it takes more work than it saves. The machinery must not cause outages: a liveness check on a shared dependency can start a [Cascading Failure](../hazards/cascading-failure.md).

## Sources and cases
<!--meta block=wild-->

- **[KubeLinter](https://github.com/stackrox/kube-linter/blob/main/docs/generated/checks.md)** — StackRox, 2020; its opt-in checks flag a container that ships without a liveness or readiness probe. {#wild-kube-linter}
- **[My Philosophy on Alerting](https://docs.google.com/document/d/199PqyG3UsyXlwieHaqbGiWVa8eMWi8zzAn0YfcApr8Q/mobilebasic)** — Rob Ewaschuk, Google, public by 2014; cause-based pages add noise, so page on symptoms users see, with few exceptions. {#wild-philosophy-on-alerting}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) — Tells the platform whether to restart an instance, and whether to send it traffic
- [Correlation Identifier](../patterns/messaging/correlation-identifier.md) — One id links the log lines of a request that crosses many services
- [Secure Logger](../patterns/security/secure-logger.md) — Operators need logs, and those logs must not show credentials or personal data
- [Sidecar](../patterns/distributed/routing/sidecar.md) — Runs telemetry collection and credential rotation beside a service, with no change to its code
- [Load Shedding](../patterns/distributed/resilience/load-shedding.md) — Refuses excess work past a limit that is set before the overload, so accepted requests can still finish
- [Principle of Least Astonishment](./least-astonishment.md) — An operator under pressure needs each command to do what its name says
- [Analyse Failure Modes](./failure-mode-analysis.md) — Each failure you decide to detect needs a signal that the system emits
- [Prefer Managed Services](./managed-services.md) — The provider runs the product, and you still configure it, watch it and respond when it fails
- [Resource Organisation](../capabilities/resources.md) — Tags on cloud resources can tell operators who owns each one and which environment it is in
- [Blue-Green Deployment](../patterns/distributed/routing/blue-green-deployment.md) — Shifting traffic back to the old copy is a cheap rollback while the old copy can read the data
- [Keep It Simple (KISS)](./kiss.md) — Keeping the design simple makes it cheaper to operate
- [Rolling Deployment](../patterns/distributed/routing/rolling-deployment.md) — Zero-downtime release with two versions live at once
- [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) — Joins the steps of one request into one timeline, so an operator sees which step was slow
- [Observability Platform](../capabilities/observability-platform.md) — Stores and queries the signals you emit, and most stores bill by the volume you send and keep
- [Observability](../themes/observability.md) — Operators need telemetry to answer is it healthy and what changed; observability supplies it.

**Prevents**

- [Cascading Failure](../hazards/cascading-failure.md) — Liveness checks that test only the process do not restart every instance when a shared dependency fails

<!-- relationships:end -->
