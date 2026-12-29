---
title: API Gateway
description: Single entry point that routes to backing services
area: distributed-routing
owner: Oleksandr Derechei
tags: [routing, separation-of-concerns, decoupling, edge]
status: stable
aliases: [gateway, edge gateway, single entry point, front door, API management, ingress gateway]
solves: [our mobile app hardcodes the hostname of every backend service, every team wrote its own auth check and one of them got it wrong, we split a service in two and every client broke, the app makes twelve calls just to draw one screen, rate limiting lives in six codebases and none of them agree]
asks: [How do I give outside clients one address and check their login once before requests reach my microservices?, "What is the server called that sits before many services, checks the caller and forwards by path or version?", My app talks to nine different servers. How can it talk to just one instead?, "Where should JWT validation, quotas and path-based routing live for north-south traffic so that each microservice stops duplicating them?"]
favourite: true
---

# API Gateway

A single front door for a constellation of backend services — every request lands here first, gets authenticated, rate-limited, and routed to the right service, so clients never learn the internal topology behind it.

## What it is
<!--meta block=description-->

A mobile app that knows the address of nine services, and proves the user's identity to each, breaks in the field when one service splits. An API gateway gives clients one address. It checks the caller once, decides from the request which service should answer, and forwards it. Clients keep a stable surface while the services behind it move.

## Explained
<!--meta block=explain-->

A [reverse proxy](reverse-proxy.md) forwards bytes, while an API gateway chooses by what the request means, such as its path, API version or tenant. It applies login, quota, logging and caching on the way. Choose it when many services face outside clients and one set of rules must hold identically across all of them. The rules then live in one deployable instead of a dozen copies that drift apart.

- **Shared release schedule.** Every team depends on one program, so split it by client type, one gateway per frontend.
- **Business logic creeps in.** Anything a second client would have to copy belongs in a service, so check this at each release.
- **On every call.** It adds a hop and a failure point, so run it scaled across zones with a timeout and [circuit breaker](../resilience/circuit-breaker.md) per backend.
- **Edge-deep only.** Service-to-service traffic needs something else, such as a [service mesh](./service-mesh.md), a proxy beside each service.

**Example.** A gateway shares 200 connections to its backends across all routes. The reports service slows to 20 s a call while receiving 10 calls a second, so after 20 s it holds all 200 connections and login and search, on the same pool, get none. With a cap of 40 connections for reports, the cap fills in 4 s. Later report calls fail at once with a 503, and the other 160 connections stay free for login and search. The cost is that reports users now see errors during the slowdown instead of long waits, and you must pick the 40 by measuring the service's normal peak.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a client reach nine services while knowing only one address? The edge takes every request, applies the shared rules once, then dispatches on what the request means."
flowchart LR
    C["Client — web, mobile, partner"]:::ext
    subgraph Edge["One entry point, one set of rules"]
        GW["API Gateway"]
        Policy["Authenticate · rate limit · log"]
    end
    S1["Orders Service"]
    S2["Users Service"]
    S3["Inventory Service"]
    C -->|"1 one address, any request"| GW
    GW -->|"2 authenticate, meter, log"| Policy
    Policy -->|"3 admitted"| GW
    GW -->|"4 dispatch on /orders"| S1
    GW -->|"5 or /users"| S2
    GW -->|"6 or /inventory"| S3
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Gateway Routing** — Pure request dispatch with no aggregation or reshaping — the thinnest form of the pattern. Whether it reads the path, hostname or header to choose a service is a decision with its own trade-offs; see [API Routing](./api-routing.md).
- **Gateway Aggregation** — Fans a single client request out to several backend calls and composes the results into one response, cutting round trips for slow or mobile clients. Response time is that of the slowest fan-out call, so set a timeout and a partial-result rule per call.
- **Gateway Offloading** — Moves shared infrastructure concerns — Transport Layer Security (TLS) termination, compression, caching, auth — out of every service and into the gateway itself.
- **[Backend-for-Frontend](./bff.md)** — One gateway per client type — web, mobile, partner — instead of a single universal gateway trying to satisfy all of their conflicting needs at once.
- **Streaming Gateway** — Carries a long-lived streaming response — server-sent events, chunked transfer, or a WebSocket upgrade — rather than buffering one payload and returning it. It shifts the gateway's job from request/response to holding an open flow. That forces different read timeouts and no response buffering. It often needs connection affinity (see [Sticky Session](./sticky-session.md)), so a rebalance does not cut the stream mid-flight.
- **Agent-Facing Gateway** — Exposes backing capabilities as discoverable, self-describing tools an autonomous AI agent can enumerate and invoke at runtime, instead of fixed endpoints a human wired up ahead of time. The agent is just another client class — a [Backend-for-Frontend](./bff.md) for software that decides its own calls. The [Model Context Protocol](./mcp.md) (MCP), introduced by Anthropic in 2024 and run under the Linux Foundation's Agentic AI Foundation since 2025, is an example of this tool-server shape.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One place to enforce auth**, rate limiting, and logging for edge traffic instead of duplicating it in every service; internal calls still need their own enforcement.
- **Clients depend on a stable surface**, not the internal service topology, which is free to change behind it.
- **Central point** for protocol translation and API versioning as backends evolve independently.
- **Aggregation can cut chatty round trips** for clients on slow or high-latency networks.

### Cons
<!--meta polarity=con-->

- **A single point of failure** and a potential bottleneck — run it as a horizontally scaled tier across zones, or it relocates the outage it was meant to prevent.
- **Prone to becoming a dumping ground** for business logic that belongs in the services behind it.
- **Adds a network hop** and a layer of latency to every single request.
- **Yet another highly-available deployable to build and operate**, with a release cadence every routed team depends on. A [backend for frontend](./bff.md) per client class splits it.
- **Edge policy is only edge-deep**. Service-to-service calls, batch jobs and internal tools never cross the gateway, so enforce inside the perimeter too, which is the work a [service mesh](./service-mesh.md) exists to do. Backends must also refuse traffic that skipped the gateway, or it is bypassable.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Clients — web, mobile, partners —** need one stable entry point across many backend services.
- **You need auth**, rate limiting, or logging enforced consistently without repeating it per service.
- **Backend services are being split**, merged, or migrated and clients should not feel any of that churn.

### Avoid when
<!--meta polarity=avoid-->

- **There is a single backend service** — there is no fan-out to front, just call it directly.
- **Client types have sharply different aggregation needs** — one shared gateway becomes a tangle of conflicting requirements; split it with a [Backend-for-Frontend](./bff.md) per client instead.
- **The team cannot yet run one more highly-available**, horizontally-scaled service — an under-resourced gateway just becomes the new single point of failure.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One address while the services move** — A mobile app calls one gateway address instead of the addresses of nine services. When one service splits in two, you change a route at the gateway and leave the app alone. Apps already installed in the field keep working, because they never knew the service layout.
- **Check the caller once, at the edge** — The gateway proves who the caller is and applies quota and logging before it forwards a request. The rules hold identically across every service, instead of living in a dozen copies that drift apart. Make each backend refuse traffic that skipped the gateway, or a caller can go around it.
- **A connection cap per backend** — A gateway shares 200 backend connections across all routes, and the reports service slows to 20 s a call. With a cap of 40 for reports, later report calls fail at once with a 503. The other 160 connections stay free for login and search. You pay with errors for reports users, and you set the 40 by measuring the service's normal peak.
- **Fan-out with a timeout per call** — A mobile client on a slow network needs data from several backends for one screen. The gateway fans one request out to those calls and returns one composed response, which cuts the round trips. Set a timeout and a partial-result rule for each call, because the response is only as fast as the slowest one.

### Bad
<!--meta polarity=bad-->

- **Business logic at the edge** — A team adds pricing rules to the gateway because every request passes through it. The gateway becomes a dumping ground, and every team routing through it now waits on its release. Anything a second client would have to copy belongs in a service, so check for it at each release.
- **One gateway for every kind of client** — Web, mobile and partner clients share one gateway, and each wants a different response shape. The configuration turns into a tangle of conflicting rules that the teams must negotiate. Split it by client type instead, with one backend for frontend per client.
- **A gateway in front of one service** — A single backend gets a gateway in front of it. There is no fan-out to hide, so the gateway adds only a network hop and one more failure point to every request. Call the service directly until there is a second one to front.
- **The gateway as the whole security perimeter** — Auth and quotas run only at the gateway. Service-to-service calls, batch jobs and internal tools never cross it, so they run with no policy at all. Enforce inside the perimeter too, which is the work a service mesh exists to do.

## Use cases
<!--meta block=usecases-->

- **Moving off a legacy backend** — You are splitting, merging or replacing backend services while clients keep calling. Route each slice to the old or new service at the gateway, and clients feel none of the churn.
- **A public API with quotas** — Outside callers must log in and stay within a request limit. Enforce both at the gateway, so every service gets the same edge rules from one copy. Make backends refuse traffic that skipped the gateway, and enforce internal calls separately.
- **Versioning an API while backends change** — You must keep an old API version alive after the services behind it have moved on. The gateway translates protocol and version in one place, so each backend evolves on its own schedule.
- **Streaming responses to clients** — Clients hold server-sent events, chunked responses or WebSocket connections open. Turn off response buffering on those routes, or the client sees nothing until the stream ends. Give them longer read timeouts and connection affinity, or a rebalance cuts the stream mid-flight.
- **AI agents as a client class** — Autonomous agents need to discover and call your capabilities at runtime. Expose them through the gateway as self-describing tools the agent can list and invoke, not fixed endpoints a person wired up ahead of time. Treat agents as one more client class, with their own backend for frontend.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal routing gateway"
type Route = { prefix: string; target: string };

const routes: Route[] = [
  { prefix: "/orders", target: "http://orders-svc:3000" },
  { prefix: "/users", target: "http://users-svc:3000" },
  { prefix: "/inventory", target: "http://inventory-svc:3000" },
];

app.use(authenticate);              // once, at the edge
app.use(rateLimit({ windowMs: 60_000, max: 100 }));
app.use(express.raw({ type: () => true })); // body kept as raw bytes, not parsed

app.use(async (req, res) => {
  // no per-upstream connection pool here, see production knobs
  const route = routes.find((r) => req.path.startsWith(r.prefix));
  if (!route) return res.status(404).json({ error: "no route" });
  const { connection, "content-length": _, ...headers } = req.headers; // hop-by-hop

  try {
    const upstream = await fetch(route.target + req.originalUrl, { // keeps the query
      method: req.method,
      headers: headers as HeadersInit,
      body: req.method !== "GET" && req.method !== "HEAD" && Buffer.isBuffer(req.body) ? req.body : undefined,
      signal: AbortSignal.timeout(5_000), // upstream timeout knob; no retry here
    });
    // status and body go back; response headers are not copied in this sketch
    res.status(upstream.status).send(Buffer.from(await upstream.arrayBuffer()));
  } catch (err) {
    const status = (err as Error).name === "TimeoutError" ? 504 : 502;
    // 504 on timeout, 502 on a refused connection
    res.status(status).json({ error: "upstream unavailable" });
  }
});
```

## In the wild
<!--meta block=wild-->

- **Kong** — open source since 2015; routes through Services and Routes, and attaches authentication and rate limiting as plugins per route or service. {#wild-kong}
- **AWS API Gateway** — managed since 2015; maps REST or HTTP routes onto Lambda functions or HTTP backends, with authorizers and throttling at the edge. {#wild-aws-api-gateway}
- **Envoy Gateway** — 1.0 in 2024; turns Kubernetes Gateway API resources into Envoy proxy config that terminates TLS and routes on path or header. {#wild-envoy-gateway}
- **Azure API Management** — general availability 2014; a policy pipeline declares authentication, rate limiting and caching per API instead of in each service. {#wild-azure-api-management}
- **Yet Another Reverse Proxy (YARP)** — Microsoft's .NET library, 1.0 in 2021; runs the gateway as a route table inside your own ASP.NET Core service. {#wild-yarp}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Rate-limit thresholds** — Requests per window per client, key or route, and the burst allowed before the edge starts refusing.
- **Upstream timeout and retry** — How long the gateway waits on a backend and whether it retries — the dial that decides if one slow service can hold the caller.
- **Upstream connection pool** — Concurrent connections held to each backend, which bounds in-flight requests per upstream and keeps one of them from taking the whole tier.
- **Response cache time to live (TTL)** — How long a cacheable response is served from the edge before the backend is asked again.
- **Body size limits** — Caps on request and response payloads, so one large upload cannot exhaust gateway memory.
- **Config rollout unit** — How route and plugin configuration is delivered — all at once, per route, or progressively — which sets how much traffic a bad change can reach.

### Signals to watch
<!--meta polarity=signal-->

- **Gateway-added latency** — The p99 of the edge hop measured against backend service time — what the seam costs every request.
- **Rejection rate per route** — Requests refused at the edge by limit or policy, per route and client, which separates one abusive caller from a limit set too low.
- **Upstream error and timeout rate** — 5xx and timeouts per upstream, so a single failing backend is still identifiable behind the single surface.
- **Tier resource and connection count** — CPU, memory and open connections on the gateway fleet — the capacity that every route shares.
- **Traffic never reaching a service** — The share answered entirely at the edge by cache, rejection or failed auth — the load the gateway is genuinely removing.

### Failure modes under load
<!--meta polarity=failure-->

- **Whole surface down** — An undersized or unhealthy gateway tier makes every route behind it unreachable at once, however healthy the services are.
- **Head-of-line blocking** — One slow upstream ties up shared connections or worker threads and starves unrelated routes, unless each upstream has its own bound.
- **Auth dependency outage** — With identity checked per request against an external provider, that provider being unreachable fails every request at the edge.
- **Bad config rollout** — A broken route or plugin reaches live traffic in one step and stays broken until someone rolls it back.
- **Retry amplification at the edge** — The gateway retrying on behalf of a client that also retries multiplies load on a backend that is already failing.

### Readiness checklist
<!--meta polarity=check-->

- Losing one gateway instance under load was tried, and traffic kept flowing — the tier is proven horizontal, not drawn that way
- One backend held slow shows unrelated routes still serving, so head-of-line blocking is ruled out by test rather than by intent
- What the edge does when the identity provider is unreachable was chosen deliberately and someone outside the team agreed to it
- Route and plugin config is validated before it ships, rolled out progressively, and reversible without a full redeploy
- Every route records its owning team, so an error at the edge is attributable without reading the config
- Gateway logic is reviewed each release for business rules, because that drift only goes one way

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [API Design](../../../themes/api-design.md) — The single front door every client meets first, so identity and limits are applied once instead of per service. {#fluency-api-design}
- [Microservices Design](../../../themes/microservices-design.md) — One front door for clients, with no domain knowledge in it {#fluency-microservices-design}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Rate Limiter](../resilience/rate-limiter.md) — The gateway is where limits are usually enforced
- [Circuit Breaker](../resilience/circuit-breaker.md) — A breaker per backend stops one slow service holding callers
- [Bulkhead](../resilience/bulkhead.md) — A connection cap per backend keeps one slow service from taking the shared pool
- [Load Balancer](./load-balancer.md) — The gateway fronts, the balancer spreads
- [Authentication Enforcer](../../security/authentication-enforcer.md) — Authenticate once at the edge
- [Gatekeeper](./gatekeeper.md) — Validate and screen requests at entry
- [Strangler Fig](../coordination/strangler-fig.md) — Route slices old-vs-new at the gateway
- [Intercepting Validator](../../security/intercepting-validator.md) — Validate input at the edge
- [Micro-Frontends](../../frontend/micro-frontends.md) — An application programming interface (API) gateway can front the services behind independently deployed frontends
- [API Routing](./api-routing.md) — Pick how a request names its service — by path, hostname or header — before deciding what the gateway does with it
- [Service Mesh](./service-mesh.md) — A gateway covers edge traffic; a mesh adds service-to-service policy
- [Federated Identity](../coordination/federated-identity.md) — The gateway validates the provider's signed token so backends need not
- [Pagination](./pagination.md) — Clamping an oversized limit is a policy the gateway can apply without every service reimplementing it
- [Prefer Managed Services](../../../principles/managed-services.md) — The gateway is edge work there is rarely a reason to build
- [Microservices](../../architecture/microservices.md) — The gateway exists because services should not be exposed to clients directly.
- [Model Context Protocol](./mcp.md) — The same aggregation and policy job, applied to capability servers
- [Context Map](../../ddd/context-map.md) — A gateway can expose the open host service that a map shows at a context's edge
- [Front Controller](../../enterprise/front-controller.md) — An application programming interface (API) gateway is a front controller across services
- [Sticky Session](./sticky-session.md) — A streaming gateway needs connection affinity so a rebalance does not cut the flow
- [Service Discovery](./service-discovery.md) — Behind the gateway, discovery supplies the live instances it routes to
- [Agent2Agent](../coordination/a2a.md) — Fronts agent-to-agent calls as well as service calls.
- [Global Traffic & Ingress](../../../themes/global-traffic-and-ingress.md) — This theme says when to keep one front door, and how to keep it unbypassable.
- [Defense in Depth](../../../principles/defense-in-depth.md) — A gateway is one layer; each service still checks for itself.
- [Authorization Enforcer (RBAC)](../../security/authorization-enforcer.md) — Services behind it ask the enforcer what an admitted caller may do
- [Geode](./geode.md) — Can front each geode node's compute

**Generalizes**

- [Backend-for-Frontend](./bff.md) — One backend per frontend, atop the gateway idea

**Specializes**

- [Single Access Point](../../security/single-access-point.md) — The gateway is this principle applied to client traffic across services

**Often confused with**

- [Reverse Proxy](./reverse-proxy.md) — Route + cross-cutting concerns vs. plain proxying
- [Ambassador](./ambassador.md) — Client-side networking proxy vs. server-side entry point

**Prevents**

- [Chatty I/O](../../../hazards/chatty-io.md) — Gateway aggregation cuts the round trips of a chatty client on a slow network

**Exposed to**

- [Host Header Rewriting](../../../hazards/host-header-rewriting.md) — Can fall into host header rewriting when a managed front door overrides the origin host by default; turn that setting off
- [Busy Front End](../../../hazards/busy-front-end.md) — Can fall into busy front end when a gateway that transforms payloads itself spends the tier's cores on that work
- [Extraneous Fetching](../../../hazards/extraneous-fetching.md) — Can fall into extraneous fetching when fixed response shapes ship fields and rows the client never shows
- [N+1 Query](../../../hazards/n-plus-1-query.md) — Can fall into n plus 1 query when composing a response by calling a backend per item repeats the pattern across services

**Demonstrated by**

- [Distributed Rate Limiter](../../../designs/distributed-rate-limiter.md) — demonstrates the gateway applying cross-cutting request policy — identify, check, admit or reject — before traffic reaches services
- [Uber](../../../designs/uber.md) — centralizing auth, rate limiting and routing at one edge is the api-gateway's whole job
- [Ticketmaster](../../../designs/ticketmaster.md) — the single entry point that authenticates and routes to backend services is the API-gateway role
- [Payment System](../../../designs/payment-system.md) — the payment system uses the gateway as its one hardened, signature-verifying entry point
- [YouTube](../../../designs/youtube.md) — An upload surface concentrates auth and limits at the single gate
- [Facebook Post Search](../../../designs/fb-post-search.md) — The gateway keeps abuse control out of the search tier
- [Instagram](../../../designs/instagram.md) — One entry point means no client depends on a single API service instance
- [Tinder](../../../designs/tinder.md) — One entry point in front of three very different request shapes

**Implemented by**

- [Networking](../../../capabilities/networking.md) — Available as a managed product on every cloud.
- [Load balancers, proxies & gateways](../../../comparisons/load-balancers-and-gateways.md) — The gateway products that sell this pattern, compared on policy surface and license.

<!-- relationships:end -->
