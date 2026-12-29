---
title: Container Orchestration
description: Declare the cluster you want; a control loop keeps it that way
area: distributed-coordination
owner: Oleksandr Derechei
tags: [coordination, lifecycle, resource-management, availability]
status: stable
aliases: [container scheduling, cluster orchestrator, Kubernetes, k8s, container orchestrator, desired-state reconciliation]
solves: [a machine reboots overnight and the services that were on it never come back, deploying a new version means logging into each machine in turn and hoping I did not skip one, traffic doubled and somebody had to start more copies of the service by hand, "every instance gets a new address when it restarts, so callers keep talking to something that is gone", two teams put their services on the same machine and one of them ate all the memory]
asks: [How do I keep three copies of my Docker image running across several hosts and replace any that die?, What kind of tool takes a description of how many copies should run and keeps making reality match it?, What can start my app again on another computer when the one it runs on breaks?, "How should we set readiness probes, liveness probes and memory requests so that the scheduler does not evict healthy pods?"]
---

# Container Orchestration

You declare how many instances of each service should run and how much each may consume. A control loop compares that declaration against what is actually running, and creates, restarts or removes containers until the two agree.

## What it is
<!--meta block=description-->

Placing, spreading and restarting a hundred containers across twenty machines by hand never finishes. With a container orchestrator, such as Kubernetes, you declare a target: three copies of this image, this much memory each. A control loop repeatedly compares that target with reality and acts on the gap. A first deploy, a crash, a scale-up and a rollback are therefore one code path.

## Explained
<!--meta block=explain-->

A container orchestrator lets you write down the cluster you want, such as three copies of the checkout service with 512 megabytes of memory each. A loop compares that with what is running and acts on any gap. Because it checks over and over, a missed event cannot leave the cluster wrong for long. Choose it over a deploy script when placing and replacing copies has become recurring human work. Until then, the orchestrator costs more to run than it saves.

- **Faithful to mistakes** A wrong declaration is enforced too; keep it in version control and review every change.
- **Health checks steer** Keep the check that gates traffic apart from the one that triggers a restart, and tie neither to an outside service.
- **Resource requests** Wrong memory requests strand paid capacity or get processes evicted (killed to free memory); measure them from real load.
- **Stateful services** Databases with stable identity need extra setup: grant them stable names and attached storage explicitly.

**Example.** You declare 3 copies of checkout, each with a readiness check every 5 s that fails after 2 misses and calls the payment database. A machine dies. This setup waits 30 s for a silent machine, its failure timeout, and then the loop starts a replacement, so you page nobody. Later the database slows to 10 s per answer. All 3 copies fail 2 checks in a row, so after 10 s the loop removes every one from traffic, though each was only waiting. Checkout is down for as long as the database stays slow. The fix is a readiness check that tests only the copy itself, and a separate, slower check that restarts it.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a written-down number become running processes? Step 2 decides whether to act, and step 4 decides where. Step 2 gives the same answer whether you asked for more or a machine died, so one loop covers deploy, scale and recovery."
flowchart LR
    Op["Operator"]
    subgraph CP["Control plane"]
        Store[("Desired + observed state")]
        Ctrl["Controller"]
        Sched["Scheduler"]
    end
    Agent["Node agent"]
    App["Service instance"]
    Op -->|"1 declare 3 replicas"| Store
    Ctrl -->|"2 compare desired to observed"| Store
    Ctrl -->|"3 one short, place it"| Sched
    Sched -->|"4 pick a node with room"| Agent
    Agent -->|"5 start container"| App
    Agent -->|"6 report what is running"| Store
```

Steps 2 and 6 are the loop. The controller never learns why the numbers differ, and the node agent never learns what the target is. Each reacts to the changes it watches and also re-checks on a timer. A missed event is therefore corrected on the next pass, and the cluster converges because both keep running. Nothing in the picture holds an event queue. An agent unreachable for a minute rejoins by reporting what it has, not by replaying what it missed.

Step 4 is bin-packing under constraints. The scheduler places each instance on a machine whose free capacity covers what the declaration **requested**. It also obeys any other rule the declaration set: keep these three apart, keep this one near that one, only these machines are eligible. Placement is the moment your requests turn into money, because a request that overstates real usage reserves capacity nobody consumes.

The service abstraction hangs off step 6. The control plane knows which instances exist and which are ready. It can therefore publish a stable name for the healthy set and spread requests across it, as a [load balancer](../routing/load-balancer.md) does. Callers address the service and never the instance. That makes an instance disposable, so the loop can restart, move and replace it without asking anyone.

```mermaid caption="What happens to a rolling update when the new version never becomes ready? Readiness gates every step, so the rollout stalls and v1 keeps serving. Design for that branch, because serving traffic gives no warning of it. The scheduler is left out: it sits between controller and node agent as in the first figure."
sequenceDiagram
    autonumber
    participant Op as Operator
    participant St as State store
    participant Ct as Controller
    participant Nd as Node agent
    participant Ap as New instance
    Op->>St: set image = v2, replicas = 3
    Ct->>St: read desired vs observed
    Ct->>Nd: start one v2 instance
    Nd->>Ap: run container
    alt readiness check passes
        Ap-->>Nd: ready
        Nd-->>St: observed: one v2 ready
        Ct->>Nd: retire one v1 instance
        Note over Ct,Nd: repeat until no v1 remains
    else readiness check never passes
        Nd-->>St: observed: zero v2 ready
        Note over Ct,St: rollout stalls, v1 keeps serving
    end
    Note over Ct,Nd: node lost — observed drops, the same loop places a replacement
```

## Variations
<!--meta block=variations-->

- **[Rolling update](../routing/rolling-deployment.md)** — Raise new instances a few at a time and retire old ones only once the new are ready. It needs no spare cluster. It costs you a window in which both versions serve and any request may hit either. The change has to be compatible in both directions.
- **[Blue-Green Deployment](../routing/blue-green-deployment.md) over two sets** — Run the full new version beside the full old one and prove it. Then move the stable name across in one step. Rollback is moving the name back, which is the fastest recovery any of these strategies offers. You pay double capacity for that service while both sets exist.
- **[Canary Release](../routing/canary-release.md) by replica share** — Point a fraction of live traffic at the new version and widen only if the numbers hold. Splitting by replica count is free but coarse: with four replicas the finest slice is 25%. A smaller share needs weighting at the proxy layer instead.
- **Pull-based reconciliation** — Keep the declaration in version control. An agent inside the cluster reconciles the cluster to the repository, so no build job pushes changes in. Every change is then reviewed, attributable and revertible like code, and no build system needs cluster credentials. The cost is a second loop to understand. With self-healing on, a change applied by hand is silently undone. Without it, the change shows as drift until the next sync.
- **Run-to-completion workloads** — The same loop with a target of "run this once and finish" instead of "keep three alive": batch jobs, migrations, scheduled work. Reconciliation now means retrying a failure up to a bound and knowing when to stop. The parameters that matter are the retry limit and the deadline, not the replica count.
- **[Sidecar](../routing/sidecar.md) injection** — The control plane rewrites each declaration on the way in. It adds a helper container beside every application container, such as a proxy, a log shipper or a credential agent. Teams get the capability without editing anything, but a change that nobody on the team wrote is hard to debug. Count the injected container's own limits in your capacity plan too.
- **Custom resource with its own controller** — Extend the reconcile loop to a resource the platform has never heard of. Register a new declarative type, such as a database cluster, a certificate or a tenant. Then run a controller that watches it and drives the real thing towards the declaration. The operational knowledge that used to live in a runbook becomes code the cluster runs continuously. A failover or a version upgrade is then a field edit, not a procedure. The cost is that you now own a controller. Its reconcile must be idempotent and safe to interrupt, because the process can stop mid-step. A bug in it is applied again on every pass.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **An instance that dies** is replaced with nobody paged, because replacing it is the same act as creating it. This takes seconds for a crashed process. For a lost machine it starts after the failure-detection timeout.
- **Callers reach a stable service** name rather than an address, so instances can move, restart and change in number without a caller changing.
- **Releases become an edit to the declaration**: roll forward, roll back, or run two versions side by side. All three use the mechanism you already use to deploy.
- **Instance count can follow load automatically**, which is where [Autoscaling](../routing/autoscaling.md) plugs in — it moves the declared number and the same loop does the rest.
- **Many services share machines under enforced limits**, so utilization rises and several teams deploy onto the same capacity without negotiating for it.
- **Per-service effort stays roughly flat** as instance count grows, because the work is in writing the declaration rather than carrying it out. Platform operations and debugging still scale with fleet size.

### Cons
<!--meta polarity=con-->

- **The loop enforces a wrong** declaration as faithfully as a right one, and just as fast. A bad configuration reaches every machine in the time a good one would.
- **It is a large piece** of infrastructure with its own failure modes, upgrade cadence and staffing cost. Three services on two machines rarely repay it.
- **Health checks steer the loop**, so a wrong one makes the orchestrator the cause of the outage. It restarts healthy instances, or leaves broken ones in rotation.
- **Resource requests wrong in either direction** cost real money or real reliability. Too high strands capacity you paid for; too low gets processes evicted under pressure.
- **The declaration becomes a second source of truth**. It drifts from what the team believes is running the first time somebody fixes production by hand.
- **Stateful services fight the model**, because an instance the loop may move at any moment is awkward when identity and attached storage matter.
- **Debugging crosses a new layer**: an application symptom now has a scheduling, networking or eviction explanation too. Telling them apart needs someone who knows the platform.
- **The control plane is a shared dependency**, and while it is down, running instances keep serving but nothing is rescheduled, scaled or rolled out.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You run many instances across** more than a handful of machines, and deciding where each one goes has quietly become someone's job.
- **You want a dead instance** replaced in seconds without a human deciding anything.
- **You deploy often enough** that rollout and rollback should be a change to a declaration rather than a runbook someone follows at 2am.
- **Your load varies enough** that instance count should track it instead of being sized for the peak all day.
- **Several teams deploy independently onto shared machines** and you need enforced resource limits between them.
- **You are running** [Microservices](../../architecture/microservices.md) and every service needs the same handful of operational capabilities — placement, health, rollout, a stable address.

### Avoid when
<!--meta polarity=avoid-->

- **You run one or two services** on a couple of machines. The control plane costs more to operate than the work it removes.
- **Nobody owns the platform**. An orchestrator no one upgrades or debugs adds failure modes without adding anyone who can read them.
- **Your workload is a single** long-lived process whose identity and local disk cannot move, and no amount of declaration makes it disposable.
- **The platform you deploy** to already runs containers this way without exposing the loop. You are using the pattern; implementing a second one underneath buys nothing.
- **You need to sequence business steps** that take hours and must be compensated on failure. Use a [Saga](./saga.md) or a workflow engine, because a container scheduler does neither.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Keep the declaration in version control and review every change.** — A reviewed, attributable, revertible change is your only gate against a wrong declaration. With self-healing on, a hand-applied change is silently undone; without it, the change shows as drift until the next sync. Tell the team which before the first incident.
- **Release a risky version as two full sets and move the name.** — You run the new version beside the old one and prove it. Then you point the stable service name at the new set. Rollback is moving the name back, with no rebuild. Both sets cost double capacity, so retire the old set once the new one holds.
- **Set resource requests from measured load before teams share machines.** — Several teams deploy onto the same machines. The scheduler places each copy by the memory it requests. You measure each service under real load and declare that figure. Requests set too high strand capacity you paid for; requests set too low get processes evicted under pressure.

### Bad
<!--meta polarity=bad-->

- **A readiness check that calls the payment database.** — Three checkout copies check every 5 s and fail after 2 misses. Each check calls the payment database. When it slows to 10 s per answer, the loop removes every copy from traffic. Test only the copy itself for readiness, and use a separate, slower check to trigger a restart.
- **An orchestrator for two services on a couple of machines.** — The control plane brings failure modes, upgrades and staffing cost. At this size they outweigh the placement work it removes. With nobody to own it, nobody can read those failures. Use a deploy script until placing and replacing copies becomes recurring human work.
- **Fixing production by hand while the loop is running.** — Someone changes the image in the live cluster by hand to stop an incident. The declaration in version control still names the old image. Under pull-based reconciliation with self-healing on, the loop silently undoes the fix; without it, the next sync does. Change the declaration in version control instead, so the loop enforces your fix.
- **Running two versions side by side with too few copies.** — Splitting traffic by copy count is coarse. With four copies the smallest slice is 25%, so a quarter of users meet the new version at once. The loop applies the declaration immediately, so size the split before you start.

## Use cases
<!--meta block=usecases-->

- **Placement has become someone’s job.** — You run many instances across more than a handful of machines, and a person decides where each one goes. Declare the copies you want, and the scheduler places them. The loop replaces a crashed copy in seconds, and a lost machine’s copies after the failure-detection timeout, with nobody paged.
- **Rollback is a runbook followed at 2am.** — You deploy often, and each release or rollback is a sequence of manual steps. Make it an edit to the declaration instead. Rolling forward, rolling back and running two versions side by side then use the one path you already deploy with.
- **Load swings through the day.** — You size the fleet for the peak and pay for idle copies off-peak. Let autoscaling move the declared count with load, and the same loop starts and stops the copies.
- **Many services need the same operational basics.** — Every service in a microservices system needs placement, health checks, rollout and a stable address. One orchestrator gives all of them those four, so each team writes a declaration rather than its own deploy tooling.
- **A job must run once and stop.** — You run batch jobs, migrations or scheduled work that must finish. A failure is retried up to a bound. Declare a run-to-completion target, and set the retry limit and the deadline, which matter here more than the replica count.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the reconciliation loop, minus the cluster"
type Desired = { service: string; replicas: number; image: string };
type Running = { id: string; service: string; image: string; ready: boolean };

// Starting instances count too, so a version that never gets ready stalls the
// rollout while the old one serves. Simplification: a real controller also adds
// crash-loop backoff. Nothing here knows WHY the numbers differ, so there is
// one path and no event to miss.
const SURGE = 1;   // instances allowed above the declared count

function reconcile(want: Desired, have: Running[], engine: Engine): void {
  const mine = have.filter((i) => i.service === want.service);
  const current = mine.filter((i) => i.image === want.image);
  const stale = mine.filter((i) => i.image !== want.image);
  const spare = mine.filter((i) => i.ready).length > want.replicas;

  // Stop an old instance only if it is not ready, or enough others are.
  const retire = stale.find((i) => !i.ready) ?? (spare ? stale[0] : undefined);
  if (retire) return engine.stop(retire.id);
  if (current.length > want.replicas) {
    return engine.stop((current.find((i) => !i.ready) ?? current[0]).id);
  }
  const room = mine.length < want.replicas + SURGE;
  if (current.length < want.replicas && room) engine.start(want.service, want.image);
}

// One change per pass, forever. Convergence is the loop's job.
setInterval(() => reconcile(readDeclaration(), observeCluster(), engine), 5_000);
```

## In the wild
<!--meta block=wild-->

- **Kubernetes** — 1.0 in 2015; Deployments keep a declared replica count, and kube-scheduler places each pod by its resource requests. {#wild-kubernetes}
- **Amazon Elastic Container Service (ECS)** — Generally available 2015; a service keeps its desired task count running and replaces tasks that stop. {#wild-amazon-ecs}
- **Nomad** — HashiCorp, 2015; one binary runs declarative jobs, scheduling containers and plain executables under the same loop. {#wild-nomad}
- **Docker Swarm mode** — In Docker Engine since 2016, maintained but little adopted beside Kubernetes; `docker service create --replicas 3` declares a count. {#wild-docker-swarm}
- **Argo CD and Flux** — Graduated from the Cloud Native Computing Foundation (CNCF) in 2022; GitOps delivery tools that sync Kubernetes to Git. {#wild-argo-cd}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Replica count** — The declared number of instances per service, and the first dial for both capacity and redundancy. At one replica, every restart and node drain is an outage of that service. A rollout is one too, unless the surge setting lets the new instance start first.
- **Resource requests and limits** — The request is what the scheduler reserves when it places the container. The limit is what the runtime enforces once it runs. Requests too high strand capacity you paid for, and too low puts the instance on a machine that cannot feed it.
- **Readiness and liveness thresholds** — Readiness gates traffic, liveness triggers a restart. Their period, timeout and failure count decide how long a sick instance keeps serving. They also decide how quickly a slow but healthy one is killed.
- **Rolling update surge and unavailability** — Surge is how many instances may exist above the declared count during a rollout. Unavailability is how many may be missing below it. Surge buys rollout speed with temporary capacity; unavailability buys the same speed out of your headroom.
- **Spread and placement constraints** — Some rules force instances of one service apart across machines, racks or zones. Others restrict a workload to eligible machines. Without them the scheduler is free to pack all three replicas onto one machine.
- **Disruption budget** — The minimum instances that must stay available while the platform does voluntary work, such as draining a machine for an upgrade. It stops maintenance from taking a service below that minimum.
- **Termination grace period** — How long a container has between the stop signal and being killed. Too short cuts in-flight requests; too long makes every rollout and every machine drain crawl.

### Signals to watch
<!--meta polarity=signal-->

- **Declared replicas against ready replicas** — Per service, the gap the loop is trying to close. It is the single number that says a rollout is stuck.
- **Container restart count** — Per instance. A restart loop is the liveness check and the application disagreeing about what healthy means.
- **Instances pending placement** — The scheduler telling you no machine has room for the requests you declared. It stays pending indefinitely rather than failing, so nothing alerts unless you watch it.
- **Node resource pressure and eviction events** — Often a sign that requests are set below real use. The machine runs out before the declaration says it should.
- **Rollout age** — How long a service has been part-old and part-new. A rollout that never finishes is the most common silent failure of this pattern.
- **Control-plane latency and error rate** — A slow state store or an overloaded control plane makes reconciliation lag. That is easy to mistake for an application problem.

### Failure modes under load
<!--meta polarity=failure-->

- **Requests set below real usage** — The scheduler fills machines it believes have room, and memory runs out. The pod using most above its request is evicted first. A pod with no request, or one guessed low, goes early, though it may be a bystander.
- **Liveness check served by the request thread pool** — Under load the check times out. The platform then restarts an instance that was healthy but busy. Its load moves to peers that are also busy, so their checks time out too.
- **Readiness that passes before the instance can serve** — The port is open, but configuration or a cache is still loading. The rollout retires old instances too early, so requests reach new ones that fail.
- **All replicas on one machine** — Nothing asked for spread, so the scheduler packed them together. The declared count reads three, and one machine failure takes all three.
- **A rollout stalled half-finished** — Two versions serve indefinitely because nobody noticed the stall. An incompatibility that was acceptable for ten minutes now affects users for a week.
- **Control plane under-provisioned** — Reconciliation lag grows, replacement and scaling fall behind the load that caused them, and every dashboard blames the application instead.

### Readiness checklist
<!--meta polarity=check-->

- Every service declares resource requests measured from real load rather than guessed
- Readiness and liveness are separate checks with different meanings. Each tests only the instance itself, and neither calls a downstream service, even one you own
- Replicas of the same service are spread across failure domains by an explicit rule, not by luck of scheduling
- Rollback has been rehearsed under time pressure, so somebody knows what to run without reading a wiki
- The declaration lives in version control, and a change made directly to the cluster can be detected
- Anything that must not lose all its instances at once during maintenance carries a disruption budget
- Someone owns the platform: upgrades are scheduled, and at least two people can read its failure modes

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Cloud Native](../../../themes/cloud-native.md) — Who decides where it runs and when it restarts {#fluency-cloud-native}
- [Continuous Delivery](../../../themes/continuous-delivery.md) — Roll out by changing declared state {#fluency-continuous-delivery}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — The probe is the signal the control loop reads — a wrong one makes the orchestrator the cause of the outage.
- [Stateless Service](../routing/stateless-service.md) — Reconciliation assumes any instance can be destroyed and replaced, which only holds if it carries no per-client state.
- [Autoscaling](../routing/autoscaling.md) — Scaling is the same control loop with load as its input rather than instance health.
- [Sidecar](../routing/sidecar.md) — Co-scheduling the helper with the service, on one lifecycle, is what makes the sidecar shape practical.
- [Microservices](../../architecture/microservices.md) — The orchestrator earns its complexity at many services and many nodes, which is where this style puts you.
- [Compute Resource Consolidation](../routing/compute-resource-consolidation.md) — The scheduler is what places colocated workloads by their declared resource needs
- [Blue-Green Deployment](../routing/blue-green-deployment.md) — The stable name moves between two full sets; the orchestrator holds both and flips the name.
- [Canary Release](../routing/canary-release.md) — Replica share gives a coarse canary for free; finer slices need proxy weighting.
- [Rolling Deployment](../routing/rolling-deployment.md) — Default rollout: raise new copies, retire old ones once the new are ready
- [Load Balancer](../routing/load-balancer.md) — The stable service name spreads requests across the healthy set
- [Heartbeat](./heartbeat.md) — A silent node agent marks its machine lost and triggers replacement after the failure timeout
- [Service Discovery](../routing/service-discovery.md) — The orchestrator keeps the instance list current for callers

**Alternative to**

- [Application Platforms](../../../comparisons/application-platforms.md) — An application platform is the managed alternative to running the orchestrator yourself

**Requires**

- [Containerization](./containerization.md) — Requires an immutable image to schedule — the orchestrator never builds one

**Often confused with**

- [Workflow Orchestration](./workflow-orchestration.md) — Same word, two jobs: this one reconciles infrastructure state, that one drives business steps through a long-running process.

**Prevents**

- [Noisy Neighbour](../../../hazards/noisy-neighbour.md) — Requests reserve a share of a machine for each container. The runtime enforces its central processing unit (CPU) and memory limits

**Implemented by**

- [Compute](../../../capabilities/compute.md) — Managed Kubernetes is this control loop rented by the hour: you declare the desired state, the service reconciles it.

<!-- relationships:end -->
