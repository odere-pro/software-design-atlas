---
title: Single Access Point
description: "One well-guarded entry, instead of many small ones"
area: security
owner: Oleksandr Derechei
tags: [security, boundaries, access-control, edge]
status: stable
aliases: [single entry point, choke point, front door, edge gateway]
solves: [every service has its own login screen and one of them is definitely out of date, we patched a hole in one service and then found the same hole in four others, an internal admin tool is reachable from the internet and nobody remembers opening it, auditors want proof that every inbound request is logged and I cannot give it to them, each team opens its own port and I have lost track of what is actually reachable from outside]
asks: [How do I force all outside traffic through one hardened checkpoint before it reaches my internal services?, What is the security approach where a system has just one guarded door for everybody coming in?, Is it safer to have one locked door into my system than lots of little ones?, How do we shrink attack surface with a bastion host so backends refuse connections from anywhere else?]
---

# Single Access Point

Funnels every inbound request through one well-guarded entry, instead of leaving a scatter of loosely guarded doors for an attacker to try until one gives way.

## What it is
<!--meta block=description-->

A single access point makes every external interaction with a system pass through one heavily guarded channel, such as a gateway, login portal or bastion host, while internal services are reachable only through it. Attack surface grows with each entry point and the weakest door sets the real security level, so you harden one choke point with authentication, validation and audit instead of many.

## Explained
<!--meta block=explain-->

The gateway does authentication, input checks, rate limiting and logging once for every caller. Without it, every service exposes its own door, each needs its own copy of those controls, and the copies drift until one is missing. Choose it over per-service protection when you run more than a few services or teams. Pair it with a network rule that backends accept only the gateway, or a service on its own port is still a second door.

- **Single point of failure.** Run several copies, sized so that losing one still carries the load.
- **Breach exposure.** A breach of the single access point exposes everything behind it, so keep its code small and its network rules strict.
- **Added delay.** It can slow every request, so size it for peak traffic and measure the delay it adds.
- **Logic creep.** It tends to collect business logic, so keep it to security and routing only.

**Example.** A company runs 12 services, and 11 check tokens. A scan finds the forgotten reports service on port 8081, open to anyone who calls it. With a gateway, a network rule lets the backends accept connections only from the gateway's address, so the same scan from outside times out. The gateway handles 3,000 requests a second and each copy handles 1,500, so you run four copies: if one fails, three carry 3,000 at two-thirds of their capacity, with headroom for a spike. The cost is about 2 ms added to every request in this example; measure yours.

## How it works
<!--meta block=structure-->

```mermaid caption="Why is one door safer than five? Steps 2 and 4 happen once for every caller, and the services behind the door have no address an attacker can reach — so there is no second path where a check could be missing."
flowchart LR
    Cl["Client"]:::ext
    Att["Attacker"]:::ext
    subgraph Gate["The only route in"]
        AP["Access point"]
        Ck["Auth, validation, rate limit"]
    end
    Log[("Audit log")]
    subgraph Priv["Private network: nothing here answers the internet"]
        S1["Service A"]
        S2["Service B"]
    end
    Cl -->|"1 every request arrives at one door"| AP
    AP -->|"2 run the checks once, for every caller"| Ck
    Ck -->|"3 failed: rejected, nothing forwarded"| Cl
    Ck -->|"4 pass or fail, both recorded"| Log
    Ck -->|"5 admitted request routed"| S1
    Ck -->|"6 or routed here"| S2
    Att -.->|"no route: nothing behind listens"| Priv
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **[Gatekeeper](../distributed/routing/gatekeeper.md)** — A minimal, hardened process built to be the single entry by design — nothing bypasses it to reach the protected system directly.
- **[API gateway](../distributed/routing/api-gateway.md)** — The application-layer version: one HTTP front door does auth, rate limiting, and routing for every downstream service in a fleet.
- **Bastion host** — The infrastructure version: one hardened, monitored host is the only machine permitted to reach an otherwise firewalled network segment.
- **Front controller** — The application version: one handler receives every web request and dispatches to per-route logic, instead of each page guarding itself.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Concentrates auth**, validation, and logging in one place instead of duplicating them everywhere.
- **Shrinks the attack surface** to one hardened door instead of many half-guarded ones, when backends accept traffic from the gate alone.
- **Gives full, consistent audit coverage**: every request crosses one log point, provided no backend is reachable except through the gate.
- **Security policy changes once**, at the access point, instead of once per service.

### Cons
<!--meta polarity=con-->

- **Becomes a single point of failure** — if it is down, everything behind it is unreachable.
- **Concentrates risk as well as defense**: a breach of the access point exposes everything it fronts.
- **Can become a latency** and throughput bottleneck if it is not built for the full traffic volume.
- **Tends to accrete unrelated business logic**, drifting from a pure security chokepoint into a [god object](../../hazards/god-object.md).

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Multiple services currently expose** their own independent entry points, each enforcing its own auth.
- **You need one place to guarantee authentication**, rate limiting, and audit logging apply consistently.
- **Compliance or threat modeling** requires a single, demonstrable chokepoint for all inbound traffic.

### Avoid when
<!--meta polarity=avoid-->

- **The system is a single small service** — there is no fan-out to funnel, and the indirection buys nothing.
- **The access point cannot** itself be made highly available — you would be trading many failure points for one worse one.
- **Per-hop latency is unacceptable** and every service already enforces its own equivalent controls.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Twelve services behind one gateway, backends closed to everything else** — Put authentication, input checks, rate limiting and logging in the gateway. Then add a network rule that backends accept connections only from the gateway address. The scan that found the forgotten reports service open on port 8081 now times out from outside. You close the gap once, at the gate, instead of patching each of 12 services.
- **Four gateway copies, sized so losing one still leaves headroom** — Your gateway takes 3,000 requests a second and each copy handles 1,500. Run four copies, so when one fails the other three carry 3,000 at two-thirds of their capacity, not at the limit where requests queue. The single point of failure becomes a pool, at the cost of spare copies you pay for and rarely use.
- **A bastion host as the only route into a firewalled segment** — Allow shell access to the private segment from one hardened, monitored host only. If the firewall leaves no other way in, every operator session crosses that host, so you take the audit trail there with a [secure logger](secure-logger.md). Revoking an engineer is one change, not one per machine.
- **A thin gate, with permission checks still behind it** — Keep the gate to authentication and routing, and let each service check what an admitted caller may do through an [authorization enforcer](authorization-enforcer.md). The gate stays small enough to review line by line. If each service also verifies the caller's identity instead of trusting what the gate forwards, a breach of the gate hands over less than everything behind it.

### Bad
<!--meta polarity=bad-->

- **A gateway with a side door** — You put a gateway in front of the fleet but leave each backend reachable on its own port. Anyone who finds a service directly skips the gate, its authentication and its log. The attack surface stays as wide as before, and the audit trail has holes you cannot see. Add the network rule that backends accept only the gateway.
- **One gateway instance in front of everything** — You run the access point as a single copy with no spare. When it goes down, every service behind it is unreachable at once. You have traded many small failure points for one worse one.
- **Business logic piling up in the gate** — Teams add pricing rules and request reshaping to the gateway because every request passes there. It drifts into a [god object](../../hazards/god-object.md) that most releases have to touch. Each new rule is more code in the one place where a single flaw exposes everything the gate fronts.
- **A gate in front of one small service** — Your system is a single small service with one entry point already. A gateway adds a network hop, about 2 ms a request in this page's example, and one more thing to run, with no fan-out to funnel. Harden the service itself instead.

## Use cases
<!--meta block=usecases-->

- **Many services, each with its own token check** — Your services expose their own entry points and each enforces its own authentication. The copies drift until one is missing. Funnel them through one [API gateway](../distributed/routing/api-gateway.md), with backends accepting only the gateway, so the controls run once, the same way, for every request.
- **Compliance asks for one demonstrable chokepoint** — An audit or threat model requires you to show that every inbound request crosses one controlled point. The access point gives you one log to present, provided no backend is reachable around it.
- **Operator access to a private network** — Engineers need shell access to machines in a firewalled segment. Route it through one bastion host, so you grant, record and revoke access in one place, as long as the segment accepts shell connections from nothing else.
- **A security policy that must change everywhere at once** — You tighten rate limits or change how callers authenticate across a whole fleet. Changing it at the access point applies to every service together, instead of one deploy per service.
- **A web application whose pages each guard themselves** — Route every request through one front controller that checks the session before it dispatches to per-route logic. A new page then gets the check by default, as long as no route is served around the controller.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — one guard in front of every route"
const app = express();

// Network rule, not code: backends accept connections only from this host's address.

// Every request through this app meets this guard first; a second listener or open backend port would still bypass it.
app.use(async (req, res, next) => {
  const token = req.headers.authorization;
  if (!token) return res.status(401).json({ error: "unauthorized" });
  let session;
  try { session = await verifySession(token); }
  catch { return res.status(503).json({ error: "auth unavailable" }); }
  if (!session) return res.status(401).json({ error: "unauthorized" });
  req.session = session; // handlers behind the gate rely on this
  next();
});

app.use("/orders", ordersRouter);
app.use("/billing", billingRouter);
app.use("/reports", reportsRouter);

// Plain HTTP on an internal port: TLS ends at the load balancer in front, the only caller that can reach it.
app.listen(8080);
```

## In the wild
<!--meta block=wild-->

- **Cloudflare Access** — generally available 2018, part of Cloudflare One; checks identity-provider sign-in at the edge, and behind a Tunnel the origin never listens publicly. {#wild-cloudflare-access}
- **Teleport** — open source since 2016; one proxy for SSH, Kubernetes, database and web access, with short-lived certificates and every session recorded. {#wild-teleport}
- **Kong Gateway** — open source since 2015; one entry for upstream services, running `key-auth`, `jwt`, `rate-limiting` and logging plugins before routing. {#wild-kong-gateway}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Rate-limit thresholds** — Requests allowed per client and globally before the gate starts rejecting (429s). Set too low it throttles legitimate traffic; too high it lets an abusive client saturate everything behind the one door.
- **Concurrency and timeout limits** — Maximum in-flight connections and per-request timeouts at the access point. These bound how much load reaches the fleet and stop a slow upstream from pinning all the gate connections open.
- **High-availability topology (replica count / failover)** — How many instances run behind a load balancer and how failover works. One instance is one outage away from total unreachability.
- **Exposed-route / upstream allowlist** — Which paths and backends the gate will route to. A tight allowlist keeps the surface to what is intended; a permissive default can quietly expose an internal service.

### Signals to watch
<!--meta polarity=signal-->

- **Gate throughput and added latency (p99)** — Requests per second the access point sustains and the latency it adds per hop. Its tail latency adds to every request.
- **Error and rejection rate (5xx, 429)** — Rate of gate-level failures and rate-limit rejections. A 429 climb means clients hit the throttle; a 5xx climb points at the gate or a failing upstream.
- **Connection saturation against limit** — Active connections and queue depth against the configured maximum. Nearing the ceiling warns that the single door is about to become the bottleneck.
- **Upstream health / routing failures** — Share of requests the gate cannot route to a healthy backend. It separates a problem at the door from a problem in the fleet behind it.

### Failure modes under load
<!--meta polarity=failure-->

- **Access point down** — Alert when healthy gate instances drop below two, so one more loss does not cut off every service.
- **Access point breached** — Keep per-service checks on sensitive routes, so a stolen gate credential does not open every backend.
- **Throughput bottleneck under load** — If the gate is not sized for full traffic, requests queue and time out at the entrance; the chokepoint becomes the ceiling on serving.
- **Bypass path behind the gate** — A backend still listening on the open network lets attackers walk around the hardened door, and the single-entry guarantee is silently void.
- **Scope creep into a god object** — The gate accretes unrelated business logic, drifting from a thin, auditable chokepoint into a sprawling component that is hard to keep hardened.

### Readiness checklist
<!--meta polarity=check-->

- Make the access point itself highly available — multiple instances behind a load balancer, never a single box.
- Verify no backend is reachable except through the gate: enforce it at the network layer, not by convention.
- Capacity-plan and load-test the gate for full traffic volume plus headroom before it fronts production.
- Keep the access point a thin security chokepoint and resist folding business logic into it.
- Confirm every inbound request crosses exactly one audit/log point at the gate.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Auth & Access](../../themes/auth-and-access.md) — Funnel access through one guarded entry {#fluency-auth-and-access}
- [Securing Availability](../../themes/securing-availability.md) — Make screening something nobody can route around {#fluency-securing-availability}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Federated Identity](../distributed/coordination/federated-identity.md) — One sign-on across many services
- [Authentication Enforcer](./authentication-enforcer.md) — Authenticate at the one entry
- [Secure Logger](./secure-logger.md) — The choke point is where the full audit trail is taken
- [Defense in Depth](../../principles/defense-in-depth.md) — One guarded entry still needs layers behind it.
- [Authorization Enforcer (RBAC)](./authorization-enforcer.md) — Everything admitted through the one channel still needs a permission check, which this enforcer supplies.
- [Global Traffic & Ingress](../../themes/global-traffic-and-ingress.md) — Global routing picks the healthy region behind that single entry.
- [Intercepting Validator](./intercepting-validator.md) — Validation is one of the checks run at that single point.

**Generalizes**

- [Gatekeeper](../distributed/routing/gatekeeper.md) — A gatekeeper is a hardened single entry
- [API Gateway](../distributed/routing/api-gateway.md) — A gateway is the usual form of the one guarded entry

**Exposed to**

- [God Object](../../hazards/god-object.md) — A gate that collects business logic drifts into one component everything leans on.

**Implemented by**

- [Networking](../../capabilities/networking.md) — A managed API gateway gives all clients one entry point with auth and routing already built.

<!-- relationships:end -->
