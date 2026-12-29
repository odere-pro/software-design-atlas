---
title: Securing Availability
description: The security controls you adopt because a compromise or an expiry is an outage
area: themes-operating
owner: Oleksandr Derechei
tags: [security, access-control, availability, isolation]
status: stable
aliases: [security and availability, credential expiry outage, expired certificate outage, security controls and uptime]
asks: ["How do I stop leaked keys, lapsed certificates and hostile traffic from taking my service down?", What is the side of security that is about keeping a service running rather than keeping data secret?, How can keeping bad people out also help my site stay up?, Thirty services share one yearly API key; how do short-lived tokens and least privilege reduce blast radius and downtime?]
---

# Securing Availability

Security read as a reliability concern. It covers the controls that exist because a breach, a leaked credential or an expired secret can take the system down.

## The question
<!--meta block=description-->

Security is usually argued as confidentiality, but the same controls decide availability. A compromised component must be pulled out to contain it. An unnoticed credential expiry is an outage with no attacker. An unscreened request spends capacity on someone who was never a customer. The controls here are least privilege, a single access point, a gatekeeper, federated identity, valet keys, input validation, quarantine and secure logging. Each has its own failure cost.

## Explained
<!--meta block=explain-->

Security controls matter for uptime as well as secrecy. A compromised part must be pulled out, and an expired credential stops a service with no attacker involved. Judge each control twice: by what it stops, and by what its own failure costs. Give every component only the access its job needs ([least privilege](../patterns/security/least-privilege.md)), so a break-in is limited to what that component can reach. Send every request through one screened entry ([single access point](../patterns/security/single-access-point.md)), and have the parts behind it refuse anything that came another way. Narrow, short-lived credentials limit the damage from one theft. Give a client that needs one resource a [valet key](../patterns/distributed/routing/valet-key.md), a short-lived token for one action on it. When many components share a secret, replace it with a short-lived token for each one, through [federated identity](../patterns/distributed/coordination/federated-identity.md).

- **More to issue.** Short-lived tokens multiply issuing and monitoring. In an issuer outage, each lasts only for its remaining time, so renew well before expiry.
- **Silent expiry.** An expired certificate in Ericsson software cut O2's mobile data in Britain in 2018. Automate renewal, and alert on the days left.
- **Error detail.** A stack trace maps your system for an attacker. Return an identifier instead.

**Example.** Thirty services share one API key valid for 365 days. A leak exposes all 30, and on expiry day all 30 fail in the same minute. Switch to 1-hour tokens, renewed at 30 minutes, and each service asks the issuer for 48 a day, 1,440 in all. A stolen token lets the thief act as one service, for an hour at most. The cost is the issuer, so run it as a critical service. If it goes down, each token has at least 30 minutes left, and after an hour all 30 services are without access. Each service still needs a credential to reach the issuer, unless the platform vouches for the workload, as a cloud instance role does.

## The tradespace
<!--meta block=tradespace-->

The first tension is fail-open against fail-closed, chosen per control. A screen on the only path makes the guarantee real, and puts the screen on the critical path. When the screen itself errors or is unreachable, failing closed stops your service, and failing open lets traffic pass unscreened. Fail closed where the screen decides who may enter. A flood filter can fail open if the service behind it can carry the load. Watch the screen's error rate. A wrong rule is a different fault: it rejects real users in either mode, so watch the rejection rate and tune rules against real traffic. [Quarantine](../patterns/security/quarantine.md) is a screen for artifacts: a public image or package is scanned before any pipeline can use it. The scan catches only vulnerabilities known that day. The checks take time, so request artifacts ahead of need, or teams start to bypass the gate.

The second is scope against operability. Narrow, short-lived, per-component credentials bound the damage from one compromise and multiply what must be issued, refreshed and monitored. One shared long-lived key is easy to run until the day it expires, when every component using it fails together.

The third is how much a failure is allowed to say. Detailed errors help legitimate callers and hand an attacker a map of the internals. Opaque errors give little away and leave support unable to answer a customer. Return an identifier the caller can quote, and log the detail under it where only an operator can read it. [Secure Logger](../patterns/security/secure-logger.md) covers the log half: it masks secrets on write. No pattern on this page covers the error message.

```mermaid caption="Where do the screen and the token issuer sit, and what happens to requests when either one fails?"
flowchart LR
    C["Client"] -->|"request"| G{"Gatekeeper at the single access point"}
    G -->|"passes"| V["Intercepting validator"]
    V -->|"valid input"| S["Service"]
    G -->|"screen down, fail closed"| R["Rejected: an outage"]
    G -.->|"screen down, fail open: unscreened"| V
    D["Direct call to a leaked backend address"] --x|"refused"| S
    I["Token issuer"] -.->|"1-hour token; issuer down, access lapses within the hour"| S
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Least Privilege](../patterns/security/least-privilege.md) {#tour-least-privilege}

This control limits what a compromised or faulty component can do to others. A worker that reads from a channel, for example, should not be able to publish to it. It does not help the parts that depend on that component when it stops. A grant that is too narrow breaks the job, so exercise the job with its real permissions before release.

**Runs as:** OpenBSD pledge, Linux capabilities, AWS STS, Kubernetes RBAC, GitHub Actions OpenID Connect (OIDC).

### [Single Access Point](../patterns/security/single-access-point.md) {#tour-single-access-point}

One guarded way in makes screening a guarantee only if the components behind it reject anything that came another way. Otherwise a leaked backend address is an unscreened route straight to the application. Test it by calling a backend directly and expecting a reject. The entry is also a single point of failure, so run enough copies to carry the load when one is lost.

**Runs as:** Cloudflare Access, Amazon API Gateway, Teleport, Azure API Management, Kong Gateway.

### [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) {#tour-gatekeeper}

At that entry point, it does the actual screening: who is calling, malformed requests, known attack signatures and floods. It rejects them before they consume a thread or a query in the service behind it. A flood larger than its own capacity still takes the entry down. A false-positive rule rejects real users, so tune rules against real traffic.

**Runs as:** OpenSSH privilege separation, AWS WAF, Postfix, Azure Web Application Firewall, Google Cloud Identity-Aware Proxy.

### [Federated Identity](../patterns/distributed/coordination/federated-identity.md) {#tour-federated-identity}

Trusting an identity provider's assertion, rather than storing credentials, leaves fewer secrets to leak, expire or rotate. The provider can vouch for a person or for a service. You must still keep the provider's trust configuration current. The price is a hard dependency on the provider for each new token. Decide in advance how long existing sessions keep working while it is down, and keep a local emergency ("break-glass") account.

**Runs as:** Microsoft Entra ID, AWS IAM Identity Center, Okta, Keycloak, Cloud Identity.

### [Valet Key](../patterns/distributed/routing/valet-key.md) {#tour-valet-key}

A narrow, time-limited token gives a client one action on one resource, so a leaked one exposes little and stops working at its expiry. Before then it is hard to withdraw, so keep the lifetime short. Clients hold no shared key to rotate. The issuer's signing key still rotates: accept old and new together until tokens signed with the old one expire.

**Runs as:** Amazon S3 pre-signed URLs, Ceph, Azure Shared Access Signatures, CloudFront signed URLs and cookies.

### [Intercepting Validator](../patterns/security/intercepting-validator.md) {#tour-intercepting-validator}

Input that reaches business logic before being checked can consume expensive work on its way to being rejected. Validating at the service boundary protects correctness, and it stops a malformed request before it costs a query. A rule stricter than the logic rejects good input, so test the two together.

**Runs as:** Pydantic in FastAPI, AWS WAF, Hibernate Validator (Bean Validation), Azure Web Application Firewall, express-validator.

### [Quarantine](../patterns/security/quarantine.md) {#tour-quarantine}

Every public image, package and module that a pipeline pulls crosses your trust boundary, and a bad one can cost you an outage later. An artifact waits in isolation until checks mark it trusted. Block direct pulls from public sources, or a pipeline can skip the checks. Keep scanning what passed, because new vulnerabilities are published later.

**Runs as:** Azure Container Registry, Sonatype Repository Firewall, Harbor, JFrog Artifactory.

### [Secure Logger](../patterns/security/secure-logger.md) {#tour-secure-logger}

Diagnosing an incident needs generous logging, which is how credentials and personal data end up in a log store. Redacting on write lets a team turn detail up without leaking them. A list of banned fields misses a new secret, so allow named fields and mask the rest. Protect the stored record from change too, because it shows who did what.

**Runs as:** AWS CloudTrail, Pino (redact option), Azure activity log, OpenTelemetry Collector redaction processor, Cloud Audit Logs.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Availability reason | Reach for |
| --- | --- | --- |
| A compromise to stop at one component | Bound the blast radius | [Least Privilege](../patterns/security/least-privilege.md) |
| Screening that nobody can route around | One way in | [Single Access Point](../patterns/security/single-access-point.md) |
| Attack traffic rejected before it costs capacity behind the entry | Work you never do | [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) |
| Fewer secrets that can expire and take everything down | Do not hold them | [Federated Identity](../patterns/distributed/coordination/federated-identity.md) |
| Clients to reach one resource directly, with no shared key to rotate | Short-lived by design | [Valet Key](../patterns/distributed/routing/valet-key.md) |
| Malformed input stopped before it reaches logic | Cheap rejection | [Intercepting Validator](../patterns/security/intercepting-validator.md) |
| Public images and packages checked before a pipeline can use them | Hold, scan, then release | [Quarantine](../patterns/security/quarantine.md) |
| To log freely during an incident | Redact on write | [Secure Logger](../patterns/security/secure-logger.md) |

## Related areas
<!--meta block=siblings-->

- [Auth & Access](./auth-and-access.md) — The identity mechanics themselves — who you are, what you may do, and how a session carries it. This page covers what a failure of it costs.
- [Operating a Live System](./operating-a-live-system.md) — How to rotate credentials and renew certificates on a running system. This page covers what an expiry costs.
- [Global Traffic & Ingress](./global-traffic-and-ingress.md) — How the entry point routes traffic. This page covers what that entry must screen.
- [Handling Spikes](./spike-handling.md) — How to absorb or shed a sudden load, hostile or not. This page covers only rejecting requests that must not enter.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Operating a Live System](./operating-a-live-system.md) — Rotation and certificate renewal are the scheduled work that stops the expiry outage this theme warns about.
- [Handling Spikes](./spike-handling.md) — Per-caller limits stop one flooder; a launch crowd needs a total cap
- [Defense in Depth](../principles/defense-in-depth.md) — Screened entry plus parts that refuse other routes is layered defence

<!-- relationships:end -->
