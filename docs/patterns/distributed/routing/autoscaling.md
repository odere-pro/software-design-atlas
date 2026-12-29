---
title: Autoscaling
description: Adds or removes instances automatically as load changes
area: distributed-scale
owner: Oleksandr Derechei
tags: [scalability, availability, resource-management]
status: stable
aliases: [auto-scaling, elastic scaling, auto scale, elasticity]
solves: [we pay for peak capacity around the clock and actually need it two hours a day, a marketing email went out and the site fell over before anyone could add servers, someone gets paged at 3am just to add more machines by hand, the fleet sits idle all night and drowns at lunchtime, we picked a fixed server count from a forecast and real traffic never matches it]
asks: [How do I make my server fleet grow during a rush and shrink again when it is quiet?, What is the technique where a control loop resizes a pool of machines to hold a target CPU level?, "Can my website get more computers by itself when lots of people visit, then give them back?", Our replica count keeps flapping because pods take three minutes to boot; how should I tune the target and cooldown?]
---

# Autoscaling

Watches load in real time, adding instances as demand climbs and removing them as it eases. The fleet's size then tracks actual traffic instead of a guess made for peak.

## What it is
<!--meta block=description-->

**Autoscaling** watches a signal and adds or removes instances to keep it near a target. The signal is, for example, CPU use, or requests or queue depth per instance. Capacity then follows demand instead of a size fixed in advance.

## Explained
<!--meta block=explain-->

Without autoscaling, you pick a fixed fleet size. If you size for the average, a spike overwhelms you. If you size for the peak, you pay for idle machines. Autoscaling is a loop: measure, compare to the target, resize, wait, measure again. Choose it over a fixed fleet when load varies. Choose it over a person watching a dashboard when spikes come faster than that person can react. The loop works only if instances are [stateless](./stateless-service.md), boot quickly and can be drained safely: they finish requests in progress before stopping.

- **Lag.** New instances take time to boot, so scaling trails the spike. Set the target below your limit and let a queue absorb the gap.
- **Dropped requests.** Removing an instance can cut requests in progress, so drain it first.
- **Flapping.** Bad thresholds or a short cooldown (pause after a resize) make the count swing. Make the cooldown outlast a boot, or count booting instances.
- **State.** Stateful parts cannot be added freely, so keep state outside the instances.

**Example.** A fleet of 10 instances runs at 60% CPU, which is its target. Traffic rises 50%, so CPU reaches 90%, and the loop asks for 15 instances. New ones take 3 minutes to boot, so for 3 minutes the fleet runs at 90%, slow but alive. With 10 instances already at a 90% target, the same rise asks 135% of what they can serve. Requests then queue and fail for those 3 minutes. The cost of the 60% target is money. In the 60% case, the new load needs 15 instances at the target. The same load fits on 10 instances at 90%, so the headroom costs 5 more.

## How it works
<!--meta block=structure-->

```mermaid caption="How does the fleet resize itself with nobody touching it? The policy reads the fleet's own metric against a target and launches an instance, which takes traffic only once it has booted and passed its health check."
flowchart LR
    U["Clients"]:::ext
    LB["Load balancer"]
    subgraph Grp["One scaling group — min ≤ count ≤ max"]
        I1["Instance 1"]
        I2["Instance 2, launched"]
    end
    Met[("Metric store")]
    Pol["Scaling policy"]
    U -->|"1 requests"| LB
    LB -->|"2 spread load over the fleet"| I1
    I1 -->|"3 emit CPU, RPS, queue depth"| Met
    Pol -->|"4 read metric, compare to target"| Met
    Pol -->|"5 launch an instance, then cool down"| I2
    I2 -->|"6 pass health check, take traffic"| LB
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="When does the loop resize, and when does it hold? It acts only off target and then waits out a cooldown; at target it just measures again."
flowchart TB
    M["Measure: CPU, RPS, queue depth"] -->|"current load"| P["Compare to target"]
    P -->|"above target"| O["Scale out: add instances"]
    P -->|"below target"| I["Scale in: remove instances"]
    P -->|"at target"| M
    O -->|"fleet resized"| C["Cooldown"]
    I -->|"fleet resized"| C
    C -->|"window elapsed"| M
```

## Variations
<!--meta block=variations-->

- **Threshold (step) scaling** — Add or remove instances when a metric crosses a hard boundary, for example CPU above 70% for five minutes. Simple scaling adds a fixed number; step scaling adds more the further past the line the metric is. Simple to reason about, but coarse and prone to oscillating right around the line.
- **Target tracking** — Continuously compute how many instances would hold a metric at a chosen target, like a thermostat, instead of firing discrete steps. Smoother than steps, and it corrects itself as load moves.
- **Scheduled scaling** — Raise and lower the group's bounds at clock times you choose, against a daily or seasonal curve you already know. The capacity is up before the traffic is, which covers the lag between demand rising and new instances coming online. An off-schedule spike still meets the full lag.
- **Predictive scaling** — Forecast the coming interval from past traffic and size the fleet to the forecast rather than to the current metric. It helps where a spike arrives faster than an instance can boot. The forecast is only as good as the resemblance between the next day and the last ones.
- **Custom-metric scaling** — Scale on an application signal where CPU does not reflect the real bottleneck. For target tracking, the signal must fall in proportion as instances are added, like requests or queue depth per instance. Tail latency does not, so use it only for an alert or a step.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Capacity tracks real demand**, so you do not pay for a peak-sized fleet around the clock.
- **Absorbs spikes** that headroom or a queue can carry through the boot lag, without calling an engineer to resize by hand.
- **Replaces lost** or unhealthy instances as a side effect of maintaining the target count.
- **Turns fleet size into a metric-driven**, tunable, observable knob instead of a one-off decision.

### Cons
<!--meta polarity=con-->

- **New instances take real time to boot**, warm caches, and pass health checks — scaling reacts on a lag, not instantly.
- **Scale-in is riskier than scale-out**: draining connections and in-flight work badly can drop requests.
- **Bad thresholds or a too-short cooldown cause flapping** — scaling out and back in every few minutes.
- **Stateful components do not autoscale cleanly**; only instances that can be added or dropped freely qualify.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Load genuinely varies** — daily cycles, bursty campaigns, unpredictable growth — not a flat, known number.
- **The component is stateless**, or externalizes its state, so instances are interchangeable and disposable.
- **Provisioning for peak wastes real** budget most of the time, or provisioning for average risks falling over.

### Avoid when
<!--meta polarity=avoid-->

- **Traffic is flat** and predictable enough that a fixed, sized fleet is simpler to run and reason about.
- **The component holds state** that cannot be trivially rebalanced as the instance count changes.
- **Boot time** is so long that new capacity comes too late to help. Do not rely on autoscaling alone: add [Backpressure](../../concurrency/backpressure.md) or [Queue-Based Load Leveling](../resilience/load-leveling.md) to absorb the gap.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Hold a 60% CPU target when instances take 3 minutes to boot.** — A fleet of 10 runs at 60%. Traffic rises 50%, CPU reaches 90%, and the loop asks for 15. For the 3 minutes of boot the fleet runs slow but alive, because the headroom carries the lag. You pay for it in money: the same load fits on 10 instances at 90% but takes 15 at 60%.
- **Scale a queue-fed worker fleet on backlog per worker, not CPU.** — Workers whose job is remote calls sit at low CPU. The backlog grows, and a CPU target never fires. Set the target as queue depth per instance, and use queue age for a step or an alert. Make each claim expire, so a removed worker's job returns to the queue.
- **Raise the bounds on a schedule ahead of a known daily curve.** — Traffic climbs every morning at the same hour. Scheduled scaling lifts the fleet before the rise starts. The capacity is up before the traffic is, and nobody waits through the boot lag. Keep target tracking on as well, because a spike off the schedule still meets the full lag.
- **Drain an instance before scale-in removes it.** — Stop sending the instance new requests, let it finish the ones in progress, then stop it. Scale-in then drops nothing.

### Bad
<!--meta polarity=bad-->

- **Set the target at 90% CPU to save instances.** — The fleet looks cheap until traffic rises 50%. That rise asks 135% of what 10 instances can serve, and new instances need 3 minutes to boot. For those 3 minutes requests queue and fail. A target with no headroom leaves nothing to absorb the lag.
- **Step scaling at 70% CPU with a cooldown shorter than a boot.** — CPU stays high while the first instances boot. The loop adds more than the load needs, CPU drops below the scale-in line, and the loop removes them again. The fleet flaps every few minutes, and each scale-in risks cutting requests in progress. Use target tracking or widen the gap between thresholds, and set the cooldown longer than a boot.
- **Autoscale a tier that keeps user sessions in memory.** — A new instance holds none of the sessions. Removing an instance throws its sessions away, so users are logged out at every scale-in. The instances are not interchangeable, which is what the loop assumes. Move the state to a shared store first, then autoscale.
- **Wait for a spike to peak before scaling out.** — New instances pass the health check, then take full load with cold caches. They slow down and fail, the load lands on the rest, and the failure cascades. Scale earlier with a lower target and a short evaluation period, and shed or queue load while capacity comes up.

## Use cases
<!--meta block=usecases-->

- **A stateless web tier with a daily cycle.** — Busy afternoons and quiet nights mean a peak-sized fleet sits idle most of the day. Let capacity follow the curve, and you stop paying for the peak around the clock.
- **A job runner with a growing backlog.** — Scale on pending jobs per instance, so capacity grows with the backlog. The fleet then holds its latency budget under load instead of letting jobs wait.
- **A fleet that runs user-submitted code.** — Submissions arrive in bursts you cannot plan for, so a schedule will not help. Scale on pending submissions per instance, and let a queue carry the boot lag while new instances come up.
- **A stateless API before a bursty campaign.** — You know the launch hour but not the size of the surge. Raise the minimum before launch, then let target tracking absorb the rest, with headroom or a queue carrying the boot lag.
- **A fleet where someone replaces dead instances by hand.** — An instance dies at night, and the fleet runs short until a person notices. The loop holds a target count, so it replaces a lost or unhealthy instance with no separate repair job.
- **A graphics processing unit (GPU) fleet serving model requests.** — Demand rises and falls through the day, so resize the fleet with it. Check boot time first. If a new instance takes too long to come up, pair the loop with a queue or backpressure to carry the gap.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal target-tracking loop"
interface Metrics { averageCpuPercent: number; instanceCount: number; }
interface InstancePool { scaleOut(n: number): Promise<void>; scaleIn(n: number): Promise<void>; }

function desiredInstances(m: Metrics, targetCpu = 60, min = 2, max = 20): number {
  // How many instances would hold CPU at the target, given current load.
  const desired = Math.ceil((m.averageCpuPercent * m.instanceCount) / targetCpu);
  return Math.min(max, Math.max(min, desired));
}

class Autoscaler {
  private lastScaledAt = 0;
  constructor(private readonly cooldownMs = 5 * 60_000) {}
  // Simplified: one cooldown for both directions, no drain before scaleIn, no step cap (see production-knob-3, -4).

  async tick(pool: InstancePool, metrics: Metrics): Promise<void> {
    if (Date.now() - this.lastScaledAt < this.cooldownMs) return; // still cooling down
    const target = desiredInstances(metrics);
    if (target === metrics.instanceCount) return;
    if (target > metrics.instanceCount) {
      await pool.scaleOut(target - metrics.instanceCount);
    } else {
      await pool.scaleIn(metrics.instanceCount - target);
    }
    this.lastScaledAt = Date.now();
  }
}
```

## In the wild
<!--meta block=wild-->

- **Amazon EC2 Auto Scaling** — Since 2009. Holds desired count between min and max across availability zones via target-tracking, step and scheduled policies, replacing unhealthy instances. {#wild-aws-asg}
- **Kubernetes Horizontal Pod Autoscaler** — v2 API stable since Kubernetes 1.23. Resizes a Deployment's replicas to hold CPU, memory, custom or external metrics at target. {#wild-k8s-hpa}
- **Kubernetes Event-driven Autoscaling (KEDA)** — Graduated 2023. Drives the pod autoscaler from events like queue length or database queries, and scales idle workloads to zero. {#wild-keda}
- **Karpenter** — 1.0 since 2024. Adds nodes when pods cannot be scheduled and removes empty or underused ones. {#wild-karpenter}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Min and max instance count** — The floor that protects baseline availability and the ceiling that caps cost and protects downstream dependencies.
- **Target metric value** — The setpoint the loop holds — target CPU utilization, requests per instance, or queue depth per instance.
- **Cooldown and stabilization window** — How long to wait after a scaling action before acting again, often separate for scale-out and scale-in, to damp flapping. A loop that ignores booting instances needs a scale-out cooldown at least as long as the measured scale-out lag (production-signal-3). A loop that counts them as capacity can scale out again while a spike still rises. Keep the scale-in wait longer, since scale-in is the riskier direction.
- **Scale-in and scale-out rate** — How many instances a single decision may add or remove, bounding how fast the fleet swings.
- **Metric evaluation period** — The window over which the signal is averaged before it is compared to the target.

### Signals to watch
<!--meta polarity=signal-->

- **Scaled metric versus target** — CPU %, requests per instance, or queue depth measured against the setpoint the loop is holding.
- **Instance count over time** — Repeated up-and-down swings in the count reveal flapping.
- **Scale-out lag** — Time from a metric breach to new instances passing health checks and taking traffic.
- **Unfulfilled capacity** — Launch failures or pending, unschedulable instances when the pool cannot grow.

### Failure modes under load
<!--meta polarity=failure-->

- **Flapping** — Each swing cold-starts instances, thrashing caches and connections; the cause is in the trade-offs.
- **Scale-out lag** — Instances boot too slowly to catch a spike. The metric stays breached, and requests queue or drop while capacity is still coming online.
- **Botched scale-in** — Terminating instances without draining connections or in-flight work drops requests.
- **Ceiling or capacity limit hit** — The max is reached, or the provider has no spare capacity. Excess load then queues or fails unless shedding or backpressure is in place. Alert when the count sits at max.

### Readiness checklist
<!--meta polarity=check-->

- Min and max bounds set deliberately — min for baseline, max to protect budget and downstream capacity.
- The scaling metric actually correlates with the real bottleneck, not CPU when the bottleneck is I/O or queue depth.
- Graceful scale-in: connection draining and graceful shutdown honored before termination.
- Cooldown and stabilization tuned to instance boot time so the loop does not chase itself.
- Downstream dependencies — database connections, quotas — can absorb the fleet at its max size.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Cloud Native](../../../themes/cloud-native.md) — Capacity that follows demand instead of a plan {#fluency-cloud-native}
- [Handling Spikes](../../../themes/spike-handling.md) — Add capacity as the surge builds {#fluency-spike-handling}
- [Scalability](../../../themes/scalability.md) — Resize the fleet with demand {#fluency-scalability}
- [Gen AI at Scale](../../../themes/genai-scale.md) — Resize the graphics processing unit (GPU) fleet with demand {#fluency-genai-scale}
- [Workload Composition](../../../themes/workload-composition.md) — Each separated component follows its own signal {#fluency-workload-composition}
- [Scale Units & Stamps](../../../themes/scale-units-and-stamps.md) — Right-size each unit against its own regional demand {#fluency-scale-units-and-stamps}
- [Operating a Live System](../../../themes/operating-a-live-system.md) — The routine change nobody should be making by hand {#fluency-operating-a-live-system}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Queue-Based Load Leveling](../resilience/load-leveling.md) — Level with a queue while capacity catches up
- [Load Balancer](./load-balancer.md) — Balance across the pool autoscaling resizes
- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — Scale on health and load signals
- [Backpressure](../../concurrency/backpressure.md) — Push back while new capacity spins up
- [Load Shedding](../resilience/load-shedding.md) — Scaling out takes minutes; shedding is what keeps the service usable in the meantime
- [Design to Scale Out](../../../principles/scale-out.md) — Autoscaling is this decision made continuously instead of once
- [Container Orchestration](../coordination/container-orchestration.md) — The orchestrator is what actually adds and removes the instances a scaling policy asks for.
- [Compute Resource Consolidation](./compute-resource-consolidation.md) — Colocated tasks inherit one scaling decision, so group them by how they need to grow
- [Geode](./geode.md) — Applies per node, so a regional spike grows one footprint rather than the fleet
- [Containerization](../coordination/containerization.md) — Scale-out only helps as fast as the image pulls.
- [Competing Consumers](../../messaging/competing-consumers.md) — Scale the worker fleet that shares one queue on its backlog

**Requires**

- [Stateless Service](./stateless-service.md) — Scaling out is safe only when the added replicas carry no session state

**Exposed to**

- [Cascading Failure](../../../hazards/cascading-failure.md) — Can fall into cascading failure when new cold instances join under full load and die before warming up

**Demonstrated by**

- [LeetCode](../../../designs/leetcode.md) — the execution fleet is sized elastically to demand rather than provisioned for peak
- [Job Scheduler](../../../designs/job-scheduler.md) — elastic capacity tracking the runs coming due is what holds the 2-second budget under load
- [YouTube](../../../designs/youtube.md) — A worker fleet whose central processing unit (CPU) signal is useless scales on its queue, with queue age as a step trigger

**Implemented by**

- [Compute](../../../capabilities/compute.md) — Every cloud sells this: you supply the metric and the bounds, the platform adds and removes instances.
- [Application Platforms](../../../comparisons/application-platforms.md) — Managed platforms ship this as a setting rather than a control loop you write

<!-- relationships:end -->
