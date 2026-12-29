---
title: Federated Identity
description: "One identity provider, trusted across many services"
area: distributed-coordination
owner: Oleksandr Derechei
tags: [security, authentication, access-control, decoupling]
status: stable
aliases: [SSO, identity federation, single sign-on, federated login, OIDC, SAML, IdP, social login]
solves: [every one of our services has its own login screen and its own password reset flow, when someone leaves the company I have to remember to disable them in nine different systems, the enterprise customer will not onboard unless they can sign in with their own corporate account, I do not want to store and protect other people's passwords, we bolted MFA onto one app and now have to build it again in every other one]
asks: [How do I let staff log in once and then open all our internal apps without typing a password again?, What is it called when separate apps trust one outside login provider to vouch for who a user is?, How do websites let you log in with an account you already have somewhere else?, "Should each relying party validate signed ID tokens against cached JWKS keys, and how short should token lifetimes be?"]
---

# Federated Identity

One identity provider authenticates a user once, and every participating service accepts that provider's signed word for who they are instead of checking a password of its own.

## What it is
<!--meta block=description-->

Federated identity lets one identity provider check who a user is once, then vouch for that user to many separate services with a signed, time-limited proof, so no service sees a password. Each service verifies the signature against a trusted issuer's keys, which it caches. Multi-factor checks, password rules and revocation live in one place, but the provider becomes the one door every service trusts and you must defend.

## Explained
<!--meta block=explain-->

The identity provider (IdP) issues a signed, time-limited proof of who the user is. Each relying service checks the signature against an issuer it agreed to trust beforehand. It uses that issuer's public keys and caches them. They come from Security Assertion Markup Language (SAML) metadata or from the OpenID Connect (OIDC) key endpoint (JWKS). With the keys cached, the signature check needs no call to the provider. The OIDC authorization code flow still makes one call at each login, to exchange a code for the ID token. Choose federated identity over a login in every service when you want multi-factor checks, password rules and revocation enforced in one place, or when a business customer will only sign in through their own provider.

- **One door.** The provider is the one door to defend, and its downtime blocks every new login. Run it highly available and watch it.
- **Trust upkeep.** Keys rotate and clock drift rejects good tokens. Rotate on a schedule that cached keys can follow, and sync clocks.
- **Revocation gap.** Disabling a user does not end issued tokens. Keep lifetimes short, and end each service session too.

**Example.** Five services trust one provider. Each accepts a signed token for 10 minutes and ends its own session when that token expires. A user signs in once at 09:00 and uses all five with no further password prompts, because services silently fetch fresh tokens while the user's provider session is live, as at 09:15. At 09:20 an administrator disables the account. The provider refuses any new token at once, but the token issued at 09:15 is still accepted until 09:25, a gap of 5 minutes. A one-hour token would have left the user in until 10:15. Shorter tokens narrow the gap, but they send users back to the provider more often.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a service let you in without ever seeing your password? Step 6 is a local check against the pinned issuer and keys cached from the provider. In the OIDC code flow, the browser carries a code, and the service calls the provider to exchange it before step 6. The assertion's expiry limits its replay; after step 7 the local session limits access."
flowchart LR
    U["User's browser"]:::ext
    SP["Service provider"]
    IdP["Identity provider"]:::ext
    subgraph Trust["Trust set up before any login"]
        Keys[("Pinned issuer + cached signing keys")]
    end
    IdP -.->|"publishes keys: JWKS or SAML metadata"| Keys
    Sess[("Local session store")]
    U -->|"1 ask for a protected page"| SP
    SP -->|"2 redirect to the provider"| U
    U -->|"3 sign in, prove MFA"| IdP
    IdP -->|"4 signed, time-bound assertion, or a code"| U
    U -->|"5 present the assertion or the code"| SP
    SP -.->|"OIDC code flow only: exchange the code for a signed ID token"| IdP
    SP -->|"6 check signature, issuer, audience, expiry"| Keys
    SP -->|"7 start a local session"| Sess
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens when the assertion fails the check? The service rejects it and sends the user back to sign in; only a valid assertion starts a local session, and no password reaches the service either way."
sequenceDiagram
    autonumber
    participant U as User
    participant SP as Service Provider
    participant IdP as Identity Provider
    U->>SP: request a protected resource
    SP-->>U: redirect to the trusted IdP
    U->>IdP: authenticate, prove MFA
    IdP-->>U: signed assertion, or a one-time code
    U->>SP: present the assertion or the code
    opt OIDC code flow
        SP->>IdP: exchange the code at the token endpoint
        IdP-->>SP: signed ID token
    end
    alt signature, issuer, audience and expiry valid
        SP->>SP: start local session, no password seen
    else assertion invalid or expired
        SP--xU: reject, send back to login
    end
```

## Variations
<!--meta block=variations-->

- **Security Assertion Markup Language (SAML) 2.0** — XML assertions signed by the IdP, delivered by browser redirect or form post. It is still the default for enterprise and government single sign-on (SSO).
- **OpenID Connect (OIDC)** — OAuth 2.0 plus a signed ID token in JSON Web Token (JWT) form. It is lighter than SAML and the default for modern web and mobile sign-in, including Sign in with Google and Apple.
- **Service provider (SP)-initiated or IdP-initiated** — The flow can start when a user hits the service and gets redirected out, or from a link on the IdP's own portal. SP-initiated preserves a state parameter and resists injected-assertion attacks better.
- **Identity broker** — A middle party sits between many identity providers and many relying services, so each side integrates once instead of pairwise. Okta and Auth0 are examples.
- **Just-in-time provisioning** — The relying service creates or updates the local user record automatically on first successful assertion, so no one has to pre-register accounts by hand.
- **Workload identity federation** — The federated subject does not have to be a person. A service or a deployment pipeline presents a token issued by its own platform, such as a GitHub Actions OIDC token. The relying cloud validates it against that issuer, registered as an AWS IAM OIDC identity provider for example. It grants short-lived access in exchange, so no long-lived secret is stored anywhere to leak or rotate. The trust now rests on the issuer's claims, so check them exactly: pin the subject, the audience and the repository or environment conditions. A loose match federates every tenant of that platform.
- **Back-channel logout** — The IdP calls each relying service to end its session, which narrows the logout gap without closing it.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One login serves every participating service** — users manage a single credential.
- **Multi-factor authentication (MFA) and password policy live once**, at the IdP, and every participating service inherits them.
- **Disabling a user at the IdP blocks every new token at once**; access ends everywhere once issued tokens and service sessions expire, and short lifetimes narrow that gap.
- **Relying services can drop their own credential store**, shrinking a major breach surface.
- **Enables partner and B2B sign-in** without provisioning a fresh account per user per system.

### Cons
<!--meta polarity=con-->

- **The IdP becomes a single** point of trust and failure — compromise it and every service is compromised.
- **Trust setup is real operational overhead**: metadata exchange, certificate rotation, clock skew.
- **Global logout is unreliable** — killing the IdP session does not always end every service session.
- **Debugging federated sign-in spans the service, the IdP and a redirect chain**; an audience or clock mismatch fails cryptically.
- **Every relying service depends on the IdP's uptime for new logins**; sessions already started survive until they expire.
- **Account linking and claim mapping drift**: a changed email or subject at the IdP orphans or merges local accounts.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Users need one identity across many services**, internal or partner-owned.
- **You want to centralize authentication policy** — MFA, password rules, revocation — in one place.
- **An enterprise customer requires SSO** through their own identity provider to onboard at all.

### Avoid when
<!--meta polarity=avoid-->

- **You run a single**, standalone service with nothing else to federate with — a local login is simpler.
- **The relationship is a genuinely one-off machine-to-machine call** — a scoped API key or client credential suffices. A standing automation is the opposite case: federate its workload identity rather than store a secret for it.
- **You cannot tolerate the IdP** as a hard external dependency for every login, as in offline or air-gapped environments.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Five services, one provider, 10-minute tokens** — A user signs in once and reaches all five services with no further password prompt. When an administrator disables the account, the provider refuses new tokens at once. The last token issued stays valid for at most 10 minutes, so the exposure gap is bounded. Pair the short lifetime with ending each service session, because disabling the user does not reach sessions already open.
- **An enterprise customer signs in through its own provider** — The customer will only onboard through its own identity provider. You exchange issuer and signing-key details once, then start the flow at your service and redirect out with a state parameter, which you check when the user returns. Starting at the service resists injected assertions better than a link from the provider portal.
- **A deployment pipeline with no stored secret** — The pipeline presents a token issued by its own platform, and the relying side grants short-lived access in exchange. Pin the subject, the audience and the repository or environment conditions exactly. Nothing long-lived is stored, so there is no secret to leak or rotate.
- **Rotate signing keys on a schedule caches can follow** — Services verify tokens against keys they cached from the provider. Publish the new key before you sign with it, keep the old key published until every token it signed has expired, and sync clocks on every service. Otherwise a stale cache or a drifting clock rejects good tokens, and the failure reads as a cryptic audience or signature error across two systems.

### Bad
<!--meta polarity=bad-->

- **Federating a single standalone service** — One service with nothing else to trust the same identity gains no shared login. It still takes on the provider as a hard dependency for every login, plus key exchange and rotation. A local login is simpler and fails in fewer places.
- **One-hour tokens as the offboarding control** — An administrator disables a departing user at the provider and treats access as ended. A token issued just before stays valid for up to an hour, and service sessions outlive it further. Keep lifetimes short and end each service session, through back-channel logout where the provider supports it, because disabling the user only stops new tokens.
- **A loose match on workload claims** — A relying service trusts any token from a shared build platform and checks only the issuer. Every tenant of that platform now federates into your account, not just your pipeline. Pin the subject, audience and repository conditions, because the trust lives entirely in those claims.
- **Linking local accounts by email alone** — A service keys its local user record on the email the provider sends. When the email changes at the provider, the next sign-in orphans the old account or merges it into another user. Key the link on the issuer and subject identifier together, because a subject is unique only within the provider that issued it.

## Use cases
<!--meta block=usecases-->

- **Partners sign in to your systems** — Partner staff need access to several of your services. Federating with the partner provider lets them sign in without a fresh account per user per system, and their provider decides when new tokens stop. Issued tokens and open sessions run out on their own.
- **One sign-in policy across internal services** — Multi-factor checks, password rules and session lifetime differ from service to service. Enforce them once at the provider. Cap each service's own session length too, because a service session outlives the provider's.
- **Retiring per-service password stores** — Each service holds its own credential table, and each table is a breach surface. Delegate login to one provider, and the relying services stop holding passwords at all.
- **Many providers, many services** — Several customer providers must reach several of your services. Place an identity broker between them, so each side integrates once instead of pairwise.
- **New users arriving without pre-registration** — A customer adds staff faster than you can create accounts by hand. Just-in-time provisioning creates the local record on the first successful assertion, so access follows the provider with no manual step. Key that record on the issuer and subject, not the email, or a changed address orphans it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — verifying an OIDC assertion from a trusted IdP"
import { createRemoteJWKSet, jwtVerify } from "jose";

const idp = {
  issuer: "https://idp.example.com",
  jwks: createRemoteJWKSet(new URL("https://idp.example.com/.well-known/jwks.json")),
};

// In the code flow, the service first exchanges the code for idToken at the
// provider's token endpoint.
async function federatedLogin(idToken: string): Promise<LocalSession> {
  const { payload } = await jwtVerify(idToken, idp.jwks, {
    issuer: idp.issuer,
    audience: "our-service-client-id", // reject tokens issued for someone else
    algorithms: ["RS256"],
  });

  // We trust the IdP's signed claims. Key accounts on issuer plus sub;
  // treat email as an unverified attribute unless email_verified is true.
  // In a redirect flow, also compare payload.nonce to the nonce stored
  // with the login request.
  const sub = payload.sub as string;
  const email = payload.email as string;

  const user = await findOrProvisionUser(payload.iss as string, sub, email); // just-in-time provisioning
  return startLocalSession(user); // our own session, scoped to our service only
}
```

## In the wild
<!--meta block=wild-->

- **Microsoft Entra ID** — renamed from Azure Active Directory in 2023; the workforce IdP signing SAML and OIDC tokens for every app a company connects {#wild-microsoft-entra-id}
- **Okta** — commercial, founded 2009; brokers SAML and OIDC sign-in across services and provisions accounts through System for Cross-domain Identity Management (SCIM) {#wild-okta}
- **Keycloak** — open source, Cloud Native Computing Foundation project since 2023; brokers upstream IdPs behind one OIDC or SAML endpoint {#wild-keycloak}
- **GitHub Actions OIDC** — available since 2021; a workflow trades its signed job token for short-lived AWS IAM role credentials, so no access key is stored {#wild-github-actions-oidc}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **token / assertion lifetime** — how long an ID token or SAML assertion stays valid; short windows shrink the replay surface but force more trips to the identity provider (IdP)
- **clock-skew tolerance** — the leeway a relying service allows when checking exp, nbf and iat; too tight and good tokens fail on ordinary drift, too loose and an expired token lingers
- **JWKS cache time to live (TTL)** — how long the relying service caches the IdP signing keys. The .well-known/openid-configuration document names the JWKS endpoint. Too long and a key rotation breaks validation; too short and every login pays a fetch
- **accepted signing algorithms** — the allowlist of signature algorithms; pin it to what the IdP issues (for example RS256) and reject the none algorithm and weaker downgrades
- **audience and issuer validation** — the exact iss and aud values a token must carry; without a strict aud check a service accepts a valid token issued for a different relying service

### Signals to watch
<!--meta polarity=signal-->

- **login failure rate by reason** — failed federated logins by cause (signature, audience, expiry, unknown issuer), so a bad rotation shows as a specific spike rather than a vague dip
- **token validation latency** — time to verify a token, including any JWKS fetch on cache miss. A jump usually means the key cache is missing and every check fetches the keys from the IdP
- **IdP request error rate** — errors and timeouts on calls to the identity provider, the dependency that gates every login across all relying services
- **certificate / key time-to-expiry** — days left on the IdP signing certificate or key; it counts down silently and ends every login at once when it lapses

### Failure modes under load
<!--meta polarity=failure-->

- **IdP outage locks everyone out** — while the IdP is unreachable, no one can get a fresh token, so every relying service refuses new logins at once
- **key rotation without cache refresh** — the IdP rolls its signing key but relying services hold a stale JWKS cache; tokens signed by the new key fail until the caches expire
- **clock skew rejects valid tokens** — IdP and relying-service clocks drift beyond the tolerance; fresh tokens are rejected as not yet valid or already expired, across a whole fleet
- **global logout gap** — killing the IdP session does not reliably end each relying-service session, so a user who signed out can stay live until the local session expires

### Readiness checklist
<!--meta polarity=check-->

- Validate all four of issuer, audience, signature and expiry on every token — dropping any one opens a real hole
- Pin the accepted signing algorithms and never accept the none algorithm or a weaker downgrade
- Automate signing-certificate and key rotation: refresh the JWKS cache for OIDC, re-import the IdP metadata XML (signing certificate, entity ID, redirect or form-post bindings) for SAML, and alert well before any certificate expires
- Bound the clock-skew tolerance and keep both sides on Network Time Protocol (NTP) so drift never silently rejects valid tokens
- Decide what happens when the IdP is down — a break-glass path or graceful degradation — before it happens, since it gates every login

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Auth & Access](../../../themes/auth-and-access.md) — Delegate sign-on to a trusted provider {#fluency-auth-and-access}
- [Securing Availability](../../../themes/securing-availability.md) — Hold fewer secrets that can expire and take everything down {#fluency-securing-availability}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Authentication Enforcer](../../security/authentication-enforcer.md) — Trust an external IdP to authenticate
- [Single Access Point](../../security/single-access-point.md) — One sign-on across many services
- [API Gateway](../routing/api-gateway.md) — The gateway verifies the IdP's token once, at the edge
- [Secure Session Manager](../../security/secure-session-manager.md) — A verified assertion is exchanged for a local, expiring session
- [Identity Is the Perimeter](../../../principles/identity-as-perimeter.md) — Federation is how a single identity crosses service boundaries
- [Authorization Enforcer (RBAC)](../../security/authorization-enforcer.md) — Federation proves who the user is; this decides what they may do

**Implemented by**

- [Identity & Access](../../../capabilities/identity.md) — Every cloud implements this for both workforce and workload identity.
- [Identity providers](../../../comparisons/identity-providers.md) — Which identity provider to run or rent — the issuer every service delegates login to.

<!-- relationships:end -->
