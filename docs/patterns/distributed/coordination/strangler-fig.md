---
title: Strangler Fig
description: Replaces a legacy system one slice at a time
area: distributed-coordination
owner: Oleksandr Derechei
tags: [modularity, maintainability, boundaries]
status: stable
aliases: [strangler application, strangler pattern, Ship of Theseus pattern, incremental migration, legacy modernization, strangler fig pattern]
solves: [our rewrite has been going for two years and has not shipped anything yet, I cannot take the old system offline but I need to replace it, every attempt to modernize turns into a big-bang cutover nobody will approve, the business will not let us freeze features for a year while we rebuild, I want to move one piece at a time and roll back if it goes wrong]
asks: [How do I gradually retire an aging monolith by putting a proxy in front and redirecting features to new services?, What is the approach where new code grows around an old application until the old one can be switched off?, How can I swap out a very old program bit by bit while people still use it?, Our facade routes 5% of search endpoints to the new service; how do we finish decommissioning the monolith behind it?]
---

# Strangler Fig

Replaces a legacy system one slice at a time. A facade routes each capability to a new implementation until the old system has nothing left to do and can be switched off.

## What it is
<!--meta block=description-->

A big-bang rewrite freezes feature work for months and bets the business on one cutover. The strangler fig replaces a legacy system one capability at a time. A routing layer in front sends migrated capabilities to the new code and leaves the rest on legacy. Legacy shrinks until you can switch it off.

## Explained
<!--meta block=explain-->

Replace a legacy system by growing a new one around it, slice by slice. A strangler fig grows around a tree in the same way until the tree is gone. A routing layer (a facade) sends migrated capabilities to the new code and the rest to legacy. Choose it over a full rewrite when the system is business-critical and one cutover would be unrecoverable. Each slice is checked in production and can be routed back to legacy. For a small system a plain rewrite is faster than building the routing layer.

- **Router on every path.** The routing layer sits on every request, so it needs the same care as anything behind it.
- **Two systems, shared data.** Keeping data consistent is harder than moving code. Decide which store owns each piece before you move it.
- **Stalls halfway.** A migration with no end date leaves two systems running side by side. Set a switch-off date and delete the routing layer.

**Example.** A shop has 40 endpoints on a legacy monolith. You put a router in front, still sending 100% to legacy. You rebuild search and route 5% of search traffic to it, then 50%. At 50% you find a ranking bug and route search back to legacy in minutes. You fix it and reach 100%. Search only reads, so rollback loses nothing; a slice that writes must mirror its writes back first. The new search index is fed from the legacy database with about 2 s of lag, which is the data cost. After 3 months only 4 of 40 endpoints have moved, so you set a date for the rest or you will run both for years.

## How it works
<!--meta block=structure-->

```mermaid caption="How do you replace a system you are not allowed to switch off? Every call enters through one seam at 1, and a capability is pointed at the new system at 2 only once it is trusted. The legacy path at 3 then shrinks release by release until it receives nothing. While both systems run, a sync keeps their two stores in step."
flowchart LR
    C["Client"]:::ext
    subgraph Seam["One routing seam — the only way in"]
        F["Routing facade"]
    end
    N["New system"]
    L["Legacy system"]
    ND[("New store")]
    LD[("Legacy store")]
    C -->|"1 request for a capability"| F
    F -->|"2 migrated slice"| N
    F -->|"3 everything not yet migrated"| L
    N -->|"4 read and write"| ND
    L -->|"5 read and write"| LD
    LD <-.->|"sync while both run"| ND
    N -->|"6 result"| F
    L -->|"6 result"| F
    F -->|"7 response"| C
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Branch by abstraction** — An in-process variant. Put an interface in front of the code to be replaced and swap implementations behind it. It needs no network hop and no separate deployable.
- **[API Gateway](../routing/api-gateway.md) routing** — An edge router dispatches each request to the old or new backend by path or feature flag. It is the usual way to build the facade at the network boundary.
- **Database strangling** — Migrate the data layer slice by slice too. Dual writes or change-data-capture keep the old and new stores consistent during the transition.
- **[Anti-Corruption Layer](../../ddd/acl.md) facade** — The routing seam also translates models. The new system is then built against a clean domain and never coupled to the legacy schema.
- **Edge-first ordering** — Carve out the slice with the fewest inbound dependencies first. Early wins prove the seam works before the hard extractions, at the cost of leaving the core, where the risk sits, for last. Start at the core instead and the first slice drags half the system out with it.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **The business keeps shipping** — no long feature freeze while a rewrite catches up.
- **Risk is spread across many** small cutovers instead of one irreversible big-bang release.
- **Each slice can be rolled** back independently by pointing the router back at legacy. This holds only if writes made on the new path were also mirrored to legacy.
- **The legacy system remains** a working safety net until the new one has proven itself.

### Cons
<!--meta polarity=con-->

- **The routing facade becomes a new**, mission-critical piece of infrastructure to get right.
- **Running two systems**, often with two data stores, in parallel adds operational overhead, sometimes for years.
- **Keeping shared data consistent across** old and new is usually harder than the code migration itself.
- **A migration with no firm** end date can stall halfway, leaving two systems running side by side for good.
- **A real share of the effort** goes into the seam, the dual paths and the sync jobs, all written to be deleted.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The legacy system is business-critical** and cannot be taken offline for a rewrite.
- **You want to de-risk** a large migration by shipping and validating small increments.
- **Different capabilities can be migrated and verified independently**, without one atomic cutover.

### Avoid when
<!--meta polarity=avoid-->

- **The system is small enough** that a straightforward rewrite is faster than building and running a routing seam.
- **There is no clean seam to route through** — a tangled monolith may need decomposition work before slices can be carved out at all.
- **The team cannot commit to finishing the migration** — a stalled strangler just leaves two systems running forever.

A rewrite that stalls or keeps growing can end as a [Big Ball of Mud](../../../hazards/big-ball-of-mud.md). Routing slice by slice avoids that, because the system stays shippable at every step.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Ramp a read-only slice and roll it back on a bug** — Your shop runs 40 endpoints on a legacy monolith. Put a router in front that still sends all traffic to legacy, then rebuild search and route 5% of search traffic to it, then 50%. At 50% a ranking bug shows up, so you route search back to legacy in minutes. Search only reads, so the rollback loses nothing.
- **Mirror writes before you route a writing slice** — Decide which store owns the slice's records. Then mirror every write on the new path back to legacy before you route users to it. If the slice misbehaves, you point the router back at legacy and no record is missing. Skip the mirror and a rollback drops whatever the new path wrote.
- **Carve out the edge first** — Pick a report export that only one screen calls. There is one caller to reroute, so it leaves as a standalone service early. You pay for that early win by leaving the core, where the risk sits, for last.
- **Shadow a read slice before users see the new path** — Copy real search requests into the replacement while legacy still answers every one. Compare each answer with the one legacy gave to the same request. A mismatch surfaces before any user is routed to the new code, so you fix it while rollback costs nothing.

### Bad
<!--meta polarity=bad-->

- **A migration with no end date** — After 3 months only 4 of 40 endpoints have moved, and nobody sets a date for the rest. You run two systems, two data stores, the sync jobs and the router for years. The legacy half lingers unowned. Set a switch-off date, then delete the seam.
- **Strangling a small system** — The router, the dual paths and the sync jobs are all written to be deleted. On a small system that plumbing costs more than a plain rewrite. Price the seam against the rewrite before you build it.
- **Starting at the core of a tangled monolith** — You carve out the core first. That slice drags half the system out with it. The services that come out still ship together, so you trade one monolith for a distributed one. Start with the slice that has the fewest inbound dependencies, and untangle the monolith first if no slice has a clean seam.
- **Moving code before deciding who owns the data** — You move a capability to the new code. Both stores still accept writes for the same records. The stores drift, and keeping them consistent costs more than the code move did. Decide which store owns each piece of data before you move the code that writes it.

## Use cases
<!--meta block=usecases-->

- **A business-critical system that cannot go offline** — You cannot freeze feature work for months or bet the business on one cutover. Route one capability at a time, and the business keeps shipping while the legacy system shrinks.
- **Replacing a legacy user interface screen by screen** — Serve each rebuilt screen as its own micro-frontend and route its path to the new code. Users move between old and new screens while the legacy interface shrinks one route at a time.
- **A capability you must split out of a live monolith** — One capability has to become its own service. Users are on the system while it moves. Route only that capability to the new service and leave the rest on the monolith. If it fails under real traffic, route it back to legacy.
- **A legacy schema the new code must not inherit** — Let the routing seam translate between the legacy schema and the new domain model. The new code never couples to the legacy schema, so deleting legacy later touches only the seam.
- **Migrating the messaging side of a system** — Bridge the legacy message channels to the new ones. Publishers and consumers then move one at a time. Both sides keep exchanging messages during the migration, so no consumer has to move on the same day as its publisher.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal routing facade"
import { createHash } from "node:crypto";

type Handler = (req: Request) => Promise<Response>;
declare function userId(req: Request): string; // stable for each user, from the session

// 0..1, the same for every request of one user.
const bucket = (id: string) =>
  createHash("sha256").update(id).digest().readUInt32BE(0) / 2 ** 32;

// Capability prefix -> share of users (0..1) sent to the new system.
// A new weight moves users: sync a writing slice both ways while it ramps.
const weights = new Map<string, number>([
  ["/api/users", 1],
  ["/api/orders", 0.05],
]);

class StranglerFacade {
  constructor(
    private readonly legacy: Handler,
    private readonly modern: Handler,
    private readonly timeoutMs = 500,
  ) {}

  async handle(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    const prefix = [...weights.keys()].find((p) => path === p || path.startsWith(p + "/"));
    if (!prefix || bucket(userId(req)) >= weights.get(prefix)!) return this.legacy(req);
    const timeout = new Promise<Response>((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), this.timeoutMs));
    try {
      return await Promise.race([this.modern(req.clone()), timeout]);
    } catch (err) {
      // A timed-out write may still commit on the new side: never replay it.
      if (!["GET", "HEAD"].includes(req.method)) throw err;
      return this.legacy(req); // reads only, while legacy holds current data
    }
  }
}
```

## In the wild
<!--meta block=wild-->

- **Microsoft YARP (Yet Another Reverse Proxy)** — incremental web-app migration since 2022; the new app proxies unmigrated routes to the old one. {#wild-yarp-incremental}
- **Envoy** — current; `weighted_clusters` ramps a route to the new backend and `request_mirror_policies` shadows it first. {#wild-envoy-strangler}
- **Shopify storefront renderer** — 2020; an OpenResty routing layer moved storefront traffic off the Rails monolith once shadowed responses matched. {#wild-shopify-storefront}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Per-capability routing rule** — The map from route (or feature flag) to legacy or new backend. It also sets the percentage of traffic sent to the new path (NGINX `split_clients`, Envoy `weighted_clusters`). A weighted rollout lets a slice ramp from canary to full before the legacy path is cut off. Keep each user on one side, or an order written on one store can be missing when they read from the other.
- **Traffic mirroring or shadowing** — Whether requests are duplicated to the new backend without serving its response. You can then compare its output with legacy under real load before any user depends on it.
- **Data-sync mechanism and lag tolerance** — How old and new stores stay consistent during the dual-run, by dual writes or change-data-capture (Debezium, for example). Set how much replication lag you accept before the new path is trusted for reads.
- **Facade timeout and legacy fallback** — How long the facade waits on the new backend before it fails or falls back to the legacy path. The limit keeps a slow slice from holding every request. Fall back only for reads, or for writes whose idempotency key both systems check in one store. A timed-out write may still commit on the new path, and replaying it on legacy duplicates it.

### Signals to watch
<!--meta polarity=signal-->

- **Fraction of traffic migrated** — Share of routes or request volume served by the new system. The concrete measure of migration progress against a system meant to shrink release by release.
- **Error rate and latency** — Compare new and legacy per route. Divergence flags a slice that is not yet safe to cut over, especially when read from mirrored traffic.
- **Data divergence count** — Mismatches found reconciling old and new stores during the dual-run. Non-zero and growing means the sync mechanism is losing ground to write volume.
- **Facade latency overhead** — The time that the routing facade adds to every request. A rise is an early sign that the facade is saturating.

### Failure modes under load
<!--meta polarity=failure-->

- **Facade becomes a single point of failure** — Every call now flows through the routing seam. If it saturates or crashes, both the legacy and the new path fail at once. It has to be as available as the systems behind it.
- **Data drift between stores** — Dual writes or change-data-capture fall behind or lose an update, and the two stores diverge. The same request then gets a different answer depending on which backend serves it.
- **Stalled migration** — Watch the fraction migrated: a flat line for weeks means a stall. Fix it with a decommission date and an owner.
- **Irreversible slice cutover** — The new path writes data never mirrored back to legacy. Pointing the route back then silently loses those writes.

### Readiness checklist
<!--meta polarity=check-->

- The facade routes by capability and a single config change points a route back at legacy
- Each slice is validated in production via shadow or canary traffic before full cutover
- Consistency between old and new stores is reconciled and monitored throughout the dual-run
- A firm decommission date and owner exist, so the migration cannot stall
- The routing facade has its own high availability, so it must not become a new single point of failure

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Service Boundaries](../../../themes/service-boundaries.md) — Move a boundary in production, one capability at a time {#fluency-service-boundaries}
- [Continuous Delivery](../../../themes/continuous-delivery.md) — Earn independent deployment one slice at a time {#fluency-continuous-delivery}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [API Gateway](../routing/api-gateway.md) — Route slices old-vs-new at the gateway
- [Anti-Corruption Layer](../../ddd/acl.md) — An anticorruption layer (ACL) shields new code from the legacy model
- [Micro-Frontends](../../frontend/micro-frontends.md) — Micro-frontends are a vehicle for strangling a legacy user interface (UI) incrementally
- [Golden Master](../../testing/golden-master.md) — Golden files prove a migrated capability still matches
- [Wire Tap](../../messaging/wire-tap.md) — Shadow the real flow into the replacement before routing users to it
- [Design for Evolution](../../../principles/design-for-evolution.md) — The fig is the route from the system you have to the one you want
- [Blue-Green Deployment](../routing/blue-green-deployment.md) — Each migrated slice can be cut over with a reversible switch
- [Feature Flag](../routing/feature-flag.md) — Each intercepted call can be routed by a flag rather than a deploy
- [Messaging Bridge](../../messaging/messaging-bridge.md) — The messaging half of an incremental migration, so both sides work during it
- [Microservices](../../architecture/microservices.md) — The replacement targets are services, each owning one capability.
- [Shadow Traffic](../routing/shadow-traffic.md) — Shadow traffic checks a new slice against the old one
- [Bounded Context](../../ddd/bounded-context.md) — Choose each slice along a bounded context
- [Message Translator](../../messaging/message-translator.md) — A translator converts between the legacy and new message formats during the move

**Requires**

- [API Routing](../routing/api-routing.md) — Routing rules are how each slice is cut over
- [Reverse Proxy](../routing/reverse-proxy.md) — A routing layer in front of the legacy system is what sends each migrated capability to the new code

**Often confused with**

- [Canary Release](../routing/canary-release.md) — Moves routes one by one from a legacy system to its replacement, until the old one can be removed

**Prevents**

- [Big Ball of Mud](../../../hazards/big-ball-of-mud.md) — Replace the mud incrementally instead of a rewrite
- [Boat Anchor](../../../hazards/boat-anchor.md) — Deletes each old slice once the new code serves its callers, so no replaced part stays behind
- [Distributed Monolith](../../../hazards/distributed-monolith.md) — Splitting the core first is how a decomposition produces services that still ship together.

**Exposed to**

- [Lava Flow](../../../hazards/lava-flow.md) — If the cutover is never finished, the old system stays with no owner and becomes lava flow

**Implemented by**

- [Networking](../../../capabilities/networking.md) — An API gateway is the facade: route each path to the legacy system or its replacement.

<!-- relationships:end -->
