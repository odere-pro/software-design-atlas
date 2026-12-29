---
title: Rolling Deployment
description: Replace instances a few at a time so the service never goes down
area: distributed-routing
owner: Oleksandr Derechei
tags: [operations, availability]
status: stable
aliases: [rolling update, rolling upgrade, zero-downtime deployment, rolling restart]
solves: [deploying a new version means taking the whole service down for a few minutes, I cannot afford a second full copy of the fleet just to upgrade, a bad release replaced every server before anyone noticed it was broken, new servers get traffic before they have finished starting and users see errors]
asks: [How do I upgrade a fleet in small batches while the remaining servers keep handling traffic?, "What is the release method where old servers are swapped for new ones batch by batch, without a duplicate environment?", How do I put my new app version on a few computers at a time so it stays up?, "How should I set maxSurge, maxUnavailable and readiness probes so a broken build halts after the first batch of pods?"]
---

# Rolling Deployment

A rolling deployment upgrades a service in place by replacing its instances in small batches. Most of the fleet keeps serving while the new version takes over one batch at a time.

## What it is
<!--meta block=description-->

Stopping every instance means downtime, and a second full copy means double cost. A rolling deployment swaps instances in small batches instead, so the fleet keeps serving. A bad version that fails its readiness check reaches only the batch in flight before the roll halts.

## Explained
<!--meta block=explain-->

A rolling deployment upgrades a fleet in place. With surge, it starts a few extra instances of the new version and waits until each one reports that it is ready. Then it drains and stops the same number of old ones, and repeats until none remain. Two limits set the pace: how many extra instances may exist (surge) and how many may be missing (unavailable). With surge at 0, the old instances of a batch stop first. Choose it over a [blue-green deployment](./blue-green-deployment.md) when you cannot pay for a full second fleet and can live with two versions serving at once. Choose a blue-green deployment instead when you need a switch back that takes seconds. Without the readiness gate (a [health endpoint](../resilience/health-endpoint.md) each new instance must pass), a broken build replaces the whole fleet one batch at a time.

- **Two versions at once.** Requests and data cross versions mid-roll; keep changes backward compatible and expand the schema before you contract it.
- **Slow rollback.** Retreat takes minutes, not seconds; keep the old image and halt on the first failed check.
- **Weak readiness checks.** A check passing before warm-up sends users to cold instances; test the instance's own start, not a dependency all instances share.

**Example.** A service runs 10 instances. You set surge to 2 and unavailable to 0, so the fleet never drops below 10 serving instances and peaks at 12. Each batch takes about 40 s to become ready, plus a 30 s soak, so five batches take about 6 minutes. On batch 3 the new version fails its readiness check. The controller halts with 4 new and 6 old instances serving, and users saw no errors from the failed batch, which never passed readiness. The cost is that going back means rolling those 4 again, about 2.5 minutes.

## How it works
<!--meta block=structure-->

```mermaid caption="How does the fleet change version without a gap? With surge, steps 2 to 4 repeat per batch: a new instance must pass its readiness check before the load balancer sends it traffic, and only then is an old one drained and removed."
flowchart LR
    Cl["Clients"]:::ext
    LB["Load balancer"]
    subgraph Fleet["Fleet, never short by more than the unavailable limit"]
        Old[("Old instances v1")]
        New[("New instances v2")]
    end
    Ctl["Deployment controller"]
    Cl -->|"1 requests"| LB
    Ctl -->|"2 start a batch of v2"| New
    New -->|"3 pass the readiness check"| LB
    Ctl -->|"4 drain and stop a batch of v1"| Old
    LB -->|"5 to v1 instances"| Old
    LB -->|"5 to ready v2 instances"| New
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What stops a bad version from spreading? The readiness check. If the new instance never becomes ready, the controller stops starting batches, and the old instances are still serving."
sequenceDiagram
    autonumber
    participant C as Controller
    participant F as Fleet
    participant R as Load balancer
    C->>F: start 1 v2 instance (surge)
    F-->>C: v2 ready
    C->>R: add v2 to rotation
    C->>F: drain 1 v1 instance
    F-->>C: v1 gone
    Note over C,F: repeat for each batch
    C->>F: start v2 instance of a later batch
    F--xC: never becomes ready
    Note over C: halt, old instances keep serving
```

With a surge of 1 and none unavailable, capacity never dips, and the roll costs one spare instance. With none surging and 1 unavailable, the roll costs no spare but capacity dips by one.

The readiness check is what makes the roll safe. An instance that has started is not yet ready, and sending it traffic early turns every deploy into an error spike.

## Variations
<!--meta block=variations-->

- **Surge first** — Start new instances before stopping old ones, so capacity never drops. That makes it the safer default, but it needs headroom for the extra instances.
- **Unavailable first** — Stop old instances before starting new ones, so no spare capacity is needed. It suits fixed-size or licence-limited fleets, and you accept a temporary dip in capacity.
- **Batch size by percentage** — Replace a fixed share of the fleet per step, such as 10 percent. A bigger batch finishes sooner, and a bad version reaches more instances before the roll halts.
- **Paused roll with a soak** — Hold after each batch for a set time and watch the error rate before continuing. It catches faults that need minutes to show, at the price of a longer deploy.
- **[Canary release](./canary-release.md) as a roll** — Pause after the first batch and judge it by comparing metrics with the old version, then continue.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **No downtime and no second fleet** — capacity stays near the target, so you pay for one spare batch, not a full copy.
- **Bad versions stop early** — a failing readiness check halts the roll at the first batch that fails. The instances not yet replaced stay on the old version.
- **Needs only the platform** — an orchestrator or load balancer with health checks does it, with no routing layer of your own.

### Cons
<!--meta polarity=con-->

- **Two versions serve at once** — requests, messages and rows cross versions mid-roll. Keep changes backward compatible and split schema changes into expand then contract.
- **Rollback is another roll** — undoing a bad version takes as long as the part of the roll already done. Keep the previous image and, where speed matters, prefer a [blue-green deployment](./blue-green-deployment.md).
- **Readiness checks are easy to get wrong** — a check that passes before the instance can serve sends users to a cold instance. Make it check the instance's own warm-up, not a dependency every instance shares.
- **Readiness proves a start, not correctness** — a logic bug passes the gate and spreads batch by batch. Pair the roll with a soak and an error-rate halt.
- **Slow roll on large fleets** — batches times soak time can reach hours. At 70 s per batch, 200 instances at 2 per batch take about 2 hours. Raise the batch size once the first batch proves healthy.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Interchangeable instances** — any instance can serve any request, so you can swap them one at a time.
- **Compatible neighbouring versions** — the new version can run next to the old one on the same data for the length of the roll.
- **No budget for a second fleet** — you can afford a few spare instances but not double the capacity.

### Avoid when
<!--meta polarity=avoid-->

- **A breaking change in the data or protocol** — old and new cannot coexist, so switch all at once or version the interface first.
- **You need an instant way back** — a bad version must be off in seconds, which a roll cannot do.
- **Instances hold state or long connections** — draining waits on them for a long time, and cutting them early would drop users.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Expand the schema before you contract it** — You add a column that replaces an old one. The first release writes both and reads the old one, because old instances fill only that one. After its roll, you backfill the new column. The second release reads the new column and still writes both. The third stops writing the old column, and you drop it after that roll ends. Neighbouring versions can read each other's rows in every roll.
- **A soak and an error-rate halt after each batch** — Readiness proves an instance started, not that its logic is right. You hold each batch for a soak and halt if its error rate climbs above the old version’s. A bug that shows within the soak stops the roll at the first batch, at the price of a longer deploy.
- **Roll the code with the feature off, enable it later** — You put the new feature behind a flag, switched off. The roll only swaps binaries, so two versions serving at once behave the same. You enable the feature as a separate step, and turning it off again takes seconds instead of another roll.

### Bad
<!--meta polarity=bad-->

- **A readiness check that passes on process start** — The check returns success before the instance has opened its connections or warmed its cache. The load balancer sends users to cold instances, and they see slow or failed requests. A broken build passes the gate too and replaces the whole fleet one batch at a time. Make the check wait until this one-time warm-up is done. After that, do not let it query the shared database.
- **Rolling a breaking data change** — You rename a column and roll the code that uses the new name. Mid-roll, old instances read rows the new ones wrote and fail. Old and new versions cannot coexist, so the roll itself causes the outage. Version the interface first, or expand then contract across several releases.
- **Counting on a roll to undo an incident fast** — A bad version must be off in seconds. Instead, users keep hitting it for minutes while the second roll runs. When speed of retreat matters, use a blue-green deployment, where rollback is one routing change.
- **Rolling instances that hold long connections** — Each old instance must drain before it stops. Its open connections or in-memory state keep it running for a long time. You either wait far longer than the batch plan, or cut connections early and drop users. Move the state out of the instance before you roll, so each batch drains within its plan.

## Use cases
<!--meta block=usecases-->

- **A stateless tier behind a load balancer** — Any instance can serve any request. The load balancer's health checks send traffic only to ready instances. You swap instances a batch at a time with no routing layer of your own.
- **A fleet you cannot afford to double** — Budget covers a few spare instances, not a second copy. You keep surge small, so one spare batch is the whole extra cost.
- **A fixed-size or licence-limited fleet** — No headroom exists for extra instances. Set surge to 0 and unavailable to your batch size, so old instances stop before new ones start. You accept a dip in capacity during each batch.
- **A release you want to judge before it spreads** — Pause after the first batch, like a canary release. Compare its metrics with the old version. The roll goes on only when you approve it, so a bad version reaches only that batch.
- **A cloud fleet service with a built-in roll setting** — The platform runs the roll for you. Amazon Elastic Container Service (ECS) paces it with minimum healthy and maximum percent settings. EC2 Auto Scaling uses an instance refresh, and Azure Virtual Machine (VM) Scale Sets use a rolling upgrade policy. You set only the batch limits and health check.
- **A large fleet where a slow roll hurts** — Batches times soak time can reach hours. Start with a small batch, then raise the batch size once the first batch proves healthy.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a surge-first roll with none unavailable: start a batch, wait for ready, drain the old, halt on failure"
interface Fleet {
  start(version: string, n: number): Promise<string[]>;   // returns new instance ids
  isReady(id: string): Promise<boolean>;
  drainAndStop(ids: string[]): Promise<void>;
  oldIds(): string[];
}

async function roll(f: Fleet, next: string, surge = 1, readyTimeoutMs = 60_000) {
  if (surge < 1) throw new Error("surge must be at least 1"); // with 0 the loop never ends
  while (f.oldIds().length > 0) {
    const n = Math.min(surge, f.oldIds().length);          // last batch may be smaller
    const batch = await f.start(next, n);                  // n above target size
    const deadline = Date.now() + readyTimeoutMs;
    for (const id of batch) {
      while (!(await f.isReady(id))) {
        if (Date.now() > deadline) {                       // never ready: stop here
          await f.drainAndStop(batch);
          throw new Error(`roll halted: ${id} not ready`); // old instances still serve
        }
        await new Promise(r => setTimeout(r, 1_000));
      }
    }
    await f.drainAndStop(f.oldIds().slice(0, n));          // retire as many as we added
  }
}
```

## In the wild
<!--meta block=wild-->

- **Kubernetes Deployment** — generally available (GA) in apps/v1 since 1.9, 2017; its default RollingUpdate strategy is paced by `maxSurge` and `maxUnavailable`. {#wild-kubernetes-deployment}
- **Amazon ECS rolling update** — the default ECS deployment type; `minimumHealthyPercent` and `maximumPercent` set the unavailable and surge limits. {#wild-amazon-ecs-rolling}
- **Amazon EC2 Auto Scaling instance refresh** — 2020; replaces VMs in batches above a minimum healthy percentage; optional checkpoints pause the roll. {#wild-ec2-instance-refresh}
- **Azure Virtual Machine Scale Sets rolling upgrades** — sets batch size with `maxBatchInstancePercent`, waits `pauseTimeBetweenBatches`, and stops when too many instances turn unhealthy. {#wild-azure-vmss-rolling}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Surge** — How many instances may run above the target size; Kubernetes calls it `maxSurge`. More speed, more spare capacity paid.
- **Unavailable limit** — How many instances may be missing during the roll; Kubernetes calls it `maxUnavailable`. Set it to 0 to keep full capacity.
- **Readiness check** — The probe an instance must pass before it takes traffic; Kubernetes uses `readinessProbe`. Check the instance's own warm-up, not a shared dependency every instance would fail at once.
- **Minimum ready time** — How long a new instance must stay ready before the roll counts it; Kubernetes calls it `minReadySeconds`.
- **Progress deadline** — How long the roll may stall before it is marked failed; Kubernetes calls it `progressDeadlineSeconds`. It only flags the failure; rollback is still yours.
- **Drain grace period** — How long a stopping instance may finish in-flight requests; Kubernetes calls it `terminationGracePeriodSeconds`. Set it above your longest normal request.

### Signals to watch
<!--meta polarity=signal-->

- **Error rate and latency by version** — Split by version, to compare new against old mid-roll.
- **Ready instances against target** — The count of ready instances next to the target size shows whether capacity dipped.
- **Time to ready** — How long each new instance takes to pass its readiness check. A rise often means a slow start or a heavier build.
- **Early restarts** — Restarts of new instances right after start show a crash loop before the roll stalls.

### Failure modes under load
<!--meta polarity=failure-->

- **Stalled roll** — New instances fail readiness and the fleet runs mixed versions until someone acts.
- **Early readiness** — A check that passes too early sends traffic to cold instances and shows as an error spike on every batch.
- **Cut connections** — Draining cuts long-lived connections and requests, which clients see as resets unless they retry. Remove the instance from the load balancer, wait the drain time, then stop it.
- **Capacity dip at peak** — With unavailable above 0, traffic that peaks during the roll meets fewer instances than it needs.

### Readiness checklist
<!--meta polarity=check-->

- New and old versions tolerate each other's requests and data
- Schema changes are expanded first and contracted in a later release
- The previous version is still available to roll back to
- Drain time covers your longest normal request
- An alert fires when the roll stalls past its deadline

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Continuous Validation](../../../themes/continuous-validation.md) — Replace running instances in small batches so some always serve traffic. {#fluency-continuous-validation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Canary Release](./canary-release.md) — A roll can pause after the first batch and be judged like a canary
- [Load Balancer](./load-balancer.md) — Relies on the load balancer's health checks to send traffic only to ready instances
- [Feature Flag](./feature-flag.md) — Ship the new code during the roll with the feature switched off, then enable it separately
- [Design for Operations](../../../principles/design-for-operations.md) — Needs old and new versions to serve together
- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — Each batch must pass the readiness check this serves
- [Container Orchestration](../coordination/container-orchestration.md) — Orchestrators run the roll with surge and unavailable limits
- [External Configuration Store](../coordination/external-configuration-store.md) — A configuration store limits mixed settings during a rollout to one refresh interval
- [Service Discovery](./service-discovery.md) — Callers follow replaced instances through lookup at call time

**Alternative to**

- [Blue-Green Deployment](./blue-green-deployment.md) — Swaps the whole fleet at once to a second copy, so rollback is one routing change but capacity doubles

**Implemented by**

- [Compute](../../../capabilities/compute.md) — Cloud fleet services offer the roll as a built-in setting. You choose the batch size and the health gate, and the platform replaces the instances.

<!-- relationships:end -->
