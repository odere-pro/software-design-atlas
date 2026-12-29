---
title: Gatekeeper
description: A dedicated broker validates requests before they reach the service
area: distributed-routing
owner: Oleksandr Derechei
tags: [security, validation, boundaries, isolation, edge]
status: stable
aliases: [validating broker, privilege separation, security gate, hardened edge proxy]
solves: [the process that holds our data is also the one parsing input from strangers, a parsing bug in the request handler gave an attacker the whole database, our backend is reachable straight from the internet and it keeps failing audits, token checking is copy-pasted into every service and I cannot audit them all, compliance wants a hard boundary between the open network and our records]
asks: [How do I put a small throwaway process in front of my service to inspect and reject hostile requests?, What is the cloud security pattern where an exposed low-privilege host screens traffic and holds no keys to the data?, How can I have a guard program check what strangers send before it gets to my real program?, "Should schema validation run in a separate DMZ process, so that a parser exploit cannot reach the data store?"]
---

# Gatekeeper

A hardened broker at the network edge checks each request's credentials, shape and rate before forwarding it. The protected service never has to trust an unchecked client.

## What it is
<!--meta block=description-->

A gatekeeper is a small, low-privilege broker between untrusted clients and a protected service. It is the only component that talks to the service. It authenticates, rate-limits and validates each request against a strict schema before forwarding it, or hands the client scoped, temporary access. The service still decides what each caller may do.

## Explained
<!--meta block=explain-->

A gatekeeper is a small process that checks each request before your service sees it. A per-IP limit at the edge comes first. The gatekeeper then checks each request in order: body size, caller identity, that caller's rate, then a strict schema. Only a request that passes them all is forwarded, with the caller's identity. Without a gatekeeper, the process that holds your data and business logic also reads hostile input and checks credentials. A bug in that exposed code then reaches everything the process holds. Use one when callers are untrusted. Hostile parsing then runs in a process you can throw away, with no route to the data store.

- **Added hop.** Every call pays a hop and a validation pass, so measure the added delay.
- **Single point of failure.** It carries all traffic to the service, so run several copies.
- **Schema drift.** Validation out of step with the service rejects legitimate traffic, so test both against one shared schema.
- **Bypass routes.** Other routes skip every check, so close them.

**Example.** An orders service accepts JSON bodies up to 10 KB. The gatekeeper rejects larger bodies, bad tokens and bad schemas. It allows 50 requests a minute per client, counted in a store the 3 copies share. A crafted 4 KB body hits a parser bug and crashes the copy that reads it. That copy restarts in 2 s, but repeats can crash all 3. The data store stays out of reach. The cost shows when clients start to send a coupon field before the gatekeeper schema has it. Every order with a coupon is rejected for the 40 minutes until the schema ships.

## How it works
<!--meta block=structure-->

```mermaid caption="How does the process holding the data avoid parsing raw, unvalidated input?"
flowchart LR
    C["Client — untrusted"]:::ext
    GK["Gatekeeper"]
    IdP["Identity provider"]
    subgraph Private["Private network — only the gate can reach it"]
        SV["Protected service"]
        DB[("Service data store")]
    end
    C -->|"1 request from the open network"| GK
    GK -->|"2 ask whether the credential is valid"| IdP
    GK -->|"3 forward the narrowed, validated call"| SV
    SV -->|"4 read and write business data"| DB
    SV -->|"5 result"| GK
    GK -->|"6 response"| C
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Reverse-proxy gatekeeper** — The classic form is a hardened [reverse proxy](./reverse-proxy.md). It terminates Transport Layer Security (TLS), strips and re-checks headers, and forwards only well-formed requests. Envoy with its `ext_authz` filter is a common build: it asks an authorization service to allow each request before forwarding it.
- **Gatekeepers in series** — Two gates, each with its own trust scope. The outer stage, often a web application firewall, screens raw traffic without knowing your API. The inner stage enforces tokens, quotas and schema. Keep one gate while your rule set fits in it, because a second adds a hop and a policy.
- **[Sidecar](./sidecar.md) gatekeeper** — Runs beside each service instance as its own edge. The instance listens only on localhost, so outside traffic must pass the sidecar. It shares the instance's host and trust domain, so it narrows input but does not isolate the service.
- **Protocol-narrowing gatekeeper** — Translates a broad, attacker-facing protocol into a small, fixed set of internal calls. The service exposes only what the gatekeeper chooses to forward.
- **[Valet Key](./valet-key.md) handoff** — The gatekeeper checks the caller once and issues a short-lived, scoped credential for direct client access. This saves the per-request hop, but the gatekeeper no longer screens what the client sends.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Centralizes security-sensitive validation in one small**, auditable component instead of spreading it across every service.
- **Shrinks the surface the internal** service exposes to untrusted clients — only the gatekeeper ever talks to it directly.
- **If it holds no data and no credentials beyond forwarding**, a compromised gatekeeper exposes what it may forward and traffic it sees, not the store. It can ask the identity provider whether a credential is valid, but cannot read stored ones. It can still forge the caller id it forwards. If the service verifies the caller's signed token itself, the gatekeeper can only replay tokens it has seen.
- **Doing one job well** makes it easy to keep the code path narrow, tested, and simple to reason about.

### Cons
<!--meta polarity=con-->

- **Adds a network hop** and processing cost to every proxied request; a [Valet Key](./valet-key.md) handoff pays it once per key.
- **Becomes a single point** of failure and a scaling bottleneck unless it is built and run highly available.
- **Validation logic** must be kept in lockstep with what the service actually expects, or the two drift apart.
- **Only protects the path that goes through it** — any other route into the service bypasses it entirely.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Clients are untrusted** or external and the service must never be exposed to the raw network directly.
- **You want one hardened**, well-tested place to enforce auth, schema, and rate limits ahead of business logic.
- **Compliance or data-sensitivity requirements demand a distinct**, isolated trust boundary in front of a resource.

### Avoid when
<!--meta polarity=avoid-->

- **All callers are already trusted and internal** — the extra hop buys nothing.
- **You need broad routing or aggregation across many backends**: that is an [API Gateway](./api-gateway.md)'s job. A gatekeeper only screens and narrows what it forwards.
- **Latency budgets** are so tight that one more network hop per request is unacceptable.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A gate with no route to the data store** — Your orders service holds the data and the business logic. Put a gatekeeper in front that holds no data and no credentials beyond forwarding. It checks the body size, the token, the rate and the schema, then forwards the order with the caller's id. A crafted body can crash its parser, and repeats can crash every copy. The attacker still has no route to the store.

  ```typescript
  // Holds a forwarding route, never a database credential. A per-IP limit sits in front.
  async function gate(req: Request): Promise<Response> {
    const body = await readCapped(req, 10_000); // stops past 10,000 bytes; null if over
    if (body === null) return new Response(null, { status: 413 });
    const caller = await verifyToken(req.headers.get("authorization"));
    if (!caller) return new Response(null, { status: 401 });
    if (!(await limiter.allow(caller.id))) return new Response(null, { status: 429 });
    const order = parseOrder(body); // strict schema; null on any mismatch
    if (!order) return new Response(null, { status: 400 });
    const headers = { "content-type": "application/json", "x-caller-id": caller.id };
    return fetch(ORDERS_URL, { method: "POST", headers, body: JSON.stringify(order) });
  }
  ```

- **Check once, then hand out a scoped key** — Clients upload large files. Proxying every byte through the gatekeeper adds a hop to each request. Have the gatekeeper check the caller once and issue a short-lived, scoped credential instead, as in [Valet Key](valet-key.md). The client then talks to storage directly, so the gatekeeper never sees the bytes. Validate each upload before you use it.

- **Two gates, each with one job** — The outer stage judges raw traffic: request shape and size, rate and known attack signatures. It never looks at your API. The inner stage knows the API and enforces tokens, quotas and schema on what survives. You pay a second hop and a second policy to keep current, so keep one gate while your rule set fits in it.

- **One schema for the gate and the service** — Test the gatekeeper's validation against the service's schema in CI. A contract change then fails the build, not production. Release a new field in order: the service accepts it first, then the gatekeeper, and only then do clients send it. Watch the 400 rate after each deploy to catch a rule the tests missed.

### Bad
<!--meta polarity=bad-->

- **A gate with a side door** — The service still accepts traffic on its own address. A caller who learns the internal URL skips every check, because the gatekeeper protects only the path through it. Isolate the service on the network so the gatekeeper is the only component that can reach it. A leaked address then leads nowhere.
- **A gatekeeper that holds the database credentials** — You move parsing into a separate process but give it the store's credentials for convenience. A bug in that parser now reaches the data, so the split buys nothing. Keep the gatekeeper's rights to forwarding alone. A compromise then exposes only what it may forward and the traffic it sees.
- **A schema update that ships late** — Clients start to send a coupon field, and the gatekeeper schema still rejects unknown fields. Every order with a coupon is refused for the 40 minutes until the gatekeeper release ships. Validation out of step with the service fails legitimate traffic, not attacks. The first sign is a jump in 400 rejections right after the client release.
- **A gatekeeper grown into a router** — You add routing and response aggregation across many backends to the gatekeeper. Its code path widens, and it stops being small enough to audit. That job belongs to an [API Gateway](api-gateway.md). Keep the gatekeeper to screening and narrowing what it forwards.

## Use cases
<!--meta block=usecases-->

- **Untrusted callers reach a service that holds your data** — External clients call a service that must never face the raw network. Put the gatekeeper in that path, so hostile input is parsed in a process you can throw away.
- **Auth, schema and rate checks repeated in every service** — Each service carries its own copy of the security checks, and the copies drift. Move them into one small gatekeeper ahead of the business logic, so one component carries the checks you audit and test.
- **A compliance rule that demands an isolated boundary** — Data-sensitivity or compliance rules require a distinct trust boundary in front of a resource. Put a low-privilege gatekeeper there with no access to the data store, and isolate the resource so only the gatekeeper can reach it.
- **Operators who need access to machines with no public address** — Your virtual machines carry no public IP. Operators still need Remote Desktop Protocol (RDP) or Secure Shell (SSH). A broker such as Azure Bastion is the one path in, so the machines expose nothing else.
- **A broad protocol facing attackers** — Clients speak a wide, attacker-facing protocol, but the service needs only a few operations. Have the gatekeeper translate requests into a small, fixed set of internal calls. The service then exposes only what the gatekeeper chooses to forward.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal validating gate"
type GateResult =
  | { ok: true; callerId: string; body: unknown }
  | { ok: false; status: number; reason: string };

// A per-IP limit sits in front of this function, because a bad token never reaches the one below.
async function gatekeep(req: Request): Promise<GateResult> {
  // Count the bytes actually read: a chunked or lying request has no
  // trustworthy Content-Length header.
  const raw = await readCapped(req, 10_240); // null once past the cap
  if (raw === null) return { ok: false, status: 413, reason: "body too large" };
  let caller;
  try {
    caller = await verifyToken(req.headers.get("authorization")); // null if invalid
  } catch { // the check itself failed: still refuse, but do not blame the caller
    return { ok: false, status: 503, reason: "cannot check credentials" };
  }
  if (!caller) return { ok: false, status: 401, reason: "invalid credentials" };
  if (!(await withinRateLimit(caller.id))) { // keyed by identity, not by IP
    return { ok: false, status: 429, reason: "rate limit exceeded" };
  }
  let parsed;
  try {
    // RequestSchema is a Zod strictObject: it refuses unknown fields, where a plain z.object drops them.
    parsed = RequestSchema.safeParse(JSON.parse(raw));
  } catch {
    return { ok: false, status: 400, reason: "malformed request" };
  }
  if (!parsed.success) {
    return { ok: false, status: 400, reason: "malformed request" };
  }
  return { ok: true, callerId: caller.id, body: parsed.data }; // validated shape only
}

// The internal service is never reached except through this gate.
async function handle(req: Request): Promise<Response> {
  const gate = await gatekeep(req);
  if (!gate.ok) return new Response(gate.reason, { status: gate.status });
  return forwardToService(gate.callerId, gate.body); // it checks what this caller may do
}
```

## In the wild
<!--meta block=wild-->

- **OpenSSH privilege separation** — mandatory since 7.5 (2017); an unprivileged, chrooted (directory-confined) child parses pre-authentication traffic and asks a privileged parent for sensitive operations. {#wild-openssh-privsep}
- **Postfix** — since 1998; its network-facing smtpd process can run at low privilege, confined to one directory, apart from the queue manager process. {#wild-postfix}
- **Google Cloud Identity-Aware Proxy** — since 2017; checks each caller’s identity and access policy on every request before forwarding it to the protected app. {#wild-google-cloud-iap}
- **Azure Bastion** — since 2019; a managed host brokers RDP and SSH to virtual machines with no public IP. {#wild-azure-bastion}
- **Envoy** — its filters return 413 for an oversized body, 403 when an external authorization service refuses, and 429 over a rate limit. {#wild-envoy}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Rate-limit threshold** — Requests per second (or concurrent in-flight) allowed per client identity before the gate returns 429. Work it out from the load-tested backend maximum divided by expected active clients, with headroom. Key it by authenticated identity, not by IP behind shared network address translation (NAT). A bad token never reaches this limit, so put a coarser per-IP limit before the token check.
- **Max request/body size** — Hard cap on payload bytes and header size. The gate rejects oversized input before the backend parses it.
- **Upstream connect and read timeouts** — How long the gate waits to open a connection to the protected service and to read its response. Set the read timeout just above the backend p99 and the connect timeout shorter. Return 504 on expiry and never auto-retry non-idempotent calls.
- **TLS minimum version and cipher policy** — The floor for negotiated protocol version and the allowed cipher suites when terminating client TLS at the gate.
- **Replica count** — Number of stateless gatekeeper instances run behind a balancer so the gate is not itself a single point of failure.

### Signals to watch
<!--meta polarity=signal-->

- **Rejection rate by reason** — Counts of 413 (size), 401 (auth), 429 (rate limit), 400 (schema) and 503 (identity check unavailable) responses, tracked separately. A spike in one points at oversized bodies, credential problems, abuse, contract drift or an identity provider outage.
- **Added latency of the gate hop** — p99 processing time inside the gatekeeper (auth plus validation plus TLS). Every request pays it.
- **Gatekeeper CPU utilization** — TLS termination and input parsing are CPU-bound; saturation here is what turns the gate into the bottleneck.
- **Upstream in-flight requests** — Concurrent requests forwarded to the protected service. Near the connection or pool limit, the gate is about to queue or shed.

### Failure modes under load
<!--meta polarity=failure-->

- **Gate becomes the bottleneck** — Under load the gatekeeper saturates CPU on TLS and parsing. All traffic passes through it, so every request slows.
- **Validation drift** — The gate schema and the backend contract fall out of lockstep. Valid requests are rejected, or malformed ones reach a backend that trusts them. Detect it with CI contract tests, and watch the 400 rate after each deploy.
- **Bypass path** — A caller reaches the service by another route and skips every check. Look in the backend logs for any request that did not come from the gatekeeper.
- **Fail-open on error** — If the gate passes requests through when its own checks error instead of failing closed, an internal fault silently disables validation.

### Readiness checklist
<!--meta polarity=check-->

- Backend is network-isolated so the gatekeeper is the only component that can reach it
- Gatekeeper runs low-privilege with no direct access to the backend data store
- Validation fails closed — any error rejects the request rather than forwarding it unchecked
- Redundant instances run behind a balancer so the gate is not a single point of failure
- Gate schema is tested against the backend contract, and a new field ships in order: service, gatekeeper, clients

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Auth & Access](../../../themes/auth-and-access.md) — Validate and screen at that entry {#fluency-auth-and-access}
- [Global Traffic & Ingress](../../../themes/global-traffic-and-ingress.md) — Screen once at the edge, for every region behind it {#fluency-global-traffic-and-ingress}
- [Securing Availability](../../../themes/securing-availability.md) — Reject bad traffic before it costs capacity {#fluency-securing-availability}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Reverse Proxy](./reverse-proxy.md) — The classic gate is a hardened reverse proxy
- [Sidecar](./sidecar.md) — The sidecar form gives each instance its own gate
- [Rate Limiter](../resilience/rate-limiter.md) — The gate applies per-caller rate limits before forwarding
- [Authentication Enforcer](../../security/authentication-enforcer.md) — The gate checks who is calling before forwarding
- [Contract Testing](../../testing/contract-testing.md) — CI tests keep the gate schema in step with the service
- [Least Privilege](../../security/least-privilege.md) — The gate holds forwarding rights only, no data credentials
- [API Gateway](./api-gateway.md) — Validate and screen requests at entry
- [Valet Key](./valet-key.md) — Screen at the gate, then hand out scoped keys
- [Intercepting Validator](../../security/intercepting-validator.md) — The gatekeeper validates before forwarding
- [Identity Is the Perimeter](../../../principles/identity-as-perimeter.md) — The gate is one checkpoint, not the whole boundary
- [Authorization Enforcer (RBAC)](../../security/authorization-enforcer.md) — Screening at the broker is one decision point; the enforcer holds the role-to-permission rules each service applies.
- [Defense in Depth](../../../principles/defense-in-depth.md) — Defense in depth adds checks behind the gatekeeper.
- [Agent Sandboxing](../../security/agent-sandboxing.md) — An agent sandbox applies it to outbound agent calls

**Specializes**

- [Single Access Point](../../security/single-access-point.md) — A gatekeeper is a hardened single entry

**Often confused with**

- [Quarantine](../../security/quarantine.md) — Guards the request path, not the supply chain that built the service
- [Authentication Enforcer](../../security/authentication-enforcer.md) — Identity check only, not general request validation

**Prevents**

- [Host Header Rewriting](../../../hazards/host-header-rewriting.md) — Prevents the bypass through a leaked backend URL, not the rewrite itself. The proxy must still preserve the original host

**Demonstrated by**

- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — One public edge refuses unauthenticated callers, callers over their rate limit, and new work while the oldest waiting task is too old

**Implemented by**

- [Networking](../../../capabilities/networking.md) — A web application firewall is the managed form of the outer stage; tokens and schema still need an inner gate.

<!-- relationships:end -->
