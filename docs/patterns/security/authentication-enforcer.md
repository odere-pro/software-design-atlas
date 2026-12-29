---
title: Authentication Enforcer
description: Centralizes verifying who is making the request
area: security
owner: Oleksandr Derechei
tags: [security, authentication, access-control, separation-of-concerns]
status: stable
aliases: [authn, authentication middleware, authentication filter, auth gate, login check]
solves: [we shipped a debug endpoint that nobody remembered to put a login check on, every route handler starts with the same copy-pasted token parsing code, I cannot prove that all of our endpoints actually require a logged-in user, moving from passwords to company SSO would mean editing every single handler, one service trusted another service was internal and now anyone can call it]
asks: [How do I verify every caller's identity in one place before any of my controllers run?, Which security pattern puts a single checkpoint in front of all routes to confirm who the user is?, How do I make sure people have signed in before they can open any page of my site?, Where should JWT validation live so handlers receive a resolved principal and a missing or bad credential always returns 401?]
---

# Authentication Enforcer

Centralizes the work of proving who is making a request into one component. Every route and service trusts the same verified identity instead of rolling its own login check.

## What it is
<!--meta block=description-->

Without one shared check, every route, background job and script answers "is this caller who they claim to be" its own way. One forgotten check leaves a hole. An authentication enforcer is the single gate every request passes before business logic. It verifies the credential and attaches a resolved identity that everything downstream can rely on. Its job stops at who is calling.

## Explained
<!--meta block=explain-->

Before any business code runs, the gate reads the credential (a password, token or certificate) and checks it. A valid credential gives the handler a confirmed identity; any other gets a 401 refusal. Choose it over a check inside each handler when you have many routes or several teams adding them. A route mounted behind the gate cannot skip it by omission. It only says who is calling; what they may do is the job of an [authorization enforcer](authorization-enforcer.md).

- **Added latency.** Introspection or session lookups add a round trip, so cache results briefly; a revoked credential works until the cache expires.
- **Single point of failure.** Run several copies and decide that a broken gate refuses, not admits.
- **Bypass routes.** A route around the gate breaks the guarantee. Put internal calls through it, and list the few public routes, such as login.
- **Identity only.** Keep permission checks in a separate authorization step, not folded into the gate.

**Example.** An API has 40 routes. A developer adds /internal/export and forgets the check. Without a gate, an attacker who calls /internal/export with no token receives 50,000 customer rows with a 200. With a gate in front, the request gets a 401 before the handler runs. At 1,000 requests a second, asking the identity provider about every token costs 1,000 calls a second. Suppose 500 tokens are active and the gate caches each verified token for 60 seconds. With one shared cache, that cuts the load to about 8 calls a second (500 divided by 60). The price is that a stolen token still works for up to 60 seconds after you revoke it.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does a handler's idea of who the caller is come from? The gate verifies the credential in one place with what steps 2 and 3 return, and step 5 hands on a resolved identity. No route inspects a token itself, and no route mounted behind the gate ships without the check."
flowchart LR
    Cl["Client"]:::ext
    IdP["Identity provider"]:::ext
    subgraph Gate["One gate, and it only answers who"]
        AE["Authentication enforcer"]
        Store[("Cached keys, sessions and introspection results")]
    end
    Az["Authorization enforcer"]
    H["Request handler"]
    Cl -->|"1 request carrying a credential"| AE
    AE -->|"2 look up the key, session or cached result"| Store
    AE -->|"3 on a cache miss: fetch signing keys, or introspect an opaque token"| IdP
    AE -->|"4 no valid credential: 401, stops here"| Cl
    AE -->|"5 attach the verified identity"| Az
    Az -->|"6 decide what that identity may do"| H
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Middleware / filter chain** — Runs in-process on every request before it reaches a handler — Express middleware, a Servlet `Filter`, an `ASP.NET` pipeline stage.
- **[API Gateway](../distributed/routing/api-gateway.md)** — Push the check to the edge: the gateway authenticates once, then forwards a signed identity. The services never see raw credentials.
- **[Federated Identity](../distributed/coordination/federated-identity.md)** — Delegate verification to an external identity provider (IdP) via OAuth2, OIDC (OpenID Connect), or SAML (Security Assertion Markup Language). The enforcer then validates the IdP's signed assertion instead of checking a password.
- **Token-based, stateless verification** — A signed JWT (JSON Web Token) or PASETO (Platform-Agnostic Security Tokens) is verified locally, with no session-store round trip per request. Check its signature, expiry, issuer and audience; without the last two, a token issued for another service can pass. The cost is revocation: a signed token stays valid until it expires, so keep lifetimes short or check a deny list.
- **[Secure Session Manager](./secure-session-manager.md)** — Verify credentials once at login, then trust a signed session cookie or handle for subsequent requests instead of re-checking every time.
- **Step-up on a dangerous route** — The enforcer records not only who the caller is but how strongly and how recently they proved it. A route marked dangerous refuses an identity that is merely valid and demands fresh or stronger proof first. Dangerous routes include changing the password or email. A recent account recovery or an unfamiliar device is a reason to demand that proof too. The extra proof stops a verified session from outliving the moment it was trustworthy.
- **Service-mesh sidecar** — A proxy beside each service checks the caller's certificate (mutual TLS, or mTLS) before traffic reaches the service. It authenticates service-to-service calls with no code in the service.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One auditable choke point** instead of a login check copy-pasted into every handler.
- **Swapping how identity is verified** — password, token, mTLS, an external IdP — touches one component, not the whole codebase.
- **Produces a single, trusted** principal object downstream code can rely on without re-checking.
- **Nothing reaches business logic** without passing the same gate. Routes wired through the gate cannot skip it by omission; a route mounted outside it still can, so audit the route table.

### Cons
<!--meta polarity=con-->

- **A single point of failure**: misconfigure or crash it and every request behind it is exposed or locked out.
- **Adds latency to every request** unless verification results are cached sensibly.
- **Any path that bypasses** it — a debug route, a service call assumed "internal and trusted" — breaks the guarantee entirely.
- **Tempting to fold authorization logic** in alongside it, blurring identity with permission.
- **With a gateway, services must reject** identity headers from any source but the gateway, or a direct call can forge identity.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Same check on many routes** — several routes or services need one shared identity check, and you want no duplicated logic.
- **You must guarantee nothing** beyond a short public list, such as login, is reachable without a verified identity. You want one auditable place to prove it.
- **You expect the verification mechanism to change later** — password today, [Federated Identity](../distributed/coordination/federated-identity.md) tomorrow — without rewriting every handler.

### Avoid when
<!--meta polarity=avoid-->

- **A call never leaves** a boundary you already trust and crosses no network hop where identity could be forged. Skip it only for an in-process call.
- **You need to decide** what an identified caller can do — that is [Authorization Enforcer (role-based access control, RBAC)](./authorization-enforcer.md), a distinct step from identity.
- **Every request already funnels** through a [Single Access Point](./single-access-point.md) doing its own inline check — a second component repeats the same check and adds nothing.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One gate in front of all 40 routes** — A developer adds /internal/export and forgets any check. Because the route is mounted behind the gate, a call with no token gets a 401 instead of 50,000 customer rows. Handlers read the resolved identity and never parse the raw credential, so swapping the token format touches one function.

  ```typescript
  app.use(async (req, res, next) => {
    const token = req.headers.authorization?.replace("Bearer ", "");
    const identity = token ? await verify(token) : null;
    if (!identity) return res.status(401).end();
    req.identity = identity; // handlers trust this, never the raw token
    next();
  });
  app.get("/internal/export", exportRows); // mounted after the gate, so covered
  ```

- **Cache each verified token for a short window** — At 1,000 requests a second, an identity-provider check of every token costs 1,000 calls a second. Suppose 500 tokens are active and you cache each one for 60 seconds. With one shared cache, the load drops to about 8 calls a second. You pay in revocation: a stolen token keeps working for up to 60 seconds after you revoke it.

- **Authenticate once at the edge, refuse forged headers behind it** — An [API gateway](../distributed/routing/api-gateway.md) verifies the credential and forwards a signed identity to each service. Each service rejects an identity header that did not come from the gateway. Without that check, anyone who reaches a service directly can set the header and become any user.

### Bad
<!--meta polarity=bad-->

- **A login check copied into each handler** — Every route decides for itself whether to check. The guarantee holds only as long as nobody forgets. One new route without the check is open to everyone, and no single place lets you prove otherwise. Move the check into one gate that every request passes.
- **Permission rules folded into the gate** — The gate starts answering "may this user delete invoices" as well as "who is this". Identity and permission now change together, and every role rule ships as a change to the one component every request depends on. Keep the gate to identity and put permission checks in an [authorization enforcer](authorization-enforcer.md).
- **An "internal" route mounted around the gate** — A debug route or a service-to-service call is assumed internal and trusted, so it skips the gate. That one path breaks the guarantee for the whole system, because an attacker who reaches it needs no credential. Put internal calls through the gate too, and audit the route table for anything mounted outside it.
- **A broken gate that lets requests through** — The gate crashes or cannot reach the identity provider. The configuration admits traffic to keep the site up. For that window every request behind it is unauthenticated. Run several copies and decide up front that a broken gate refuses, which costs you an outage instead of a breach.

## Use cases
<!--meta block=usecases-->

- **Many routes, several teams adding them** — A route wired through one gate stays closed to anonymous callers, even when its author forgets about login. Audit the route table for anything mounted outside it.
- **Proving only listed routes are reachable without identity** — An audit asks which routes answer an anonymous caller. The answer must be a short list, such as login. With one gate, you prove it from the gate and the route table instead of reading every handler.
- **A login method you expect to replace** — A move from passwords to an external identity provider changes one component, not every handler. See [federated identity](../distributed/coordination/federated-identity.md).
- **Service-to-service calls inside a mesh** — A proxy beside each service checks the caller's certificate before traffic reaches it. The services need no authentication code of their own, provided nothing can reach them except through the proxy.
- **Account changes after a recovery or from a new device** — Changing the password or the email needs fresher proof than a valid session. The gate records how strongly and how recently the caller proved identity. It demands step-up on that short list of routes only, because each step-up interrupts a signed-in user.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal enforcement middleware"
type Principal = { userId: string; scopes: string[] };

interface AuthProvider {
  verify(token: string): Promise<Principal | null>;
}

// handlers read identity here, never from a header
const principals = new WeakMap<Request, Principal>();

// One place every request passes through before a handler runs.
function authenticationEnforcer(provider: AuthProvider) {
  return async (
    req: Request,
    next: () => Promise<Response>,
  ): Promise<Response> => {
    const header = req.headers.get("authorization") ?? "";
    const token = header.replace(/^Bearer\s+/, "");
    if (!token) {
      return new Response("missing credentials", { status: 401 });
    }

    let principal: Principal | null;
    try {
      principal = await provider.verify(token);
    } catch {
      // fail closed
      return new Response("auth unavailable", { status: 503 });
    }
    if (!principal) {
      return new Response("invalid or expired credentials", { status: 401 });
    }

    principals.set(req, principal);
    return next();
  };
}
```

## In the wild
<!--meta block=wild-->

- **Spring Security** — Since 2008, formerly Acegi; its `SecurityFilterChain` verifies the credential before any controller, which then reads a ready principal. {#wild-spring-security}
- **Django LoginRequiredMiddleware** — Since 5.1; redirects anonymous requests to login, except on views marked public. `AuthenticationMiddleware` runs first and sets `request.user`. {#wild-django-auth-middleware}
- **Envoy jwt_authn filter** — Since 2018; checks a JWT's signature, issuer and audience before proxying, using fetched JSON Web Key Set (JWKS) keys. {#wild-envoy-jwt-authn}
- **Amazon API Gateway JWT authorizer** — Since 2020 on HTTP APIs; validates an OAuth 2.0 or OIDC token, then passes on its claims. {#wild-aws-api-gateway-jwt-authorizer}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Credential or token time to live (TTL)** — How long a verified identity stays valid before re-verification is forced. Shorter limits exposure of a stolen token; longer cuts re-auth traffic to the IdP or session store. Without a deny list, this is how long a stolen token keeps working after you revoke it.
- **Verification-result cache TTL** — Cache introspection results, JSON Web Key Set (JWKS) keys, or session lookups so every request is not a round trip. Trades staleness (a revoked token still accepted) against latency and load on the identity backend. Set it to the longest delay after revocation you accept; the explain example accepts 60 seconds.
- **Clock-skew leeway** — Tolerance applied when checking token exp/nbf across machines with unsynced clocks. Too tight rejects valid tokens near expiry; too loose extends a token past its intended life. Set it from the measured clock drift between enforcer and issuer hosts.
- **Failure policy (fail-open or fail-closed)** — What the enforcer does when the IdP or key endpoint is unreachable. Fail-closed rejects everything (availability hit); fail-open lets traffic through unauthenticated (security hole). Almost always fail closed.
- **Signing-key rotation / JWKS refresh interval** — How often the enforcer refetches the provider public keys used to verify signatures. The cache must hold a new key before the first token signed with it arrives, or valid tokens fail. An interval shorter than the time between publishing a key and signing with it achieves this. Also refetch on an unknown key ID, with a rate limit, because a caller can invent key IDs.

### Signals to watch
<!--meta polarity=signal-->

- **401 / authentication-failure rate** — A spike means an expired key, a broken IdP, or an attack. A drop with no matching drop in traffic can mean a bypass path skips the check. Track the rate per route and compare each route with its own baseline.
- **Added auth latency (p99)** — Per-request time the enforcer adds — signature verify plus any introspection round trip. Watch p99, where cache misses and IdP slowness surface.
- **Verification cache hit ratio** — Fraction of requests served from the token/session/JWKS cache versus hitting the identity backend. A falling ratio predicts rising IdP load and latency.
- **IdP / introspection endpoint error rate and latency** — Health of the upstream the enforcer depends on. Its degradation is what drives the fail-open/fail-closed decision.

### Failure modes under load
<!--meta polarity=failure-->

- **Enforcer down or misconfigured** — The single choke point becomes a single point of failure. A crash or bad config locks every request out (fail-closed) or exposes them (fail-open). Blast radius is the whole surface.
- **Bypass path** — A debug route or a service call assumed internal is wired outside the filter chain. It reaches business logic with no verified identity. The guarantee silently breaks for that path only.
- **Key-fetch / JWKS failure after rotation** — The provider rotates its signing keys, but a network fault or a long cache hides the new one. Every token signed with the new key fails verification, and 401s surge.
- **Clock skew rejects valid tokens** — The clock of an enforcer host drifts from the issuer's clock. The enforcer rejects valid tokens as expired or not yet valid until Network Time Protocol (NTP) or the leeway is corrected.

### Readiness checklist
<!--meta polarity=check-->

- Audit the route table: every endpoint, including debug and internal-to-internal calls, passes through the enforcer or is on a short, reviewed list of public routes. That list holds routes such as login, the token callback and the load balancer's health check.
- Confirm the failure policy is fail-closed unless a specific route has a documented reason to fail open.
- Test signing-key rotation end to end: rotate a key and confirm tokens keep verifying without a restart.
- Measure the per-request latency the enforcer adds under load and confirm it fits the budget with the cache cold.
- Keep 401 (unauthenticated) distinct from 403 (unauthorized) so identity and permission failures are diagnosable separately.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Auth & Access](../../themes/auth-and-access.md) — Establish who is calling {#fluency-auth-and-access}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Gatekeeper](../distributed/routing/gatekeeper.md) — A gatekeeper is one place to run the credential check
- [API Gateway](../distributed/routing/api-gateway.md) — Authenticate once at the edge
- [Federated Identity](../distributed/coordination/federated-identity.md) — Trust an external IdP to authenticate
- [Secure Session Manager](./secure-session-manager.md) — Authenticate, then carry a secure session
- [Single Access Point](./single-access-point.md) — Authenticate at the one entry
- [Identity Is the Perimeter](../../principles/identity-as-perimeter.md) — The enforcer is where the identity claim actually gets checked
- [Defense in Depth](../../principles/defense-in-depth.md) — The enforcer is one layer; each service must still check that the identity it receives came from the gate.
- [Chain of Responsibility](../gof/behavioral/chain-of-responsibility.md) — The enforcer can run as the first handler of a request chain
- [Front Controller](../enterprise/front-controller.md) — Often runs as the shared auth step of a front controller

**Enables**

- [Authorization Enforcer (RBAC)](./authorization-enforcer.md) — Establishes who is asking, which the authorization check then builds on; the two are often mistaken for one step

**Often confused with**

- [Gatekeeper](../distributed/routing/gatekeeper.md) — Gatekeeper validates any request; this checks identity only

**Demonstrated by**

- [Payment System](../../designs/payment-system.md) — request signing at the gate is enforcement of authenticity and integrity centralized in one place

**Implemented by**

- [Identity & Access](../../capabilities/identity.md) — The cloud's identity service is this, operated for you.
- [Identity providers](../../comparisons/identity-providers.md) — The provider products whose tokens this pattern verifies.
- [Networking](../../capabilities/networking.md) — Managed API gateways such as Amazon API Gateway can verify tokens before the request reaches your service.

<!-- relationships:end -->
