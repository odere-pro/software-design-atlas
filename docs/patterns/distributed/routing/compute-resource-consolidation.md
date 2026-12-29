---
title: Compute Resource Consolidation
description: Packs compatible tasks onto one unit so you stop paying for idle
area: distributed-scale
owner: Oleksandr Derechei
tags: [operations, resource-management, cloud]
status: stable
aliases: [bin packing, workload colocation, server consolidation, workload consolidation, shared hosting plan]
solves: [we pay for thirty services that are idle most of the day, every small job got its own instance and the bill is bigger than the workload, our compute utilisation sits at eight percent and finance is asking why, we have more deployment units to patch than we have engineers]
asks: [How do I fit several small background jobs onto one server to cut our cloud spend?, What is the approach of putting many lightly used services together on the same machine called?, Can I run lots of little programs on one computer instead of paying for one each?, "Which workloads can safely share a container host, given their CPU and memory profiles and scaling behaviour?"]
---

# Compute Resource Consolidation

Groups tasks with compatible scaling, lifetime and resource profiles onto a single computational unit. One expensive unit then stays busy, instead of a dozen cheap ones that sit idle and still cost money.

## What it is
<!--meta block=description-->

Giving every task its own unit of compute is clean but wasteful: thirty units, mostly idle, each billing for reserved capacity. **Compute resource consolidation** groups several tasks on one unit so paid-for capacity gets used. Which tasks share is the whole pattern. You group by matching scale profile and pair by contrasting resource profile, and you give up isolation to do it.

## Explained
<!--meta block=explain-->

Compute resource consolidation puts several tasks on one unit of compute, such as one server, container or app instance. The capacity you pay for then gets used instead of idling. A unit costs the same at 8% busy as at 80%. The skill is knowing which tasks may share. Group tasks that scale up and down together, because a unit scales as a whole. A poller for rare messages beside a service that grows to 100 instances makes 100 pollers listening for nothing. Pair tasks that want different resources or peak at different hours. Two compute-heavy or two memory-heavy tasks busy at the same hour compete with each other. Choose it over one unit per task when many sit mostly idle. Skip it for critical work, where failures must stay apart and a [bulkhead](../resilience/bulkhead.md) is the pattern to use.

- **Shared fate.** Tasks in one process or instance fail and restart together, and tasks on one machine stop with it. Share only background work.
- **Shared security.** They share one security context, so a task with sensitive data keeps its own unit.
- **Contention.** Load peaks when every task is busy, so set a limit per task.
- **Stale grouping.** Decide from measured usage over time, not a diagram, and recheck it, since last quarter's heat map goes stale.

**Example.** A team runs 30 units that each cost 60 dollars a month and run about 8% busy, 1,800 dollars in all. Measured usage shows the tasks scale alike, and tasks that run short of the same resource peak at different hours. They therefore pack 5 to a unit. That makes 6 units at about 40% busy and 360 dollars a month, a saving of 1,440. The cost is shared fate. Each unit here is one process, so if one task crashes while starting, the other 4 stop too. If each task peaks at 40% and 3 peak together, the unit hits 120%, so they slow each other down.

## How it works
<!--meta block=structure-->

```mermaid caption="Which tasks may share a unit? Two that scale alike and either run short of different resources, as here, or peak at different hours. The poller stays separate because it scales differently. Step 1 comes first, because the grouping holds only if behaviour was measured."
flowchart LR
    HM[("Utilisation heat map")]
    subgraph BEFORE["Before — one unit per task"]
        U1["Unit: thumbnailer<br/>bursty, CPU-heavy"]
        U2["Unit: message poller<br/>rare, I/O-bound"]
        U3["Unit: report builder<br/>bursty, memory-heavy"]
    end
    subgraph AFTER["After — grouped by profile"]
        UX["Unit: thumbnailer + report builder<br/>both bursty, CPU-heavy + memory-heavy"]
        UY["Unit: message poller<br/>rare, scales on its own"]
    end
    BEFORE -->|"1 measure real CPU and memory over time"| HM
    HM -->|"2 group matching scale profiles"| AFTER
    HM -->|"3 pair contrasting resource profiles"| AFTER
```

```mermaid caption="What happens to task A when its neighbour B fails to start, or when the platform recycles the unit? Task A stops in both cases. The first case applies when both tasks start in one process or instance."
sequenceDiagram
    autonumber
    participant P as Platform
    participant U as Consolidated unit
    participant A as Task A
    participant B as Task B
    P->>U: start unit
    U->>A: initialise
    U->>B: initialise
    alt task B fails to start
        B--xU: startup error
        U--xP: unit startup fails
        Note over U,A: task A never runs — a neighbour's bug took it down
    else both start, and later the platform recycles
        P->>U: recycle the host environment
        U->>A: stop signal
        U->>B: stop signal
        Note over A,B: both stop at once, checkpoint and resume after restart
    end
```

## Variations
<!--meta block=variations-->

- **Shared hosting plan** — Several applications share one block of server infrastructure, billed once. The lowest-friction form: the applications do not change.
- **Shared cluster with node pools** — Components share nodes grouped into pools by requirement, such as a CPU-optimised pool and a memory-optimised pool. A pool matches tasks to hardware; it does not pair contrasting profiles. The scheduler checks that declared requests fit, not that peak hours differ. Each task restarts on its own, but losing a node stops every task on it.
- **Shared machine set across tenants** — One set of machines serves every tenant, so management cost is spread, not multiplied. It isolates least, so [Noisy Neighbour](../../../hazards/noisy-neighbour.md) is the standing risk and per-tenant quotas the guard.
- **Consumption-based compute** — Pay-per-execution platforms such as AWS Lambda scale to zero and run many independent workloads on one shared pool. The provider does the packing, so you skip the grouping work. It is often the right answer for idle-heavy tasks.
- **Consolidating the sidecars** — Where every service runs its own [Sidecar](./sidecar.md) for proxying, logging or configuration, the per-instance overhead multiplies across the fleet. Moving that function to one agent per node, as Istio ambient mode's ztunnel does, trades duplicated overhead for one shared failure domain.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Utilisation rises**, provided peaks do not coincide. The saving is the idle time you stop paying for.
- **The platform gets more homogeneous**, which cuts the tooling, dashboards and runbooks needed to operate it.
- **Where colocated tasks call each other in one process or on one host**, those calls no longer cross the network. Tasks grouped only by profile rarely gain this.
- **Fewer units means less to deploy**, patch and observe. Count that saving only once you have measured it.

### Cons
<!--meta polarity=con-->

- **You lose fault isolation**, most visibly at startup. Where tasks start in one process or instance, one that fails to initialise can stop the whole unit and every neighbour.
- **The security context is shared**. Colocated tasks often share an identity and reach the same resources, so the unit is only as secure as its most vulnerable task. The attack surface grows with each task added.
- **Release cadence couples**. Where tasks deploy as one process or instance, changing one task restarts them all, so a frequently-changing task is a poor tenant.
- **Platform recycling stops everything at once**, so long-running work needs checkpointing or protection from the recycle.
- **Contention appears exactly when you are busiest**, when every task wants the same resource.
- **The unit's code gets harder to test**, debug and maintain, because unrelated concerns share one process.
- **It needs production evidence** to get right and monitoring to stay right, since last quarter's heat map goes stale.
- **Scaling couples**. The unit scales for its busiest task, so quiet neighbours are replicated with it and part of the saving is lost.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Tasks spend most of their time idle**, and each is paying for reserved capacity it does not use.
- **An expensive unit** — many cores, lots of memory — is provisioned for short bursts and sits unused between them.
- **You have production history and a heat map**, so the grouping can be argued from measured behaviour.
- **The tasks are background or supporting work**, where a shared failure domain is an acceptable price.

### Avoid when
<!--meta polarity=avoid-->

- **The tasks perform critical fault-tolerant work**. Isolation is the requirement, and [Bulkhead](../resilience/bulkhead.md) is the pattern that supplies it.
- **A task handles sensitive data** and needs its own security context, since colocation shares one.
- **The tasks have conflicting scale profiles**, so scaling for one wastes what the other saved.
- **The system is new and unmeasured**. Consolidating from a diagram groups tasks by what they are named rather than by what they do.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Pack thirty idle background tasks onto six units** — Thirty units each run about 8% busy and cost 1,800 dollars a month together. Measured usage shows the tasks scale alike and mostly peak at different hours. You pack 5 to a unit: 6 units at about 40% busy, 360 dollars a month. If 3 tasks that each peak at 40% peak together, the unit hits 120%. Cap each task so coinciding peaks do not starve one another.
- **Declare each task's CPU and memory need on a shared cluster** — The scheduler places a task only where its declared need fits ([container orchestration](../coordination/container-orchestration.md)). A task with no declared need can land on a node whose cores are already taken, and the tasks there compete. The scheduler does not compare peak hours, so check those yourself. Add an anti-affinity rule, which keeps two named tasks off one node, for a pair that peaks together.
- **Replace a helper per service with one agent per node** — Every service runs its own [sidecar](sidecar.md) for logging or configuration. The overhead multiplies across the fleet. You move that function to one agent per node and pay the overhead once. The price is one shared failure domain per node, which you accept because the helper is supporting work, not the critical path.
- **Hand idle-heavy tasks to consumption-based compute** — A set of tasks runs rarely and sits idle the rest of the day. You move them to a pay-per-execution platform that scales to zero and runs many workloads on one shared pool. The provider does the packing, so you skip the grouping work, but you still check that its scaling and isolation suit the tasks.

### Bad
<!--meta polarity=bad-->

- **Put a rare-message poller beside a fast-growing service** — The poller handles a few messages a day. The service scales out to 100 instances under load. A unit scales as a whole, so you now run 100 pollers listening for nothing. Conflicting scale profiles waste what the packing saved; give the poller a unit that scales on its own terms ([autoscaling](autoscaling.md)).
- **Share a unit between a checkout service and nightly jobs** — Both run in one app instance, so they start and restart together. If a nightly job fails to initialise, the instance can fail to start, and checkout stops too. Critical fault-tolerant work needs isolation, which a [bulkhead](../resilience/bulkhead.md) gives and consolidation removes. Keep the critical service on its own unit.
- **Colocate a task that handles sensitive data** — Colocated tasks often share one identity and reach the same resources. The unit is then only as secure as its most vulnerable task, and each new tenant widens the attack surface. A task with sensitive data needs its own security context, so give it its own unit.
- **Group the tasks of a new system from its diagram** — With no production history, you group tasks by name, not by behaviour. Two tasks that look alike may peak at the same hour or scale apart, and the contention shows up when you are busiest. Group from measured usage, and recheck it as it goes stale.

## Use cases
<!--meta block=usecases-->

- **A fleet of mostly idle background tasks** — Each task has its own unit and pays for reserved capacity it rarely uses. A shared failure domain is an acceptable price for background work, so packing them cuts the idle time you pay for.
- **A large unit provisioned for short bursts** — A unit with many cores and lots of memory sits unused between bursts. Place a task with a different peak hour on it to use the idle capacity. Cap each task so coinciding peaks do not starve one another.
- **Several small applications, each on its own hosting plan** — Assign them to one shared hosting plan and pay for the infrastructure once. The applications need no change, but the plan now scales for its busiest one. Recycling an instance stops every application on it. Choose applications with similar load and no long-running work.
- **One set of machines serving many tenants** — Sharing the machines spreads management cost instead of multiplying it per tenant. A heavy tenant can starve the rest ([noisy neighbour](../../../hazards/noisy-neighbour.md)), so set per-tenant quotas as the standing guard.
- **A grouping made from last quarter's usage** — Usage shifts, and a right grouping goes wrong without any alarm. Recheck it against current usage, and split out any task whose scale or peak hour no longer matches its neighbours.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the grouping rule, applied to measured profiles"
type Resource = 'cpu' | 'memory' | 'io'
type Profile = {
  task: string
  scaleProfile: 'bursty' | 'steady' | 'rare'   // how it needs to grow
  bottleneck: Resource                         // what it runs out of first
  peakHour: number                             // hour of day it peaks, measured
  meanUtilisation: number                      // measured, not estimated
  load: Record<Resource, number[]>             // per hour of day, as a share of one unit
  needsOwnUnit: boolean                        // critical, or handles sensitive data
}

// Illustrative; set the first two from your heat map, MAX_TASKS from the work one restart may cost.
const IDLE_THRESHOLD = 0.25
const MAX_LOAD = 0.8         // of any resource, in any hour
const MAX_TASKS = 5          // how many tasks may stop together

// Two tasks may share a unit only if they scale together and do not compete:
// they run short of different resources, or they peak at different hours.
function canShare(a: Profile, b: Profile): boolean {
  const compete = a.bottleneck === b.bottleneck && a.peakHour === b.peakHour
  return a.scaleProfile === b.scaleProfile && !compete
}

function fits(unit: Profile[]): boolean {
  const withinLoad = (r: Resource) => unit[0].load[r].every((_, hour) =>
    unit.reduce((sum, p) => sum + p.load[r][hour], 0) <= MAX_LOAD)
  return unit.length <= MAX_TASKS && (['cpu', 'memory', 'io'] as const).every(withinLoad)
}

// Returns the units for idle tasks; one that fits no other gets a unit alone. Busy or isolated tasks are left out.
function groupIntoUnits(profiles: Profile[]): Profile[][] {
  const candidates = profiles.filter((p) => !p.needsOwnUnit && p.meanUtilisation < IDLE_THRESHOLD)

  return candidates.reduce<Profile[][]>((units, task) => {
    const home = units.find((unit) =>
      unit.every((other) => canShare(other, task)) && fits([...unit, task]))
    return home
      ? units.map((unit) => (unit === home ? [...unit, task] : unit))
      : [...units, [task]]
  }, [])
}
```

## In the wild
<!--meta block=wild-->

- **Kubernetes** — Generally available since 2015; places pods on shared nodes while their resource requests fit. The default scoring spreads pods; the MostAllocated strategy packs them. {#wild-k8s-node-pools}
- **Azure App Service plans** — Since 2015; every app on a plan shares its instances. The plan is billed per instance, not per app. {#wild-app-service-plan}
- **Karpenter** — v1.0 since 2024; the WhenEmptyOrUnderutilized consolidation policy repacks pods onto fewer nodes and deletes the empty or underused ones. {#wild-karpenter}
- **AWS Lambda** — On Firecracker microVMs since 2018; AWS packs many customers' functions onto shared hosts, so you never make the packing decision. {#wild-aws-lambda}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Requests and limits per task** — The scheduler places tasks by request. Set the request from each task's usage at the unit's busiest hour, and the limit from the task's own peak. Recheck both after each heat-map recompute. Requests too low invites contention; too high recreates the idle capacity you were removing.
- **Tasks per unit** — The density dial, and the direct trade against blast radius. Cap it by the share of work you can lose when one unit restarts. Also keep the load at the unit's busiest hour under its capacity. Summed peaks may pass capacity only when measured peaks fall at different hours.
- **Node pool shapes** — Pools of CPU-optimised or memory-optimised machines match tasks to hardware. They do not pair contrasting profiles: a CPU pool gathers CPU-heavy tasks. For mixed tasks, start with one general-purpose pool, and add a special pool when one resource stays idle there.
- **Checkpoint interval for long-running tasks** — A platform recycle stops everything in the unit, so this bounds how much work is lost.

### Signals to watch
<!--meta polarity=signal-->

- **Utilisation per unit, CPU and memory separately** — This is the heat map behind the grouping decision. Recheck the grouping against it, since the workload mix drifts.
- **CPU throttling and memory pressure** — Throttling means a task reached its own CPU limit, even when the unit has idle CPU. Check that limit first. Neighbours compete when tasks slow down below their limits while the unit's CPU or memory is full. Then compare their measured peaks, and split the pair if the overlap lasts.
- **Unit restart count and cause** — Restarts attributable to one task are the shared-fate cost showing up as a number.
- **Cost per unit against work completed** — Confirms the consolidation actually saved money rather than moving it.

### Failure modes under load
<!--meta polarity=failure-->

- **One task fails to start and the unit does not come up** — In one process or instance, a neighbour's startup bug stops healthy tasks.
- **Contention appears only at peak** — Load tests at low load pass, so test the unit at its busiest hour with every task running.
- **Scale-out multiplies a task that did not need it** — When scale profiles conflict, scaling for the bursty task also replicates the idle one.
- **A neighbour's deploy restarts everything** — When tasks deploy as one process or instance, one team's routine change restarts every task in it.

### Readiness checklist
<!--meta polarity=check-->

- The grouping came from measured production utilisation, not from an architecture diagram.
- Colocated tasks share a scale profile, and any two that run short of the same resource peak at different hours.
- No task that is critical, needs fault isolation or handles sensitive data was colocated.
- Long-running tasks checkpoint, because the platform recycles the unit underneath them.
- Requests and limits are set per task so one cannot starve its neighbours.
- The grouping is recomputed on a schedule, since last quarter's heat map stops describing this quarter's workload.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Scale Units & Stamps](../../../themes/scale-units-and-stamps.md) — Pack compatible tasks onto one unit so you stop paying for idle capacity. {#fluency-scale-units-and-stamps}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Container Orchestration](../coordination/container-orchestration.md) — The orchestrator's scheduler places tasks where their declared needs fit. It does not check that their peak hours differ
- [Autoscaling](./autoscaling.md) — A unit scales as a unit, which is why only matching scale profiles may share one
- [Sidecar](./sidecar.md) — Moving per-service helpers to one agent per node is the same trade in miniature.

**Alternative to**

- [Bulkhead](../resilience/bulkhead.md) — The opposite trade: consolidation spends the isolation a bulkhead buys, for utilisation

**Exposed to**

- [Noisy Neighbour](../../../hazards/noisy-neighbour.md) — Colocated tasks share one unit's CPU, memory and I/O, so a heavy one starves its neighbours.

**Implemented by**

- [Compute](../../../capabilities/compute.md) — Managed Kubernetes runs many workloads on one shared pool of nodes.

<!-- relationships:end -->
