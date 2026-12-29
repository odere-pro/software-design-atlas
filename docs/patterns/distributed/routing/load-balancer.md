---
title: Load Balancer
description: Spreads requests across many identical instances
area: distributed-scale
owner: Oleksandr Derechei
tags: [routing, availability, load-balancing]
status: stable
aliases: [LB, load balancing, ELB, ALB, L7 load balancer, traffic distribution]
solves: [one server is maxed out and there is no bigger machine to buy, every deploy means downtime because a single box serves all the traffic, when a machine dies users get errors until somebody notices and reboots it, clients hardcode server addresses and break whenever we replace a machine, one instance is pegged at 100% CPU while the others sit idle]
asks: [How do I put several copies of my web server behind one address and share visitors between them?, What is the component that sits in front of a server pool and picks a healthy machine for each request?, "My website runs on three computers, so how do I send each visitor to one that is working?", "Should I use round-robin or least connections, and how do I drain in-flight requests from a backend during deploys?"]
---

# Load Balancer

Sits in front of a fleet of interchangeable instances and spreads every incoming request across them. It steers around any instance that health checks mark as down. No single machine carries all the traffic, and the fleet can grow or shrink without a caller noticing.

## What it is
<!--meta block=description-->

A load balancer presents one stable address in front of a pool of identical backend instances. It decides, per request or connection, which one handles it. It tracks which instances exist, polls their health and applies a routing algorithm across the survivors.

## Explained
<!--meta block=explain-->

A load balancer is one stable address that spreads requests across identical copies of your service and skips the ones that are down. Callers talk to the balancer, never to a copy. So you can add copies, restart them and deploy without callers noticing. That holds only if health checks drop dead copies quickly and draining lets in-flight requests finish. Without a balancer, one machine caps your capacity and its crash ends the service. Clients that pick copies themselves each need a current list, and they hit dead copies. The balancer keeps the list and polls a health check on each copy. It picks among the healthy ones by a rule such as round-robin (take turns) or least connections. Choose it over buying a bigger machine once one box cannot hold the load or must not be your single point of failure. Reading the request to route by path or cookie (Layer 7) costs more per request than forwarding raw connections (Layer 4); the variations list both.

- **Single point of failure.** The balancer can fail too, so run two behind a shared address.
- **Blind turns.** Taking turns ignores real load, so use least connections when requests differ in cost.
- **Sticky sessions.** Pinning a user to one copy unbalances load, so keep session data outside the copies.

**Example.** Three copies each handle 100 requests a second, and traffic is 240 a second, so each gets 80. One copy crashes. The balancer checks every 5 s and drops a copy after 2 misses. So for about 10 s a third of traffic, 80 a second, goes to a dead copy, and about 800 requests fail. Then the two survivors get 120 each, over their 100, so the site slows anyway. With 4 copies, each takes 60, and after a loss the other three take 80. The cost is the extra copy kept spare, plus the 10 s detection gap.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a caller reach a fleet whose members come and go? The balancer probes every instance and keeps the list of healthy ones (1 to 3). Instance C fails its probes, so the balancer sends it no more requests. The client only ever uses one address (4)."
flowchart LR
    C["Client"]:::ext
    LB["Load balancer, keeps the healthy list"]
    subgraph Fleet["One pool of interchangeable instances"]
        A["Instance A"]
        B["Instance B"]
        D["Instance C, down"]
    end
    LB -->|"1 health probe, answered"| A
    LB -->|"2 health probe, answered"| B
    LB -->|"3 health probe, no answer: out of rotation"| D
    C -->|"4 request to the one stable address"| LB
    LB -->|"5 forward to instance B"| B
    B -->|"6 response"| LB
    LB -->|"7 answer the client"| C
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Layer 4 versus Layer 7** — L4 balances raw Transmission Control Protocol (TCP) and User Datagram Protocol (UDP) connections by IP and port. L7 reads the HTTP request, so it can route on path, header or cookie, not just on load.
- **Round-robin / weighted round-robin** — Cycle through instances in order, optionally weighting by declared capacity so a bigger instance is handed a proportionally bigger share.
- **Least connections / least response time** — Send the next request to whichever instance currently holds the fewest open connections or answers fastest. This adapts better than round-robin when request costs vary.
- **Balancing at name resolution** — Some of the spreading happens in the Domain Name System (DNS), before any balancer is reached. Return several addresses for one hostname, or answer each resolver with the address of the nearest healthy site. DNS needs no extra device in the request path, and it is one common way to divide traffic between regions. Another is anycast: many sites announce the same IP address, and the network takes each client to a near one. DNS is the least precise method. Some resolvers and clients cache answers past the time to live (TTL) you set. A site withdrawn from rotation can then keep receiving traffic for minutes. The shares are approximate. Use DNS as the layer above real balancers, not instead of one.
- **[Consistent Hashing](./consistent-hashing.md)** — Hash a request key, such as client IP or session id, so the same client lands on the same instance. You give up a perfectly even spread and need no central session state.
- **[Sticky Session](./sticky-session.md)** — Pin a client's whole session to one instance, typically via a cookie the balancer sets. In-memory session state then stays on that instance, so you do not need to share it or move it to an external store.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Turns many small instances into one logical service** — capacity scales by adding instances, not by upsizing one box.
- **Removes a single instance** as a single point of failure. Once health checks mark it down (interval times miss count) it is skipped, but requests sent before that fail.
- **Centralizes health checking** and instance discovery so callers never track the current pool themselves.
- **Enables near-zero-downtime deploys** — with draining and readiness checks, roll instances out of and back into rotation one at a time.

### Cons
<!--meta polarity=con-->

- **Single point of failure** — the balancer itself becomes one unless it is made redundant in turn.
- **Naive algorithms ignore real load** — round-robin can overload a slow instance as readily as a fast one.
- **Sticky sessions reintroduce affinity to one instance**, undoing some of the flexibility scaling was meant to buy.
- **Adds a network hop**, and at Layer 7 a place where Transport Layer Security (TLS) termination and request parsing add latency and bugs.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You run more than one interchangeable instance** of a service and need one stable entry point to it.
- **You need to scale horizontally** past what a single instance can serve.
- **Instances can fail**, redeploy, or be added and removed, and callers should not have to track or retry against the changing pool.

### Avoid when
<!--meta polarity=avoid-->

- **There is only ever one instance** — the balancer is pure overhead with nothing to spread across.
- **Requests must reach one specific stateful process** — route directly or shard instead of balancing.
- **Need routing, not spreading** — you want requests routed by path or tenant, not spread for capacity. That is closer to an [API Gateway](./api-gateway.md)'s job.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One spare copy sized to absorb a crash** — Traffic is 240 requests a second. Three copies each handle 100, so each takes 80. If one copy crashes, the two survivors take 120 each and the site slows anyway. Run four copies: each takes 60, and after a loss the other three take 80. You pay for one idle copy so a loss does not overload the rest, though requests sent before the health check drops it still fail.

- **Least connections when request costs differ** — Your service answers cheap lookups and slow exports from the same pool. Taking turns hands a copy new work while it is still stuck on exports, so it falls behind. Send each request to the healthy copy holding the fewest open connections instead. Load then follows real work, not request count.

  ```typescript
  type Copy = { addr: string; healthy: boolean; open: number };

  function pick(pool: Copy[]): Copy {
    const live = pool.filter((c) => c.healthy);
    if (live.length === 0) throw new Error("no healthy copy");
    return live.reduce((a, b) => (b.open < a.open ? b : a));
  }
  ```

- **Draining one copy at a time during a deploy** — Take one copy out of rotation and let in-flight requests finish within the draining delay. Deploy it, return it once its [readiness check](../resilience/health-endpoint.md) passes, then move to the next. The others carry its share meanwhile, so keep a spare copy. Callers keep one address throughout.

- **Two balancers behind one shared address** — Run a second balancer that takes over the shared address when the first one fails. A lone balancer turns every copy behind it unreachable the moment it stops. The pair costs one more balancer, and it removes the balancer as a single point of failure for the pool.

### Bad
<!--meta polarity=bad-->

- **Sticky sessions over in-memory session state** — Each user is pinned to one copy because their session lives in that copy's memory. Heavy users pile onto a few copies while others idle, so the pool stays unbalanced. When a pinned copy crashes, its users lose their sessions. Keep session data outside the copies and make each a [stateless service](stateless-service.md); the balancer can then send any request anywhere.
- **A health check tied to a shared dependency** — Each copy's check calls the shared database, so one database outage fails every check at once. Some balancers then return errors for all traffic. Others send it to every copy, healthy or not. Check a real dependency path, but not one every copy shares, and alert when the healthy count drops.
- **Name resolution as the only balancer** — You return several addresses for one hostname and call it balanced. Resolvers and clients can cache the answer past the time to live you set, so a withdrawn site may keep receiving traffic. The shares between addresses are only approximate. Use name resolution to split traffic between regions, with a real balancer in each.
- **Spreading requests that need one stateful process** — Every request for a given record must reach the one process that holds that record. Spreading them across copies sends most requests to a copy that lacks the state, so they fail or read stale data. Route by key with [consistent hashing](consistent-hashing.md) or shard the data instead of balancing evenly.

## Use cases
<!--meta block=usecases-->

- **A web tier that has outgrown one machine** — One box can no longer hold the load, or its crash would end the service. Put identical copies behind one address so capacity grows by adding copies, not by buying a bigger machine. See [autoscaling](autoscaling.md) to resize the pool with demand.
- **Deploys that must not drop requests** — You ship several times a day and callers must not see restarts. The balancer drains each copy and returns it after its health check passes, so the service stays up through the rollout.
- **A gradual release to a share of traffic** — A new version first takes a small share of requests, as in a [canary release](canary-release.md). Give its copies a small weight in weighted round-robin. Raise the weight while balancer error rate and latency hold, and set it to zero to roll back.
- **Many long-lived connections on a scaled-out tier** — A chat or live-update service holds a persistent connection per user, and connections differ in lifetime. Use least connections and a per-backend connection limit so no copy fills up while others sit idle. Watch active connections per backend for imbalance.
- **A pool that changes size and membership** — Copies fail, restart, join and leave through the day. Callers should not track that list. The balancer keeps it and polls each copy. Requests sent before a dead copy is dropped still fail, so set check interval times fail threshold to the outage you accept.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — least-connections routing over a health-filtered pool"
interface Instance { id: string; healthy: boolean; connections: number }

class LoadBalancer {
  constructor(private readonly instances: Instance[]) {}

  // Picks the healthy instance with the fewest open connections.
  private next(): Instance {
    const healthy = this.instances.filter((i) => i.healthy);
    if (healthy.length === 0) throw new Error("no healthy instances");
    return healthy.reduce((best, i) =>
      i.connections < best.connections ? i : best
    );
  }

  async route<T>(fn: (i: Instance) => Promise<T>): Promise<T> {
    const inst = this.next();
    inst.connections++;
    try {
      return await fn(inst);
    } finally {
      inst.connections--; // freed whether the call succeeded or not
    }
  }

  markUnhealthy(id: string): void {
    const inst = this.instances.find((i) => i.id === id);
    if (inst) inst.healthy = false; // dropped from rotation, not removed
  }
}
```

## In the wild
<!--meta block=wild-->

- **HAProxy** — Open source since 2001; the `balance` directive picks `roundrobin`, `leastconn` or `source` hashing, and `option httpchk` runs active health checks. {#wild-haproxy}
- **NGINX** — Since 2004; an `upstream` block pools servers, round-robin by default or `least_conn`, and `max_fails` within `fail_timeout` marks one unavailable. {#wild-nginx}
- **AWS Elastic Load Balancing** — Since 2009. Application (L7) and Network (L4) balancers route to target groups and skip unhealthy targets, unless all are unhealthy. {#wild-aws-elb}
- **MetalLB** — Bare-metal Kubernetes load balancer: Layer 2 mode sends an address's traffic to one node. In Border Gateway Protocol (BGP) mode, routers spread it. {#wild-metallb}
- **Envoy** — Open-sourced by Lyft in 2016; picks hosts by least request, ring hash or Maglev, and outlier detection ejects hosts returning consecutive 5xx. {#wild-envoy}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Balancing algorithm** — Round-robin, weighted round-robin, least-connections, least-response-time, or hash-based; the choice decides how evenly work spreads when request costs vary.
- **Health-check interval and thresholds** — How often the pool is probed, and the per-probe timeout. The thresholds set how many consecutive passes or failures move an instance in or out of rotation. Interval times fail threshold is the outage you accept before ejection: 5 s times 2 is the 10 s in the example. Keep the timeout below the interval.
- **Connection draining delay** — Grace window for an instance being removed. It keeps serving in-flight requests but receives no new ones, so deploys do not cut requests that finish within the delay. On an AWS target group it is `deregistration_delay.timeout_seconds`.
- **Idle connection timeout** — How long an idle client or upstream connection is held open before the balancer closes it and frees the slot.
- **Per-backend connection limit** — Maximum concurrent connections routed to one instance before the balancer treats it as full and looks elsewhere. HAProxy sets this limit per server with `maxconn`.

### Signals to watch
<!--meta polarity=signal-->

- **Per-instance request distribution** — Requests or connections landing on each backend; a lopsided spread means the algorithm, weights, or stickiness are concentrating load.
- **Healthy backend count** — Instances currently passing health checks versus the pool total — the number that must never quietly reach zero.
- **Balancer error rate and latency** — 5xx returned by the balancer and its added p99, distinguishing balancer-side faults from slow or failing backends.
- **Active connections per backend** — Open connections each instance is holding; sustained imbalance flags a slow instance still passing health checks.

### Failure modes under load
<!--meta polarity=failure-->

- **Empty pool** — Every backend fails its health checks at once. A check that is too strict, or tied to a shared dependency, can cause this across the fleet. Some balancers then return errors for all traffic. Others fail open: AWS target groups and, by default, Envoy send requests to every backend, healthy or not.
- **Slow instance absorbs its share** — Round-robin keeps sending an even share to an instance that passes health checks but responds slowly. The slowest requests then get slower.
- **Cold-start overload on recovery** — A just-added or just-recovered cold instance gets its full share at once. It is overwhelmed before caches and pools warm up. Set a slow-start ramp (HAProxy `slowstart`, ALB `slow_start.duration_seconds`) so its share grows over a warm-up window, or cap its connections until it is warm.
- **Sticky-session concentration** — Session affinity pins load unevenly, and a recycled instance drops the in-memory sessions pinned to it.

### Readiness checklist
<!--meta polarity=check-->

- The balancer itself is redundant, so it is not a single point of failure: multiple nodes, or a managed service spanning several availability zones
- Health checks exercise a real dependency path, not just a static 200, but are not so coupled that a shared outage empties the pool
- Connection draining is enabled so in-flight requests finish before an instance leaves rotation
- Backends are genuinely interchangeable — no local state, or state externalized — before load is spread across them
- Alerting fires when the healthy-backend count drops below a safe threshold

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [System Design Interview](../../../themes/system-design-interview.md) — Spread requests across the fleet {#fluency-system-design-interview}
- [Performance](../../../themes/performance.md) — Spread work across many instances {#fluency-performance}
- [Scalability](../../../themes/scalability.md) — Distribute across a horizontal fleet {#fluency-scalability}
- [Global Traffic & Ingress](../../../themes/global-traffic-and-ingress.md) — Choose a healthy region for every request {#fluency-global-traffic-and-ingress}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [API Gateway](./api-gateway.md) — The gateway fronts, the balancer spreads
- [Consistent Hashing](./consistent-hashing.md) — Hash to pin a client to an instance
- [Autoscaling](./autoscaling.md) — Balance across the pool autoscaling resizes
- [Stateless Service](./stateless-service.md) — A stateless backend lets the balancer treat every replica as interchangeable.
- [API Routing](./api-routing.md) — The balancer spreads load across one service's instances after routing has chosen the service
- [Reverse Proxy](./reverse-proxy.md) — The balancer is usually a reverse proxy doing the spreading
- [Service Mesh](./service-mesh.md) — A mesh pushes the policy into every sidecar so east-west traffic balances at the source
- [Make Everything Redundant](../../../principles/redundancy.md) — The balancer is what turns a spare instance into a serving one
- [Design to Scale Out](../../../principles/scale-out.md) — The balancer is what turns instance count into usable capacity
- [Deployment Stamp](./deployment-stamp.md) — The pool it balances across can be whole stamps, not just instances
- [Blue-Green Deployment](./blue-green-deployment.md) — The pool it fronts can be a whole release, swapped in one call
- [Geode](./geode.md) — Chooses the node by proximity and health, since every node can serve every request
- [Service Discovery](./service-discovery.md) — Needs a live instance list, which is what discovery produces
- [Rolling Deployment](./rolling-deployment.md) — Rolling deployments rely on its readiness and draining of instances
- [Regions & Availability](../../../capabilities/regions.md) — Zone-spread instances are what it balances across
- [Container Orchestration](../coordination/container-orchestration.md) — Orchestrators publish and update the balanced service name for you
- [WebSocket](../../messaging/websocket.md) — Long-lived WebSocket connections need longer idle timeouts and sticky routing
- [Failover](../coordination/failover.md) — A standby balancer takes over the shared address when the active one fails

**Alternative to**

- [Sharding](./sharding.md) — Route by key to the shard that owns the state instead of spreading evenly

**Has variant**

- [Sticky Session](./sticky-session.md) — Session affinity pins a user to one instance

**Enables**

- [Canary Release](./canary-release.md) — Weighted routing is what makes a gradual release possible
- [Compute](../../../capabilities/compute.md) — Balancers spread requests across the instances compute rents you.

**Requires**

- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — Load balancers route only to healthy instances

**Exposed to**

- [Cascading Failure](../../../hazards/cascading-failure.md) — Can fall into cascading failure when redistributing a dead node's share overloads the survivors
- [Host Header Rewriting](../../../hazards/host-header-rewriting.md) — Can fall into host header rewriting when the balancer sends the backend's own host, and the backend builds cookies and redirects from it

**Demonstrated by**

- [WhatsApp](../../../designs/whatsapp.md) — distributing many persistent connections evenly over a horizontally scaled tier is textbook load balancing
- [Facebook Live Comments](../../../designs/fb-live-comments.md) — it shows content-aware routing of streams by video id, not merely even distribution of traffic
- [Ad Click Aggregator](../../../designs/ad-click-aggregator.md) — The design puts one in front of a stateless ingest tier so the stream, not the web tier, is the limit
- [Dropbox](../../../designs/dropbox.md) — Shows a load balancer fronting a control plane while the bulk bytes bypass it
- [Google News](../../../designs/google-news.md) — A load balancer in front of stateless app servers keeps the origin up through a zone loss
- [Instagram](../../../designs/instagram.md) — Shows the load balancer as the spreader in front of stateless tiers that scale by count
- [Robinhood](../../../designs/robinhood.md) — Long-lived connections make the balancer's job affinity, not even spread
- [Ticketmaster](../../../designs/ticketmaster.md) — A load balancer spreads event-page traffic over 6 Event service instances at 2,000 requests/s each

**Implemented by**

- [Load balancers, proxies & gateways](../../../comparisons/load-balancers-and-gateways.md) — Which balancer answers on port 443 — the cloud's own against NGINX, HAProxy, Envoy and Traefik.
- [Networking](../../../capabilities/networking.md) — Every cloud sells this at both layers.

<!-- relationships:end -->
