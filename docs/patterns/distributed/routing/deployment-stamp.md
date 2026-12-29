---
title: Deployment Stamp
description: "A whole self-contained copy of the stack, deployed and thrown away as one unit"
area: distributed-scale
owner: Oleksandr Derechei
tags: [scalability, isolation, availability]
status: stable
aliases: [stamp, scale unit, cell, cell-based architecture, cellular architecture, deployment stamps]
solves: [one bad region takes the whole product down for everyone, we hit a quota ceiling and there is no bigger size left to buy, fixing production means logging into the live environment while customers are on it, our environments have drifted apart and nobody knows what is actually deployed where, one big customer's traffic makes the app slow for everybody else]
asks: [How do I grow by building another identical environment from a template and assigning some of the users to it?, "What is the approach where customers are divided among several complete, isolated installations of the same product?", Can I run many full copies of my app so a crash only hurts some people?, We hit subscription limits on one cluster; how do we provision identical isolated environments behind a tenant router?]
---

# Deployment Stamp

Packages compute, ingress and configuration into one self-contained copy of the stack. A pipeline provisions, tests and destroys it as a single unit. You grow capacity by deploying another stamp, and you recover from a broken one by deleting it.

## What it is
<!--meta block=description-->

One environment turns every limit, such as a quota or a cluster size, into a limit for the whole business. A fault is also fixed in place with users on it. A **deployment stamp** is a complete copy of the stack, built from one template, that serves its own share of users. You add a stamp for capacity and delete a bad one.

## Explained
<!--meta block=explain-->

When you need more capacity you build another stamp, and when one goes bad you take it out of rotation and delete it. A router in front spreads users across the stamps, and nothing inside a stamp talks to anything inside another. Capacity becomes arithmetic: measure what one stamp serves, then build demand divided by that. A failure stays with one stamp's users, so the stamp is also a [bulkhead](../resilience/bulkhead.md) around a whole environment. Choose it over growing one environment when you hit a hard ceiling or one outage must not reach everyone.

- **Cost** Every stamp adds to the bill, so use it only where one environment is not enough.
- **State** A disposable stamp must hold no state anyone would miss, so keep durable data in a global store that outlives every stamp.
- **Shared parts** The router and that store become single points of failure, so make them more available than any stamp.
- **Spare** Survivors must absorb a failed stamp, so plan one spare and run at least two stamps.

**Example.** A load test shows one stamp serves 5,000 requests a second, and peak demand is 18,000. That needs 4 stamps, since 18,000 divided by 5,000 is 3.6. If one fails, the other 3 carry only 15,000, so 4 is not enough. With a spare you run 5, and after a loss the other 4 carry 20,000. A bad release reaches only 20% of users if you ship one stamp at a time. The cost is 5 stamps on the bill where 4 would carry the peak.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a request reach one stamp and stay inside it? Steps 2 and 3 are the whole contract — the router asks each stamp whether it is healthy and sends the user to one that says yes. Steps 4 to 6 leave stamp A only for the tiers that outlive it, and step 7 is the recovery path: shift the traffic, do not repair the stamp."
flowchart LR
    User["Client"]
    GLB["Global router"]
    subgraph A["Stamp A — one deployable unit"]
        Ing["Ingress"]
        App["App instances"]
    end
    subgraph B["Stamp B — identical, independent"]
        Ing2["Ingress"]
        App2["App instances"]
    end
    Logs[("Regional logs and metrics")]
    DB[("Global store")]
    User -->|"1 request"| GLB
    GLB -->|"2 probe each stamp"| Ing
    GLB -->|"2 probe each stamp"| Ing2
    GLB -->|"3 route to a healthy one"| Ing
    Ing -->|"4 spread"| App
    Ing2 -->|"4 spread"| App2
    App -->|"5 emit logs and metrics"| Logs
    App -->|"6 persist"| DB
    GLB -->|"7 shift away on failure"| Ing2
```

```mermaid caption="What happens when a stamp goes bad? Nobody logs in to fix it. The probe fails, the router stops sending traffic, the surviving stamps scale out to absorb the load, and the pipeline deregisters, destroys and replaces the stamp — which only works if the surviving stamps had headroom for it."
sequenceDiagram
    autonumber
    participant R as Global router
    participant A as Stamp A
    participant B as Stamp B
    participant P as Pipeline
    R->>A: health probe
    A-->>R: healthy
    R->>A: user traffic
    R->>A: health probe
    A-->>R: unhealthy (its own cluster is failing)
    Note over R: stamp A out of rotation
    R->>B: all user traffic
    P->>B: scale out to absorb the shifted load
    P->>R: deregister stamp A
    P->>A: destroy
    P->>R: register stamp A2, built from the template
```

A deployment stamp splits the system into three tiers, and every resource belongs to exactly one of them. **Global** resources are shared by every stamp and live as long as the system: the router, the durable store, the image registry. **Regional** resources outlive individual stamps but not the region. They are the log and metric stores, which must stay readable after the stamp that wrote to them is gone. **Stamp** resources are ephemeral and hold nothing you cannot rebuild. The router picks a stamp by health, distance and traffic weight. With tenant stamps it also needs a map from each tenant to its stamp, and that map is global state. The stamps stay stateless because durable data sits in the global store.

Assigning a resource to the wrong tier is the characteristic failure. Push something stateful down into the stamp and you can no longer delete the stamp. Pull something high-churn up into the global tier and every stamp now shares a blast radius with every other one. A single expired credential in a shared store then takes down all stamps at the same moment, the outcome the pattern exists to prevent.

## Variations
<!--meta block=variations-->

- **Regional stamp** — One stamp per region, with the router sending each user to the nearest healthy one. This is the common shape. It lowers latency, and it makes a regional outage a routing event rather than an incident if the other regions have headroom.
- **Several stamps per region** — Add a second stamp in the same region when the first hits a hard ceiling. Examples are a subscription quota, a node limit or an address range. Capacity keeps growing past the limit, at the cost of more units to deploy and observe.
- **Tenant stamp** — Stamps partitioned by customer rather than by geography, so a large tenant gets its own copy of the stack. Isolation becomes the point, and it answers [Noisy Neighbour](../../../hazards/noisy-neighbour.md). Such a stamp can also hold its tenants' data. It is then not disposable: replicate or move that data before you delete the stamp.
- **Ephemeral versus long-lived stamps** — A long-lived stamp is updated in place and lives for months. An ephemeral one is replaced on every release and lives for days. Ephemeral stamps reduce configuration drift when built only from the template. They make [Blue-Green Deployment](./blue-green-deployment.md) a routing change, since each release already builds a new stamp. A changeover costs one extra stamp if you replace stamps one at a time, and double the infrastructure if you replace all together. The shared store must serve two versions, and all state must leave the stamp first.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Contains a failure** inside a stamp to the users on that stamp. A corrupted cluster or an exhausted quota stops at the stamp boundary. A fault in the global router, the store or a shared credential still fails every stamp at once.
- **Turns capacity planning into arithmetic** — load-test one stamp, then deploy demand divided by that number.
- **Recovery is redeployment**. There is no repair procedure to write, rehearse or run under pressure.
- **Scales past per-account and per-cluster ceilings**, because the ceiling applies to a stamp rather than to the system.
- **Makes zero-downtime release a routing change**: deploy a new stamp, shift traffic, delete the old one.

### Cons
<!--meta polarity=con-->

- **Multiplies the infrastructure bill** and the number of things to observe by the number of stamps.
- **Demands that every stamp** be built from a template. Any hand-made change is lost on the next deployment, so every change must go through the template.
- **Forces state out** of a disposable stamp before you can adopt it, which is usually the hard part of the migration.
- **Moves the single point** of failure to the global router and the global store.
- **Requires headroom** on every surviving stamp to absorb a failed one. If each stamp is sized only for its own peak, failover moves the outage. The capacity model must carry N+1, with enough quota and warm capacity in the survivors.
- **Leaves you running several versions** at once during a changeover, so the shared store must tolerate readers and writers from two releases. The old release must ignore, and keep, fields it does not understand. The new release must still read records that the old one wrote.
- **Punishes you for starting with one stamp**. A single deployment lets single-stamp assumptions harden into code and configuration unnoticed, and they all surface at once when you add the second. Run at least two from the beginning, even if the second is small.
- **Makes moving a tenant hard when stamps hold data**. With all data in the global store, a move only changes the tenant's stamp mapping. When a stamp keeps its tenants' data, custom logic must also copy that data to the new stamp.
- **Defeats its own isolation** if a release goes to every stamp at once. Ship one stamp first, wait for its health checks to pass, then widen.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **An outage in one region**, cluster or account must not be an outage for every user.
- **You are growing past a hard ceiling** — a quota, a cluster size, an address range — that no amount of scaling up will move.
- **You want releases to replace** infrastructure rather than mutate it, so configuration drift stops accumulating.
- **Users are spread across geographies** and you want to serve each from nearby compute without forking the codebase.
- **Tenant isolation** — one tenant's load must be prevented from degrading another's, and a shared pool has stopped being defensible.

### Avoid when
<!--meta polarity=avoid-->

- **One environment comfortably serves** the load and its failure is survivable. A second stamp then doubles the bill to solve a problem you do not have.
- **The workload keeps durable state** on local disk and you are not prepared to move it out first.
- **Deployment is still manual**. Stamps multiply every manual step by the number of stamps, so automation is a prerequisite rather than a follow-up.
- **Components need to talk across stamps** to complete a request, which reintroduces the coupling the boundary was drawn to remove.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Size the fleet with a spare stamp** — Load-test one stamp, then divide peak demand by what it serves. At 5,000 requests a second per stamp and 18,000 at peak, you need 4 stamps. Run 5, because after a loss the other 4 must still carry the peak. The spare costs one stamp on the bill and turns a stamp failure into a routing change.
- **Ship a release one stamp at a time** — Deploy the new release to one stamp, wait for its health checks to pass, then widen. With 5 stamps, a bad release reaches 20% of users before you stop it. Meanwhile the shared store serves both releases, so the old one must ignore, and keep, fields it does not understand.
- **Add a stamp in the region that hit its ceiling** — A stamp hits a subscription quota or a cluster node limit. Build a second stamp from the same template in the same region. Capacity keeps growing past the limit that would otherwise cap the whole system. You pay with one more unit to deploy and observe.
- **Delete a corrupted stamp instead of repairing it** — A cluster inside one stamp is corrupted. Take the stamp out of rotation while the spare carries its users, then delete it and redeploy it from the template. There is no repair procedure to write, rehearse or run under pressure.

### Bad
<!--meta polarity=bad-->

- **Release to every stamp at once** — A bad release then reaches every stamp together, so it fails every user, as one environment would. You still pay for every stamp. Ship one stamp first and widen only after its health checks pass.
- **Keep durable data on a stamp's local disk** — Deleting a bad stamp now loses data anyone would miss. Recovery by redeployment stops working, and you are back to fixing faults in place with users on them. Move durable state to a global store before you adopt stamps.
- **Size each stamp only for its own peak** — When one stamp fails, its users land on survivors with no headroom. Failover moves the outage to the next stamp instead of absorbing it. Carry N+1 in the capacity model, with enough quota and warm capacity in the survivors.
- **Call across stamps to complete a request** — A service in one stamp calls a service in another to finish its work. A fault in either stamp now reaches users of both. Keep each request inside one stamp, and share data through the global store instead.

## Use cases
<!--meta block=usecases-->

- **A regional outage must not reach every user** — Run one stamp per region. The router sends each user to the nearest healthy one. With N+1 headroom in the surviving regions, a regional outage becomes a routing change, so long as the global router and store stay up.
- **Users spread across geographies** — Serve each region from nearby compute with stamps built from one template. You get lower latency without forking the codebase.
- **Configuration drift keeps piling up** — Replace each stamp on every release instead of updating it in place. Any hand-made change is lost on the next deployment, so drift cannot accumulate. You pay for an extra stamp while the old one and the new one run together.
- **One tenant's load slows another** — Give a large tenant its own stamp once a shared pool stops being defensible. Another tenant's load then cannot make them slow. If the stamp holds the tenant's data, moving the tenant later needs custom logic.
- **Releases must ship with zero downtime** — Deploy a new stamp, shift traffic to it, then delete the old one. Until the old stamp goes, the shared store serves both releases, so the old release must ignore, and keep, fields it does not understand.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a release is a new stamp, not a change to an old one"
// Every stamp comes from one template. The only inputs are where it goes
// and which version it runs — anything else would be drift.
type StampSpec = { region: string; version: string };

async function releaseTo(regions: string[], version: string) {
  for (const region of regions) {        // one stamp at a time, never all
    const old = await router.unitIn(region);
    const fresh = await provision({ region, version });
    try {
      await smokeTest(fresh);            // prove it before a user meets it
      await router.register(fresh, { weight: 0 });
    } catch (e) {
      try { await router.deregister(fresh); }  // no effect if it was never registered
      finally { await destroy(fresh); }  // or the failed stamp stays on the bill
      throw e;                           // the release stops, the old stamp serves
    }

    // Gradual and reversible: the ramp stops the moment the gate fails.
    const ok = await router.shift(old, fresh, {
      over: "6h",
      healthy: () => errorRate(fresh) < 0.01,
    }).catch(() => false);               // an error counts as a failed gate
    const loser = ok ? old : fresh;
    if (!ok) await router.shift(fresh, old, { over: "0s" });  // shift back

    await router.deregister(loser);
    await destroy(loser);                // no repair path, only replacement
    if (!ok) throw new Error(`${version} failed in ${region}; release stopped`);
  }
}

```

```typescript summary="TypeScript — which tier does a resource belong to?"
// The one question to ask of every resource in the system. Getting it wrong
// is what makes a stamp undeletable, or makes every stamp fail together.
type Tier = "global" | "regional" | "stamp";

function tierOf(r: Resource): Tier {
  // Lives as long as the system and is shared by everyone: the blast radius is
  // total, so this tier gets the highest availability budget you have.
  if (r.mustOutliveTheRegion || r.isTheEntryPoint) return "global";

  // Outlives the stamp but not the region. Logs and metrics live here so the
  // evidence survives the stamp that produced it.
  if (r.mustOutliveTheStampThatWroteIt) return "regional";

  // Everything else. If deleting this loses something, it is not a stamp
  // resource yet — move the state out before you claim the stamp is disposable.
  return "stamp";
}

```

## In the wild
<!--meta block=wild-->

- **Azure Storage** — 2011 paper; a location service assigns accounts to storage stamps. A stamp keeps its accounts' data, so it is not disposable. {#wild-azure-storage}
- **Roblox cellular infrastructure** — described 2023; a cell is about 1,400 machines, defined in source control. A failed cell is deactivated and can be rebuilt. {#wild-roblox-cells}
- **Slack cellular architecture** — described 2023; each availability zone is a cell, drained by setting its Envoy weight to zero instead of repairing it. {#wild-slack-cells}
- **Azure Front Door** — a global router for stamps; it probes each one, prefers the lowest-latency healthy ones, and can split traffic by weight. {#wild-azure-front-door}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Stamp size** — The tested capacity of one unit — the request rate it serves with every component inside it at an acceptable saturation. Larger stamps cost less per request and concentrate more users behind one failure; smaller stamps do the opposite. Find it by load-testing one stamp until latency or errors degrade, recording the request rate there, and setting the ceiling below it.
- **Traffic weights** — The share of traffic the router sends to each registered stamp. Weights are how a release ramps and how a rollback happens, so they need to be a deployable value rather than a console change.
- **Headroom factor** — Spare capacity across the fleet, expressed as how many stamps may fail before the survivors saturate. Provision every stamp for its own peak and a failover moves the outage instead of absorbing it. With N stamps and k tolerated failures, run each at most (N-k)/N of its tested ceiling at fleet peak. For k=1, three stamps means about 67%.
- **Health probe interval and timeout** — How often the router asks each stamp whether it is healthy and how long it waits. Shorter detects a bad stamp sooner and multiplies probe load across every router edge. You can cache the probe result inside the stamp to cut that load. Detection time is about the interval times the number of consecutive failures required before ejecting or restoring a stamp. Set that count above 1 to stop flapping.
- **Scale-in floor** — The minimum instance count a stamp holds when its region is idle. Too low and the morning ramp is served by a cold stamp; too high and off-peak regions carry peak cost all night.

### Signals to watch
<!--meta polarity=signal-->

- **Per-stamp saturation against its tested ceiling** — The number the capacity model is built on. A stamp running above the rate it was load-tested at is serving traffic nobody has proven it can serve.
- **Probe pass rate per stamp** — Distinguishes a stamp that is degraded from a system that is degraded. Flapping here shifts traffic back and forth and is worse than a stamp that stays out.
- **Quota and limit consumption** — Instance counts, address space and per-account service limits, watched against the ceiling rather than against last week. This is what stops a scale-out, and it fails silently until the moment you need to grow.
- **Traffic weight distribution** — What the router is actually doing, not what the release intended. A drift between the two is the first sign a changeover stalled halfway.

### Failure modes under load
<!--meta polarity=failure-->

- **Scale-out blocked by a quota** — Existing instances keep serving while new ones fail to start. The symptom is a stamp that does not grow, rather than a stamp that is down. Under a spike it turns into user-visible latency with no error in the application logs.
- **Failover with no headroom** — A stamp drops out and its traffic lands on survivors sized for their own peak. They saturate in turn. The isolation boundary held and the capacity model did not.
- **The global tier becomes the bottleneck** — Every stamp reads and writes the same durable store. Throttling there degrades all stamps at once, however well isolated they are.
- **A shared credential expires** — One key held in the global tier and referenced by every stamp fails everywhere in the same minute. It is the failure mode that most reliably defeats the pattern, which is why identity-based access beats a long-lived key here.
- **Address space exhausted inside a stamp** — New instances cannot be placed even though capacity exists. No outage follows immediately, but the stamp has quietly lost its ability to absorb a burst or a failover.

### Readiness checklist
<!--meta polarity=check-->

- Every piece of durable state lives outside the stamp or is moved out before a delete. Deleting a stamp has been rehearsed rather than assumed
- Stamps are provisioned only from the template, with no manual change that would survive a redeployment
- The capacity model carries N+1 and has been load-tested by taking a stamp out under load
- The health probe reports faults in the stamp's own dependencies, not just that the process is running. A fault in the shared global store does not eject every stamp at once
- Quotas have been checked for the peak stamp count, including the overlap during a changeover
- Teardown deregisters the stamp from the router before it destroys it

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Cloud Native](../../../themes/cloud-native.md) — The whole arrangement, replicated as a unit {#fluency-cloud-native}
- [Scale Units & Stamps](../../../themes/scale-units-and-stamps.md) — The unit itself — deployed, sized and destroyed as one {#fluency-scale-units-and-stamps}
- [Continuous Validation](../../../themes/continuous-validation.md) — A release subject that is clean by construction {#fluency-continuous-validation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Bulkhead](../resilience/bulkhead.md) — A stamp is a bulkhead drawn around a whole environment
- [Load Balancer](./load-balancer.md) — A global router spreads users across the stamps that exist
- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — The probe is how the router learns a stamp should leave rotation
- [Canary Release](./canary-release.md) — Weight traffic toward one stamp to ramp a release by unit
- [Blue-Green Deployment](./blue-green-deployment.md) — A release builds a new stamp, so the switch is a traffic weight
- [Multi-Tenancy](./multi-tenancy.md) — Stamps can be assigned per tenant or per group of tenants.
- [Compute](../../../capabilities/compute.md) — Per-region compute quota is one reason a stamp is cloned elsewhere.
- [Resource Organisation](../../../capabilities/resources.md) — Give each stamp its own account, subscription or project, so a delete takes only that copy.
- [Make Everything Redundant](../../../principles/redundancy.md) — The spare stamp is N+1 redundancy for a whole environment

**Requires**

- [Stateless Service](./stateless-service.md) — A stamp is only disposable if nothing inside it holds state

**Often confused with**

- [Geode](./geode.md) — Partitions users across units; a geode replicates everything to every unit

**Prevents**

- [Noisy Neighbour](../../../hazards/noisy-neighbour.md) — A tenant stamp stops one customer's load reaching another's
- [Cascading Failure](../../../hazards/cascading-failure.md) — A stamp's failure stays in its own cell instead of cascading across the fleet

**Demonstrated by**

- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — Each region has its own full copy of the stack, with its own database clients, so a query cannot reach another region's data. The cost is one more copy for each region

**Implemented by**

- [Regions & Availability](../../../capabilities/regions.md) — The unit you replicate across a cloud's geography.
- [Infrastructure as Code](../../../comparisons/infrastructure-as-code.md) — Reproducing a stamp is a provisioning-tool job; doing it by hand is how stamps drift

<!-- relationships:end -->
