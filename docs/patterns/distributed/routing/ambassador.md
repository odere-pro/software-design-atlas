---
title: Ambassador
description: A proxy that handles networking concerns for a service
area: distributed-routing
owner: Oleksandr Derechei
tags: [modularity, separation-of-concerns, decoupling]
status: stable
aliases: [sidecar proxy, outbound proxy, client-side proxy, network ambassador]
solves: ["we wrote the same retry and timeout logic in Go, Python, and Java and all three behave differently", rolling out mutual TLS means editing and redeploying forty services, our Python service is pinned to an ancient version of the internal client library, I need tracing on a legacy service whose source nobody wants to touch, every language handles connection pooling differently and no one knows which is right]
asks: [How do I give services in several languages the same timeouts and encryption without changing their code?, What is it called when a small helper process beside each app makes its outgoing network calls?, Can a little helper program next to my app handle calling other computers for it?, Should we replace per-language client libraries with a localhost container that handles egress mTLS and retries?]
---

# Ambassador

Runs a small helper process next to a service to own its retries, Transport Layer Security (TLS), service discovery, circuit breaking and metrics.

## What it is
<!--meta block=description-->

Every service that calls the network needs retries, timeouts and secure connections, and a client library per language drifts out of date. An ambassador is a small proxy that runs beside each copy of the service, on the same host. The service calls a local address and the proxy makes the network call, so one artifact carries the policy for every language.

## Explained
<!--meta block=explain-->

The [proxy](../../gof/structural/proxy.md) applies retries, timeouts and mutual TLS, where both sides prove who they are, and it finds the other service. Your code only calls a local address. Run it as a [sidecar](sidecar.md), a helper container deployed with each copy of the app, so no shared proxy can slow every copy at once. Choose it over client libraries when you run several languages and must change networking policy without redeploying application code. A switch to mutual TLS then ships as one artifact to every caller.

- **Less control.** The proxy decides retries and trust policy, and every change must reach every instance. The caller still marks which calls may repeat.
- **Silent drift.** App and proxy versions can differ, so report the proxy version with each deploy.
- **Two hops.** Each request crosses two processes, so pass one trace id through both.
- **One more process.** It must stay alive per instance, so tie its health check to that of the app.

**Example.** Forty services in Go, Java and Python call a payment API with one policy: 3 attempts, a 2 s timeout, mutual TLS. As libraries that is 3 codebases to change. To cut the timeout to 1 s, you ship one proxy configuration to 40 services with 5 copies each, 200 proxies. You touch no application code. The cost is 200 extra processes: at an assumed 50 megabytes each, that is 10 gigabytes of memory. Every call also takes a local hop, and a failed request has two places to look.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the retry, TLS and discovery logic live? Beside the service, not inside it — the app makes a plain localhost call at step 1, and the proxy does every piece of network work from step 2 on."
flowchart LR
    subgraph Pod["One pod — app and proxy share a lifecycle"]
        App["Service"]
        Amb["Ambassador proxy"]
    end
    Disc[("Service registry")]:::ext
    Remote["Remote dependency"]:::ext
    Mon[("Metrics and traces")]
    App -->|"1 plain call to localhost"| Amb
    Amb -->|"2 resolve the real destination"| Disc
    Amb -->|"3 originate mTLS, apply retry and timeout policy"| Remote
    Remote -->|"4 response back over the same hop"| Amb
    Amb -->|"5 hand the response to the app"| App
    Amb -->|"6 emit per-call metrics and traces"| Mon
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **[Sidecar](./sidecar.md)** — The ambassador runs as a second container in the same pod and shares the app's network namespace and lifecycle. Linkerd and Istio's sidecar mode use this classic mesh form.
- **Host-level ambassador** — One ambassador process per host, shared by every service instance running there. Istio's ambient mode (stable 1.24, 2024) does this in a per-node ztunnel, for mutual TLS, layer 4 authorization and layer 4 telemetry. HTTP features such as retries and routing need a separate waypoint proxy. A host-level proxy needs fewer processes, but one crash or saturated proxy affects every service on the host, and tenants share one failure domain.
- **Embedded library fallback** — Where a sidecar cannot run, such as some serverless or legacy platforms, ship the same policy in-process. It gives up one artifact for every language: you need one library per language.
- **Per-concern ambassadors** — Split one do-everything proxy into several small ambassadors, such as one for mTLS and one for rate limiting. Each has its own version and its own CPU and memory limits. Each also adds a process per instance and a hop per call.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Keeps retry, TLS, discovery and metrics mechanics** out of application code, written once; the app still decides which calls are safe to retry.
- **Lets a polyglot fleet share** identical networking behavior without a client library per language.
- **Upgraded, patched, or reconfigured** with no change to the application's code or image. In a sidecar, a new proxy image still restarts the whole pod, the app included.
### Cons
<!--meta polarity=con-->

- **Adds a local hop** to every call and one proxy process per instance. Latency is usually small until the proxy is CPU-throttled.
- **One more moving part to deploy**, monitor, and keep alive alongside every instance of every service.
- **Ambassador and application** can drift out of version sync.
- **Debugging a request** means tracing through two processes instead of one.
- **The proxy cannot tell** a safe repeat from a duplicate write. A blanket retry policy therefore re-sends non-idempotent calls, unless the caller can bound or disable it per request.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You run a polyglot fleet and duplicating retry**, TLS, and discovery logic per language client library is unsustainable.
- **You need consistent networking behavior** across many services without touching their source.
- **You want to evolve networking policy** — add mTLS, change discovery — without redeploying application code.

### Avoid when
<!--meta polarity=avoid-->

- **A single language or framework** covers all your services — a shared library is simpler than a process per instance.
- **The concern is a shared**, server-side entry point for all clients — that is the job of an [API Gateway](./api-gateway.md), not an ambassador.
- **You just need to reach** a remote system through a stand-in, with no extra policy layered on — a plain [Proxy](../../gof/structural/proxy.md) is enough.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One proxy change cuts a timeout across forty services** — Forty services in Go, Java and Python call a payment API. Their policy is 3 attempts, a 2 s timeout and mutual TLS. To cut the timeout to 1 s, you ship one proxy configuration to 200 proxies and touch no application code. With client libraries the same change lands in 3 codebases.
- **A mutual TLS rollout ships as one artifact** — Your fleet must switch to mutual TLS, where both sides prove who they are. You upgrade the proxy beside every instance and leave each service's code untouched. An ambassador covers outbound calls only, so first make the receiving side accept mutual TLS beside plain calls. Report the proxy version with each deploy, because app and proxy versions drift apart silently otherwise.
- **The proxy retries, the caller decides what is safe** — The proxy owns the retry mechanics. It cannot tell a safe repeat from a duplicate write. Reads take the fleet policy of 3 attempts, and the caller disables retries on each payment write. A timed-out read is retried, and a timed-out charge is never sent twice.
- **The proxy lives and dies with its instance** — Tie the proxy health check to the app health check. An instance with a dead proxy then leaves rotation instead of failing every call. Pass one trace id through both processes, so a failed request shows its two hops in one trace.

### Bad
<!--meta polarity=bad-->

- **A blanket retry policy on every call** — The proxy makes up to 3 attempts at every failed call, writes included. A non-idempotent write that timed out is sent again, so one order can be placed twice. When an upstream slows down, every proxy sends it up to 3 times the calls, the [retry storm](../../../hazards/retry-storm.md) that keeps it down.
- **A proxy per instance for a one-language fleet** — All your services share one language, yet each instance runs its own proxy. At an assumed 50 megabytes each, 200 proxies hold 10 gigabytes of memory and add a local hop to every call. A shared client library gives the same policy without the extra process.
- **An ambassador as the front door for all clients** — You put one proxy in front of a service to take every client request. That is a shared, server-side entry point, the job of an [API gateway](api-gateway.md). An ambassador handles the outbound calls of the one instance it sits beside, so it is the wrong shape for traffic arriving from every client.
- **One shared proxy for tenants that need isolation** — A single host-level ambassador serves every tenant on the host to save processes. One crash or saturated proxy then fails every service there at once. Tenants who need separate failure domains need a proxy per instance.

## Use cases
<!--meta block=usecases-->

- **A fleet in several languages** — Your services run in Go, Java and Python. The retry, TLS and discovery code in each language's library falls behind. One proxy gives every language the same networking behavior.
- **Network policy that changes faster than the code** — You change timeouts, add mutual TLS or switch discovery more often than you release the services. Ship the proxy alone, and no application release waits on a policy change.
- **Switching how services find each other** — You change your discovery mechanism, and every service would need a release to follow. Move [discovery](service-discovery.md) into the proxy, so every service calls one local address per dependency and you ship only the proxy.
- **A platform that runs a second container per instance** — Your platform lets each instance carry a helper container that shares its network and lifecycle. Deploy the ambassador as a [sidecar](sidecar.md), so each instance has its own copy.
- **Concerns that change on different schedules** — Your mutual TLS setup and your rate limits change at different times. Split them into two small ambassadors, so you version each one on its own and give it its own CPU and memory limits.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal HTTP ambassador"
import http from "node:http";

// Listens on localhost; the app calls this instead of the network directly.
const REMOTE = "backend.internal:8443";
const MAX_ATTEMPTS = 3;
const SAFE = new Set(["GET", "HEAD"]); // retry only idempotent methods
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding",
  "te", "trailer", "upgrade", "content-length", "host", "accept-encoding"]); // fetch sets the last three itself

http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  try {
    for await (const c of req) chunks.push(c); // buffered for brevity; a real proxy streams, pools and caps size
  } catch { return; } // the app aborted its upload: nobody is left to answer
  const retryable = SAFE.has(req.method ?? "GET");
  const attempts = retryable ? MAX_ATTEMPTS : 1;
  const fwd = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.has(k)));

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const upstream = await fetch(`https://${REMOTE}${req.url}`, {
        method: req.method,
        body: retryable ? undefined : Buffer.concat(chunks),
        signal: AbortSignal.timeout(2000), // the 2 s timeout from the example
        headers: fwd as HeadersInit,
        redirect: "manual", // the app gets the redirect itself
        // TLS starts here: the app spoke plain HTTP. Mutual TLS also needs a client certificate, left out here.
      });
      if (retryable && upstream.status >= 502 && upstream.status <= 504 && attempt < attempts)
        throw new Error(`upstream ${upstream.status}`); // a gateway error on a safe call: retry
      const body = Buffer.from(await upstream.arrayBuffer()); // read it all first: a failure here can still retry or send 502
      // fetch has decompressed the body, so content-encoding is no longer true.
      const back = [...upstream.headers].filter(([k]) => !HOP.has(k) && k !== "content-encoding");
      res.writeHead(upstream.status, back.flat()); // a flat list keeps each Set-Cookie
      res.end(body);
      return; // success, stop retrying
    } catch (err) {
      if (attempt === attempts) {
        res.writeHead(502);
        res.end("ambassador: upstream unreachable");
        return;
      }
      await new Promise(r => setTimeout(r, 100 * attempt)); // backoff
    }
  }
}).listen(9000, "127.0.0.1"); // app calls localhost:9000
```

## In the wild
<!--meta block=wild-->

- **Istio** — Envoy sidecar per pod since 2017; adds retries, timeouts and mutual TLS. iptables redirects calls, so app code uses normal service names. {#wild-istio-envoy}
- **Dapr** — Sidecar since 2019; the app calls it on localhost over HTTP or gRPC, and it applies retry, timeout and circuit-breaker policies. {#wild-dapr}
- **Linkerd** — Rust \`linkerd2-proxy\` sidecar since Linkerd 2.0 (2018); originates mutual TLS and runs retries and timeouts on the calling side. {#wild-linkerd}
- **Envoy** — Open source since 2016; in service-to-service mode the app calls one localhost egress port, routed by Host. {#wild-envoy}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Retry policy** — How many times the sidecar retries a failed upstream call and the per-attempt timeout before it gives up. Unbounded retries turn one slow dependency into a retry storm. Work out the per-attempt timeout from the upstream's p99. Keep attempts times timeout under the caller's own deadline, and cap retries as a share of requests.
- **Circuit-breaker limits** — Caps on concurrent connections, pending requests, and active requests to an upstream, above which the sidecar sheds load instead of queueing it. Size the caps from the proxy's peak request rate times upstream latency, plus headroom, then tune from the overflow count.
- **Connection pool and keep-alive** — Upstream pool size and idle timeout, so the sidecar reuses connections instead of paying TLS setup on every call.
- **Sidecar resource requests and limits** — CPU and memory reserved for the proxy container. Too little and it gets CPU-throttled, adding latency to every request it fronts.

### Signals to watch
<!--meta polarity=signal-->

- **Added per-hop latency** — The gap between the app's view of a call and the upstream's actual service time. This gap is the latency that the proxy and the network add.
- **Upstream retry and error rate** — Connection errors and retries the sidecar sees toward the remote dependency.
- **Circuit-breaker overflow count** — Requests rejected because a connection or pending-request limit was hit.
- **Sidecar CPU and memory usage** — Proxy resource use relative to its limit; approaching the limit means throttling and latency.

### Failure modes under load
<!--meta polarity=failure-->

- **Sidecar saturation** — The proxy runs out of CPU or connection-pool slots and becomes the bottleneck for the app it is meant to protect.
- **Startup and shutdown ordering** — Early requests fail when the app begins serving before the sidecar is ready. In-flight requests fail when the sidecar exits first on shutdown.
- **Config or version drift** — A control-plane push fails or the sidecar image lags the app, so routing and TLS policy silently diverge from intent. Expose the proxy version or config version as a metric and alert when instances disagree.
- **Retry amplification** — An aggressive retry policy multiplies load on an already-struggling upstream.

### Readiness checklist
<!--meta polarity=check-->

- Every outbound call goes through the proxy: the app calls the local sidecar address, or the platform redirects its calls there.
- Sidecar CPU and memory sized so it is not throttled at peak load.
- Startup and shutdown ordering handled: on Kubernetes 1.33 and later, declare the proxy under `initContainers` with `restartPolicy: Always`, so it starts first and stops last. Give the proxy a startup probe, so the app waits until the proxy is ready.
- Retry, timeout, and circuit-breaker limits set to bounded values.
- Sidecar metrics and traces exported with dashboards in place.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Microservices Design](../../../themes/microservices-design.md) — Move the network concerns into a proxy beside the service {#fluency-microservices-design}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Service Mesh](./service-mesh.md) — A mesh runs this proxy beside every service and programs it from one control plane
- [Circuit Breaker](../resilience/circuit-breaker.md) — The proxy enforces connection and pending-request caps per upstream, for every language
- [Sidecar](./sidecar.md) — An ambassador is often deployed as a sidecar
- [Service Discovery](./service-discovery.md) — Discovery is a standard job to move out of the application and into the proxy

**Specializes**

- [Proxy](../../gof/structural/proxy.md) — Ambassador is a network proxy deployed beside a service

**Often confused with**

- [API Gateway](./api-gateway.md) — Client-side networking proxy vs. server-side entry point

**Exposed to**

- [Retry Storm](../../../hazards/retry-storm.md) — A blanket retry policy in the proxy multiplies load on a struggling upstream

**Implemented by**

- [Networking](../../../capabilities/networking.md) — A service mesh runs a ready-made ambassador beside every service. Its proxies also handle inbound calls, and a control plane configures them.

<!-- relationships:end -->
