---
title: Service Mesh
description: Moves service-to-service networking into a managed proxy layer
area: distributed-routing
owner: Oleksandr Derechei
tags: [routing, load-balancing, authentication]
status: stable
aliases: [sidecar proxy mesh, east-west traffic management, mTLS between services, data plane and control plane, Istio-style mesh]
solves: ["every microservice reimplements retries, timeouts and TLS in a slightly different way", I want encryption and identity between all our services without editing thirty codebases, we have no consistent view of latency and traffic between our hundreds of services, rolling out a canary means writing custom routing logic in every service, our services are in five languages and each one reinvents the same networking boilerplate]
asks: ["How do I apply the same retry, timeout and certificate rules to all internal calls without changing application code?", What is the infrastructure called where a small helper beside each app carries its network calls and is steered centrally?, We have hundreds of small programs talking to each other; how can we secure all those calls in one place?, Is a network proxy per pod worth the extra latency and memory for fleet-wide mutual TLS and traffic splitting?]
---

# Service Mesh

Lifts mutual Transport Layer Security (TLS), retries, load balancing and telemetry out of every service into proxies beside them, programmed by a central control plane.

## What it is
<!--meta block=description-->

A service mesh is an infrastructure layer that takes over communication between services. A data plane of proxies carries all traffic, classically a [sidecar](./sidecar.md) beside every instance, though node-level and proxyless forms exist. A control plane configures them without touching a packet. It moves mutual TLS, retries, timeouts, load balancing and metrics out of the application into one policy applied across the fleet in any language. The control plane can restart without stopping traffic already flowing.

## Explained
<!--meta block=explain-->

In its classic form, a service mesh puts a proxy beside every service instance to carry all of its traffic. A control plane configures those proxies and never touches a request itself. Retries, encryption and metrics then behave the same in every service with no code change. Without it, you write a networking library once per language and redeploy every service whenever the library changes. Or each team builds its own, and the libraries drift apart. Choose it over a library, or over proxies that each team configures by hand, once a large fleet needs central traffic policy. That policy covers canary splits, fault injection, mutual TLS (both sides prove who they are) and service identity, across teams that never deploy together.

- **Operating load.** You run, secure and upgrade a control plane and a proxy per instance, so adopt it only when the shared work outweighs that.
- **Hop overhead.** Two extra hops per call and memory per instance add up, so measure your hottest path first.
- **Harder diagnosis.** In every incident the proxy can be the cause, so keep proxy metrics beside the application's.
- **Central blast radius.** One bad policy pushed centrally can stop all traffic, so roll policy out to a small share first.

**Example.** A fleet has 300 instances, each with a proxy using 100 megabytes, so the mesh holds 30 gigabytes. Assume each proxy adds 1 ms, so a call costs 2 ms, and a request that makes 4 calls costs 8 ms more. In return, the mesh rotates every certificate with no code in any service and no redeploy. A policy that denies all traffic would hit all 300 instances at once, so you push it to 5% first, 15 instances. You catch it there, not in a full outage, if an error-rate alert watches them and you can revert at once.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one policy edit take hold on every service without redeploying any of them? The control plane pushes config to the proxies out of band (2, 3) and then stays out of the way. Every request crosses two proxies (4–6), which is where both the mutual TLS and the extra hop come from."
flowchart TB
    Desired[("Routes, policy, workload identity")]
    CP["Control plane"]
    subgraph Path["The request path — the control plane is not in it"]
        A["Service A"]
        PA["Proxy A"]
        PB["Proxy B"]
        B["Service B"]
    end
    Desired -->|"1 read the desired state"| CP
    CP -->|"2 push config"| PA
    CP -->|"3 push config"| PB
    A -->|"4 call out over localhost"| PA
    PA -->|"5 mutual TLS, with the pushed timeout and retries"| PB
    PB -->|"6 hand to the app over localhost"| B
```

## Variations
<!--meta block=variations-->

- **[Sidecar](./sidecar.md) data plane** — The classic model: a full proxy runs as a sidecar beside every service instance. Highest fidelity and per-service isolation, but also the highest cost — one extra process, and one extra hop, per instance.
- **Sidecarless / node-level data plane** — Instead of a proxy per instance, a shared agent per node handles mesh traffic. The agent is a node-level proxy or eBPF in the kernel. It cuts the per-pod overhead of the sidecar model at the price of weaker per-workload isolation.
- **Proxyless / library mesh** — The application links a library that speaks the control plane's configuration protocol directly. An example is gRPC consuming xDS (Envoy's configuration API). This skips the extra network hop. It couples the app back to a language-specific client.
- **Multi-cluster mesh** — A single control-plane domain spans several clusters or networks. Dedicated east-west gateways bridge them, so identity and policy stay uniform across cluster boundaries.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Applies one policy**, circuit breaking included, uniformly to every meshed service without app code changes; the circuit breaker is the proxy's outlier detection.
- **Routing, security, and resilience policy** live in one place and take effect fleet-wide.
- **Golden metrics** and a live traffic topology come from the proxies without app changes. Traces join up only if apps forward trace headers, and span volume has a cost, so sample traces.
- **Gives automatic mutual TLS** and workload identity, the base for a zero-trust posture once authorization policy is added.
- **Progressive delivery** — canary releases, traffic splitting, fault injection — is controlled declaratively.

### Cons
<!--meta polarity=con-->

- **A whole control plane** plus a proxy per instance to run, secure, upgrade and debug.
- **Every hop pays proxy-in and proxy-out latency**, and per-instance CPU and memory multiply across the fleet.
- **Steep learning curve.**
- **Adds a layer to every incident**: is the fault in the app, the proxy, or the control plane?
- **Overkill below a certain fleet size** — the machinery costs more than it saves for a handful of services.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You run many**, often polyglot, services and want consistent mutual TLS, retries, timeouts, and observability without editing each one.
- **You need fleet-wide traffic policy** — canary rollouts, traffic splitting, fault injection, or zero-trust identity between services.
- **You already run an orchestrator** such as Kubernetes that can inject and co-schedule the proxies.

### Avoid when
<!--meta polarity=avoid-->

- **You have only a handful of services** — a shared library or a single gateway is simpler and far cheaper.
- **The latency budget is tight** enough that an extra proxy hop each way is unacceptable.
- **You lack the operational capacity to run**, secure, and upgrade a control plane.
- **Your needs are north-south only** (traffic at the edge); an [API gateway](./api-gateway.md) already covers them without east-west machinery.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Certificate rotation across a polyglot fleet** — Your 300 instances run services written in several languages. The mesh issues and rotates every mutual TLS certificate, with no redeploy. Without the mesh, each service needs code that loads and reloads its certificates, and each team must get that right in its own language.
- **Retries and timeouts set once in the proxy** — You configure per-route timeouts and [retry policy](../resilience/retry-backoff.md) in the proxy, not in each app. Every service gets the same behaviour, including those owned by teams that never deploy together. A change to the retry limit lands fleet-wide without a code release, and a wrong limit lands fleet-wide too.
- **Canary split as a routing policy** — You send 5% of traffic to a new version through a routing rule in the control plane. No service changes code to take part. An error-rate alert watches that share; when it fires, you revert the rule, and the rest of the traffic never reached the new version.
- **Policy pushed to a small share first** — You push a new policy to 5% of 300 instances, which is 15. An error-rate alert watches them. A policy that denies all traffic fails there, and you revert it at once. Pushed to the whole fleet, it would have stopped every service-to-service call.

### Bad
<!--meta polarity=bad-->

- **A mesh for a handful of services** — Three services in one language get a control plane and a proxy per instance. The team now runs, secures and upgrades that machinery to get retries a shared library already gave.
- **A mesh on a tight latency path** — Assume each proxy adds 1 ms, so a call pays 2 ms. A request that makes 4 calls pays 8 ms more. On a path whose latency budget has no room for that, the extra hops break the budget. Measure your hottest path before you mesh it.
- **A mesh for edge traffic only** — Your needs are north-south: calls arriving from outside. The mesh adds east-west machinery that none of those calls use, plus a control plane to operate. An [API gateway](api-gateway.md) already covers the edge without it.
- **Proxy metrics left out of the incident view** — You mesh the fleet but chart only application metrics. When calls fail, nobody can tell whether the app, the proxy or the control plane is at fault. Keep proxy metrics beside the application metrics, so the proxy is ruled in or out from the same view.

## Use cases
<!--meta block=usecases-->

- **Uniform mutual TLS in a polyglot fleet** — You run many services in several languages and want every call encrypted with both sides identified. The proxy applies mutual TLS, so no team writes or maintains it.
- **Workload identity for zero trust** — You want each workload to carry an identity that the other side of each call checks. The mesh issues and rotates that identity. Add authorization policy on top, because identity alone does not refuse a call.
- **Testing how callers handle a failing dependency** — You want to see what callers do when a dependency slows or errors. The mesh [injects the fault](../resilience/fault-injection.md) in the proxy. It reaches only traffic that goes through the mesh.
- **Real requests for a new version before it serves** — You want a new version to see production requests before it answers any. The mesh [mirrors traffic](shadow-traffic.md) to it while the current version keeps serving.
- **One policy across several clusters** — Your services span several clusters or networks. A multi-cluster mesh keeps one control-plane domain, with east-west gateways bridging them, so identity and policy stay the same across cluster boundaries.
- **Metrics and a call map without app changes** — You need golden metrics and a live map of who calls whom. You cannot edit every service. The proxies produce both. Traces join up only if the apps forward trace headers.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a data-plane proxy applying control-plane policy to an outbound call"
type Policy = { timeoutMs: number; retries: number };

// One data-plane proxy rides beside each service. The app dials it over
// localhost; the proxy applies the policy the control plane pushed.
class MeshProxy {
  private policy: Policy = { timeoutMs: 1000, retries: 2 };
  applyConfig(p: Policy) { this.policy = p; }   // pushed at runtime — the app never sees it

  async forward(method: string, target: string, body?: string): Promise<Response> {
    const { timeoutMs, retries } = this.policy;
    // Retry only idempotent methods; a POST gets one try. A real proxy adds
    // jittered backoff, a retry budget and outlier ejection; omitted here.
    const tries = ["GET", "HEAD", "PUT", "DELETE"].includes(method) ? retries : 0;
    let lastErr: unknown;
    for (let attempt = 0; attempt <= tries; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        // mTLS, load balancing, routing and per-hop golden metrics also live
        // here, uniform across the fleet — never in the app.
        const res = await fetch(target, { method, body, signal: ctrl.signal });
        // fetch does not throw on 5xx, so check it. On the last try the app gets the 5xx as it came.
        if (res.status < 500 || attempt === tries) return res;
        await res.body?.cancel();      // drop this response, then retry
      } catch (err) {
        lastErr = err;                 // retried transparently; app unaware
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr;
  }
}
```

## In the wild
<!--meta block=wild-->

- **Istio** — Cloud Native Computing Foundation (CNCF) graduated. Envoy sidecars or ambient mode (per-node ztunnel plus waypoint proxies, stable since 1.24), both programmed by istiod. {#wild-istio}
- **Linkerd** — CNCF graduated. Rust proxy linkerd2-proxy, not Envoy, mutual TLS on by default. Since 2024 open source is edge releases only, stable builds via Buoyant. {#wild-linkerd}
- **Consul** — HashiCorp, source-available since 2023; pairs its service catalog with Envoy sidecars for mutual TLS and intention-based authorization across VMs and Kubernetes. {#wild-consul}
- **Cilium** — CNCF graduated; eBPF node-level data path with identity-based policy, L7 in a per-node Envoy, WireGuard or IPsec encryption, Hubble observability. {#wild-cilium}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Sidecar resource requests and limits** — CPU and memory reserved for each proxy independently of the app. Multiplied across every instance, this is the mesh baseline cost.
- **Per-destination timeouts, retries, and connection pools** — The request timeout, retry count and budget, and connection-pool sizes each proxy enforces toward an upstream service. Retries compound per hop: 3 tries over 3 hops is 27x load. Cap retries with a budget as a share of requests, and keep the timeout under the caller's deadline. Starting values are illustrative; tune against observed error rates.
- **mTLS mode and certificate lifetime** — Strict versus permissive mutual TLS between services, and how often workload certificates are rotated.
- **Outlier detection thresholds** — The consecutive-error count and maximum ejection percentage the proxies use to eject and later re-admit unhealthy upstream hosts. Cap ejection at a minority share of the pool, since ejecting too many hosts causes the outage it should prevent. Start with a conservative error count and tune it against the upstream's observed error rate.
- **Trace sampling rate** — The fraction of requests traced, since emitting a span for every hop at full rate is expensive at fleet scale.

### Signals to watch
<!--meta polarity=signal-->

- **Proxy overhead per instance** — CPU and memory each sidecar consumes relative to its app. Multiplied across the fleet, this is the real cost of the pattern.
- **Added hop latency** — The p99 latency the proxy adds routing in and out of a service versus a direct call. Record the direct-call p99 before onboarding and alert when the added p99 exceeds an agreed share of the service's latency budget.
- **Config propagation lag** — Time for a control-plane change to reach every proxy; long convergence means proxies are running divergent config.
- **mTLS handshake failures and certificate expiry** — Failed handshakes or certificates approaching expiry warn of an imminent fleet-wide outage.

### Failure modes under load
<!--meta polarity=failure-->

- **Control-plane outage** — Proxies keep last-known config, but new instances cannot fetch config and certificate rotation stalls. Scaling and rollouts break even while existing traffic still flows.
- **Blast radius of a bad config** — One faulty policy pushed centrally reaches every proxy at once and can break all service-to-service traffic simultaneously.
- **Proxy resource exhaustion under spike** — A traffic surge starves the sidecar of CPU or memory. The sidecar fronts the app, so requests are dropped or delayed at the proxy.
- **Certificate expiry** — Workload certificates lapse without rotation and every service-to-service call fails mutual TLS at once.

### Readiness checklist
<!--meta polarity=check-->

- Sidecar resource requests and limits are set, measured, and multiplied across the fleet before rollout
- mTLS mode and certificate rotation are configured, and certificate expiry is monitored and alerted
- The control plane runs with multiple replicas, and proxies are verified to keep serving during a control-plane outage
- Config changes ship through a staged or canary rollout, not a single fleet-wide push, given the blast radius
- Golden metrics, tracing, and per-proxy overhead dashboards are in place before onboarding services

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Cloud Native](../../../themes/cloud-native.md) — Traffic policy moved out of the application {#fluency-cloud-native}
- [Microservices Design](../../../themes/microservices-design.md) — The same proxies fleet-wide, driven by a control plane {#fluency-microservices-design}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Ambassador](./ambassador.md) — Each mesh proxy does an ambassador's outbound work for the service it sits beside
- [API Gateway](./api-gateway.md) — The gateway owns north-south edge traffic; the mesh owns east-west
- [Retry with Backoff](../resilience/retry-backoff.md) — Retry policy is configured in the proxy, not written in the app
- [Timeout / Deadline](../resilience/timeout-deadline.md) — Per-route deadlines are enforced by the proxy for every service
- [Circuit Breaker](../resilience/circuit-breaker.md) — The sidecar trips on a failing instance, so no application codes the breaker itself
- [Load Balancer](./load-balancer.md) — Balancing across instances happens per caller in the sidecar, not at one central hop
- [Identity Is the Perimeter](../../../principles/identity-as-perimeter.md) — The mesh issues and rotates the workload identity this depends on
- [Distributed Tracing](../resilience/distributed-tracing.md) — The proxies emit a span per hop; traces join up only if apps forward trace headers
- [Shadow Traffic](./shadow-traffic.md) — A mesh can mirror traffic to a second version
- [Fault Injection](../resilience/fault-injection.md) — The mesh is one place to apply an injected fault, and it reaches only traffic that goes through the mesh.
- [Load balancers, proxies & gateways](../../../comparisons/load-balancers-and-gateways.md) — The proxies compared there are what a mesh runs as its data plane; Envoy is the common one.
- [Microservices](../../architecture/microservices.md) — Common home for the services' internal traffic policy.
- [Reverse Proxy](./reverse-proxy.md) — The mesh data plane is a fleet of sidecar reverse proxies

**Alternative to**

- [API Routing](./api-routing.md) — The mesh routes calls between internal services instead; outside callers still enter through API routing

**Composed of**

- [Sidecar](./sidecar.md) — The classic data plane is a sidecar proxy beside every instance; node-level and proxyless meshes drop it
- [Service Discovery](./service-discovery.md) — Resolution is one of the concerns the mesh's data plane takes over

**Exposed to**

- [Retry Storm](../../../hazards/retry-storm.md) — Retries in every proxy compound per hop: 3 tries over 3 hops is 27x load

**Implemented by**

- [Networking](../../../capabilities/networking.md) — Managed meshes run the control plane, so you configure policy instead of operating it.

<!-- relationships:end -->
