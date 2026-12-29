---
title: Circuit Breaker
description: Stops calling a service that is already failing
area: distributed-resilience
owner: Oleksandr Derechei
tags: [resilience, isolation, latency]
status: stable
aliases: [breaker, CB, circuit breaker pattern, fail fast gate, Hystrix]
solves: [my thread pool is exhausted and every request hangs, one failing dependency took down my whole service, we keep hammering a downstream that is already down, a slow downstream is making my own latency explode, retries are making an outage worse instead of better]
asks: [How do I make my app give up on a broken remote API immediately and retry after a pause?, "What is the technique that works like an electrical fuse, cutting off calls after too many errors?", "The other system is broken, so how can my program stop asking it for a while?", "How should I tune the error-rate threshold, open duration and half-open probe for a flaky remote dependency?"]
favourite: true
---

# Circuit Breaker

Stops calling a service that is already failing — so callers fail fast instead of piling on, and the struggling dependency gets room to recover.

## What it is
<!--meta block=description-->

When a service you call stops answering, every call to it waits, holding a thread until your own service has none left. A circuit breaker wraps one dependency and counts failures. Past a threshold it opens, so calls return at once with an error or a fallback, and after a cooldown it lets one trial call test whether the dependency has recovered.

## Explained
<!--meta block=explain-->

A circuit breaker is a gate in front of one dependency. It counts recent failures and, once there are too many, stops sending calls and answers at once from a [fallback](fallback.md), such as a cached value or a plain error. Without it, a slow or dead dependency still costs a full wait per call, so every thread in your service ends up waiting and the healthy parts starve. With it, the failed calls cost a fallback instead of a wait and the sick service gets quiet time to recover. After a cooldown the gate lets one trial call through: if it works, the gate closes again; if not, it stays open. Add it to a plain [timeout](timeout-deadline.md) plus retry once failures are sustained, the dependency slow or down, rather than a passing blip. A timeout bounds one call, while a breaker stops this process making the next call at all and, with shared state, every copy of your service.

- **Thresholds to tune.** They depend on your traffic, so test against a service made slow, not one switched off.
- **Masked degradation.** An open gate hides a half-healthy service, so keep health checks running.
- **Uneven counters.** Per-process counters make each copy learn of an outage alone, so share the state if they must trip together.
- **Rush at cooldown end.** Every caller returns at once, so allow just one trial call.

**Example.** Checkout calls a fraud-check service that answers in 50 ms. Checkout has 200 threads, takes 100 requests a second and times out fraud calls after 1 s. The service slows to 10 s. Without a breaker, 100 requests a second times 1 s ties up about 100 threads and makes every checkout a second slower. A retry per failure, or double the traffic, needs all 200 and the site stalls. With a breaker set to open after 20 failures in 10 s, it opens about 1.2 s after the slowdown and checkout answers in milliseconds again, queuing orders for manual review. That queues about 3,000 orders per 30 s open. Every 30 s one trial call tests the service.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a dead dependency stop costing the caller anything? The gate passes calls through until counted failures cross the threshold, then answers from the fallback until a trial call succeeds."
flowchart LR
    Caller["Your service"]
    subgraph CB["Circuit breaker — one dependency"]
        Gate["Gate: closed, open or half-open"]:::focus
        Count[("Failure count + opened-at")]
    end
    Fallback["Fallback: cached value or error"]
    Dep["Remote dependency"]:::ext
    Caller -->|"1 call"| Gate
    Gate -->|"2 pass through while closed"| Dep
    Dep -->|"3 error or timeout counted"| Count
    Count -->|"4 threshold crossed, open"| Gate
    Gate -->|"5 fail fast, no network"| Fallback
    Gate -->|"6 after cooldown, one trial"| Dep
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What moves a breaker between its three states? A closed breaker counts failures; an open one fails fast; a half-open one lets one trial call test recovery."
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: failures ≥ threshold
    Open --> HalfOpen: after cooldown
    HalfOpen --> Closed: trial succeeds
    HalfOpen --> Open: trial fails
    note right of Closed: calls pass through, failures counted
    note right of Open: calls fail fast, no network attempt
    note right of HalfOpen: one trial call probes recovery
```

## Variations
<!--meta block=variations-->

- **Count-based or time-window** — Trip after N consecutive failures, or after a failure rate (for example over 50% of calls in the last 10 s). Rate-based handles bursty traffic more fairly.
- **Accelerated tripping on an informative error** — Some failures announce themselves. A 429 or a 503 with a retry-after hint says the callee is already shedding load. It also says how long the callee wants to be left alone. Open on the first such response, and hold open for the advertised interval instead of a guessed cooldown. You trust a number the callee chose, so bound it: an absurd hint would keep you open long after the dependency recovered.
- **Half-open trial policies** — Allow a single probe, or a limited number of concurrent trials, before deciding to close. With shared state, a short-lived lease decides who probes: one replica wins it, the rest stay open until the winner reports back.
- **[Fallback](./fallback.md) / degraded answer** — An open breaker can return a cached value, a default, or a queued request instead of a bare error. See [Null Object](../../gof/extra/null-object.md).
- **Per-endpoint or per-dependency** — One breaker per remote host, or a finer breaker per operation. Finer granularity isolates a single bad endpoint without cutting off a whole service.
- **Per-instance or shared state** — Counters and the open flag live in process memory, or in a store every replica reads: a row or key per dependency with an expiry timestamp. Readers must check the timestamp themselves, because store-side expiry can lag: DynamoDB time to live (TTL) deletes an expired row only within a few days. In-process state costs nothing on the call path. Shared state trips the whole fleet on one replica's evidence; the trade-offs name its cost.
- **Who closes the breaker** — Normally the breaker closes itself after a successful probe. Two extensions matter under a tight recovery objective. Let the recovered dependency clear its own open record instead of waiting out a cooldown. Give operators a force-open and force-close, so they can cut off a known-bad dependency or restore a healthy one without a deploy. Both need shared state.
- **Service-agnostic breaker** — One breaker implementation, parameterised by the name of the callee, rather than bespoke breaker code at each call site. It keeps the policy in one reviewable place, so you set the thresholds once instead of guessing them again in every service.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Stops cascades** — One dependency's slowness no longer spreads upward as thread starvation, given a timeout on every wrapped call and a fallback that absorbs the error (see con 4).
- **Fails fast** — frees threads, sockets, and memory that would block.
- **Gives the failing dependency space to recover** — an open breaker stops sending it calls.
- **Its state is a high-signal health metric** for dashboards and alerts.

### Cons
<!--meta polarity=con-->

- **Another stateful component to tune** — bad thresholds cause flapping or false trips.
- **An open breaker can mask a dependency** that is only mildly degraded — pair it with [health checks](./health-endpoint.md), so something still reports on the dependency while nobody is calling it.
- **Where the state lives is a real choice**: in-process breakers trip unevenly across a cluster. Shared state fixes that at the cost of a lookup on the hot path and a dependency of its own.
- **Needs sensible fallbacks**, or "fail fast" just becomes "fail loudly."
- **A single breaker over sharded or cell-based backends** reads one bad partition as total failure. Scope one breaker per shard or endpoint, and pay for the extra state and dashboards.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You call a remote service or resource** that can fail or slow down.
- **Calls to it hold a resource** the rest of your service shares — a thread, a connection, a slot in a pool.
- **You want load shed off a struggling downstream** automatically, without an operator noticing first.

### Avoid when
<!--meta polarity=avoid-->

- **The call is local**, in-process, and cannot fail in this way.
- **Failures are permanent, not transient** — fix the call, do not trip around it.
- **Timeout plus bounded retry suffices**: A [timeout](./timeout-deadline.md) plus a bounded [retry](./retry-backoff.md) already absorbs the blips. Add the breaker once failures are sustained, and [bulkhead](./bulkhead.md) when the shared pool is the problem.

Without it, one dead dependency freezes every caller behind it, the chain reaction named in [cascading failure](../../../hazards/cascading-failure.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Checkout guarding a slow fraud check** — Checkout runs 200 threads at 100 requests a second, and its fraud check slows from 50 ms to 10 s. A breaker set to open after 20 failures in 10 s opens about 1.2 s in. Checkout answers in milliseconds again, and orders queue for manual review until a trial call every 30 s finds the service back.

- **One breaker per vendor in a verification saga** — In [persona verification](../../../designs/persona-identification.md) the ID check and the sanction-list check each get their own breaker. A jammed sanctions list then fails fast on its own while ID verification keeps answering, at the price of one more set of state and dashboards per vendor.

  ```typescript
  // One compartment per vendor: a jammed sanctions list never trips ID verification.
  const idVendor = new SharedBreaker(kv, "idVendor");
  const sanctionsVendor = new SharedBreaker(kv, "sanctionsVendor");
  await idVendor.call(flowId, () => verifyDocument(personaId, deadline));
  await sanctionsVendor.call(flowId, () => screenSanctions(personaId, deadline));
  ```

- **A shared open record with a TTL** — Keep the open flag in a store every replica reads, one record per dependency with an expiry timestamp, as the AWS Step Functions and DynamoDB design does. The whole fleet trips on the evidence of one replica, and the breaker closes once readers see the timestamp pass, with no sweeper; DynamoDB TTL deletes the row only later. Every call pays a lookup on the hot path.

### Bad
<!--meta polarity=bad-->

- **A breaker over a call with no timeout** — The breaker counts failures, but a call that hangs never fails, so the count never rises and every thread still waits on the dead dependency. Bound every wrapped call with a timeout before you put a breaker in front of it.
- **One breaker over a sharded backend** — One bad partition reads as total failure, so the breaker opens and cuts off the healthy shards with it. Scope one breaker per shard or endpoint, and pay for the extra state and the extra dashboards.
- **The fleet probing at once when the cooldown ends** — With trials unlimited, the whole caller pool rushes the dependency the instant the cooldown ends. One that recovered a few seconds ago goes down again. Admit one trial call, or with shared state let one replica win a short-lived probe lease while the rest stay open.
- **Tripping on a permanent failure** — A malformed request or a not-found fails every time, so counting it trips the breaker around a bug rather than an outage. Fix the call, and count only timeouts, connection errors, 5xx and the shedding signals.

## Use cases
<!--meta block=usecases-->

- **A remote call that holds a shared pool slot** — Your service calls a remote service that can fail or slow down. Each call holds a thread, a connection or a pool slot the rest of the service shares. The breaker frees that slot as soon as the dependency is known to be down.
- **Shedding load off a struggling downstream** — You want load taken off a failing dependency without waiting for an operator to notice. An open breaker stops the calls and gives the dependency quiet time to recover.
- **A mesh or gateway applying it outside code** — You run many services and want each one protected without code changes. A [service mesh](../routing/service-mesh.md) applies the breaker in the proxy, as Envoy outlier detection ejects a failing host and returns it to the pool when the ejection time ends, where live traffic tests it.
- **A workflow engine with its retries exhausted** — Your workflow has used up its retries on a callee. Write an open record with an expiry, as the AWS Step Functions design does, and the next run fails fast instead of calling a service known to be down.
- **Breaker state as a health signal** — You need a dashboard or an alert that names the unhealthy dependency directly. Export breaker state and its transitions as metrics, and alert on a breaker that stays open longer than one cooldown.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — checkout to fraud check: the smallest breaker that works, state in this process"
class Breaker {
  private failures = 0;
  private openedAt = 0;
  private probing = false;                                   // true while the one trial call runs
  constructor(private threshold = 5, private cooldownMs = 30_000) {}
  private state(): "closed" | "open" | "half-open" {
    if (this.failures < this.threshold) return "closed";
    return Date.now() - this.openedAt < this.cooldownMs ? "open" : "half-open";
  }

  async call<T>(fn: () => Promise<T>): Promise<T> {
    const state = this.state();
    if (state === "open") throw new DependencyDown();        // fail fast, no network
    if (state === "half-open") {
      if (this.probing) throw new DependencyDown();          // only the first caller probes
      this.probing = true;
    }
    try {
      const result = await fn();
      this.failures = 0;                                     // success closes it
      return result;
    } catch (err) {
      const n = ++this.failures;
      if (n === this.threshold || state === "half-open") this.openedAt = Date.now(); // first opener owns the deadline; only a failed probe restarts it
      throw err;
    } finally { this.probing = false; }
  }
}
await new Breaker().call(() => checkFraud(order, deadline));
```

```typescript summary="TypeScript — production-shaped variant: one breaker per vendor, state in a shared cache"
class SharedBreaker {
  constructor(
    private readonly kv: Kv,          // TTL-capable key-value store, shared by all workers
    private readonly vendor: string,  // "idVendor" | "sanctionsVendor"
    private readonly threshold = 5, private readonly cooldownMs = 30_000,
  ) {}
  private readonly holdMs = this.cooldownMs * 10;  // the open record outlives the cooldown
  private key(s: string) { return `cb:${this.vendor}:${s}`; }
  async call<T>(flowId: string, fn: () => Promise<T>): Promise<T> {
    const state = await this.state(flowId);
    if (state === "open") throw new VendorUnavailable(this.vendor); // fail fast
    try {
      const result = await fn();
      if (state === "half-open")      // a passed probe closes the breaker for everyone
        await Promise.all(["open", "failures", "probe"].map(s => this.kv.del(this.key(s))));
      return result;                  // a closed-state success costs only the lookup
    } catch (err) {
      if (state === "half-open") {
        await this.kv.set(this.key("open"), String(Date.now()), this.holdMs); // a failed probe restarts the cooldown
        throw err;
      }
      const failures = await this.kv.incr(this.key("failures"), this.cooldownMs); // count expires with the window
      if (failures >= this.threshold) await this.kv.setIfAbsent(this.key("open"), String(Date.now()), this.holdMs); // first opener owns the deadline
      throw err;
    }
  }
  private async state(flowId: string): Promise<"closed" | "open" | "half-open"> {
    const openedAt = await this.kv.get(this.key("open"));
    if (!openedAt) return "closed";
    if (Date.now() - Number(openedAt) < this.cooldownMs) return "open";
    // Exactly one replica wins the probe lease and goes half-open. The rest stay
    // open, so a recovering vendor sees one request instead of the whole fleet.
    const won = await this.kv.setIfAbsent(this.key("probe"), flowId, this.cooldownMs);
    return won ? "half-open" : "open";
  }
}
// One compartment per vendor: a jammed sanctions list never trips ID verification.
await new SharedBreaker(kv, "idVendor").call(flowId, () => verifyDocument(personaId, deadline));
```

## In the wild
<!--meta block=wild-->

- **opossum** — Node.js library, active under the nodeshift project; wraps an async function and trips on an error percentage over a rolling window. {#wild-opossum}
- **AWS Step Functions + DynamoDB** — AWS Prescriptive Guidance; a workflow fails fast while an unexpired CircuitStatus record exists, and TTL cleans up expired rows later. {#wild-aws-step-functions}
- **Resilience4j** — Java default since Netflix put Hystrix in maintenance in 2018; its CircuitBreaker trips on failure or slow-call rate over a count or time window. {#wild-resilience4j}
- **Envoy** — Outlier detection ejects a host after consecutive 5xx or gateway failures and returns it after the ejection time; its circuit_breakers setting only caps concurrency. {#wild-envoy}
- **Polly** — The resilience library for C#; since v8 (2023) its circuit-breaker strategy trips on a failure ratio and composes in a pipeline with retry and timeout. {#wild-polly}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Failure threshold** — The count of consecutive failures, or the failure-rate percentage over the window, at which the breaker opens (Resilience4j failureRateThreshold, Hystrix and opossum errorThresholdPercentage, Polly FailureRatio).
- **Rolling window and minimum volume** — How many calls or how much time failures are measured over. Also the minimum call count before a rate means anything (Resilience4j slidingWindowSize and minimumNumberOfCalls, opossum rollingCountTimeout split into rollingCountBuckets and volumeThreshold, Polly SamplingDuration and MinimumThroughput, Hystrix requestVolumeThreshold).
- **Open-state duration (cooldown)** — How long the breaker stays open before it admits a probe (Resilience4j waitDurationInOpenState, opossum resetTimeout, Polly BreakDuration, Hystrix sleepWindowInMilliseconds; Envoy base_ejection_time, multiplied by repeat ejections). Size it from the dependency's observed recovery time, not from a round number.
- **Half-open trial count** — How many probe calls are admitted while half-open before the breaker decides to close or re-open (Resilience4j permittedNumberOfCallsInHalfOpenState).
- **What counts as a failure** — Which exceptions and timeouts increment the counter. Also whether a call slower than a latency threshold counts even when it returns (Resilience4j slowCallDurationThreshold and slowCallRateThreshold; opossum counts a call past its timeout as a failure). Exclude errors that blame the caller (malformed request, not found); count timeouts, connection errors, 5xx and shedding signals such as a 429 or a 503 with a retry-after hint.
- **Where the state lives** — In-process counters, or a shared record per dependency that expires on its own. See the variations for the two forms.
- **Ejection cap in a mesh** — Envoy max_ejection_percent caps the share of a cluster's hosts outlier detection may eject at once, so the proxy cannot empty the pool.

### Signals to watch
<!--meta polarity=signal-->

- **Breaker state and transitions** — Closed, open or half-open per dependency, plus the open and close events (opossum emits open, halfOpen and close). An open breaker names the unhealthy dependency directly.
- **Failure or slow-call rate in the window** — The measured percentage the trip decision reads, next to the threshold it is compared against.
- **Fast-failed call count** — Calls rejected while the breaker is open — the load shed off the downstream, and the volume of user-facing errors that have no downstream request behind them.
- **Probe outcomes** — How many half-open trials closed the breaker versus re-opened it. Repeated re-opens mean the cooldown is shorter than the dependency actually needs.

### Failure modes under load
<!--meta polarity=failure-->

- **Threshold-induced flapping** — Thresholds set too tight make the breaker oscillate open and closed under marginal load, so it adds failures instead of preventing them.
- **Cooldown that never expires** — Concurrent callers each push the expiry out as they fail, so the open window is renewed faster than it elapses and the probe never fires. The first failure to open the breaker owns the deadline; the rest must read it, not rewrite it.
- **Per-instance state divergence** — With in-process breakers every replica must fail enough times on its own to learn the dependency is down. The fleet trips at different moments, so load on the downstream stays uncoordinated.
- **Thundering herd at half-open** — With trials unlimited, the instant the cooldown ends the whole caller pool rushes a dependency that has recovered for a few seconds at most.
- **Never trips on a quiet endpoint** — A minimum-volume window set too high means a low-traffic endpoint never accumulates the calls to trip, and the breaker sits there doing nothing through an outage.

### Readiness checklist
<!--meta polarity=check-->

- Thresholds were tested against a slow dependency, not a stopped one
- Every call the breaker wraps is bounded by a timeout
- Each breaker covers one dependency or endpoint
- The open state has a fallback whose user-visible behaviour someone approved, and that path runs in tests rather than first in an outage
- Breaker state and its transitions are exported as metrics, with an alert on a breaker that stays open longer than one cooldown
- Fast-failed calls are logged as rejections, so a user-facing error with no downstream request behind it is explainable
- Operators can force a breaker open or closed without a deploy

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Resilience](../../../themes/resilience.md) — Stop hammering a failing dependency so the system degrades gracefully. {#fluency-resilience}
- [Handling Spikes](../../../themes/spike-handling.md) — Fail fast when a downstream is saturated, instead of queueing forever. {#fluency-spike-handling}
- [Observability](../../../themes/observability.md) — Breaker state (open/closed) is a first-class health signal. {#fluency-observability}
- [Microservices Design](../../../themes/microservices-design.md) — Stop calling a dependency that is already failing {#fluency-microservices-design}
- [Health Modeling](../../../themes/health-modeling.md) — State that already names the failing dependency {#fluency-health-modeling}

<!-- fluency:end -->

## Check yourself
<!--meta block=selfcheck-->

> **Why trip on an error rate over a window rather than on one failure?**
>
> One slow call is noise, and a single trip would flap the breaker; the cost is thresholds you must tune, see [con 1](circuit-breaker.md#tradeoffs-con-1).

> **What can an open breaker hide, and what do you pair it with?**
>
> It stops traffic, so a mildly degraded dependency goes unobserved; a health check keeps reporting on it, see [con 2](circuit-breaker.md#tradeoffs-con-2).

> **Why is failing fast not enough on its own?**
>
> Without a fallback, fail fast just becomes failing loudly to the caller, see [con 4](circuit-breaker.md#tradeoffs-con-4).

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Fallacies of Distributed Computing](../../../principles/fallacies-of-distributed-computing.md) — The fallacies list what the breaker guards against
- [Retry with Backoff](./retry-backoff.md) — Retry transient errors; trip the breaker on sustained ones
- [Bulkhead](./bulkhead.md) — Isolate the pool, then stop calling it when it's failing.
- [Health Endpoint Monitoring](./health-endpoint.md) — Health signals inform and corroborate breaker state.
- [Ambassador](../routing/ambassador.md) — An ambassador can trip the breaker in the proxy, so no service codes it
- [API Gateway](../routing/api-gateway.md) — The gateway is where per-backend breakers usually sit
- [Fail Fast](../../../principles/fail-fast.md) — Fails calls immediately rather than queueing on a dead dependency
- [Service Mesh](../routing/service-mesh.md) — A mesh applies it in the proxy, out of the application's hands
- [Design for Self-Healing](../../../principles/self-healing.md) — Tripping the circuit is recovery the system performs on itself
- [Fault Injection](./fault-injection.md) — Its threshold is guesswork until a deliberate fault exercises it
- [Messaging Bridge](../../messaging/messaging-bridge.md) — Stops a bridge condemning healthy messages when the far broker is simply down
- [Service Discovery](../routing/service-discovery.md) — Guards calls to an instance that discovery still believes in
- [Fallback](./fallback.md) — An open breaker answers from a fallback, such as a cached value or a default.
- [Null Object](../../gof/extra/null-object.md) — Open breaker can answer with a do-nothing stand-in
- [Microservices](../../architecture/microservices.md) — Needed wherever services call each other over a network.
- [Hedged Request](./hedged-request.md) — A breaker covers failing calls; hedging covers late ones

**Requires**

- [Timeout / Deadline](./timeout-deadline.md) — You can't trip on slowness without bounding how long a call may take.

**Often confused with**

- [Load Shedding](./load-shedding.md) — The breaker guards a caller against a sick callee; shedding guards a server against its own saturation.
- [Rate Limiter](./rate-limiter.md) — A breaker stops calls to a failing dependency; a limiter caps a caller's rate.

**Prevents**

- [Retry Storm](../../../hazards/retry-storm.md) — Failing fast beats a longer backoff against a dead service
- [Cascading Failure](../../../hazards/cascading-failure.md) — Prevents the chain reaction that ends in a total outage
- [Connection-Pool Exhaustion](../../../hazards/connection-pool-exhaustion.md) — Stops new calls to a slow dependency from taking slots in a shared pool
- [Metastable Failure](../../../hazards/metastable-failure.md) — Stopping calls to an overloaded dependency lets it escape a sustained overload.

**Exposed to**

- [Thundering Herd](../../../hazards/thundering-herd.md) — Can fall into thundering herd when a fleet shares one cooldown, so every half-open trial call lands in the same instant

**Demonstrated by**

- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — a breaker whose state is shared on purpose, one Postgres row per vendor, so tasks behind an open breaker are unclaimable

**Implemented by**

- [Networking](../../../capabilities/networking.md) — A mesh applies the breaker in the proxy, so every service gets it without code changes.

<!-- relationships:end -->
