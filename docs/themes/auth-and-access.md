---
title: Auth & Access
description: "Who are you, what may you do, and how is that enforced"
area: themes-shaping
owner: Oleksandr Derechei
tags: [security, authentication, access-control]
status: stable
aliases: [authn, authz, access control, IAM, permissions, RBAC, authentication and authorization]
asks: [How do I decide whether to check logins and user rights at the gateway or inside every service?, What is the overall topic that covers proving who a user is and then limiting what they can do?, How does an app know who I am and which things I am allowed to open?, "Which approaches should I weigh for JWT verification, roles, token lifetimes and presigned upload links across our microservices?"]
---

# Auth & Access

Every request raises two questions: who is asking, and what may they do here? Auth & Access is the set of patterns that establish identity, decide permission and enforce the answer.

## The question
<!--meta block=description-->

A system that is not fully public must answer two questions: who is this, and what may they do. Authentication answers the first and authorization the second, both checked, in that order, before any service acts on a request. The design question is where the checks live: once at a guarded gate, or again in every service. A second question is how much power one credential carries.

## Explained
<!--meta block=explain-->

Check who is calling, then what they may do, before any service acts. The deciding choice is where those checks live. One guarded gate ([single access point](../patterns/security/single-access-point.md)) is easy to audit, but a request that finds a way around it meets no check at all. Checks in every service still stop that request if it has no valid token, but each copy must stay correct. Rely on the gate alone when you have few services, one team owns them, none holds sensitive data and nothing can reach them around it. Otherwise, check again in every service. Then limit what any one credential is worth. A session that lives for days with a broad role stays dangerous if stolen. Apply [least privilege](../patterns/security/least-privilege.md) with narrow, expiring grants. A [valet key](../patterns/distributed/routing/valet-key.md) is one such grant: a signed link or form that allows one action on one resource for a few minutes.

- **Latency.** A call to a central server per check adds a hop, so verify signed tokens locally or cache decisions briefly. Both delay a revocation.
- **Token churn.** Narrow grants mean more tokens to issue, so automate renewal. A token verified locally works until it expires, so keep lifetimes short.
- **Duplicated checks.** Each service's copy of a check can be wrong, so share one tested library and test every route.

**Example.** Each request to a photo app passes a gateway, then 3 services in turn. If each service asked a central auth server at 20 ms, the checks would take 60 ms. Instead the gateway makes that call once per request and passes on a signed JSON Web Token (JWT). Each service verifies it and reads the user's role from it in 0.1 ms, so the checks take 20.3 ms. A direct call with no valid token is rejected, even if it skips the gateway. Each upload gets an S3 presigned form, valid for 15 minutes, one file key and 10 megabytes. A leaked form lets an attacker write that one file until then, not reach the whole account.

## The trade-space
<!--meta block=tradespace-->

The recurring tension is not whether to check identity and permission but **how many times, and how much to hand out at once**. A single enforced gate (Single Access Point plus Gatekeeper) gives you one place to get the check right. It is also the one place an attacker must beat, and every service behind it trusts a check it did not make. With repeated checks, every service runs its own Authentication Enforcer on the token and Authorization Enforcer on the action. A caller who gets past the gate without a valid token is still refused, while every copy stays correct. But a breached service can replay the user tokens it receives to other services. Short lifetimes limit that. To prevent the replay, issue each token for one named service and make every other service refuse it. Each service called then needs its own token.

The second axis is how much any single credential is worth. A role-based grant that lasts a whole session is convenient but broad. A stolen session token stays useful until it expires or someone revokes it. Valet Key and least privilege pull the other way: narrow, expiring grants make any one leak worth far less, but you issue more of them.

```mermaid caption="Where do the identity and permission checks run: once at the edge, or again in every service?"
flowchart TB
    E{"Few services, one team, no sensitive data, and no way around the gate?"}
    E -->|"yes: check once, at the edge"| SP["Single Access Point + Gatekeeper"]
    E -->|"no: check again in every service"| DD["Authentication Enforcer + Authorization Enforcer"]
    SP -->|"a way around it meets no check"| R1["Simple to audit, but every service trusts the gate"]
    DD -->|"every copy must stay correct"| R2["More to maintain, a bypass still needs a valid token"]
```

## Patterns that implement the boundary
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Authentication Enforcer](../patterns/security/authentication-enforcer.md) {#tour-authentication-enforcer}

Establish who is calling. This pattern checks the password, token or certificate before business logic runs. It then passes on a confirmed identity, which the permission check needs, or refuses the request.

**Runs as:** Spring Security, Amazon Cognito, Django LoginRequiredMiddleware, Microsoft Entra External ID, Envoy jwt\_authn filter.

### [Authorization Enforcer (RBAC)](../patterns/security/authorization-enforcer.md) {#tour-authorization-enforcer}

Decide what the role may do. Once identity is settled, this pattern maps the role to permissions and denies what the role does not allow. A role names actions, not records. Pass the record's owner to the check too, or a user can read another user's order by changing its id.

**Runs as:** Open Policy Agent, AWS IAM, Kubernetes RBAC, Azure RBAC, AWS identity and access management (IAM).

### [Secure Session Manager](../patterns/security/secure-session-manager.md) {#tour-secure-session-manager}

Carry identity safely across requests. HTTP is stateless, so each call must carry proof of the sign-in. This pattern issues, checks and expires the cookie or token that does so. Use a server-side store if you must end sessions on demand. A signed token works until it expires, unless you check a list of cancelled ones.

**Runs as:** Django session framework, Amazon Cognito, Spring Session, Microsoft Entra External ID, express-session.

### [Federated Identity](../patterns/distributed/coordination/federated-identity.md) {#tour-federated-identity}

Delegate sign-on to a trusted provider. The user signs in at an identity provider, and your system checks the signed proof it issues, usually over OpenID Connect or SAML. You store no passwords for those users, but while the provider is down, nobody can start a new sign-in through it.

**Runs as:** Microsoft Entra ID, AWS IAM Identity Center, Okta, Keycloak, Cloud Identity.

### [Single Access Point](../patterns/security/single-access-point.md) {#tour-single-access-point}

Funnel access through one guarded entry. Every request that enters here gets the same checks, which makes access easy to audit. A forgotten internal endpoint or a route around it gets none, so let services accept traffic only from this entry.

**Runs as:** Cloudflare Access, Amazon API Gateway, Teleport, Azure API Management, Kong Gateway.

### [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) {#tour-gatekeeper}

Validate and screen at that entry. Run the screening apart from the services, with few privileges and no keys to the data. A break-in there then does not open the data store. Services can rely on the screening only while no request can skip it, so those that hold sensitive data should still verify the token.

**Runs as:** OpenSSH privilege separation, AWS WAF, Postfix, Azure Web Application Firewall, Google Cloud Identity-Aware Proxy.

### [Valet Key](../patterns/distributed/routing/valet-key.md) {#tour-valet-key}

Hand out scoped, expiring access. Instead of a standing credential, this pattern issues a signed key for a named resource, a named action and a short time. Whoever holds the key can use it until it expires, but a leak exposes far less than a leaked master credential.

**Runs as:** Amazon S3 pre-signed URLs, Ceph, Azure Shared Access Signatures, CloudFront signed URLs and cookies.

### [Least Privilege](../patterns/security/least-privilege.md) {#tour-least-privilege}

Grant the minimum needed, no more. This principle governs every grant in this theme: each role, session and token should carry only the access its job requires. A stolen one can then do only what that job allows.

**Runs as:** OpenBSD pledge, Linux capabilities, AWS STS, Kubernetes RBAC, GitHub Actions OpenID Connect (OIDC).

### [Intercepting Validator](../patterns/security/intercepting-validator.md) {#tour-intercepting-validator}

Reject bad input before it reaches logic. This pattern asks whether the request itself is well-formed, and rejects input that breaks its rules. Input that passes is not proven safe, so still use parameterized database queries.

**Runs as:** Pydantic in FastAPI, AWS WAF, Hibernate Validator (Bean Validation), Azure Web Application Firewall, express-validator.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Lean | Reach for |
| --- | --- | --- |
| Prove who's calling, without owning passwords | Delegate | [Federated Identity](../patterns/distributed/coordination/federated-identity.md) |
| Keep a user signed in across requests | Session | [Secure Session Manager](../patterns/security/secure-session-manager.md) |
| Decide which actions a signed-in user may take, and on whose records | Role plus ownership | [Authorization Enforcer](../patterns/security/authorization-enforcer.md) |
| Give a client temporary access to one stored file | Scoped | [Valet Key](../patterns/distributed/routing/valet-key.md) |
| Check every request at one entry | Perimeter | [Single Access Point](../patterns/security/single-access-point.md), [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) |
| Limit the damage from any one stolen credential | Minimal | [Least Privilege](../patterns/security/least-privilege.md) |
| Block malformed or malicious input before business logic runs | Validate early | [Intercepting Validator](../patterns/security/intercepting-validator.md) |
| Check credentials on every request before business logic runs | Verify | [Authentication Enforcer](../patterns/security/authentication-enforcer.md) |
| Refuse a caller with no valid token who gets past the gate, when services are many, more than one team owns them, data is sensitive or another route exists | Per service | [Authentication Enforcer](../patterns/security/authentication-enforcer.md), [Authorization Enforcer](../patterns/security/authorization-enforcer.md) |

## Related areas
<!--meta block=siblings-->

- [Resilience](./resilience.md) — How a caller survives a slow or failed dependency, such as an identity provider that is down.
- [Scalability](./scalability.md) — How to add capacity when a single access point becomes the bottleneck.
- [Observability](./observability.md) — How to record and search who accessed what, and when.
- [Securing Availability](./securing-availability.md) — What a broken check should do: refuse every caller, which is an outage, or let requests through unchecked.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Identity & Access](../capabilities/identity.md) — Cloud products that run sign-in and access checks

<!-- relationships:end -->
