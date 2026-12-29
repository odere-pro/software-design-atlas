---
title: Stateless Service
description: "Keeps no per-client state in memory, so any instance can serve any request"
area: distributed-scale
owner: Oleksandr Derechei
tags: [scalability, state-management, availability, decoupling]
status: stable
aliases: [share-nothing architecture, stateless server, stateless web tier, externalized session state]
solves: [when a server restarts everyone logged into it gets signed out, users have to keep hitting the same box or their session disappears, I can't just add more instances because each one keeps its own session data in memory, a crashed instance loses every in-progress request that was on it, scaling out breaks logins because sessions live in one machine's RAM]
asks: [How do I move shopping carts out of server memory so the load balancer can pick any node?, What is the design called where servers remember nothing about a user between one request and the next?, Why does my shopping cart go empty when the website moves me to another server?, "How do we drop sticky sessions so autoscaling and rolling deploys keep user context: signed tokens or a shared cache?"]
---

# Stateless Service

Moves client session state out of the instance, so the fleet can scale out, fail over and redeploy without a user noticing.

## What it is
<!--meta block=description-->

Session state lives in a token or a shared store, not in instance memory, so adding, removing and replacing instances is cheap. Use it when you run several instances behind a load balancer. The cost is that the state is relocated, not removed: the shared store now carries it.

## Explained
<!--meta block=explain-->

A server that holds a session in memory forces the client back to the same copy, called a [sticky session](sticky-session.md), and when that copy dies the session dies with it. That blocks scaling out, makes rolling deploys drop sessions and turns removing a copy into a data move. A stateless service keeps nothing about a client in memory between requests, so any copy can answer any request. What a request needs, such as who the caller is or what is in the cart, travels in a token or is read from a shared store and written back. Choose it over sticky sessions when you run several copies behind a load balancer or add and remove them automatically.

- **Store round trip.** Every request pays a store trip, so cache only rarely changing values and treat the cache as disposable, never the only copy.
- **Shared dependency.** The store becomes a bottleneck and a single point of failure, so replicate it and watch its latency.
- **Heavy tokens.** Big tokens bloat every request and hit cookie size limits, so carry an ID and keep the rest in the store.
- **Poor fit.** Long-lived connections and large in-memory data do not fit, so keep those as separate stateful parts.

**Example.** A cart service runs 3 copies for 10,000 active shoppers, so about 3,333 per copy, and a deploy restarts the copies one at a time. With carts in each copy's memory, every restart wipes about 3,333 carts, 10,000 over the deploy. With carts in a shared store, no cart is lost and any copy answers any shopper. The cost is that each request spends about 2 ms reading the cart and up to 2 ms writing it back. So 500 requests a second make up to 1,000 store operations a second on a dependency that now must stay up.

## How it works
<!--meta block=structure-->

```mermaid caption="How can a request be served by an instance that has never seen this client? Step 2 picks whichever instance is free, because steps 3 and 4 keep the only copy of the session outside the tier — so killing an instance mid-deploy loses no session, and draining it first drops no request."
flowchart LR
    Client["Client"]:::ext
    LB["Load balancer"]
    subgraph Tier["Interchangeable instances — no client is pinned"]
        A["Instance A"]
        B["Instance B"]
        N["Instance N"]
    end
    Store[("Shared session store")]
    Client -->|"1 request + session id"| LB
    LB -->|"2 any instance will do"| A
    LB -->|"2 any instance will do"| B
    LB -->|"2 any instance will do"| N
    B -->|"3 read the session"| Store
    B -->|"4 write it back"| Store
    B -->|"5 response"| LB
    LB -->|"6 response"| Client
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Externalized session store** — Session state moves to a shared store (a database, Redis or Valkey, a [distributed cache](../../caching/distributed-cache.md)) that every instance reads and writes. Sessions survive an instance dying.
- **Token-carried state** — The request carries its own context in a signed token, such as a JSON Web Token (JWT). A handler needs no store lookup on the hot path, at the cost of token size and harder revocation.
- **[Sticky sessions](./sticky-session.md) (the compromise)** — A load balancer pins each client to one instance, so in-memory state still works. This is the affinity statelessness removes, kept only as a stopgap when externalizing state is impractical.
- **Stateless compute over managed storage** — The compute tier is fully disposable and all state is delegated to managed backing services — the shape behind serverless functions and twelve-factor processes.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Any instance serves any request**, so scaling out is just adding instances behind a load balancer.
- **Losing an instance loses no session state**: once health checks eject it the load balancer routes around it, though requests in flight on it fail, so keep handlers [idempotent](../../messaging/idempotency.md) and retry.
- **Rolling deploys**, blue-green and autoscaling get much simpler because instances are disposable, once draining and readiness gating are in place.
- **No sticky-session routing needed**: round-robin or least-connections works.

### Cons
<!--meta polarity=con-->

- **Every request pays to load** (and write back) state from an external store, adding latency.
- **That shared store** becomes a common dependency and a new bottleneck or single point of failure.
- **Carrying large state** in tokens bloats every request and can hit header or cookie size limits.
- **Inherently stateful workloads** — long-lived connections, big in-memory working sets — do not fit cleanly.
- **Concurrent writes to one session**: any instance can write the same session at once, so concurrent updates need versioning or atomic store operations.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need to scale** a service horizontally behind a [load balancer](./load-balancer.md).
- **You want instances to be disposable** — for autoscaling, rolling deploys, and fast failover.
- **Each request can carry its context** or cheaply fetch it from a shared store.
- **You are moving work out of the database** — formatting and business rules lifted off a [busy database](../../../hazards/busy-database.md) land on a tier you grow by adding instances.

### Avoid when
<!--meta polarity=avoid-->

- **The work is inherently stateful** — a long-lived session, a large in-memory working set, or a stateful protocol.
- **The per-request cost of loading** external state dominates and cannot be cached away.
- **A single instance is simpler** and you have no need to scale out.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Carts in a shared store across a rolling deploy** — A cart service runs 3 copies for 10,000 shoppers and restarts them one at a time. Each copy reads and writes the cart in a shared store, so no restart wipes a cart. Each read or write costs about 2 ms, and 500 requests a second make up to 1,000 store operations a second, so replicate the store and size it for that load.

- **A session ID in the cookie** — Put a signed session ID in the cookie and keep the cart and profile in the shared store. Every request stays small and well under cookie size limits. To revoke a session, delete its one store record; a self-contained token leaves the server no record to delete.

- **Idempotent handlers behind health checks** — When an instance dies, health checks eject it and the [load balancer](load-balancer.md) routes around it, but requests in flight on it fail. Have the client send one request ID with every try, and record that ID in the shared store with the order. A retry on another instance finds the ID and places the order once instead of charging twice.

- **Versioned writes to one session** — Two instances can update the same session at once, and the later write silently erases the earlier one. Store a version with each session and write only if the version still matches. The losing request rereads and retries, so no update vanishes.

  ```typescript
  async function saveCart(store: Store, id: string, change: (c: Cart) => Cart) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { cart, version } = await store.get(id);
      // write only if no other instance wrote since we read
      if (await store.putIfVersion(id, change(cart), version)) return;
    }
    throw new Error("cart changed too often; retry later");
  }
  ```

### Bad
<!--meta polarity=bad-->

- **A local cache as the only copy** — A handler keeps the cart in process memory and writes it to the store later. When [autoscaling](autoscaling.md) removes that instance, or a deploy restarts it, the unsaved cart is gone. Write state to the shared store before you answer, and cache only values that rarely change.
- **The whole cart in a token** — Signing the full cart into a cookie skips the store trip, but every request now carries the cart. A large cart hits header or cookie size limits. A stale or stolen token is also hard to revoke, because the server keeps no record to delete. Carry an ID instead and keep the cart in the store.
- **Forcing a socket server to be stateless** — A chat tier holds long-lived connections, and each connection is state bound to one instance. Reloading session data from a store on every message adds a round trip and still does not let the connection move. Confine the [sockets](../../messaging/websocket.md) to a dedicated stateful tier and keep the request tier around it stateless.
- **One unreplicated session store** — Every instance is disposable, but all of them read sessions from one store node. When that node fails, every instance fails every request at once. You moved the single point of failure instead of removing it. Replicate the store and alert on its latency before you rely on disposable instances.

## Use cases
<!--meta block=usecases-->

- **Rolling deploys without logouts** — You restart a web tier one copy at a time, and users must keep their session and cart. With sessions in a shared store, no restart logs anyone out. Drain each copy before you stop it and gate traffic on readiness, so in-flight requests finish instead of failing.
- **Autoscaling a spiky request tier** — A bidding or ticketing tier sees load jump for minutes at a time. New replicas hold no warm-up state, so the [autoscaler](autoscaling.md) can add them as demand rises. Drain a replica before removing it, and size the shared store for the peak, because each request adds up to two store operations.
- **Leaving sticky sessions behind** — Your load balancer pins each client to one instance, and every instance failure logs those clients out. Move the [session record](../../security/secure-session-manager.md) to a shared store, and round-robin routing replaces the [affinity](sticky-session.md).
- **Functions over managed storage** — Your compute runs as functions whose environments may be created fresh on any call. Keep durable state in a managed backing service, so a fresh environment loses nothing and the platform can add functions freely. Each call pays a store trip, and the backing service must absorb the peak.
- **Query servers over a shared index** — A search or read tier answers queries from indexes held in a shared store. Each query server holds nothing of its own, so you add servers as reads grow. Every server queries the same store, so size and replicate it for the total read load.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a handler that keeps no local state"
// Stateless: the process keeps no per-client state between requests.
// Session state lives in a shared store, so a load balancer may route
// each request to any instance interchangeably.

type Cart = { items: string[]; version: number };

interface SessionStore {
  get(id: string): Promise<Cart | null>;
  put(id: string, cart: Cart, expectedVersion: number): Promise<boolean>; // false = stale write
}

// A pure function of (request, shared store): nothing is remembered in
// this process, so restarting or replacing the instance loses nothing.
// Any instance may write this session, so writes are versioned.
async function addToCart(
  req: { sessionId: string; item: string },
  store: SessionStore,
): Promise<Cart> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = (await store.get(req.sessionId)) ?? { items: [], version: 0 };
    const updated: Cart = { items: [...current.items, req.item], version: current.version + 1 }; // new object
    if (await store.put(req.sessionId, updated, current.version)) return updated;
    // another instance wrote first: reread and retry
  }
  throw new Error("cart changed too often; retry later");
}

// DON'T: an in-memory map ties the client to this one instance —
// it is lost on restart and forces sticky-session routing.
// const carts = new Map<string, Cart>();

```

## In the wild
<!--meta block=wild-->

- **Spring Session** — 1.0 released 2015; replaces the servlet `HttpSession` with one kept in Redis or a database, so any app instance can read it. {#wild-spring-session}
- **AWS Lambda** — launched 2014; execution environments start fresh and are recycled, so functions keep durable state in external services. {#wild-aws-lambda}
- **Kubernetes** — Deployment stable 2017; runs interchangeable replica Pods for stateless workloads, unlike a StatefulSet's stable identities and storage. {#wild-kubernetes}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Replica / instance count** — How many interchangeable instances run behind the load balancer — the primary dial for scaling a stateless tier (replicas, desiredCount).
- **Session store and its time to live (TTL)** — Where externalized state lives and how long entries survive. A shorter TTL ends idle sessions sooner and cuts store size but forces re-login. Start from the idle timeout your product already promises users.
- **Token or store lookup** — Whether request context travels in a signed token or is fetched per request — trading token size and revocation lag against a store round-trip on every call.
- **Load-balancer routing policy** — Round-robin or least-connections instead of session affinity; statelessness is what lets you turn sticky sessions off.
- **State-store connection pool size** — Max connections each instance opens to the shared store. N instances multiply the load on it, so set pool size to the store's max_connections divided by peak instance count, minus headroom (max_connections, pool size).

### Signals to watch
<!--meta polarity=signal-->

- **State-store latency and throughput** — Read/write latency and request rate against the shared store — the dependency every request now touches.
- **Per-instance request distribution** — Requests or CPU per instance; a lopsided spread signals leftover affinity or a routing problem.
- **Store connection saturation** — Connection-pool utilization and rejected connections at the state store as instance count grows.
- **Session cache hit rate** — Fraction of requests served from a fast session cache versus falling through to a slower backing store.

### Failure modes under load
<!--meta polarity=failure-->

- **The state store becomes the bottleneck** — One shared store concentrates all the load. Size it for the aggregate request rate, or it saturates before the stateless tier does.
- **Accidental in-memory state** — A cache, counter, or session quietly kept in instance memory breaks the moment a request lands on a different instance — invisible on one box, corrupt once you scale out.
- **Fat-token bloat** — Watch request header size. Carry an ID in the token and keep the bulk of the state in the store.
- **Cold-cache thundering herd** — After a deploy or scale-up, fresh instances hold no warm cache and hammer the store in unison until it fills.

### Readiness checklist
<!--meta polarity=check-->

- Audit for any request-affecting state kept in instance memory across requests — caches, counters, in-process sessions.
- Externalize session state to a shared store sized for the aggregate request rate, not one instance's.
- Turn off sticky sessions / session affinity at the load balancer once state is external.
- Size the state store's capacity and connection pools for peak instance count, not today's.
- Confirm instances start clean and can serve traffic without a warm-up dependency, or gate readiness until warm.
- Drain in-flight requests on shutdown before the instance leaves the pool.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Twelve-Factor](../../../themes/twelve-factor.md) — Nothing durable held in the process {#fluency-twelve-factor}
- [System Design Interview](../../../themes/system-design-interview.md) — The precondition for horizontal scale {#fluency-system-design-interview}
- [Real-Time Updates](../../../themes/realtime-updates.md) — Keep endpoint servers stateless behind pub/sub {#fluency-realtime-updates}
- [Scalability](../../../themes/scalability.md) — Statelessness is what lets you add instances freely {#fluency-scalability}
- [Continuous Delivery](../../../themes/continuous-delivery.md) — Make an instance safe to replace mid-release {#fluency-continuous-delivery}
- [Workload Composition](../../../themes/workload-composition.md) — The precondition for splitting a workload at all {#fluency-workload-composition}
- [Scale Units & Stamps](../../../themes/scale-units-and-stamps.md) — What makes a whole unit safe to delete {#fluency-scale-units-and-stamps}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Load Balancer](./load-balancer.md) — With no per-client state on any node, a load balancer can send each request to any replica, with no affinity needed.
- [Make Everything Redundant](../../../principles/redundancy.md) — Statelessness is what makes an instance redundant rather than special
- [Prefer Managed Services](../../../principles/managed-services.md) — Statelessness is what lets the durable parts be someone else's problem
- [Container Orchestration](../coordination/container-orchestration.md) — Statelessness pays off when a scheduler is free to move instances at will.
- [Web-Queue-Worker](../../architecture/web-queue-worker.md) — Session state moves to a shared cache, which is what lets the front end scale out at all.
- [Containerization](../coordination/containerization.md) — Immutable images make replacement the normal path, which only works if nothing important lives in the process
- [WebSocket](../../messaging/websocket.md) — Sockets are the state you confine in a dedicated tier.
- [Secure Session Manager](../../security/secure-session-manager.md) — Where the session record lives when the tier keeps no per-client state.
- [Idempotency](../../messaging/idempotency.md) — Retries after a lost instance must not repeat an action.
- [Distributed Cache](../../caching/distributed-cache.md) — A shared cache can hold the externalized session state.
- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — Health checks eject a dead instance so traffic routes around it.
- [Replication](../coordination/replication.md) — Replicate the shared store so it is not a single point of failure.

**Alternative to**

- [Sticky Session](./sticky-session.md) — Sticky sessions keep state on one node; going stateless removes the need for affinity.

**Enables**

- [Design to Scale Out](../../../principles/scale-out.md) — Statelessness is the precondition horizontal scale is built on
- [Deployment Stamp](./deployment-stamp.md) — Statelessness is what lets a whole environment be deleted and rebuilt
- [Compute](../../../capabilities/compute.md) — This is the precondition the platform assumes; autoscaling silently corrupts state without it.
- [Geode](./geode.md) — Required before requests can be routed to whichever node happens to be nearest
- [Application Platforms](../../../comparisons/application-platforms.md) — What every managed application platform demands before it can scale or replace an instance
- [Autoscaling](./autoscaling.md) — New replicas hold no warm-up state, so the pool can grow and shrink freely with demand
- [Competing Consumers](../../messaging/competing-consumers.md) — Stateless workers can be pooled on one queue

**Prevents**

- [Busy Database](../../../hazards/busy-database.md) — Absorbs processing lifted off a shared store, on capacity you can add horizontally

**Demonstrated by**

- [Bitly](../../../designs/bitly.md) — Bitly's Link service is stateless so any instance can serve any request
- [Facebook News Feed](../../../designs/fb-news-feed.md) — statelessness is what lets each tier be sized independently to its own lopsided load
- [Google News](../../../designs/google-news.md) — interchangeable instances make horizontal and elastic scaling trivial, the core payoff of a stateless service
- [Strava](../../../designs/strava.md) — a stateless service is what lets the deliberately thin backend scale by just adding instances
- [Dropbox](../../../designs/dropbox.md) — keeping the service stateless is what lets Dropbox add File Service instances freely under load
- [YouTube](../../../designs/youtube.md) — scaling a request tier freely by holding no session state is the whole point of the pattern
- [ChatGPT](../../../designs/chatgpt.md) — keeping instances stateless is what both forces and enables the runId + Valkey stream rendezvous instead of pinning a client to one box
- [Ticketmaster](../../../designs/ticketmaster.md) — horizontal read scaling works here precisely because instances are stateless and interchangeable
- [Online Auction](../../../designs/online-auction.md) — horizontally scaling the bidding tier under a spiky load is a textbook use of stateless services
- [Gopuff](../../../designs/gopuff.md) — read and write services in a delivery design multiply freely; only the regional leader stays single
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — statelessness as the reason a crash needs no special case, in a system whose whole argument is recovery
- [Facebook Post Search](../../../designs/fb-post-search.md) — Stateless query servers over shared in-memory indexes scale by adding instances
- [Job Scheduler](../../../designs/job-scheduler.md) — Stateless creation servers need no queue in front until the write path actually strains

<!-- relationships:end -->
