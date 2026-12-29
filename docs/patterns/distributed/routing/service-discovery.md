---
title: Service Discovery
description: Resolve a logical service name to an instance that is alive right now
area: distributed-routing
owner: Oleksandr Derechei
tags: [routing, availability, load-balancing, decoupling]
status: stable
aliases: [service registry, client-side discovery, server-side discovery, DNS-based discovery, service lookup, dynamic service registry]
solves: [my service holds a hard-coded host and port that keeps going stale after deploys, new instances come up but nothing sends traffic to them until I redeploy the callers, requests keep going to an instance that was terminated ten minutes ago, I have no single answer to which instances are actually running right now, every scale-out event means editing a config file full of addresses]
asks: [How do I let one backend find the current address of another when containers keep moving between hosts?, What is the mechanism where instances sign in to a directory with heartbeats and callers query it by name?, How does one program find another program when its address keeps changing?, How long should the heartbeat lease be so crashed pods leave the registry without evicting ones paused for GC?]
---

# Service Discovery

Keeps a registry of running service instances. A caller asks for a service by name and gets the address of a registered instance. It does not use a host and port that was true when the config was written.

## What it is
<!--meta block=description-->

Without service discovery, callers hold configured addresses that go stale when instances move. With it, instances register in a registry, and a caller asks for a service by name at call time. The answer lists the instances that the registry believes are alive. The lookup runs either in the caller, which then also balances load, or in a router.

## Explained
<!--meta block=explain-->

Service discovery replaces a configured address with a question asked at call time. Instances register themselves in a registry when they start and drop out when they stop. A caller asks for a service by name and gets somewhere to send the request. It exists because instances move. A scheduler places them where there is room, scaling doubles them, and a rolling deploy can replace all of them in minutes. Any fixed host and port is a snapshot of a fleet that has already changed. Run an explicit registry only when your platform does not already turn a virtual address into healthy instances. Two registries can give two answers to one question.

- **A new dependency.** Without a cached list, every call needs the registry. With one, a registry outage stops only callers that start with no list.
- **Stale views.** Caching makes each list slightly stale, so try another instance when a connection is refused.
- **Lease length.** A lease is the time an instance stays listed without a heartbeat. Short evicts healthy instances that pause; long keeps dead ones listed.

**Example.** A service has 5 instances, a 30 s lease and 50 calls a second. Instance 3 crashes, and callers keep it until the lease runs out and their cache refreshes. If no caller drops it on a refusal, one call in five hits it. That is 10 failures a second, about 300 over the lease and more until caches refresh. If only the process died, its host refuses the connection, and a retry elsewhere saves the call. If the host died, the call times out and fails. A 10 s lease would cut the failures to 100. But a 12 s garbage-collection pause would then evict a healthy instance.

## How it works
<!--meta block=structure-->

```mermaid caption="What happens when instance A dies without saying so? Step 2 evicts it once heartbeats stop, and the list at step 4 no longer contains it. Traffic to it stops only after that eviction and each caller's next cache refresh."
flowchart LR
    subgraph Fleet["Instances — addresses assigned at start"]
        I1["Orders instance A"]
        I2["Orders instance B"]
    end
    REG[("Instance registry")]
    CL["Caller, keeps the list"]
    I1 -->|"1 register, then heartbeat"| REG
    I2 -->|"1 register, then heartbeat"| REG
    REG -->|"2 evict when heartbeats stop"| I1
    CL -->|"3 resolve 'orders'"| REG
    REG -->|"4 live instance list"| CL
    CL -->|"5 request to a chosen instance"| I2
```

```mermaid caption="What happens between B stopping and the next refresh of the caller's list? The caller still holds B's address, so a call to B is refused and goes to A instead. A shorter refresh interval narrows this window but never closes it."
sequenceDiagram
    participant C as Caller
    participant R as Registry
    participant A as Instance A
    participant B as Instance B
    C->>R: resolve "orders"
    R-->>C: [A, B] (kept until the next refresh)
    C->>B: request
    B-->>C: 200
    Note over B: B is terminated by the scheduler
    C->>B: request (from cache, B is gone)
    B--x C: connection refused
    C->>C: drop B until the next refresh
    C->>A: same request
    A-->>C: 200
    C->>R: resolve again (refresh is due)
    R-->>C: [A, D] (D replaced B)
```

## Variations
<!--meta block=variations-->

- **Caller-side lookup** — The caller queries the registry, caches the list and picks an instance itself, so it also owns the [load-balancing](./load-balancer.md) policy. Fewest hops, at the cost of discovery code in every language you use.
- **Router-side lookup** — The caller sends to one fixed address; a [reverse proxy](./reverse-proxy.md) or [gateway](./api-gateway.md) does the resolution and forwards. Callers hold no discovery logic, which makes polyglot fleets practical. The router must then speak the protocol and stay available itself.
- **Self-registration** — The instance registers and sends heartbeats itself. This needs no extra component, and the instance knows things about its own readiness that the platform cannot see. The cost is registry client code, with its own failure modes, in every service.
- **Third-party registration** — A platform component watches instance lifecycle and maintains the registry, so services stay unaware they are being discovered. A container platform does this for you, so you write no registration code.
- **Name-service projection** — Publish the registry through a naming service that callers already use, such as DNS. A plain hostname then resolves to the addresses of live instances, and callers need no new client. An ordinary address lookup gives no port, so use one fixed port, or callers that read service (SRV) records. The other cost is the naming layer's own caching, which can keep an address after the registry has evicted it.
- **Sidecar-resolved lookup** — A [sidecar](./sidecar.md) proxy beside each instance does the lookup. The caller holds no discovery code, as with a router, and the call makes no extra network hop. A [service mesh](./service-mesh.md) does this for the whole fleet.
- **Push-based updates** — The registry streams changes to callers instead of callers polling. Callers no longer wait for a refresh, but a crashed instance still stays listed until its lease ends. The cost is a long-lived connection per caller and a full reload of the list after a dropped connection.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Instances can be replaced**, moved or multiplied without a config change or a redeploy anywhere else.
- **Scaling out is a registration**, so new capacity starts receiving traffic without anyone being told about it.
- **A failed instance is removed** without an operator, because its lease runs out when its heartbeats stop. The lease length decides how long that takes.
- **One inventory of running instances** exists, accurate to within one lease, and it is useful well beyond routing.

### Cons
<!--meta polarity=con-->

- **The registry is a dependency**: a caller with no cached list fails whenever the registry does. A caller with a cached list works through an outage, but its list goes stale as instances are replaced.
- **Caller-side lookup** means reimplementing discovery per language and framework, and every client is coupled to the registry's API.
- **Router-side lookup** adds a hop and a component to replicate, configure and keep available.
- **Health-check timing is wrong in both directions**: eager eviction removes healthy instances during a pause, lax eviction keeps routing to dead ones.
- **Cached instance lists** mean callers act on a view of the fleet that is always slightly out of date, and no setting removes that window.
- **Callers that refresh** on the same interval, or start cold together after an outage, hit the registry in bursts unless refreshes are jittered.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Instance addresses** are assigned at start rather than configured, so nothing can be written down in advance.
- **Instance count changes with load**, and callers must use new capacity without being redeployed.
- **You need one authoritative answer** to "what is running right now", for routing and for everything else that asks.

### Avoid when
<!--meta polarity=avoid-->

- **Your platform already resolves** a stable virtual address to healthy instances — it does this job, and a second registry can disagree with it.
- **The fleet is a small** fixed set of long-lived hosts. A configured address list and a health check are simpler there and have fewer failure modes.
- **Callers are outside your control** — a published, stable endpoint is the contract, and discovery belongs behind it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Callers keep the last good list** — The registry of a shop is down for 10 minutes. Checkout still holds the list of payment instances from its last refresh, so payments continue on a slightly stale view. A caller that holds no list stops calling as soon as the registry stops answering.
- **A refused connection sends the call to another instance** — Take 5 instances, a 30 s lease and 50 calls a second. Instance 3 crashes, and one call in five hits it until callers refresh, about 300 calls over the lease. Retry on another instance when the connection is refused, and those calls succeed on the second try. You pay extra attempts, not failed requests.
- **Readiness signal separate from the lease** — A search instance starts and loads its index for 40 seconds. Its heartbeats say that the process is alive, and its health endpoint says that it is not ready. The registry keeps it registered but out of rotation, so no caller meets a half-loaded index. With heartbeats alone, callers reach it before the index is loaded.
- **Callers jitter their refresh interval** — A deploy starts 600 callers together, and each refreshes its list every 5 seconds. Without jitter, the registry gets 600 lookups in one burst and then nothing until the next one. Move each refresh earlier or later by a random amount of up to 1 second. After about a minute, the load is close to an even 120 lookups a second.

### Bad
<!--meta polarity=bad-->

- **A second registry beside the platform's** — The platform already turns the name "orders" into healthy instances. A team also runs its own registry for the same fleet. A deploy stops 10 instances, and nothing tells the second registry, so it lists them until their leases end. Its callers can reach stopped instances until then, while the platform name drops them soon after they stop.
- **Shortening the lease to stop routing to dead instances** — A 10 s lease instead of 30 s cuts failed calls to a third. A 12 s garbage-collection pause on a healthy instance now evicts it, so you trade dead routes for lost capacity. Fix the dead routes with retry on refusal and a readiness signal instead.
- **A registry in front of a small fixed set of long-lived hosts** — Three database hosts keep their addresses for years. A lookup gives the same answer each time. The registry still adds a component to run, with its own failure modes. A configured address list and a health check do the same job with fewer parts.
- **Handing registry lookups to callers outside your control** — A partner's app reads your registry and calls the instances directly. It now depends on the registry's API and on your internal addresses, and you cannot redeploy it when either changes. Publish a stable endpoint as the contract, and resolve instances behind it in a gateway.

## Use cases
<!--meta block=usecases-->

- **A scheduler places instances wherever there is room** — An orders service gets a new host and port each time the scheduler moves it. Nothing can be written into config in advance. The instance registers when it starts, and callers find it by name.
- **Instance count follows load** — A ticket shop grows from 4 instances to 40 when a sale opens. Each new instance registers and takes traffic, and no caller is redeployed. After the sale, removed instances stay in cached lists until the next refresh, so retry on another instance when a connection is refused.
- **A rolling deploy replaces the whole fleet in minutes** — Any fixed host and port is stale before the deploy finishes. Callers that ask at call time follow the replacements as they register and the old instances drop out.
- **A fleet written in several languages** — Caller-side lookup means discovery code in every language you use. Resolve in a router or a sidecar proxy instead, and callers hold one fixed address and no discovery logic. You pay for a component you must replicate and keep available, and a router adds a hop.
- **Several tools ask what is running** — Routing, a monitoring dashboard and a deploy script each need the instances of the payment service. Point all three at the registry, and they read one list instead of three that disagree.
- **Callers cannot wait for the next poll** — A trading gateway polls every 5 s, so it can miss a drained instance for that long. Have the registry push each change instead. You pay a long-lived connection per caller and a full reload of the list after a dropped connection.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a registry with lease-based eviction, and a caller that caches the list and spreads its calls"
type Instance = { id: string; url: string; expiresAt: number };
// the registry: registration is a lease, and a heartbeat renews it
class Registry {
  private byService = new Map<string, Map<string, Instance>>();
  // Each instance calls this every 10 s, a third of the lease, so one lost heartbeat evicts nobody.
  heartbeat(service: string, id: string, url: string, leaseMs = 30_000): void {
    const m = this.byService.get(service) ?? new Map();
    this.byService.set(service, m.set(id, { id, url, expiresAt: Date.now() + leaseMs }));
  }
  // for a graceful stop; a crashed instance cannot call it, so its lease runs out instead
  deregister(service: string, id: string): void { this.byService.get(service)?.delete(id); }
  resolve(service: string): Instance[] {
    const m = this.byService.get(service) ?? new Map();
    for (const [id, i] of m) if (i.expiresAt <= Date.now()) m.delete(id);
    return [...m.values()];
  }
}
// the caller: keep the last good list, pick an instance, skip one that failed until the next refresh
class Client {
  private list: Instance[] = []; private failed = new Set<string>(); private refreshAt = 0; private retryAt = 0;
  constructor(private registry: Registry, private service: string) {}
  private refresh(): void {
    this.failed.clear();
    this.refreshAt = Date.now() + 4_000 + Math.random() * 2_000; // jitter: callers do not refresh together
    this.retryAt = Date.now() + 1_000; // the soonest a caller with nobody to call may ask again
    try { // over a network, also give this call a time limit
      const found = this.registry.resolve(this.service);
      if (found.length > 0) this.list = found; // an empty answer is more often a registry fault than an empty fleet
    } catch { /* registry down: keep the last good list, and ask again later */ }
  }
  async call(path: string): Promise<Response> {
    // refresh when it is due, or sooner when no instance is left to try, but not on every call
    const stuck = this.list.every((i) => this.failed.has(i.id));
    if (Date.now() >= (stuck ? this.retryAt : this.refreshAt)) this.refresh();
    const live = this.list.filter((i) => !this.failed.has(i.id));
    const start = Math.floor(Math.random() * live.length); // selection policy: a random first choice spreads the load
    for (const i of [...live.slice(start), ...live.slice(0, start)]) {
      try { return await fetch(i.url + path, { signal: AbortSignal.timeout(2_000) }); }
      catch (e) { // skip it either way; retry only a refusal, since a timeout may have done the work
        this.failed.add(i.id);
        if ((e as { cause?: { code?: string } }).cause?.code !== "ECONNREFUSED") throw e;
      }
    }
    throw new Error(`no reachable instance of ${this.service}`);
  }
}
```

## In the wild
<!--meta block=wild-->

- **Consul** — Active; a health-checked registry resolvable through an HTTP API and as DNS names: explicit registry and name-service projection in one product. {#wild-consul}
- **Kubernetes Services and EndpointSlices** — EndpointSlices stable in 1.21 (2021); the platform tracks pod readiness and resolves a stable Service name: third-party registration. {#wild-kubernetes-services}
- **Envoy Endpoint Discovery Service** — Part of xDS and used by Istio; the control plane pushes endpoint changes to each sidecar: push-based, sidecar-resolved lookup. {#wild-envoy-eds}
- **Netflix Eureka** — Active (2.0.6, 2026), often used through Spring Cloud; instances register themselves and clients cache the registry: caller-side lookup. {#wild-eureka}
- **Apache ZooKeeper** — Active; an ephemeral node is deleted when the session that made it expires, so the session timeout acts as the lease. {#wild-zookeeper}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Lease and heartbeat interval** — The lease is how long an instance stays listed after its last heartbeat. A crashed instance stays in the registry for about that long at most. The heartbeat interval is how often an instance renews the lease. Fit about three heartbeats in one lease, such as 10 s and 30 s. With equal values, one late heartbeat evicts a healthy instance. Shorten both when crashed instances stay listed too long, and lengthen the lease when paused healthy ones are evicted.
- **Client cache refresh interval** — How long a caller reuses a list before it asks again. A longer interval lowers the load on the registry and keeps stale addresses longer. Add jitter, so that callers do not refresh together.
- **Health-check type and thresholds** — Whether the registry polls an endpoint or waits for a heartbeat, and how many failures in a row count. Evict an instance when its liveness check fails. When only its readiness check fails, keep it registered and send it no calls.
- **Instance-selection policy** — How an instance is picked from the list: random, round robin, least outstanding requests or same zone first. The caller applies it in caller-side lookup, and the router or sidecar applies it otherwise.

### Signals to watch
<!--meta polarity=signal-->

- **Registry resolution latency and error rate** — How long a lookup takes and how often it fails. A caller that starts with no list waits for this lookup, so users notice it there first.
- **Registered instance count per service** — How many instances the registry believes are live, against how many were actually deployed. A persistent gap is registration or eviction going wrong.
- **Connection failures to resolved addresses** — How often a caller cannot connect to an address the registry gave it. A rise during a deploy or a scale-in often means stale lists. A rise with no change in the fleet points at the network or at overloaded instances.
- **Time until callers drop a stopped instance** — The gap between an instance stopping and the last caller dropping it from its list. After a crash it is at most about the lease plus the refresh interval. After a graceful stop the lease does not count, because the instance deregisters first.

### Failure modes under load
<!--meta polarity=failure-->

- **Traffic to terminated instances** — Callers hold cached addresses of instances that the scheduler already removed. A share of calls then fails during a deploy or scale-in, unless callers retry on a refusal or the instance drains first.
- **Registry outage stops new lookups** — Callers with a cached list keep working, and a caller that starts cold cannot resolve anything. The outage therefore stays hidden until something restarts.
- **Mass eviction on a registry fault** — A registry that loses heartbeats evicts many healthy instances together. Callers then get a short or empty list. Eureka's self-preservation mode stops evictions when too many heartbeats stop at once. A caller can also ignore an empty answer and keep its last good list.
- **Heartbeat storm at scale** — Renewal traffic is the instance count divided by the heartbeat interval. With 10,000 instances and a 10 s interval, that is 1,000 renewals a second. A shorter interval or a larger fleet can saturate the registry with renewals alone.

### Readiness checklist
<!--meta polarity=check-->

- Callers cache the last good instance list and keep serving from it when the registry is unreachable or returns an empty list.
- A caller treats a refused connection as ordinary: it drops that instance and tries the next rather than failing the request.
- The lease is longer than the longest normal pause. A paused process sends no heartbeat and answers no probe, so separate liveness and readiness checks do not save it.
- An instance stops gracefully: it goes unready, deregisters and drains before it terminates, and does not wait for eviction.
- The registry is replicated across failure domains, since an outage stops every caller that starts with no cached list.
- The observed stop-to-eviction time is measured end to end, not assumed from the lease.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Microservices Design](../../../themes/microservices-design.md) — Resolve a service name to an instance that is alive right now. {#fluency-microservices-design}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Load Balancer](./load-balancer.md) — Caller-side lookup makes the caller the load balancer, so the two decisions merge
- [Circuit Breaker](../resilience/circuit-breaker.md) — A listed instance can still fail its calls, and a circuit breaker stops calls to it
- [Sidecar](./sidecar.md) — The sidecar proxy looks up instances for its service, which then needs no discovery code
- [Ambassador](./ambassador.md) — The ambassador is where an out-of-process client puts its discovery logic
- [Agent2Agent](../coordination/a2a.md) — An agent card does the job of a registry entry, but each agent publishes its own card
- [Reverse Proxy](./reverse-proxy.md) — A reverse proxy is the router that does the lookup for callers, so they hold a fixed address
- [API Gateway](./api-gateway.md) — A gateway resolves the service name to a live instance for callers outside the fleet
- [Fallacies of Distributed Computing](../../../principles/fallacies-of-distributed-computing.md) — The sixth fallacy, topology never changes, is why a caller looks up peers instead of holding addresses
- [Load balancers, proxies & gateways](../../../comparisons/load-balancers-and-gateways.md) — Proxies and balancers are where discovered instances become routes
- [Retry with Backoff](../resilience/retry-backoff.md) — Retry another instance on a refused connection; jitter cache refreshes
- [Container Orchestration](../coordination/container-orchestration.md) — Scheduler placement is why instance addresses move
- [Rolling Deployment](./rolling-deployment.md) — A rolling deploy replaces the fleet and its addresses in minutes

**Alternative to**

- [API Routing](./api-routing.md) — Public callers need a stable routing front door instead

**Requires**

- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — The registry reads this endpoint to stop calls to an instance that is alive but not ready

**Part of**

- [Service Mesh](./service-mesh.md) — A mesh generalizes per-instance resolution across the whole fleet, plus policy and telemetry

**Implemented by**

- [Networking](../../../capabilities/networking.md) — Managed registries hold service names and healthy addresses, so you do not run the registry yourself.

<!-- relationships:end -->
