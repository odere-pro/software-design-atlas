---
title: Sidecar
description: Attaches a helper process alongside the main one
area: distributed-routing
owner: Oleksandr Derechei
tags: [modularity, separation-of-concerns, decoupling]
status: stable
aliases: [sidekick, sidecar container, sidecar proxy, helper container, companion container]
solves: [I need to add TLS to a service whose source I am not allowed to touch, every service links a different version of the logging library, our Rust service cannot use the internal telemetry SDK because it is Java-only, upgrading the metrics library means rebuilding and redeploying thirty services, I want logs shipped off the box without the app knowing which vendor we use]
asks: [How do I add log forwarding or certificate handling beside an app in the same pod without changing its code?, What is it called when a second small program runs next to each copy of an app to support it?, Can I run a little extra program next to my app to do side jobs like sending its logs?, "For polyglot services, should mTLS and telemetry live in a per-pod proxy over localhost or in a shared library?"]
---

# Sidecar

Deploys a helper process in lock-step beside the main application — same host, same network namespace, same fate — so cross-cutting concerns like proxying, logging, and config sync live outside the app's own code.

## What it is
<!--meta block=description-->

A sidecar is a second container deployed next to one application instance, sharing its host and network but running as its own unit, in any language. It carries cross-cutting work such as TLS termination, log shipping or secret rotation, so every service gets it without importing a library and without a release when it changes.
## Explained
<!--meta block=explain-->

A sidecar does its supporting job from outside your application's process, reaching it over localhost or a shared volume, so the application's code does not change. Without it, the same job is a library, which means one implementation per language and a release of every service whenever the library changes. Choose it when the behaviour must attach to an application you cannot or should not modify, in whatever language it uses, so one artifact upgrades on its own schedule. Prefer a library when only one service needs the behaviour or the host has no spare room.

- **Per-instance bill.** Each application copy carries a second container whose memory and CPU multiply by fleet size, so give it a small fixed limit.
- **Start order.** Plain containers start in no fixed order; use a Kubernetes native sidecar, an init container with restartPolicy: Always, and wait for readiness.
- **Shared fate.** A sick sidecar degrades a healthy application, so give it its own health check and restart policy.

**Example.** A fleet has 120 application instances, each with a log-shipping sidecar limited to 64 megabytes (MB), so the sidecars may hold 7,680 MB, about 7.7 gigabytes (GB). Updating the shipper is one image rollout with no application code change. A library would mean three services in three languages each shipping a release. The rollout still replaces each pod, so use a rolling update. If the application starts before the sidecar, its first seconds of logs go nowhere, so it writes to a local file that a log sidecar tails once ready.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a service get TLS, retries and log shipping without importing anything? A second container in the same pod carries the app's inbound and outbound traffic; the app itself is reachable only over localhost, through the sidecar."
flowchart LR
    Client["Client or peer service"]:::ext
    subgraph Pod["One pod — shared network namespace and lifecycle"]
        SC["Sidecar"]
        App["Main application"]
    end
    Peer["Upstream service"]:::ext
    Obs[("Log & metrics store")]:::ext
    Client -->|"1 inbound request"| SC
    SC -->|"2 terminate TLS, forward over localhost"| App
    App -->|"3 outbound call over localhost"| SC
    SC -->|"4 retry and route to the upstream"| Peer
    SC -->|"5 ship logs and metrics off-host"| Obs
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **[Ambassador](./ambassador.md)** — A sidecar specialized as an out-of-process client library — it handles retries, discovery, and TLS on behalf of the main container behind a plain local socket.
- **Mesh data-plane proxy** — An Envoy- or Linkerd-style proxy runs as a sidecar in every pod, forming the data plane of a [service mesh](./service-mesh.md) while a control plane configures them all centrally.
- **Logging or metrics sidecar** — Tails the app's log files or scrapes its metrics endpoint and ships them off-host, so the app never links a vendor's telemetry SDK.
- **Kubernetes native sidecar container** — Beta in Kubernetes 1.29 and stable since 1.33, it is an init container marked `restartPolicy: Always`. It starts before the main containers and stops after, and its startup probe gates the app's start. This formalizes the init-container workaround.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Adds cross-cutting behavior** without touching the main app's code or language.
- **Is built, versioned and patched** as its own artifact, though a rollout still replaces the whole pod.
- **Reusable across an entire polyglot fleet** — the app just needs a localhost socket.
- **Runs as its own process** with its own resource limits: a sidecar that runs out of memory or crashes kills only its own container, not the app process.

### Cons
<!--meta polarity=con-->

- **Doubles the containers to deploy**, monitor, and patch on every single instance.
- **Adds latency** and CPU/memory overhead on every host it rides on.
- **Shared fate cuts both ways**: an unhealthy sidecar degrades the app it is attached to.
- **Coordinating startup order**, shutdown order and health checks between the two takes work.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need to add logging**, monitoring, proxying, or config sync across services written in different languages.
- **The main app cannot or should not change**, but you still need to intercept its traffic or environment.
- **You are already on an orchestrator**, like Kubernetes or Nomad, that reliably co-schedules containers.

### Avoid when
<!--meta polarity=avoid-->

- **An in-process library does the job** with far less operational overhead.
- **Only one service needs the behavior** — a whole sidecar for a single consumer rarely pays for itself.
- **The host is resource-constrained** and cannot absorb another process per app instance.
- **Per-pod proxy overhead dominates a mesh** — a sidecarless data plane, such as Istio ambient mode (generally available (GA) 2024) or Cilium's per-node Envoy, carries mesh traffic without a proxy in every pod.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Ship a polyglot fleet's logs with one sidecar image** — Your services run in three languages and each writes logs to a local file. A log-shipping sidecar tails that file and ships it off-host, so no service links a logging SDK. Updating the shipper is one image rollout, not three releases.
- **Gate the app's start on a native sidecar** — On Kubernetes 1.29 or later, declare the sidecar as an init container with restartPolicy: Always. Its startup probe gates the app's start, so the app stops losing its first requests or logs to a helper that is not up yet. Add an application-level readiness probe as well, because the startup probe does not cover it.
- **Add mTLS and retries to code you cannot change** — Inject a mesh proxy sidecar, such as Linkerd's, into every pod. It handles mTLS, retries and per-request metrics while the app talks to a plain local socket, so a legacy service gains all three with no code change. Set each proxy's connection-pool sizes, timeouts and retry budgets, and watch pool saturation and added p99 hop latency.
- **Move a client library out of process as an ambassador** — Your services each carry their own retry, discovery and TLS client code, one per language. Replace it with an ambassador sidecar that does that work behind a plain local socket. Every service then calls localhost and gets the same retry and TLS behaviour. A fix ships once, as a new sidecar image.

### Bad
<!--meta polarity=bad-->

- **A sidecar for a single consumer** — One service needs a log shipper, so you deploy it as a sidecar. Now every instance carries a second container to deploy, monitor and patch, plus its latency and memory. Nothing else reuses it, so the overhead buys nothing. Use an in-process library when only one service needs the behaviour.
- **A sidecar on a host with no spare room** — You add a sidecar to every instance on small, tightly packed hosts. Its memory and CPU multiply by fleet size and compete with the app, which slows or gets evicted to make room for its helper. Measure per-instance overhead times fleet size before rollout. Keep the job in a library, or for log shipping run one forwarder per node as a DaemonSet, as Fluent Bit commonly runs.
- **Plain containers with no start or stop order** — You run a traffic proxy as an ordinary second container. The app starts first and its first requests fail because the proxy is not listening yet. On shutdown the proxy can exit first and cut the app's in-flight traffic. Use native sidecar ordering, and wait for readiness.
- **A traffic-path sidecar with no health check of its own** — The proxy sidecar hangs while the app stays healthy. Every request through it stalls, so users see a failing service whose own code is fine. With no health check or restart policy on the sidecar, nothing restarts it. Give the sidecar its own probe and restart policy so a sick helper gets replaced.

## Use cases
<!--meta block=usecases-->

- **Services in several languages need the same cross-cutting job** — You need logging, metrics or config sync across services written in different languages. One sidecar image serves all of them, so you avoid writing and releasing the same library once per language.
- **An app you cannot modify needs its traffic handled** — A legacy or third-party service must gain TLS, retries or traffic interception, but you cannot change its code. A sidecar proxy in front of it adds the behaviour from outside the process.
- **Certificates or secrets must rotate on a schedule** — Your services need TLS certificates renewed or secrets rotated. A sidecar does the rotation and hands the result to the app locally, so a change to the rotation logic ships as one image rollout, not a release of every service.
- **Building the data plane of a service mesh** — You want mTLS, retries and per-request metrics on every call in the fleet. A proxy sidecar in every pod forms the data plane.
- **Running on an orchestrator that co-schedules containers** — You already deploy on Kubernetes or Nomad, which places a helper container on the same host as its app and moves them together. The sidecar then needs no placement logic of its own.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal logging proxy sidecar"
import http from "node:http";

// Inbound-only logging proxy: no TLS, retries or health handling. The app must bind to localhost.
const APP_PORT = 8080;
const SIDECAR_PORT = 9000;

const sidecar = http.createServer((req, res) => {
  const start = Date.now();

  const upstream = http.request(
    { host: "127.0.0.1", port: APP_PORT, path: req.url, method: req.method, headers: req.headers },
    (appRes) => {
      res.writeHead(appRes.statusCode ?? 502, appRes.headers);
      appRes.pipe(res);
      appRes.on("end", () => {
        // Logging and metrics live here, never inside the app's own code.
        console.log(`${req.method} ${req.url} ${appRes.statusCode} ${Date.now() - start}ms`);
      });
    },
  );

  upstream.on("error", () => { res.writeHead(502); res.end(); }); // app down: 502, no crash
  req.pipe(upstream);
});

sidecar.listen(SIDECAR_PORT); // clients talk to the sidecar, not the app directly
```

## In the wild
<!--meta block=wild-->

- **Kubernetes** — A pod shares one node, network namespace and volumes across its containers; native sidecar containers were beta in 1.29 and stable since 1.33 (2025). {#wild-kubernetes}
- **Istio** — Since 2017 injects an Envoy-based `istio-proxy` container into each pod for mTLS, retries and telemetry; sidecar mode stays supported beside ambient mode. {#wild-istio}
- **Linkerd** — Injects its Rust linkerd2-proxy into every pod for mTLS, retries and metrics; open-source edge releases only, stable builds from Buoyant since 2024. {#wild-linkerd}
- **Fluent Bit** — C log forwarder since 2015; as a sidecar its tail input reads log files on a shared volume, so the app links no logging SDK. {#wild-fluent-bit}
- **Dapr** — Cloud Native Computing Foundation (CNCF) graduated 2024; its daprd sidecar serves state, pub/sub and bindings APIs to the app over localhost HTTP or gRPC. {#wild-dapr}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Sidecar resource requests and limits** — CPU and memory reserved for the sidecar container independently of the app, so neither can starve the other on the shared host.
- **Startup and shutdown ordering** — Whether the sidecar is guaranteed to be ready before the app starts and to terminate after it drains — a native sidecar container or equivalent lifecycle hooks.
- **Proxy concurrency and pool settings** — For a mesh data-plane proxy, the connection-pool sizes, timeouts, and retry budgets it applies to traffic on the app's behalf.
- **Health and liveness probes** — The sidecar container gets its own probes so the orchestrator can restart it without waiting on the app, and vice versa.

### Signals to watch
<!--meta polarity=signal-->

- **Sidecar overhead per instance** — CPU and memory the sidecar consumes relative to the app; multiplied across the fleet it is the real cost of the pattern.
- **Added hop latency** — p99 added by routing through the sidecar over localhost rather than the app serving traffic directly.
- **Sidecar restart count** — Restarts or crash-loops on the sidecar container; because it shares fate with the app, its instability degrades the app it rides with.
- **Proxy pool saturation** — For a mesh proxy, connection-pool and queue occupancy — nearing the limit means the data plane is about to shed or delay requests.

### Failure modes under load
<!--meta polarity=failure-->

- **Startup race** — The app starts and serves before the sidecar proxy is ready, so early requests that depend on the sidecar fail until it comes up.
- **Shutdown order inversion** — The sidecar exits before the app finishes draining, dropping in-flight requests that still needed to route through it.
- **Shared-fate degradation** — A crash or hang in a traffic-path sidecar fails every request through it, and a spike in a sidecar with no resource limit starves the app on the shared host.
- **Fleet-wide overhead multiplication** — One extra process per app instance multiplies CPU and memory across every pod, an overhead that only shows up at fleet scale.

### Readiness checklist
<!--meta polarity=check-->

- The sidecar has its own resource requests and limits so it can neither starve the app nor be starved by it
- Startup and shutdown ordering is guaranteed — native sidecar containers or lifecycle hooks — not left to chance
- The sidecar has its own health probe and is monitored independently of the app
- Per-instance overhead is measured and multiplied across the fleet before rollout
- The app reaches the sidecar only over localhost or a shared namespace, never a routable address

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Cloud Native](../../../themes/cloud-native.md) — Cross-cutting concerns as a neighbouring process {#fluency-cloud-native}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — The sidecar needs its own probe so the orchestrator can restart it
- [Gatekeeper](./gatekeeper.md) — A sidecar can screen input as a local gatekeeper
- [Ambassador](./ambassador.md) — An ambassador is often deployed as a sidecar
- [Reverse Proxy](./reverse-proxy.md) — A mesh data-plane sidecar fronts its app's traffic as a local proxy
- [Design for Operations](../../../principles/design-for-operations.md) — The sidecar carries the operational concerns the service does not implement
- [Distributed Tracing](../resilience/distributed-tracing.md) — Telemetry export is a standard companion-process responsibility, alongside transport layer security (TLS) and secret rotation
- [Container Orchestration](../coordination/container-orchestration.md) — The orchestrator is what guarantees the helper starts, stops and moves with its service.
- [Service Discovery](./service-discovery.md) — One of the concerns a sidecar takes off the application, alongside retries and mutual transport layer security (TLS)
- [Compute Resource Consolidation](./compute-resource-consolidation.md) — Consolidating sidecars trades per-service isolation for less duplicated overhead.
- [Proxy](../../gof/structural/proxy.md) — A sidecar can host a remote proxy for the service's outbound calls

**Part of**

- [Service Mesh](./service-mesh.md) — Sidecars are the classic data plane of a mesh

**Implemented by**

- [Observability Platform](../../../capabilities/observability-platform.md) — The telemetry collection agent row (Fluent Bit, AWS Distro for OpenTelemetry) runs beside each instance as a log-shipping sidecar
- [Networking](../../../capabilities/networking.md) — A sidecar-based service mesh is this pattern sold ready-made: an injected proxy beside each instance.

<!-- relationships:end -->
