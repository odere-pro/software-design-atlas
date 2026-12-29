---
title: Health Endpoint Monitoring
description: Exposes a route that reports whether a service is healthy
area: distributed-resilience
owner: Oleksandr Derechei
tags: [observability, load-balancing, availability]
status: stable
aliases: [health check, healthcheck, health check api, liveness probe, readiness probe, health probe, healthz]
solves: [the load balancer keeps sending traffic to an instance that cannot serve it, the process is up and listening but every request it takes fails, my pod gets restarted while it is still warming up its cache, we only find out a node is broken when customers start complaining, a deploy rolled traffic onto instances that were not ready yet and dropped requests]
asks: [How do I tell my orchestrator when a container needs restarting and when it should just get no traffic?, What is the special URL called that a service exposes so machines can ask whether it is okay?, How can another computer ask my app if it is working right now?, "Should a database outage fail liveness or only readiness, so the orchestrator does not restart every replica at once?"]
---

# Health Endpoint Monitoring

Exposes a lightweight route, `/health` or `/ready`, that a service answers honestly about its own state. Load balancers, orchestrators and on-call engineers can then tell a working instance from one that only listens.

## What it is
<!--meta block=description-->

A load balancer or orchestrator outside a process cannot tell whether that process can still serve requests. An open port proves only that something is listening. A health endpoint is a route that answers that question for machines, cheaply and fast. Two checks matter: liveness says restart it, and readiness says stop sending it traffic.

## Explained
<!--meta block=explain-->

A health endpoint is a web address your service answers only for machines. A [load balancer](../routing/load-balancer.md) or an orchestrator can ask it whether the service is working. An orchestrator is the tool that starts, stops and restarts copies of your service. The endpoint replies fast and cheaply, with a bare 200 or a short summary. Without it, the platform guesses from an open port and sends users to copies that will fail them. Ask two questions. Liveness asks whether the process works at all, and a no means restart it. Readiness asks whether it should get traffic now, and a no means route around it and leave it running. A copy that is warming its cache can be alive but not ready. Merging the two questions turns a short dependency failure into a restart storm. Choose it over watching ports or CPU when an independent instance sits behind a router that must decide where traffic goes.

- **Deep checks cascade.** Calling every dependency can overload them, so give each call a short timeout and cache the answer.
- **False alarms.** A minor dependency that stays down past the failure threshold pulls a healthy copy out. Check only what the request path needs.
- **Leaks internals.** A detailed answer exposes your topology, so keep it off the public network.

**Example.** Three copies of a service sit behind a load balancer. Each checks the database with a 1 s timeout every 10 s, and the platform restarts a copy after 3 failed liveness checks. The database goes down for 40 s and a restart takes 60 s. If one check serves both questions, all three copies fail 3 checks by 30 s and restart together. The site then stays down until 90 s. With readiness separate, the database check only removes the copies from rotation. Liveness still passes and nothing restarts. Traffic returns within 10 s of the database coming back, by 50 s. The pool is still empty until then, and you maintain one more route.

## How it works
<!--meta block=structure-->

```mermaid caption="How do two machines outside the process decide what to do with it? The orchestrator polls liveness and learns whether to restart; the load balancer polls readiness and learns whether to send the next request here."
flowchart LR
    Orch["Orchestrator"]:::ext
    LB["Load balancer"]:::ext
    Client["Client traffic"]:::ext
    subgraph Inst["One service instance"]
        Live["/healthz — liveness"]
        Ready["/readyz — readiness"]
        App["Request handler"]
    end
    DB[("Database")]:::ext
    Orch -->|"1 poll liveness"| Live
    Live -->|"2 answer 200, process alive"| Orch
    LB -->|"3 poll readiness"| Ready
    Ready -->|"4 ping under a timeout"| DB
    Ready -->|"5 answer 200, take traffic"| LB
    Client -->|"6 request"| LB
    LB -->|"7 route to a ready instance"| App
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How do readiness polls decide whether the load balancer keeps routing to an instance or pulls it out? On each poll the instance pings its dependency under a timeout and answers 200 or 503. Only a set number of failures in a row removes it. Liveness never checks the dependency, so a database failure reroutes and never restarts."
sequenceDiagram
    autonumber
    participant LB as Load balancer
    participant S as Service instance
    participant Dep as Database
    LB->>S: GET /readyz
    S->>Dep: ping under a timeout
    alt database answers in time
        Dep-->>S: ok
        S-->>LB: 200 ready
        LB->>LB: keep instance in rotation
    else database times out
        Dep--xS: timeout
        S-->>LB: 503 not ready
        LB->>LB: count the failure, remove instance at the threshold
        Note over S: /healthz still answers 200, so nothing restarts
    end
```

## Variations
<!--meta block=variations-->

- **Liveness versus readiness probes** — Two separate routes with different consequences. Repeated liveness failures restart the process, and repeated readiness failures pull it out of rotation. Liveness checks only the process itself, never a dependency; dependency checks belong in readiness.
- **Shallow versus deep checks** — A shallow check confirms the process can respond at all; a deep check also pings its own dependencies. Deep checks catch more, but can themselves cascade if every instance hammers the same downstream at once.
- **Evaluate on a timer, serve the stored verdict** — Decouple evaluating health from answering about it. A background task re-checks the dependencies on its own interval and caches the verdict, and the route returns the last one. Downstream load is then set by the interval and the instance count, not by how often the route is probed. This limits the cascade that a deep check can cause. The cost is staleness of up to one interval, which also sets the floor on detection time.
- **Startup probe / grace period** — A separate, more lenient check during boot. It keeps liveness from killing a slow-starting instance that cannot answer yet.
- **Aggregated dependency health** — The response body lists each dependency's status individually, so on-call engineers get a diagnosis, not just a single pass/fail bit.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Gives orchestrators and load balancers a real signal** instead of guessing from an open socket.
- **A shallow or cached check is cheap enough to poll** every few seconds.
- **Separating liveness from readiness** lets each control loop react the right way — restart versus reroute.
- **Doubles as an operational tool** — curl it during an incident and see what the orchestrator sees.

### Cons
<!--meta polarity=con-->

- **A deep check that pings every dependency** costs one call per dependency, per instance, per poll. It can itself become a [cascading failure](../../../hazards/cascading-failure.md) under load.
- **False negatives**: the process responds fine while a critical path it does not check is silently broken.
- **False positives**: a nonessential dependency that stays down past the failure threshold fails readiness and pulls a healthy instance out of rotation.
- **Another endpoint to secure** — unauthenticated deep checks can leak internal topology to anyone who asks.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Something external** — a load balancer, orchestrator, or deploy pipeline — needs to know if an instance can take traffic.
- **You run behind a container platform** that expects liveness and readiness probes to manage restarts and rollout.
- **On-call engineers need one fast, standard place** to check an instance's status during an incident.

### Avoid when
<!--meta polarity=avoid-->

- **No independent lifecycle exists to probe** — a short-lived batch job has nothing to route around.
- **The check itself calls flaky dependencies** with no timeout of its own.
- **A single instance has no load balancer or orchestrator in front of it** — nothing yet acts on the signal.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Keep the database check in readiness only** — Three copies sit behind a load balancer, and the database goes down for 40 s. Readiness fails, so the copies leave rotation, while liveness checks only the process and keeps passing. Nothing restarts, and traffic returns within 10 s of the database coming back. The pool is still empty for the outage, but you skip a 60 s restart on every copy.

- **Check dependencies on a timer and serve the stored verdict** — A background task pings the database every 10 s. It uses a 1 s timeout and caches the answer. The route returns that answer, so downstream load depends on the interval and the instance count, not on how often anyone probes. You accept a verdict up to one interval stale.

  ```typescript
  let ready = false;
  setInterval(async () => {
    ready = await pingDb({ timeoutMs: 1000 }).catch(() => false);
  }, 10_000);

  app.get("/live", (_req, res) => res.status(200).end());
  app.get("/ready", (_req, res) => res.status(ready ? 200 : 503).end());
  ```

- **Give a slow boot its own startup check** — A copy warms its cache before it opens its port. It cannot answer any probe until boot finishes. A separate startup check, allowed longer than the slowest boot, holds liveness off until then. Without it, liveness fails during boot, and the platform restarts the copy in a loop.

- **List each dependency for on-call, on the internal network** — The response body names each dependency and its status. An on-call engineer who calls the route during an incident sees what the orchestrator sees and which part failed. You keep this detailed route off the public network, because the breakdown maps your internal topology.

### Bad
<!--meta polarity=bad-->

- **One check answers both liveness and readiness** — Each copy checks the database every 10 s, and three failures trigger a restart. The database goes down for 40 s, so all three copies fail by 30 s and restart together. A restart takes 60 s, so the site stays down until 90 s instead of recovering at 50 s. A short dependency outage has become a restart storm.
- **A deep check calls every dependency with no timeout** — Every instance pings every downstream on every poll. Each probe adds one call per dependency. Under load the probes pile onto a struggling dependency and hang with it. The health check becomes one more failure point and spreads the outage it was meant to report.
- **Readiness fails on a minor dependency** — Readiness checks a nonessential dependency that the request path does not need. When it stays down past the failure threshold, the check pulls a healthy instance out of rotation. Check only what serving a request needs, or users lose capacity for a fault that never touched them.
- **A shallow check is the only check** — The route returns 200 whenever the process can respond. A critical path that it does not test is broken. The load balancer keeps sending users to the copy, and every request on that path fails. A 200 from the process alone tells the router nothing about whether requests succeed.

## Use cases
<!--meta block=usecases-->

- **Running on a container platform** — The platform expects liveness and readiness probes to drive restarts and rollouts. Expose both, so it restarts a hung process and routes around a copy that is still warming up.
- **Several copies behind a load balancer** — The load balancer has to choose where each request goes. A readiness route lets it drop a failing copy from the pool instead of guessing from an open port.
- **Diagnosing an incident on call** — You need one fast, standard place to see an instance's status. Calling the health route shows the same verdict the orchestrator acts on, before you read any code.
- **Gating each step of a rollout** — A deploy pipeline sends a new version to a few instances first. It holds the next step until their readiness passes, so a copy that cannot take traffic never serves users. Readiness proves only what it checks, so still measure the canary's real requests.
- **Keeping a service registry current** — Instances register themselves, and callers look them up. The registry reads each health route to decide which instances stay in rotation, so callers stop reaching dead ones.
- **Promoting a standby** — A primary and a standby run side by side. Repeated failed checks on the primary, past a set count, trigger promotion, so the switch needs no human. Check only what the primary itself needs, or an outage of a minor dependency promotes the standby for no reason.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — separate liveness and readiness routes"
let ready = false;
let verdict = { ok: false, db: "unknown" }; // last evaluation, served as-is
export function markReady() { ready = true; } // called once boot finishes

// Evaluate on a timer: load on the db is set by this interval and the instance count, not the probe rate
setInterval(async () => {
  try {
    await withTimeout(db.ping(), 500); // tune per dependency, well below the 5 s interval; the probe timeout bounds only the cached reply
    verdict = { ok: true, db: "up" };
  } catch {
    verdict = { ok: false, db: "down" };
  }
}, 5000); // staleness is up to one interval

// Liveness: the process only, never a dependency
app.get("/healthz", (_req, res) => { res.status(200).json({ status: "ok" }); });

// Readiness: return the cached verdict
app.get("/readyz", (_req, res) => {
  if (!ready) return res.status(503).json({ status: "starting" });
  res.status(verdict.ok ? 200 : 503).json({ status: verdict.ok ? "ok" : "degraded", db: verdict.db });
});
```

## In the wild
<!--meta block=wild-->

- **Kubernetes** — Liveness restarts the container, and readiness removes its Pod from Service endpoints. Startup probes, stable since 1.20 (2020), hold both off. {#wild-kubernetes}
- **Spring Boot Actuator** — Since 2.3 (2020), separate liveness and readiness health groups map onto Kubernetes probes; HealthIndicator beans roll up into /actuator/health. {#wild-spring-boot-actuator}
- **AWS Elastic Load Balancing** — Application Load Balancer (2016) polls a health-check path. It stops routing to a target after consecutive failures. {#wild-aws-elb}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Probe period** — How often the endpoint is polled (periodSeconds) — frequent enough to react, sparse enough not to load the service.
- **Failure and success thresholds** — Consecutive failures before an instance is acted on and successes before it is restored (failureThreshold, successThreshold), the anti-flap dials. Time to act is periodSeconds times failureThreshold; keep timeoutSeconds below periodSeconds and above the dependency's slowest normal reply.
- **Probe timeout** — How long the prober waits for a reply (timeoutSeconds); a late reply counts as a failure. It does not cancel a dependency call inside the endpoint, so give each call its own shorter timeout.
- **Startup grace** — An initial delay or dedicated startup probe (initialDelaySeconds, startupProbe) so a slow-booting instance is not killed before it has warmed up.
- **Check depth** — A tcpSocket probe proves only that the port is open; an httpGet, grpc or exec probe runs your own check.

### Signals to watch
<!--meta polarity=signal-->

- **Probe failure rate** — Fraction of health checks failing per instance — the raw signal the orchestrator and load balancer act on.
- **Health check latency** — How long the endpoint takes to answer; a deep check that is slowing is a leading indicator of dependency trouble.
- **Restart / eviction churn** — Restarts driven by liveness failures and instances pulled from rotation by readiness — spikes reveal misconfigured thresholds.

### Failure modes under load
<!--meta polarity=failure-->

- **Deep-check cascade** — A check that pings a shared downstream, run by every instance at once, amplifies load and can fail the whole fleet together.
- **Liveness restart storm** — Liveness that checks a dependency restarts healthy processes when that dependency fails. Readiness should make that check, because it only reroutes.
- **Unbounded check hangs** — A dependency call with no timeout keeps running in the endpoint after the prober gives up. The pending calls pile up, and the health check becomes another failure point.
- **Correlated readiness flip** — When readiness checks a non-critical shared dependency, its outage fails the entire fleet at once. A Kubernetes Service is then left with no ready endpoints. An Application Load Balancer fails open: with every target unhealthy, it routes to all of them.

### Readiness checklist
<!--meta polarity=check-->

- Separate liveness from readiness so a dependency failure reroutes rather than restarts.
- Bound every dependency call inside the endpoint with its own timeout.
- Set thresholds and period so a single brief failure does not pull an instance out.
- Give slow-starting instances a startup probe or initial delay.
- Keep readiness off non-critical dependencies that could evict the whole fleet at once.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Twelve-Factor](../../../themes/twelve-factor.md) — Readiness as a signal, not an inference {#fluency-twelve-factor}
- [Observability](../../../themes/observability.md) — Report liveness and readiness {#fluency-observability}
- [Resilience](../../../themes/resilience.md) — Route around unhealthy instances {#fluency-resilience}
- [Microservices Design](../../../themes/microservices-design.md) — Tell the platform which instances can take traffic {#fluency-microservices-design}
- [Continuous Delivery](../../../themes/continuous-delivery.md) — Gate each rollout step on real readiness {#fluency-continuous-delivery}
- [Workload Composition](../../../themes/workload-composition.md) — Every piece answers for itself {#fluency-workload-composition}
- [Global Traffic & Ingress](../../../themes/global-traffic-and-ingress.md) — Tell the router which regions can still serve {#fluency-global-traffic-and-ingress}
- [Health Modeling](../../../themes/health-modeling.md) — Publish the rolled-up verdict where a router reads it {#fluency-health-modeling}
- [Operating a Live System](../../../themes/operating-a-live-system.md) — Drain a region deliberately, without touching the router {#fluency-operating-a-live-system}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Circuit Breaker](./circuit-breaker.md) — Health signals inform breaker state
- [Blue-Green Deployment](../routing/blue-green-deployment.md) — A readiness route tells the router when a new copy can take traffic
- [Sidecar](../routing/sidecar.md) — A sidecar exposes its own health route to the orchestrator
- [Autoscaling](../routing/autoscaling.md) — Scale on health and load signals
- [Design for Self-Healing](../../../principles/self-healing.md) — A health signal is what lets a platform restart or reroute without a human
- [Analyse Failure Modes](../../../principles/failure-mode-analysis.md) — The analysis decides what a health signal has to cover
- [Design for Operations](../../../principles/design-for-operations.md) — The endpoint answers the operator's first question without a code read
- [Deployment Stamp](../routing/deployment-stamp.md) — One aggregate endpoint can report the health of an entire stamp
- [Canary Release](../routing/canary-release.md) — Health reporting keeps a bad candidate from serving while it is measured
- [Fault Injection](./fault-injection.md) — A deliberate fault is what proves the probe reports dependency health rather than liveness
- [Distributed Tracing](./distributed-tracing.md) — A health endpoint says whether an instance works; a trace says where the time went. An incident usually needs both
- [Container Orchestration](../coordination/container-orchestration.md) — Something has to act on the verdict; the reconciliation loop is what restarts or removes the instance.
- [Failover](../coordination/failover.md) — A failing health check can be the signal that triggers promotion of a standby.
- [Timeout / Deadline](./timeout-deadline.md) — Bounds every dependency call inside the check
- [Regions & Availability](../../../capabilities/regions.md) — Failover scope decides what the check must cover
- [Rolling Deployment](../routing/rolling-deployment.md) — A rolling deployment gates every batch on this check
- [Geode](../routing/geode.md) — A geode's edge tier probes it to steer traffic
- [Stateless Service](../routing/stateless-service.md) — Safe to eject an instance only when it holds no client state.

**Enables**

- [Load Balancer](../routing/load-balancer.md) — Load balancers route only to healthy instances
- [Compute](../../../capabilities/compute.md) — Managed compute needs a probe to act on; without one it cannot tell hung from healthy.
- [Service Discovery](../routing/service-discovery.md) — What a registry consumes to decide which instances stay in rotation

**Often confused with**

- [Heartbeat](../coordination/heartbeat.md) — A health endpoint is polled and tests readiness, where a heartbeat is pushed and shows only liveness.

**Exposed to**

- [Cascading Failure](../../../hazards/cascading-failure.md) — Can fall into cascading failure when evicting a node for failing a health check shifts its load onto the rest

**Implemented by**

- [Observability Platform](../../../capabilities/observability-platform.md) — Synthetic checks are the monitor half: they call the endpoint on a schedule and alert on failure.
- [Networking](../../../capabilities/networking.md) — A layer-7 load balancer's target-group health checks poll the endpoint and stop routing to failing targets

<!-- relationships:end -->
