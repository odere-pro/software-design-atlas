---
title: Canary Release
description: Send a small slice of traffic to the new version and watch before widening
area: distributed-routing
owner: Oleksandr Derechei
tags: [operations, availability]
status: stable
aliases: [canary deployment, progressive delivery, phased rollout, canary rollout, staged rollout, gradual rollout, canary testing]
solves: [a release passed every test and still broke in production, we only find out a deploy was bad when every user is already on it, there is no way to try a change against real traffic without exposing everyone, our error rate went up after a deploy and we cannot tell if it is the deploy or the day, rolling back means all users had the bad version first]
asks: ["How do I give a new version to two percent of users first, then increase the share if it behaves?", What is the deployment strategy named after the bird that miners used to detect danger?, How can I let just a few people try my update before everyone gets it?, How do we compare error rates between baseline and new build at 5% weight before promoting it automatically?]
---

# Canary Release

Routes a small, measured share of live traffic to the new version. The share widens only while its error rate and latency hold against the old one. A defect that this comparison detects then reaches the current share of users, not all.

## What it is
<!--meta block=description-->

Some defects exist only in production, under real load and messy data. A release that passed every test can still be wrong, and switching everyone at once shows it to every user together. A **canary release** sends a small share of traffic to the new version. It compares that version with the old one running at the same moment, and widens the share only if the two match.

## Explained
<!--meta block=explain-->

The router gives the new version a small weight, often 1 to 5 percent of real traffic, and the old version keeps the rest. A gate compares the two and raises the weight only while the new one matches. The old version is the control: a fixed error threshold cannot say whether 5% errors is the release or a normal busy day. Choose it over an all-at-once switch when production is the risk you cannot test away. Choose the switch when the change must be atomic or urgent.

- **Shared data.** Both versions share one store. Add new schema first, write both, and drop the old once no running release uses it.
- **Small sample.** A 1% slice is noisy, so state a minimum request count beside each threshold, or a rare failure slips through.
- **Skewed slice.** Sending only employees muddles the comparison, so sample users uniformly.
- **Slow release.** The ramp turns minutes into hours, so keep a documented fast path for urgent fixes.

**Example.** Traffic is 500 requests a second, so a 2% slice is 10 a second. No decision comes before 1,800 requests, which takes 3 minutes. The ramp is 2, 10 and 50 percent, holding 30 minutes at each, then 100 percent: about 90 minutes in all. At 10%, 50 requests a second, the new version shows 0.6% errors against 0.1% on the old, so you send it back to zero. The bad version reached at most 10% of users, for 30 minutes at 10% after 30 at 2%. The price is those 90 minutes against one switch, so urgent fixes take the documented fast path.

## How it works
<!--meta block=structure-->

```mermaid caption="What makes this different from just deploying carefully? Steps 4 and 5 — both versions emit metrics from the same live traffic, so step 6 compares the canary with a control, not with a fixed threshold."
flowchart LR
    User["Clients"]
    R["Weighted router"]
    Stable["Stable — current version"]
    Canary["Canary — new version"]
    M[("Metrics store")]
    Gate["Analysis gate"]
    User -->|"1 requests"| R
    R -->|"2 95%"| Stable
    R -->|"3 5%"| Canary
    Stable -->|"4 baseline"| M
    Canary -->|"5 candidate"| M
    Gate -->|"6 compare the two"| M
    Gate -->|"7 widen, or set to zero"| R
```

```mermaid caption="What does the ramp limit? A defect that the gate detects reaches only the current step's share of users. A defect that the gate misses still reaches everyone."
sequenceDiagram
    autonumber
    participant P as Pipeline
    participant R as Router
    participant G as Analysis gate
    P->>R: weight canary to 1%
    Note over G: hold — accumulate enough requests to mean something
    G-->>P: canary matches baseline
    P->>R: weight canary to 10%
    G-->>P: canary latency p99 above baseline
    P->>R: weight canary to 0%
    Note over R: blast radius was 10% of users, for one step
```

The router must split traffic and keep a user on one side of the split. Random per-request splitting is simplest and correct for stateless reads. But one user can then see both versions on consecutive clicks, which is fine for a backend change and confusing for a UI one. A stable hash of the user id moves each person to the new version at most once while the weight rises. An abort moves them back. The cost is a less uniform sample.

The two populations must be comparable. Internal users behave differently from your customers. A single region mixes the release with that region's traffic and dependency latency. Exposing employees first can still be a sound risk decision, but read that analysis as a smoke test, not a controlled comparison.

## Variations
<!--meta block=variations-->

- **Percentage ramp** — Weight climbs through a fixed sequence, such as one percent, ten, fifty, all, with a hold at each step. This is the default shape.
- **Cohort canary** — The slice is chosen, not sampled: employees first, then beta users, then everyone. The risk falls on people who signed up for it, and you give up the controlled comparison.
- **Canary by [stamp](./deployment-stamp.md)** — One whole unit of infrastructure runs the new version and the router weights traffic toward it. The blast radius is a unit, not a percentage, which suits a system that already deploys in units.
- **Automated analysis** — A gate queries the metric store at each step and promotes or aborts without a human. Nobody has to be awake and looking. The hard part moves to setting thresholds that are neither too strict nor too loose.
- **Shadow traffic** — Requests are mirrored to the new version and its responses discarded, so no user is exposed. It catches crashes and latency regressions. It misses wrong results that only show when a user acts on a response. Suppress every mirrored write, or it happens twice.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Bounds the blast radius** of a defect that the gate detects to the current step, instead of every user at once.
- **Tests against production conditions no staging environment reproduces** — real load, real data, real clients.
- **Compares the candidate against** a control running at the same moment, so a regression is visible as a delta rather than guessed from a threshold.
- **Abort is the same weighted** call that widened it, so routing recovers with no rebuild and no separate procedure. Zero weight stops new exposure; it does not repair data the candidate already wrote.
- **Makes progressive delivery routine**, which lets a team ship smaller changes more often rather than batching them for a big release.

### Cons
<!--meta polarity=con-->

- **Some users get the bad version**. It is a smaller number, not zero, and for some workloads that is not an acceptable trade.
- **Two versions** run against one store for the whole ramp, so every change has to be compatible with the version beside it.
- **Needs a router** that can split traffic by weight, and a metrics pipeline that can attribute each request to a version. Neither is free to build.
- **Turns a minutes-long release** into an hours- or days-long one, which is a poor fit for an urgent fix.
- **A small slice is a small sample**, so a rare failure can pass every gate simply by not appearing yet. Without a stated minimum request count, a pass does not show that the release is safe.
- **A skewed slice invalidates the comparison**. Internal users or a single region differ from the general population in exactly the ways that matter, and the analysis will not say so.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The failure you are worried** about only appears under real production load, data or client mix.
- **Exposing a small share** of users to a defect is acceptable, and exposing all of them is not.
- **You already have a router** that can weight traffic and metrics that carry the version.
- **Traffic volume** is high enough that one percent is still a meaningful sample within the hold window.

### Avoid when
<!--meta polarity=avoid-->

- **No user may receive** the new behaviour until it is proven — a regulated calculation, a billing change, an irreversible action.
- **The change is not compatible** with the version running beside it, so the two cannot share a store during the ramp.
- **Traffic is too low** for the slice to say anything before the ramp would have finished anyway.
- **The fix is urgent**, and hours of ramp cost more than the risk of switching at once.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Judge the candidate against the old version** — A checkout service's error rate swings through the day. You compare both versions over the same minutes, so a bad hour lifts both and only a release fault opens a gap.

- **Gate each step on a minimum request count** — The gate decides nothing until the slice has served a stated count, such as 1,800 requests. That takes 3 minutes at 2% of 500 a second. Past that count, the gate promotes or aborts unattended.

  ```typescript
  function decide(next: Stats, old: Stats): "wait" | "promote" | "abort" {
    if (next.requests < MIN_REQUESTS) return "wait";
    if (next.errorRate - old.errorRate > MAX_GAP) return "abort";
    return "promote";
  }
  ```

- **Add schema first, remove it after the ramp** — Add the new column before the canary starts. The canary writes both columns and reads the old one, so after a rollback the old version can read every row. At 100 percent, backfill the new column. The next release reads the new column and still writes both. The release after that stops writing the old column. Drop it once no running release uses it.

### Bad
<!--meta polarity=bad-->

- **Sending the slice only to employees** — Internal users differ in devices, data and habits. The canary passes on them, and the defect appears only when the release reaches everyone. Sample users uniformly.
- **Ramping a billing change** — One wrong charge is already too many, and zero weight does not repair charges already made. Prove the change first with [shadow traffic](shadow-traffic.md), suppressing every mirrored write.
- **Dropping a column during the ramp** — The new version removes a column the old version still reads. At a 2 percent slice, the old version now fails for the 98 percent of traffic it serves. Zero weight does not help: the column is gone.
- **A 1 percent slice on a quiet service** — A handful of requests per hold cannot tell a regression from noise. A gate with no minimum count then passes without evidence. Switch at once with a fast rollback instead.

## Use cases
<!--meta block=usecases-->

- **A defect only real traffic can show** — Your release touches how the service handles load, data or clients. Staging does not reproduce the real mix, so only live traffic shows the defect.
- **Changes held back because every release risks everyone** — Your team batches changes into one large release. A canary exposes one step's worth of users before each judgement, so small, frequent releases become routine.
- **A system that already deploys in units** — Put the new version on one [stamp](deployment-stamp.md) and weight traffic toward it. To abort, remove that stamp from the router.
- **A router that already splits by weight** — Your proxy or mesh already weights traffic and tags metrics with the version. The canary then costs a ramp definition and a gate.
- **A rewrite you want to try with no user exposed first** — Mirror requests with [shadow traffic](shadow-traffic.md) to catch crashes and latency. Then run a canary to judge the responses users act on.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the ramp, and the gate that stops it"
// illustrative values, not defaults: the example block uses different numbers
const STEPS = [1, 10, 25, 50];   // percent on the candidate; 100 is the promotion
const MIN_REQUESTS = 5_000;
const MIN_GAP = 0.001;           // absolute floor: 0.1 percentage points
const MAX_HOLDS = 8;             // deadline for each step: 2 hours

async function ramp(candidate: Target, baseline: Target) {
  try {
    for (const weight of STEPS) {
      await router.setWeight(candidate, weight);
      let verdict, holds = 0;
      do {
        if (holds++ === MAX_HOLDS) throw new Error(`no verdict at ${weight}%`);
        await hold({ minutes: 15 });
        verdict = await compare(candidate, baseline);
      } while (verdict.wait);                 // too few requests: hold again, until the deadline
      if (!verdict.healthy) throw new Error(`canary failed at ${weight}%: ${verdict.reason}`);
    }
    // No gate at 100%: the baseline would serve nothing, so no control is left.
    await router.setWeight(candidate, 100);
  } catch (err) {                             // bad verdict, deadline or a failed call
    await router.setWeight(candidate, 0);     // abort is the same call; if it fails, page a human
    throw err;
  }
}

// The comparison is against the version running right now, not a fixed number —
// that is what separates "the release is bad" from "load is high today".
async function compare(candidate: Target, baseline: Target) {
  const [c, b] = await Promise.all([metrics(candidate), metrics(baseline)]);
  if (c.requests < MIN_REQUESTS) return { wait: true };
  // the ratio is noisy near a zero baseline, so the gap must also pass an absolute floor
  const gap = c.errorRate - b.errorRate;
  if (c.errorRate > b.errorRate * 1.2 && gap > MIN_GAP) return { healthy: false, reason: "errors" };
  if (c.p99 > b.p99 * 1.3) return { healthy: false, reason: "latency" };
  return { healthy: true };
}

```

```typescript summary="TypeScript — moving each user to the new version at most once as the weight rises"
// Random per-request splitting is fine for a backend change and visibly wrong
// for a UI one, because the same person flips between versions on every click.
// Hash the user instead: the bucket is fixed, so a user moves to the canary once
// as the weight rises, and back on an abort. Every service that computes the
// hash the same way, with the same weight, agrees.
function onCanary(userId: string, weightPercent: number): boolean {
  return hash32(`canary:${userId}`) % 100 < weightPercent;
}

// The cost: the slice is no longer a uniform random sample of requests, it is a
// uniform random sample of users. A few heavy users can dominate it, so read
// the comparison per user rather than per request when the two disagree.

```

## In the wild
<!--meta block=wild-->

- **Argo Rollouts** — active; canary steps of `setWeight` and `pause`, with an AnalysisTemplate querying a metrics provider between steps to promote or abort. {#wild-argo-rollouts-canary}
- **Flagger** — Flux project, active; a Kubernetes operator that steps weight through a mesh or ingress and rolls back when a metric check fails. {#wild-flagger}
- **Istio** — current; splits traffic by weight in a Gateway API HTTPRoute or a VirtualService. Istio plans to make the Gateway API the default. {#wild-istio-weighted}
- **Kayenta** — open-sourced 2018 by Netflix and Google; a Spinnaker stage that scores canary metrics against the baseline and passes or fails the release. {#wild-kayenta}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Step sequence** — The weights the ramp passes through. Small early steps bound the worst case. Too many steps stretch a release across a day and tempt people to skip the gate.
- **Hold duration and minimum sample per step** — How long each weight is observed, and how many requests must be seen before the verdict counts. On a low-traffic service the sample sets the hold; on a busy one the minimum duration does. Size the sample from the baseline error rate and the smallest regression worth catching. Hold for at least that sample divided by the slice's request rate.
- **Comparison thresholds** — How much worse than baseline is too much, as a ratio so a busy hour does not read as a regression. Add an absolute floor, since a ratio misfires when the baseline error rate is near zero.
- **Split key** — Split per request, or by a stable hash of the user for any user-visible change.
- **Abort policy** — Whether a failed check sets the weight to zero automatically or pages a human. Automatic bounds the exposure to one hold window and will occasionally abort on noise.

### Signals to watch
<!--meta polarity=signal-->

- **Candidate error rate against baseline** — The primary verdict. A fixed threshold cannot separate a bad release from a busy hour.
- **Tail latency, candidate against baseline** — A regression usually shows in p99 well before it shows in the mean. It often shows in p99 before any error appears.
- **Requests observed at the current step** — The gate is only as trustworthy as its sample. Promote before the minimum is reached and the pass means nothing.
- **One business metric that the change should not move** — Checkout completions, search results returned, messages delivered. It catches the release that is technically healthy and functionally broken, which no error rate will show.

### Failure modes under load
<!--meta polarity=failure-->

- **The canary gate passes on an empty sample** — Low traffic and a short hold leave a handful of requests. The verdict is noise, and the defect ships to everyone.
- **A skewed canary slice invalidates the comparison** — The gate reports a clean comparison it did not make. Check that both populations have the same mix of users and regions.
- **Canary version attribution is wrong** — Both versions land in one series because the version label is missing or the mesh reports too coarsely. The average looks fine at every step.
- **Users flip between canary and old version** — Per-request splitting with a user-visible change gives inconsistent behaviour on consecutive clicks. Users read it as a broken product.
- **The canary ramp stalls halfway** — A missed approval, or an abort that fails to run, leaves the weight at an intermediate value. Both versions then run past the compatibility window. Alert when a weight outlasts a set number of hold windows. Give the ramp a deadline to roll back or promote.

### Readiness checklist
<!--meta polarity=check-->

- Canary and baseline metric series carry a version label and are confirmed to separate
- Every canary threshold is a ratio against baseline, with an absolute floor on error rate, and every step has a stated minimum sample
- The canary and the old version can read each other's writes
- The canary abort path has been exercised, not just configured
- The canary split key is stable per user for anything a user can see
- A fast path exists for urgent fixes, so nobody bypasses the canary gate informally

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Continuous Delivery](../../../themes/continuous-delivery.md) — Expose a slice first and watch {#fluency-continuous-delivery}
- [Continuous Validation](../../../themes/continuous-validation.md) — Compare the candidate against a live control {#fluency-continuous-validation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Reverse Proxy](./reverse-proxy.md) — The proxy's weighted route splits the canary slice
- [Feature Flag](./feature-flag.md) — Ramp the release with the router, one feature with a flag
- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — A candidate that reports unhealthy leaves rotation before the gate runs
- [Deployment Stamp](./deployment-stamp.md) — The slice can be a whole stamp rather than a percentage
- [Quarantine](../../security/quarantine.md) — Pairs with a supply-chain gate: check what you ship, then who sees it first
- [Rolling Deployment](./rolling-deployment.md) — A canary can be widened as a roll of new instances
- [API Routing](./api-routing.md) — Routing is the mechanism that splits the slice
- [Container Orchestration](../coordination/container-orchestration.md) — The orchestrator supplies the replica-share split; weighted slices come from the proxy layer.

**Alternative to**

- [Blue-Green Deployment](./blue-green-deployment.md) — Ramp gradually, or flip everyone across in one routing change

**Requires**

- [Load Balancer](./load-balancer.md) — The ramp needs a router that can split traffic by weight

**Often confused with**

- [Shadow Traffic](./shadow-traffic.md) — Shadow traffic copies requests to the new version but no user sees its answers
- [Strangler Fig](../coordination/strangler-fig.md) — A canary checks one release on a small share of traffic; Strangler Fig moves a legacy system to its replacement, route by route

**Implemented by**

- [Compute](../../../capabilities/compute.md) — Serverless and container platforms expose this as a percentage on a revision.
- [Networking](../../../capabilities/networking.md) — A managed service mesh splits traffic by weight between versions

<!-- relationships:end -->
