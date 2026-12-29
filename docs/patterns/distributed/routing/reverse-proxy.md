---
title: Reverse Proxy
description: "Fronts hidden backends, forwarding and terminating client connections for them"
area: distributed-routing
owner: Oleksandr Derechei
tags: [routing, decoupling, edge]
status: stable
aliases: [edge proxy, front proxy, inbound proxy, HTTP proxy server]
solves: [our app servers are exposed straight to the internet with no guarded entry point, I need to add HTTPS in front of several backend services without changing TLS in each one, I want one domain to serve several apps and forward each URL path to a different backend, clients need to reach services that sit on a private network they can't address directly, "every backend re-implements TLS, gzip and caching and I want that handled once at the front"]
asks: [How do I put one public server in front of my private machines and decrypt HTTPS there?, "What is the server called that takes visitors' requests, passes them to internal machines and returns replies as its own?", How can I hide my web servers so that visitors only ever talk to one machine in front?, "Where should TLS termination, response compression and keep-alive pooling live so our upstreams stay on private IPs?"]
---

# Reverse Proxy

Sits in front of backend servers and receives every client request for them. It forwards the request inward and relays the response out, so clients only talk to the proxy. The servers stay hidden and free of shared work like Transport Layer Security (TLS), caching and compression.

## What it is
<!--meta block=description-->

A reverse proxy sits in front of backends and forwards each client request to a suitable one. It returns the response as its own. Give the real servers only private addresses, so clients reach them only through the proxy. It factors shared edge work, such as ending encrypted (TLS) connections and caching, out of every backend into one intermediary. Unlike a forward proxy, it acts for servers. It is also a single point of failure, so run it redundant.

## Explained
<!--meta block=explain-->

Without a reverse proxy, clients learn which host and port holds each service. Every backend also repeats the same edge work: encrypted connections, compression, caching and access control. Choose it over direct access when backends must not be publicly reachable, or when that edge work would otherwise be rebuilt inside every service. The internal layout then changes freely, and all inbound traffic passes one place you can watch and limit.

- **Extra hop.** Each request pays a hop plus parsing, so keep connections to backends open and reuse them.
- **Single point of failure.** Everything behind it vanishes if it dies, so run two or more behind a shared address.
- **Exposed secrets.** Ending TLS there puts plaintext and private keys on an exposed host, so restrict its rights and key access and use short-lived certificates.

**Example.** Six backends sit on private addresses and only the proxy has a public one. Of 1,000 requests a second, 60% are static files that the proxy serves from its cache, so the backends see 400. Each request pays about 1 ms for the extra hop. If a single proxy died, all six backends would vanish from the clients' view at once. So you run two behind one shared address, each sized for the full 1,000 requests a second. If one fails, its open connections drop. The other carries the whole load once the address fails over.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a client reach servers it cannot address? The proxy ends the TLS connection at step 1 and looks in its cache at step 2. A cached copy goes straight back to the client at step 5. On a miss, step 3 sends the request into the private network, so backends can move or multiply without a client noticing."
flowchart LR
    Client["Client"]:::ext
    RP["Reverse proxy"]
    Cache[("Response cache")]
    subgraph Private["Private network — no client can address these"]
        A["Backend A"]
        B["Backend B"]
    end
    Client -->|"1 HTTPS request"| RP
    RP -->|"2 look for a cached copy"| Cache
    RP -->|"3 on a miss, forward as plain HTTP"| A
    RP -.->|"3 or to B, for another path"| B
    A -->|"4 response"| RP
    RP -->|"5 answer in its own name"| Client
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **TLS termination / offloading** — The proxy performs the HTTPS handshake and speaks plain HTTP to backends. Certificates and cipher configuration then live in one place instead of on every server.
- **Caching reverse proxy** — Caches backend responses and serves repeat requests itself, which shields backends from load. A [content delivery network (CDN)](./cdn.md) plays the same edge role at global scale.
- **Proxy as [load balancer](./load-balancer.md)** — When it fronts several interchangeable instances and spreads requests across them, it is also a [Load Balancer](./load-balancer.md).
- **Contrast: forward proxy** — A forward proxy fronts clients reaching outward and hides who they are. A reverse proxy fronts servers being reached and hides where they are.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Hides backend topology** — servers can move, scale or be replaced without clients seeing their addresses. This holds only if the proxy preserves the original Host and rewrites any redirect that names an internal address.
- **Factors cross-cutting concerns** — TLS termination, caching, compression, access control — into one place, configured once rather than per backend.
- **Forms a security boundary**: backends sit on a private network, reachable only through the proxy's controlled surface.
- **Gives one point** to observe and govern all inbound traffic — logging, request limits, and rate limits apply uniformly.

### Cons
<!--meta polarity=con-->

- **Adds a network hop**, and at Layer 7 the request parsing and TLS work that cost latency and CPU.
- **Becomes a single point** of failure and a single choke point unless it is made redundant in turn. The shared address needs its own failover and both proxies need identical config.
- **Is another component to configure**, secure, and keep patched — at the most exposed point in the system.
- **Terminating TLS means decrypting traffic at the edge**: the plaintext and the private keys now live on the proxy.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You want clients to reach** backend servers through one stable, public entry point instead of addressing each directly.
- **Backends sit** on a private network and must not be exposed to the internet directly.
- **You want TLS termination**, caching, or compression handled once at the edge rather than re-implemented in every service.

### Avoid when
<!--meta polarity=avoid-->

- **There is a single backend** a client can safely reach directly and none of the edge concerns apply — the proxy is pure overhead.
- **You need routing**, authentication, rate limiting, and response aggregation across many services. That is the job of an [API Gateway](./api-gateway.md), built on top of the proxy role.
- **The extra hop's latency** is unacceptable, and no edge feature of the proxy makes up for it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A redundant pair in front of private backends** — Six backends sit on private addresses and only the proxy has a public one. You run two proxies behind one shared address, each sized for the full 1,000 requests a second. One proxy can fail and the other carries the whole load once the address fails over. Keep both configs identical, because the shared address fails over to whichever proxy is left.
- **A cache that takes load off the backends** — Of 1,000 requests a second, 60% are static files. The proxy serves them from its cache, so the backends see only 400. Each request pays about 1 ms for the extra hop, a small cost beside the 600 requests a second that the backends no longer serve. A [CDN](cdn.md) plays the same role at global scale.
- **The seam for a route-by-route migration** — You put the proxy in front of a legacy system. Then you move one route at a time to the new service. Clients keep the same address throughout. A route that misbehaves goes back to the old system with a config change and no client release. This is the seam a [strangler fig](../coordination/strangler-fig.md) migration runs on.
- **Backends that move without clients noticing** — You replace and rescale servers behind the proxy while clients keep calling one address. Preserve the original Host header at the proxy, and rewrite any redirect that names an internal address, so none leaks back to a client. The internal layout then changes freely, and no client update ships with it.

### Bad
<!--meta polarity=bad-->

- **One proxy with no standby** — Every request passes one proxy instance. When it dies, all six backends vanish from the clients at once, even though each backend is healthy. The proxy has turned into the single point of failure the backends were spread out to avoid. Run two or more behind a shared address.
- **A proxy in front of a single reachable backend** — One backend serves clients that can safely reach it directly. You need no TLS termination, caching or compression at the edge. The proxy adds a hop, parsing and another host to patch, and gives no benefit. Leave it out until you need one of those edge features.
- **Gateway features piled into proxy config** — You keep adding per-service routing, authentication and response aggregation across many services to the proxy rules. The config grows into an untested gateway that nobody owns. A uniform limit on all inbound traffic fits the proxy; the rest belongs to an [API gateway](api-gateway.md), built on the proxy role.
- **The client's host replaced at the proxy** — The proxy forwards each request with the backend's own address as the Host. Backends build cookies, redirects and absolute links from that host, so clients follow them to an address they cannot reach. Preserve the original host at the proxy and rewrite any redirect that names an internal address. See [host header rewriting](../../../hazards/host-header-rewriting.md).

## Use cases
<!--meta block=usecases-->

- **Backends on a private network** — Your servers must not face the internet. Only the proxy gets a public address, so the backends are reachable through its controlled surface alone.
- **Edge work repeated in every service** — Each service runs its own TLS, compression and caching. Move that work to the proxy and configure it once, so a certificate change touches the proxy pair instead of every backend.
- **Several interchangeable instances** — You run identical copies of one service. The proxy spreads requests across them and becomes a [load balancer](load-balancer.md) as well.
- **Instances that come and go** — Your backend list changes as instances scale up and down. Feed the proxy from [service discovery](service-discovery.md), so it forwards to the live instances and drops the dead ones.
- **One place to watch inbound traffic** — You need logging, request limits and rate limits applied the same way to every request. The proxy sees all inbound traffic, so one rule there covers every backend.
- **Edge work you want out of service code** — Each service instance needs TLS, retries or logging. You do not want them in its code. Run the proxy as a [sidecar](sidecar.md) beside each instance; it reaches the service over localhost.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — forward each request to a hidden backend and stream the response back"
import http from "node:http";

// Accept a client request, forward it to a backend from a hidden pool,
// and stream the response back out.
const backends = ["http://10.0.0.1:8080", "http://10.0.0.2:8080"];
let next = 0;

// Hop-by-hop headers describe one connection, so drop them, with any that Connection names.
// Never drop these three for it: a client could strip the Host or the body's length that way.
// Transfer-Encoding passes: Node reads it and frames the body again itself.
const hopByHop = ["connection", "keep-alive", "proxy-connection", "te", "trailer", "upgrade"];
const alwaysKept = ["host", "content-length", "transfer-encoding"];
const endToEnd = (headers: http.IncomingHttpHeaders) => {
  const named = (headers.connection ?? "").toLowerCase().split(",").map((name) => name.trim());
  const drop = new Set([...hopByHop, ...named.filter((name) => !alwaysKept.includes(name))]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !drop.has(name)));
};

const proxy = http.createServer((clientReq, clientRes) => {
  // Only a path gets through. Code that resolves the target with new URL(path, backend)
  // would let "http://host/x" or "//host/x" replace the backend with any server it can reach.
  const path = clientReq.url ?? "/";
  if (!/^\/(?!\/)/.test(path)) return clientRes.writeHead(400).end();

  const backend = backends[next];
  next = (next + 1) % backends.length; // round-robin over the pool

  const upstream = http.request(
    backend,
    // Keep the client's Host, so backends build redirects and cookies for the public name.
    { path, method: clientReq.method, headers: endToEnd(clientReq.headers) },
    (upstreamRes) => {
      // Relay the backend's status and headers, then pipe its body through.
      clientRes.writeHead(upstreamRes.statusCode ?? 502, endToEnd(upstreamRes.headers));
      upstreamRes.pipe(clientRes);
      // The backend closed before the response was complete: cut the client too, or it waits forever.
      upstreamRes.on("close", () => {
        if (!upstreamRes.complete) clientRes.destroy();
      });
    },
  );

  upstream.on("error", () => {
    if (clientRes.headersSent) return clientRes.destroy(); // failed mid-response: cut the connection
    clientRes.writeHead(502); // backend unreachable — the client only ever sees us
    clientRes.end("Bad Gateway");
  });

  // The client left early: stop the backend request too, because pipe() does not.
  clientRes.on("close", () => {
    if (!clientRes.writableFinished) upstream.destroy();
  });

  clientReq.pipe(upstream); // forward the client's request body to the backend
});

proxy.listen(8080); // plain HTTP for brevity; production terminates TLS with https.createServer, sets an upstream timeout and adds x-forwarded-for
```

## In the wild
<!--meta block=wild-->

- **NGINX** — Since 2004; `proxy_pass` forwards to an upstream while the same server terminates TLS and caches responses with `proxy_cache`. {#wild-nginx}
- **Caddy** — Since 2015; the `reverse_proxy` directive fronts backends, and automatic HTTPS obtains and renews certificates over the Automatic Certificate Management Environment (ACME) protocol. {#wild-caddy}
- **Traefik** — 1.0 in 2016; discovers backends from Docker and Kubernetes providers. It updates routes and TLS as containers come and go, with no reload. {#wild-traefik}
- **Yet Another Reverse Proxy (YARP)** — Microsoft, 1.0 in 2021; an `ASP.NET Core` library, so routes and transforms ship with the host app. {#wild-yarp}
- **Envoy** — Open-sourced by Lyft in 2016; the proxy in Istio's sidecar mode and many Gateway API implementations, configured live over xDS. {#wild-envoy}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Upstream timeouts** — Connect, read and send timeouts for the backend connection (proxy_connect_timeout, proxy_read_timeout). They bound how long a silent backend can hold a proxy connection. Read limits the gap between two reads, not the whole response: set it just above the backend's longest normal pause; keep connect short.
- **Upstream keepalive pool** — How many idle connections to each backend are kept open and reused. Most requests then skip a fresh Transmission Control Protocol (TCP) and TLS handshake to the backend.
- **Response buffering** — Whether the proxy buffers the full backend response before relaying it (proxy_buffering), and the buffer sizes. Buffering frees the backend sooner but spends proxy memory and disables streaming.
- **Response cache** — Time to live (TTL), total cache size, and the cache key for cacheable responses. A hit is served by the proxy without ever touching the backend.
- **Request size limits** — Maximum request body and header buffer sizes (client_max_body_size). They cap how much memory one request can force the proxy to hold, and they reject oversized uploads early.

### Signals to watch
<!--meta polarity=signal-->

- **Upstream response time versus total time** — The backend's own latency separated from the total the client sees. A widening gap points at slow clients or proxy-side buffering, TLS, or queuing rather than the backend.
- **Gateway error rate** — 502 Bad Gateway (backend unreachable) and 504 Gateway Timeout (backend too slow) returned by the proxy: upstreams are failing or saturated.
- **Active connections and worker saturation** — Concurrent client and upstream connections against the configured limits; approaching them means new clients start queuing or being refused.
- **Cache hit ratio** — Share of responses served from the proxy's cache versus forwarded to a backend, when caching is on. It shows how much load the cache keeps off the backends.

### Failure modes under load
<!--meta polarity=failure-->

- **Upstream saturation** — The proxy accepts more concurrent requests than backends can serve; connections queue, read timeouts fire and clients get 504s. Cap in-flight requests per backend and shed early with 503.
- **TLS handshake CPU spikes** — A surge of new HTTPS connections makes termination CPU-bound, and in-flight requests slow because handshakes crowd out useful work.
- **Buffering memory pressure** — Large responses or many slow clients held in proxy buffers exhaust memory or spill to disk. The proxy then slows for everyone.
- **File-descriptor exhaustion** — Under high concurrency the proxy runs out of open sockets or ephemeral ports for upstream connections and can accept no new work. Raise the file-descriptor limit above client plus upstream connections and reuse upstream connections through keepalive.

### Readiness checklist
<!--meta polarity=check-->

- The proxy is redundant — multiple instances behind DNS or an L4 balancer — so it is not itself a single point of failure
- Upstream connect and read timeouts are set so a hung backend cannot hold proxy connections indefinitely
- TLS is configured with current ciphers and certificates auto-renew before expiry, since the whole front door depends on them
- Request body and header size limits are set to bound per-request memory and reject abusive payloads early
- Access and error logs or metrics export upstream status codes and latency so gateway errors are visible, not silent

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Global Traffic & Ingress](../../../themes/global-traffic-and-ingress.md) — Terminate connections and enforce entry inside the region {#fluency-global-traffic-and-ingress}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Canary Release](./canary-release.md) — A weighted proxy route can carry a canary slice
- [Gatekeeper](./gatekeeper.md) — A hardened proxy that screens requests acts as a gatekeeper
- [API Routing](./api-routing.md) — Routing schemes are the rules a proxy matches on: path prefix, host, or header
- [Load Balancer](./load-balancer.md) — Fronting interchangeable instances, the proxy is also spreading the load
- [CDN](./cdn.md) — A content delivery network (CDN) edge plays this same caching-proxy role at global scale
- [Sidecar](./sidecar.md) — Deployed per-instance as a sidecar, the proxy runs over localhost
- [Service Discovery](./service-discovery.md) — Behind the proxy, discovery supplies the live instance list it forwards to
- [Server-Sent Events](../../messaging/server-sent-events.md) — A held SSE stream is the traffic that proxy buffering and idle timeouts break.
- [Rate Limiter](../resilience/rate-limiter.md) — The proxy sees all inbound traffic, so one rate limit there covers every backend
- [Service Mesh](./service-mesh.md) — A mesh runs this proxy as a sidecar beside every instance, as Istio does with Envoy

**Enables**

- [Strangler Fig](../coordination/strangler-fig.md) — A reverse proxy is the seam a strangler fig uses to move routes one at a time

**Often confused with**

- [API Gateway](./api-gateway.md) — A reverse proxy forwards connections and applies uniform rules; an application programming interface (API) gateway adds per-service routing, auth and aggregation on top of that role.

**Prevents**

- [Host Header Rewriting](../../../hazards/host-header-rewriting.md) — Preserving the original host is a proxy setting; also rewrite any redirect that names an internal address

**Implemented by**

- [Networking](../../../capabilities/networking.md) — A managed Layer 7 load balancer is a reverse proxy that the cloud provider runs. A Layer 4 pass-through balancer is not a proxy.
- [Load balancers, proxies & gateways](../../../comparisons/load-balancers-and-gateways.md) — Which proxy to actually deploy, and who operates it.

<!-- relationships:end -->
