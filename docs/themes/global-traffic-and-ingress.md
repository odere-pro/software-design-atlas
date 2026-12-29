---
title: Global Traffic & Ingress
description: "Getting every request to a healthy region, and screening it on the way in"
area: themes-operating
owner: Oleksandr Derechei
tags: [routing, availability, load-balancing, edge]
status: stable
aliases: [global load balancing, multi-region failover, geo routing, ingress]
asks: [How do I steer users away from a data centre that is down and towards one that still works?, "What covers choosing which part of the world serves a user, plus having a single guarded front door?", "If our servers in one country stop working, how do we send people to servers in another country?", "Should we use DNS steering or anycast with regional health probes, and how do we stop clients bypassing the WAF?"]
---

# Global Traffic & Ingress

How a request finds a healthy region, what it passes through on the way in, and what happens when a region stops answering.

## The question
<!--meta block=description-->

Once a system runs in several regions, deciding where each request goes becomes a reliability decision. That is global traffic routing; ingress is the way in. The entry point has two jobs. It probes the regions continuously to know which can serve right now. It is also the only way in, so that screening cannot be bypassed. A failed entry point takes down everything behind it, so spend on its availability and treat its configuration as production code.

## Explained
<!--meta block=explain-->

Global traffic routing sends each request to a region that is working right now. It also makes one entry point the only way in, so that checks on requests cannot be skipped. The router probes each region continuously and stops sending traffic to one that answers badly. A regional outage then fails requests only until its traffic has moved, provided the other regions hold the data and have room. Choose how fast to react; the example below prices both speeds. Choose one entry point over several when you need every request screened the same way. For API calls it can be an [API gateway](../patterns/distributed/routing/api-gateway.md), one front door for all of them. A gateway in one region fails with that region. Make the health check test only what a request needs inside that region. A check of every dependency becomes load of its own (see [health endpoint](../patterns/distributed/resilience/health-endpoint.md)).

- **Total failure.** Nothing behind a failed entry point is reachable, so run it redundant and roll out each configuration change in stages.
- **Bypass.** A leaked backend address skips screening, so make the reverse proxy refuse calls that skipped the entry point, and test with a direct call.

**Example.** Three regions each take 1,000 requests a second and can hold 1,500. The router checks each every 10 s and removes a region after 3 failures. If region A dies, removal takes 20 to 30 s and 20,000 to 30,000 requests fail. A's 1,000 requests then split 500 each to B and C, which sit at exactly 1,500. Any retry or growth overloads them, so size for one region lost plus headroom. Removing after 1 failure cuts the loss to at most 10,000. But a one-off blip would then also push the neighbours to their limit. If the router steers by DNS, resolvers that cached A's address keep sending users there after removal.

## The tradespace
<!--meta block=tradespace-->

The first tension in global routing is between reacting fast and reacting correctly. Probe often with a strict threshold, and a region stops receiving traffic soon after its first failed probes, even if the fault is brief. Its traffic then lands on neighbours that must carry it too. Probe rarely and forgivingly, and users meet a broken region for about the probe interval times the failure threshold. Readmit a region only after several passes in a row, so that it does not flap. If every region fails its probe, keep routing to them rather than nowhere, because the check itself may be wrong.

The second tension is between concentrating and spreading. One entry point makes failover a single decision. It also makes screening enforceable, but only while backends reject traffic that skipped it. If it fails, nothing behind it is reachable. Spreading means several entry points, for example one per region with DNS choosing between them. No single edge then fails for all, but you must keep the same screening rules on each. DNS becomes the shared dependency, and failover lags while resolvers hold the old address.

The third tension is how much the edge should do. Caching and screening at the edge cut work for every region, and caching and compression cut latency. Each one also runs on the edge service, not in the application that the team deploys. So the more the edge does, the more depends on it, and the worse its outage. In July 2019 one rule in Cloudflare's web application firewall (WAF) exhausted the CPUs that serve web traffic across its whole network. The outage lasted 27 minutes.

```mermaid caption="Which requests reach a region's instances, and where do the others stop?"
flowchart LR
    U["Client"] -->|"request"| E["Edge: screen, then cache"]
    E -->|"hit within its time to live"| C["Answered at the edge, no region touched"]
    E -.->|"fails screening"| B["Rejected at the edge"]
    E -->|"miss"| R{"Global router: which regions pass probes?"}
    R -->|"probes pass"| PA["Region A reverse proxy"]
    R -.->|"3 failed probes: removed"| PB["Region B: no requests, A takes its share"]
    PA -->|"arrived through the edge"| I["Region A instances"]
    X["Direct call to a leaked backend address"] -.->|"refused: skipped the edge"| PA
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) {#tour-health-endpoint}

Health-based routing is only as good as the answer the probe gets. Probe an endpoint that checks what a request needs inside that region, and a region that cannot serve leaves rotation. Leave out a dependency that all regions share, because its failure would mark them all down at once. The endpoint is also a manual lever: make it report unhealthy, and new traffic goes elsewhere.

**Runs as:** Kubernetes, Application Insights, Spring Boot Actuator, Application Load Balancer, AWS Elastic Load Balancing.

### [Load Balancer](../patterns/distributed/routing/load-balancer.md) {#tour-load-balancer}

Spread requests over the regions that can serve, and stop sending to one that cannot. That needs a router that sees every region. Azure Front Door is one that can also screen and cache. AWS Global Accelerator and DNS failover only route, so screen at a separate edge service or in each region. A regional load balancer then does the same over the instances in each region. Weights ramp a release or drain a region for maintenance.

**Runs as:** HAProxy, Application Load Balancer, NGINX, Azure Application Gateway, AWS Elastic Load Balancing.

### [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) {#tour-gatekeeper}

Malicious and malformed requests are cheapest to reject at the edge, before they use a connection, a thread or a database call behind it. One check there protects every region, provided every backend refuses requests that skipped it. Attach the web application firewall to the global edge service: on a regional load balancer it screens only that region.

**Runs as:** OpenSSH privilege separation, AWS WAF, Postfix, Azure Web Application Firewall, Google Cloud Identity-Aware Proxy.

### [Content Delivery Network](../patterns/distributed/routing/cdn.md) {#tour-cdn}

Static assets answered from the edge cache never reach a region while the copy is fresh. Misses and expired entries still do. If you configure it, the edge also serves expired copies for a bounded time while the origin is down. Set that time longer than the outage you plan to survive.

**Runs as:** Akamai, Amazon CloudFront, Cloudflare, Azure Front Door, Fastly.

### [Reverse Proxy](../patterns/distributed/routing/reverse-proxy.md) {#tour-reverse-proxy}

Inside each region, one hop terminates connections and forwards to instances. Certificate handling and connection reuse belong there. So does the check that a request came through the global entry point. Combine a network rule with a header or token that identifies your own edge. On a shared edge service, an address range alone also admits its other customers.

**Runs as:** NGINX, Application Load Balancer, Caddy, Azure Application Gateway, Traefik.

### [API Routing](../patterns/distributed/routing/api-routing.md) {#tour-api-routing}

The path, host, header or version prefix of a request can name its destination. So two versions of an application programming interface (API) can run at once, each with its own backends. In a gradual release, callers who name a version get it, and weights move the rest in steps.

**Runs as:** NGINX, Amazon API Gateway, Envoy, Azure API Management, Kubernetes Gateway API.

### [Sticky Session](../patterns/distributed/routing/sticky-session.md) {#tour-sticky-session}

A user part-way through a session should not flip between two versions of a front end. Affinity keeps the user on one destination and gives up even distribution. It also slows draining, because you must wait for sessions to end. If the destination fails, its users move anyway, so keep any state that matters in a shared store.

**Runs as:** HAProxy, ALB, NGINX, Application Gateway, AWS Elastic Load Balancing.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Move | Reach for |
| --- | --- | --- |
| Traffic spread across regions and pulled away from failing ones | Route on health across regions | [Load Balancer](../patterns/distributed/routing/load-balancer.md) |
| The router to know that a region answers but cannot serve | Probe what a request needs in that region | [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) |
| Bad requests rejected before they cost a region anything | Screen at the edge | [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) |
| Static content served without touching a region while the copy is fresh | Cache at the edge | [Content Delivery Network](../patterns/distributed/routing/cdn.md) |
| One place per region to terminate connections and enforce entry | Front the instances | [Reverse Proxy](../patterns/distributed/routing/reverse-proxy.md) |
| Two API versions live at once during a release | Route by version | [API Routing](../patterns/distributed/routing/api-routing.md) |
| A user not to flip between versions mid-session | Pin the destination | [Sticky Session](../patterns/distributed/routing/sticky-session.md) |

## Related areas
<!--meta block=siblings-->

- [Scale Units & Stamps](./scale-units-and-stamps.md) — What the router is choosing between: how big each unit is, and what a spare one costs.
- [Health Modeling](./health-modeling.md) — What "healthy" should mean in the answer the probe returns, and how that answer is assembled.
- [Securing Availability](./securing-availability.md) — The entry point's screening as a security control, and what to do when the screen fails.
- [Performance](./performance.md) — Balancing, caching and edge delivery as ways to cut latency.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Health Modeling](./health-modeling.md) — A router can act on the verdict and stop using a failed region.
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — For API calls, one gateway can screen every request the same way.
- [Single Access Point](../patterns/security/single-access-point.md) — The one mandatory way in that screening depends on.
- [Geode](../patterns/distributed/routing/geode.md) — Routing to any healthy region assumes every region can serve any request.

<!-- relationships:end -->
