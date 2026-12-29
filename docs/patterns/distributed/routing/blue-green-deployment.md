---
title: Blue-Green Deployment
description: "Stand the new version up beside the old, then move traffic across"
area: distributed-routing
owner: Oleksandr Derechei
tags: [operations, availability, lifecycle]
status: stable
aliases: [blue/green, red-black deployment, zero-downtime deployment, blue green release]
solves: [every deploy needs a maintenance window and users notice it, a bad release takes another hour to undo because rolling back means building again, half the fleet is on the new version and half on the old and nothing behaves consistently, we cannot test the new version on real infrastructure until it is already live, the migration went out with the code and now there is no way back]
asks: [How do I release to a second full set of servers and switch the load balancer over all at once?, What is the release strategy that keeps two identical production environments and flips the router between them?, How can I keep my old site running beside the new one and jump straight back if it breaks?, We can afford double infrastructure for an hour; which rollout gives a one-minute rollback with expand-first schema changes?]
---

# Blue-Green Deployment

Runs the new version on its own complete set of infrastructure beside the one serving users. The release is then a routing change. Rollback is the same change in reverse, and no user meets a half-upgraded system.

## What it is
<!--meta block=description-->

**Blue-green deployment** releases a new version by building a second full copy of the system. You test the copy while it carries no users, then point the router at it. An in-place upgrade can fail halfway and leave a mix nobody tested, and undoing a finished bad one means another upgrade. Here the old copy keeps running, so going back is one more routing change.

## Explained
<!--meta block=explain-->

Blue-green deployment runs two full copies of your system, blue serving users and green idle with the new version. It releases by pointing the router at green, so rolling back means pointing it back. The colours name roles, not environments: blue is whichever copy holds the traffic, so the roles swap on every release. Without it, an in-place upgrade that fails halfway leaves some machines on each version. One that finishes but is wrong can be undone only by another upgrade, which is slow while users are seeing errors. Choose it over a rolling update, which replaces machines one at a time, when the time to recover from a bad release is the constraint.

- **Double infrastructure.** You pay for two copies during the overlap, so destroy the old one once the watch window closes.
- **Shared data store.** Rollback works only while the old version reads what the new one wrote, so add columns first, remove later.
- **Long sessions.** Open connections do not switch, so keep blue running as long as your longest session.

**Example.** A service runs on 20 servers. You build 20 more with the new release, run smoke tests while they carry no users, and at 14:00 point the router at them. The column the release needs was added a week earlier, and green still writes every column that blue reads. At 14:06 errors climb from 0.2% to 4%, and at 14:07 you point the router back, a one-minute rollback instead of a rebuild. Green carried traffic for seven minutes, but you paid for 40 servers from its build until now. You delete the 20 green servers and fix the release.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the release actually happen? At step 5, and nowhere else — everything before it builds and proves green while blue carries every user. Step 7 is the main constraint: one store serves both colours, so the schema must satisfy the old version and the new one for the whole overlap."
flowchart LR
    User["Client"]
    R["Router"]
    Pipe["Pipeline"]
    Blue["Blue — serving now, idle after 5 and kept for rollback"]
    Green["Green — new version"]
    DB[("Shared store")]
    User -->|"1 request"| R
    R -->|"2 all traffic"| Blue
    Pipe -->|"3 build green"| Green
    Pipe -->|"4 test with no users on it"| Green
    R -->|"5 switch"| Green
    Blue -->|"6 reads and writes"| DB
    Green -->|"7 same data, both versions"| DB
```

```mermaid caption="What does a failed release cost? One routing change. That path exists only because blue was left running and untouched, which is exactly what the doubled infrastructure is buying."
sequenceDiagram
    autonumber
    participant P as Pipeline
    participant R as Router
    participant B as Blue
    participant G as Green
    P->>G: provision and deploy the new version
    P->>G: smoke test directly, bypassing the router
    G-->>P: pass
    P->>R: switch to green
    R->>G: all traffic
    R->>B: drain in-flight requests
    Note over G: bake — watch errors and latency
    G-->>P: error rate above blue's baseline
    P->>R: switch back to blue
    R->>B: all traffic
    R->>G: drain in-flight requests
    Note over B: rollback complete, nothing rebuilt
```

Two details decide whether the switch is invisible. The router drains blue before retiring it, so in-flight requests finish rather than get cut. Green must also be warm before it takes the first request: instances started, caches populated, connection pools open. Otherwise the switch trades a deployment outage for a cold-start one.

## Variations
<!--meta block=variations-->

- **Swapped environments** — Two long-lived environments exchange roles on every release: today's green is next release's blue. The infrastructure is provisioned once and reused, which is cheap, but configuration drifts between the two because neither is ever rebuilt from scratch.
- **Ephemeral green** — Green is provisioned fresh for each release and blue is destroyed once the switch settles. Drift becomes impossible because nothing survives long enough to drift. The pattern then works as a [Deployment Stamp](./deployment-stamp.md): the release builds a new stamp and the switch is a traffic weight. The cost is a full provisioning cycle inside every release.
- **Gradual switch** — The router moves weight from blue to green over hours or days instead of flipping it. That is [Canary Release](./canary-release.md) layered on the same two environments, and it turns a binary decision into an observation you can stop at any point.
- **Rolling update** — The common alternative: replace instances a few at a time inside one environment. It needs no second fleet and no doubled cost, but it gives up the fast way back. During the roll both versions serve users, and rollback means rolling again.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Rollback costs one routing change** rather than a rebuild, while blue is still running.
- **No machine is ever half-upgraded**, so every request meets one tested version, never a mix of the two.
- **The new version is exercised** on production infrastructure and data before any user reaches it, though without real load. Keep smoke tests read-only or tagged. Keep green's queue consumers and scheduled jobs off until the switch, because the router does not hold them back.
- **Deployment stops being a scheduled outage**, which removes the maintenance window and the argument about when to hold it.
- **Pairs with disposable infrastructure**: build green fresh every time and configuration drift stops accumulating.

### Cons
<!--meta polarity=con-->

- **Doubles the infrastructure** for the length of the release, and the second copy must be large enough to take all the traffic.
- **The shared store cannot be duplicated**, so every schema change has to work for both versions at once. Rollback works only while blue can read what green wrote. A migration that drops or repurposes a column blue reads breaks blue at once if it runs before the switch. If it runs after the switch, the way back is lost, and no error shows until you roll back.
- **A long release process makes small changes expensive**, which pushes teams toward batching them — the opposite of what the pattern is for.
- **Every release depends on the router**, so a wrong change to it can block the release or send all users to a broken target.
- **Long-lived connections do not follow the switch**, so some users stay on the old version until their session ends. Session length, not your plan, then sets how long you keep blue, unless you signal clients to reconnect.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A bad release must be undoable in minutes** rather than in another build cycle.
- **There is no acceptable maintenance window**, because users are on the system at every hour.
- **Running two versions** of the code at once is fine, but running a half-upgraded fleet is not.
- **You already rebuild infrastructure from a template**, so provisioning a second copy is a pipeline step rather than a project.

### Avoid when
<!--meta polarity=avoid-->

- **Doubling the fleet** for the length of a release is not affordable, or a quota will not allow it.
- **The change carries a schema** migration that cannot be made backward compatible, because then rollback does not work and the main benefit is gone.
- **Releases are small** and frequent and a rolling update already meets the availability target with none of the doubled cost.
- **Almost all traffic sits on long-lived connections**, so the switch would take as long as the sessions do and the two environments would coexist indefinitely.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Add the column a release ahead** — Your release needs a new column. Add it a week earlier in its own release, and let green keep writing every old column that blue reads. When errors climb from 0.2% to 4% after the switch, you point the router back and blue keeps working. Rollback stays one routing change instead of a rebuild.
- **Smoke-test green before any user arrives** — Build green on production infrastructure and run read-only or tagged smoke tests while it carries no users. A broken configuration shows up before the switch. Smoke tests apply no real load, so keep blue running and watch error rates until the watch window closes.
- **Keep blue for the longest session, then destroy it** — Open connections do not follow the switch. Leave blue running until the longest session ends and the watch window closes. Users still on the old version finish their sessions undisturbed. Then delete blue, because two full copies double your bill for every hour they overlap.
- **Build green fresh on every release** — Provision green from your infrastructure template each release and destroy blue once the switch settles. Nothing lives long enough to drift, so the two copies never differ in hidden configuration. The cost is a full provisioning cycle inside every release.

### Bad
<!--meta polarity=bad-->

- **Dropping a column in the same release** — Right after the switch, the release drops a column that blue still reads. Blue takes no new requests by then, so only sessions still open on blue show an error. When green misbehaves an hour later, you point the router back to a version that cannot read its own data. The way back was lost when the migration ran, so remove columns only after blue is gone.
- **Sizing green at half the fleet to save money** — You build green with half of blue's servers because it carries no users during testing. At the switch it takes all the traffic at once and falls over under load the smoke tests never applied. Green must be large enough to carry the whole fleet's traffic, or the switch itself becomes the outage.
- **Batching a month of changes into one switch** — Provisioning a second copy takes hours. Your team saves changes up and switches once a month. Each release now carries many changes, and a rollback throws all of them away at once. The slow release process has pushed you toward the large risky releases the pattern exists to avoid. Make provisioning a pipeline step instead.
- **Switching a fleet of long-lived connections** — Almost all your traffic sits on long-lived connections. Those connections stay on blue after the switch, so the release lasts as long as the sessions do. Blue and green coexist with no end date, and you pay for two fleets indefinitely.

## Use cases
<!--meta block=usecases-->

- **A service with users at every hour** — No maintenance window is acceptable, so a release cannot take the system down. Switching the router between two full copies removes the scheduled outage and the argument about when to hold it.
- **A release where recovery time is the constraint** — A bad release has to be undone in minutes, not in another build cycle. Keeping the old copy running turns rollback into one routing change.
- **A team that already builds infrastructure from a template** — Provisioning a second copy is a pipeline step, not a project. Building green fresh each time also stops configuration drift, which pairs it with a deployment stamp.
- **A fleet that must never run half-upgraded** — Old and new code may both exist, but users must not be served by a mix mid-roll. The switch moves all traffic at once, so no machine is ever half-upgraded and rollback is not another roll.
- **A release you want to ramp rather than flip** — Blue-green moves all traffic at once. If you want to shift router weight from blue to green over hours, that is a canary release on the same two environments. Pick blue-green only when the all-at-once switch is acceptable.
- **Moving users onto a replacement system** — Strangler fig moves one slice of traffic at a time to the replacement. Switch each slice the blue-green way and keep the old system as the way back. A bad slice then costs one routing change rather than a rewrite.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the release, and the rollback that costs the same"
// "blue" and "green" are roles, not environments. Whoever holds the traffic
// is blue; a release swaps the roles and never upgrades anything in place.
// Not shown: queue consumers and scheduled jobs run only on the side with the
// traffic, so they move with each pointTo.
async function release(version: string) {
  const blue = await router.activeTarget();
  const green = await provision(version);

  await smokeTest(green);          // reach green directly, not through the router
  await warmUp(green);             // pools open, caches filled, before any user

  await router.pointTo(green);
  await router.drain(blue, { grace: "60s" });   // requests only; open sessions stay

  if (await bake(green, { for: "30m" })) {
    await connectionsClosed(blue); // long-lived sessions end first, or this is a reconnect storm
    await destroy(blue);           // only now is the rollback option given up
  } else {
    await router.pointTo(blue);    // the whole point: one call, no rebuild
    await router.drain(green, { grace: "60s" });
    await destroy(green);
  }
}

```

```typescript summary="TypeScript — the migration shape that keeps rollback possible"
// Blue and green share one store, so each release must work beside the one
// before it. Expand, then contract — never in the same release.

// Release N — expand. Add the new field; nothing uses it yet.
await db.addColumn("orders", "customer_ref", { nullable: true });

// Release N+1 — write both, read the old one. Blue still writes only the old
// field, so the old field is the one both versions keep right.
function writeCustomer(row: OrderRow, ref: string) {
  row.customer_ref = ref;
  row.customer_id = ref;   // keep blue able to read it, or rollback is gone
}

// Backfill, once release N is destroyed and every writer writes both. Without
// it, rows nobody has touched since N+1 lose their value at the drop.
await db.execute(`UPDATE orders SET customer_ref = customer_id
                   WHERE customer_ref IS DISTINCT FROM customer_id`);

// Release N+2 — read the new field, still write both, so N+1 can take over.
// Release N+3 — stop writing the old field; it must allow NULL by now.

// Contract — only once N+2 is destroyed, because N+2 still writes the column.
await db.dropColumn("orders", "customer_id");

```

## In the wild
<!--meta block=wild-->

- **Argo Rollouts** — Cloud Native Computing Foundation (CNCF) graduated Argo project; BlueGreen re-points the `activeService` to the new ReplicaSet, keeping the old for `scaleDownDelaySeconds`. {#wild-argo-rollouts}
- **Amazon Elastic Container Service (ECS)** — built-in blue/green deployments since July 2025; AWS recommends them over the older route through CodeDeploy. {#wild-aws-codedeploy}
- **Azure App Service deployment slots** — generally available; warms the staging slot, then swaps it with production, so swapping back is the rollback. {#wild-app-service-slots}
- **Spinnaker** — Netflix, open source since 2015; its red/black strategy, renamed Blue/Green in 1.30, disables the old server group so rollback re-enables it. {#wild-spinnaker-red-black}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Bake window** — How long you watch the new fleet under all traffic before you accept the release. A longer window catches faults that appear only after a cache fills or a nightly job runs. A shorter one cuts the period you pay for two fleets.
- **Drain grace period** — How long the router lets in-flight requests finish on the old fleet before cutting them. If it is below your longest normal request, users see truncated responses at the switch. Give long-lived connections their own, longer limit.
- **Warm-up before the switch** — Synthetic traffic against the new fleet so pools, caches and just-in-time compilation are ready.
- **Auto-promotion** — Whether the switch happens automatically once the smoke tests pass, or waits for an approval. Automatic is faster and removes a human from the critical path; manual is what you want while the process is still new.
- **Old-fleet retention** — How long the previous fleet is kept after you accept the release. A longer retention gives a longer rollback window and a larger bill. Keep the fleet until its longest session ends.

### Signals to watch
<!--meta polarity=signal-->

- **Error rate and latency against the old baseline** — Compare the new fleet with the old one. An absolute threshold misses a rise that stays below it.
- **In-flight requests on the draining fleet** — Should fall to zero within the grace period. If it does not, either the grace is too short or something is holding connections open longer than the request model assumes.
- **Capacity and quota consumption during the overlap** — Peak usage during a release is roughly double steady state. Watch it against the limit, because a quota reached here blocks the second fleet.
- **Long-lived connections still on the old fleet** — Tells you when the switch is actually finished. Without it, the release looks complete while a population of users is still on the previous version.

### Failure modes under load
<!--meta polarity=failure-->

- **The migration made rollback impossible** — The switch succeeds, and the new version writes data the old one cannot read. The routing change back then corrupts data or fails. No error shows when the way back is lost, so you find out during the rollback.
- **Cold start after the switch** — The new fleet takes full traffic with empty caches and closed pools. Latency spikes for minutes and looks like a bad release. Warm-up prevents it; retrying the switch does not.
- **Quota blocks the second fleet** — The release stops before it starts because there is no room for the doubled capacity. It fails in the pipeline rather than in production, which is the good version of this failure.
- **Stranded long-lived connections** — Websocket and streaming clients stay on the old fleet. Destroying it on schedule disconnects them all at once, turning a clean release into a reconnect storm.
- **Router misconfiguration** — A wrong target, an expired certificate on the new fleet, or a rule that matches nothing. Because every release depends on the router, its configuration errors present as a full outage rather than a degraded one.

### Readiness checklist
<!--meta polarity=check-->

- Every schema change in this release is backward compatible, and the contract step is scheduled for a later release
- The application ignores fields it does not understand instead of rejecting them, so both versions can share the store
- Queue consumers and scheduled jobs run on one fleet only, and move with the switch and with a rollback
- Smoke tests reach the new fleet directly, bypassing the router, and gate the switch
- The rollback has been exercised in a lower environment with the same pipeline, not just documented
- Quota headroom covers double the steady-state fleet for the length of the overlap
- The application handles its shutdown signal and finishes in-flight work within the drain grace

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Twelve-Factor](../../../themes/twelve-factor.md) — A release you can replace rather than mutate {#fluency-twelve-factor}
- [Continuous Delivery](../../../themes/continuous-delivery.md) — Switch traffic in one move, with a way back {#fluency-continuous-delivery}
- [Continuous Validation](../../../themes/continuous-validation.md) — Prove the new version before anyone arrives {#fluency-continuous-validation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — Readiness checks gate the switch to green
- [Shadow Traffic](./shadow-traffic.md) — Mirror live requests to green before the switch
- [Load Balancer](./load-balancer.md) — The switch is a change of target on the router in front
- [Strangler Fig](../coordination/strangler-fig.md) — Route a slice to the replacement and keep the way back
- [External Configuration Store](../coordination/external-configuration-store.md) — Configuration deserves the same staged rollout and rollback path as code
- [Containerization](../coordination/containerization.md) — The two sides differ only by which image digest they run
- [Deployment Stamp](./deployment-stamp.md) — Ephemeral green is a freshly provisioned stamp
- [Web-Queue-Worker](../../architecture/web-queue-worker.md) — Both halves swap together, so size for two versions running during the switch
- [Container Orchestration](../coordination/container-orchestration.md) — Managed or in-cluster, the orchestrator is where the switch is declared.
- [Design for Operations](../../../principles/design-for-operations.md) — A release that can be undone in one routing change is what operators need from a deploy
- [Resource Organisation](../../../capabilities/resources.md) — Across accounts or projects, blue-green is how a workload actually moves.

**Alternative to**

- [Feature Flag](./feature-flag.md) — Moves a whole release; a flag moves one behaviour
- [Canary Release](./canary-release.md) — Switch all at once, or ramp a weighted slice and watch
- [Rolling Deployment](./rolling-deployment.md) — Replaces instances a few at a time in one fleet, so no second copy is needed, but both versions serve users mid-roll and rollback means rolling again

**Implemented by**

- [Compute](../../../capabilities/compute.md) — Managed compute platforms ship this as a deployment strategy rather than something you script.

<!-- relationships:end -->
