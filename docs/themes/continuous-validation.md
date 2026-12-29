---
title: Continuous Validation
description: "Proving a release is safe before it takes traffic, and while it does"
area: themes-operating
owner: Oleksandr Derechei
tags: [testing, availability, validation]
status: stable
aliases: [progressive delivery, release validation, testing in production, release gates, canary analysis]
asks: ["How do I gather evidence that a new version is healthy, both before and after real users reach it?", "What is the practice of checking a new version with smoke tests, copied traffic and deliberate faults even in production?", All my tests passed but the new version still broke; how else can I check it is okay?, "How do I combine shadow traffic, golden master comparison, fault injection and automatic abort thresholds into one rollout safety plan?"]
---

# Continuous Validation

How to keep collecting evidence that a change is safe: before any user meets it, while a few do, and afterwards, through deliberate faults.

## The question
<!--meta block=description-->

A test suite shows that a change passes the cases its author wrote. It cannot fully show how the change behaves at real load, on real data, while a dependency is slow. Continuous validation gathers three kinds of evidence. A smoke test shows that fresh infrastructure is wired up. A comparison against a baseline shows what changed. Scheduled faults test the safeguards. Each stage in production needs a way back as cheap as going forward.

## Explained
<!--meta block=explain-->

Keep collecting evidence about a release after your tests pass. No kind of evidence replaces another. A smoke test on freshly built infrastructure, a blue-green fleet or a new stamp, shows that it is wired up. A comparison against a baseline shows whether behaviour changed. Before release, a [golden master](../patterns/testing/golden-master.md) compares output with a saved copy. [Shadow traffic](../patterns/distributed/routing/shadow-traffic.md) compares answers to copied requests, and no user sees the new ones. A [canary](../patterns/distributed/routing/canary-release.md) gives the new version a small share of live traffic and compares it with the old version. [Deliberately injected faults](../patterns/distributed/resilience/fault-injection.md) show whether your timeouts and health checks work, which a healthy release rarely tests. Choose a canary over more pre-release tests when only real users can show the problem, and you accept that a few meet it.

- **Exposed users.** A canary shows a bad version to some users. State how many requests you accept: weight × request rate × time to abort.
- **Aging thresholds.** Fixed thresholds go wrong as traffic changes, so review them on a schedule.
- **Shared data.** Two versions share one store, so both must ignore unknown fields, and schema changes must add first, remove later.

**Example.** A canary gets 5% of 1,000 requests a second, so 50 a second. The old version fails 0.5% of requests. The abort rule: stop if the new version fails more than twice that, 1%, once 1,000 requests are seen (20 s). A bug makes the new version fail 3%. At 20 s it has 30 failures against about 5 expected, so the rule sets the weight to zero. At most 30 users saw an error. At night the canary gets 5 requests a second, so that sample takes 200 s. Without the minimum, one failure in two requests reads as 50% and aborts a good release. With it, one check aborts about 1 in 75 good releases by chance.

## The tradespace
<!--meta block=tradespace-->

The first trade is confidence against speed. A gate that works makes a bad release less likely, but a good release slower. Slow releases push teams to batch changes and pay the release cost once. Batches are harder to diagnose than single changes, so recovery takes longer. Watch change size per release.

The second is how much risk to real users the evidence is worth. A canary means some users get the bad version — fewer, not none. That is the price of learning in production. Shadow traffic copies requests and discards the new responses, so no user sees them. It can compare answers and timing, but it cannot show how users react. Mirror only reads, or isolate the copy's stores and outbound calls, because a copied write can charge or email a user twice. If an error for one user does little harm, a canary alone can be enough. If it does serious harm, run shadow traffic first, then a small canary.

The third is what the evidence costs to keep valid. A gate is only as good as its thresholds, and fixed thresholds go out of date. They were set against last quarter's traffic, so they fire on ordinary variance or miss a regression. Automated gates need the same maintenance as the code they guard. A gate that has never failed may be one that cannot fail, so test it with a release you know is bad.

```mermaid caption="Which evidence does each stage of one release collect, and what is the way back when it fails?"
flowchart LR
    G["Golden master: output vs recorded baseline"] -->|"no unintended diff"| S["Smoke test on a new fleet or stamp"]
    S -->|"wired up, no user exposed"| SH["Shadow: copied reads or isolated writes, responses discarded"]
    SH -->|"answers and timing match"| C["Canary, first rolling batch, first stamp or flag ramp"]
    C -->|"error rate and latency inside the gate"| F["Full traffic"]
    F -->|"on a schedule, with a prediction"| FI["Fault injection"]
    G -.->|"unintended diff: do not ship"| O["Old version keeps serving"]
    S -.->|"abort: route never moves"| O
    SH -.->|"abort: stop mirroring"| O
    C -.->|"abort: weight to zero, flag off, batch rolled back or stamp out of rotation"| O
    FI -.->|"stop condition ends the fault"| F
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Blue-Green Deployment](../patterns/distributed/routing/blue-green-deployment.md) {#tour-blue-green-deployment}

The new version runs on its own complete set of instances while the old one still serves. You can test it before a user meets it. The switch back is one routing change, as long as the old set still runs and can read what the new version wrote.

**Runs as:** Argo Rollouts, AWS CodeDeploy, Amazon Elastic Container Service (ECS), Azure App Service, Cloud Run.

### [Canary Release](../patterns/distributed/routing/canary-release.md) {#tour-canary-release}

A weighted slice of live traffic goes to the candidate (the new version) while the rest stays on the control (the old one). Compare their error rate and latency over the same period. It tests the change on real users, whose reactions no test environment reproduces. It needs routing by weight, metrics split by version, and enough requests in the slice to trust the result.

**Runs as:** Argo Rollouts, CodeDeploy, Flagger, App Service, Istio.

### [Shadow Traffic](../patterns/distributed/routing/shadow-traffic.md) {#tour-shadow-traffic}

Requests are copied to the new version and its responses are thrown away, so no user sees them. You compare its answers and timing against the old version. Copied writes repeat their side effects, such as charges, emails and queue messages. Isolate the copy's stores and outbound calls, or mirror read-only routes only. Mirrored reads still add load, so mirror a share if a store that both versions use is near capacity.

**Runs as:** Envoy, Istio, NGINX, GitHub Scientist.

### [Rolling Deployment](../patterns/distributed/routing/rolling-deployment.md) {#tour-rolling-deployment}

Instances are swapped in place a batch at a time with no second fleet. Pause after the first batch and compare its error rate with the old instances, as with a canary. A readiness check shows only that an instance can start and serve. Going back is another roll, which takes minutes, so stop early.

**Runs as:** Kubernetes Deployment, EC2 Auto Scaling, Amazon ECS rolling update, Virtual Machine Scale Sets.

### [Fault Injection](../patterns/distributed/resilience/fault-injection.md) {#tour-fault-injection}

A healthy release rarely exercises the failure path, so timeouts, breakers and probes can go untested until an incident. State a prediction, inject the fault under load, and compare. On live traffic the fault can hurt real users, so limit its reach and stop it automatically. The result covers only the faults that you inject.

**Runs as:** Netflix Chaos Monkey, AWS Fault Injection Service, Azure Chaos Studio, Chaos Mesh.

### [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) {#tour-deployment-stamp}

A stamp is a complete copy of the environment that serves some of the users. Release to one stamp at a time, and judge it before the next. A bad build that this check catches reaches only the first stamp's users. A fault in a store or router that all stamps share can still reach everyone.

**Runs as:** Azure Storage, Roblox cellular infrastructure, Slack cellular architecture, Azure Front Door.

### [Feature Flag](../patterns/distributed/routing/feature-flag.md) {#tour-feature-flag}

Some risk belongs to one feature rather than to the build that carries it. A flag ramps that behaviour on its own schedule and turns it off with no redeploy. That takes seconds, or about a minute when instances poll for the value. Each flag doubles the code paths, and a ramp tests only the combinations that were live.

**Runs as:** OpenFeature, LaunchDarkly, Unleash, AWS AppConfig feature flags.

### [API Routing](../patterns/distributed/routing/api-routing.md) {#tour-api-routing}

A ramp of compatible versions needs only weighted splitting at the load balancer or mesh. When the two versions expose incompatible contracts, routing by path, header or version prefix sends each caller to the version it expects during the overlap. Routing proves nothing by itself. It keeps old callers working while you test the new version.

**Runs as:** NGINX, Amazon API Gateway, Envoy, Azure API Management, Kubernetes Gateway API.

### [Golden Master](../patterns/testing/golden-master.md) {#tour-golden-master}

Comparing fresh output against a recorded baseline catches differences that no assertion was written for. It is a cheap check before production, and it helps most when you refactor code that has few tests. It covers only the recorded inputs, and it shows a change, not a bug, so a person reads each difference.

**Runs as:** Jest snapshot testing, ApprovalTests, insta, Chromatic.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Evidence about | Reach for |
| --- | --- | --- |
| To exercise the new version before any user reaches it | Is it wired up | [Blue-Green Deployment](../patterns/distributed/routing/blue-green-deployment.md) |
| To know how it behaves for real users under real load, when a few may meet a bad version | Candidate vs control, users exposed | [Canary Release](../patterns/distributed/routing/canary-release.md) |
| To find out whether the failure path works at all | The safeguards | [Fault Injection](../patterns/distributed/resilience/fault-injection.md) |
| To cap a bad release at one unit, rolling out stamp by stamp | Blast radius of one stamp | [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) |
| To ramp one behaviour rather than a whole build | One feature | [Feature Flag](../patterns/distributed/routing/feature-flag.md) |
| Two versions with incompatible contracts serving their own callers during the overlap | Nothing by itself: it keeps old callers working | [API Routing](../patterns/distributed/routing/api-routing.md) |
| To catch output that changed when nothing should have | Unintended diffs | [Golden Master](../patterns/testing/golden-master.md) |
| To compare answers on real requests with no user exposed | Candidate vs control, responses discarded | [Shadow Traffic](../patterns/distributed/routing/shadow-traffic.md) |
| To replace in place with no second fleet | Batch health after the first batch | [Rolling Deployment](../patterns/distributed/routing/rolling-deployment.md) |

## Related areas
<!--meta block=siblings-->

- [Continuous Delivery](./continuous-delivery.md) — The pipeline that builds and ships a change, and which release strategy to pick. This page covers the evidence that each stage collects.
- [Health Modeling](./health-modeling.md) — How to define healthy, degraded and failing. A canary gate can read that verdict, and a fault injection checks that it is right.
- [Operating a Live System](./operating-a-live-system.md) — The changes between releases, such as key rotations, quota moves and message replays. They need the same evidence.
- [Resilience](./resilience.md) — The mechanisms that a fault injection tests, such as timeouts, breakers and fallbacks.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Health Modeling](./health-modeling.md) — Supplies the verdict a fault injection is checked against.
- [Resilience](./resilience.md) — The timeouts, breakers and fallbacks a fault injection exists to verify

**Requires**

- [Continuous Delivery](./continuous-delivery.md) — The pipeline that hands this theme a deployable artifact to validate

<!-- relationships:end -->
