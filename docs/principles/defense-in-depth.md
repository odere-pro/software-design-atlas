---
title: Defense in Depth
description: "Independent layers of protection, so one failed or bypassed control is not a breach"
area: principles-systems
owner: Oleksandr Derechei
tags: [security, boundaries]
status: stable
aliases: [layered security, layered defence, layered defense, swiss cheese model, multiple security layers]
solves: [one leaked credential or one missed check on one endpoint gave an attacker access to everything, we trust the firewall and nothing inside the network checks who is calling, a new service shipped without its own access check and relied on the gateway to filter, "a bug in one security control would expose our data, and nothing else would stop it"]
asks: [How do I arrange several independent safeguards so an attacker who beats one is stopped by the next?, "What is the security idea that you should never rely on a single barrier, because any barrier can fail?", "If a thief gets past the first lock on my system, how do I make sure there are more locks?", "Beyond the perimeter gateway, should each service recheck roles and validate input, and how independent must those checks be?"]
---

# Defense in Depth

Stack several independent protections between an attacker and what you guard, so that when one fails or is bypassed the next still holds. No single control has to be perfect, because one failed control is not enough for a breach.

## What it says
<!--meta block=description-->

Defense in depth protects a system with several layers. The National Institute of Standards and Technology (NIST) listed "Implement layered security" as a principle in Special Publication 800-27 Rev A (2004, withdrawn 2017). Make each layer able to raise an alarm, and let each assume that the one before it was fooled. More layers do not always mean more security: one fault in a library that five layers share can defeat all five.

## Explained
<!--meta block=explain-->

Each request meets several separate checks: on the network, on the caller's identity, on access inside the service, and on the input. The data store also limits what it returns. Choose defense in depth over one strong perimeter when a mistake in any single control would be costly. Its value is independence: layers that share a credential, a library or a trusted header can fail together, and then they count as one. Each layer adds latency and maintenance, so repeat a check only where a call can bypass the first one. Otherwise, make the next layer check something new. In staging, test every layer with the ones in front of it switched off.

**Example.** A shop has a gateway that checks login tokens, and its order service trusts any call that arrives from the gateway. A new internal report endpoint is deployed without the gateway rule. With one layer, anyone on the network can read all orders, say 40,000. Suppose the order service also checks the caller's role against its own policy, not only the same token again. The same call is then refused, and the refusal raises an alert. The role check also refuses a stolen customer token, since that customer holds no reporting role. A leaked signing key still beats both checks. The role check adds about 2 ms per request and a second place to change when roles change.

## Why it helps
<!--meta block=rationale-->

Every control has a failure rate you cannot drive to zero. Firewall rules are misconfigured, credentials leak, a new endpoint ships without its check, and a library has a flaw nobody has found yet. If one control stands alone, one mistake in it is enough for a breach.

With layers, an attacker must get past each one, and the failure probabilities of independent layers are multiplied. If two controls each fail one time in a hundred, both fail about one time in ten thousand. That holds only when the two failures have no common cause. Layers that share an identity provider, a deploy pipeline, a config source or one operator's admin rights can fail together. An attacker also looks for the one input that passes every layer. So the product is the best case, and the real chance of joint failure is usually higher.

The layer behind can also catch what the layer in front was never built to see. A perimeter accepts a valid employee account that is used for the wrong purpose. A limit on what that account can read still applies.

Several layers mean several places that can log and alert, so an attempt is more likely to be seen while it is in progress.

## Applying it
<!--meta block=applying-->

Pick layers that fail for different reasons and check each one stands alone:

- Authenticate and authorise at every service, not only at the edge. Check the caller's identity where the work is done: see [Identity Is the Perimeter](./identity-as-perimeter.md). A request that slips past the [gateway](../patterns/distributed/routing/api-gateway.md) then still meets a check.
- Validate input again at each trust boundary, using the same rules or stricter ones. An [Intercepting Validator](../patterns/security/intercepting-validator.md) at the edge does not excuse the service that stores the value.
- Give each component the least access it needs, so a breach of one yields little. [Least Privilege](../patterns/security/least-privilege.md) bounds what one stolen credential can reach.
- Segment the network so a compromised host cannot reach every other host. The segment limits movement, but being inside it must not grant permission.
- Encrypt data in transit. Encrypt stored data with keys held apart from it, so reading the storage is not enough to read the data.
- Log and alert at every layer. A layer that blocks with no alert lets the attacker keep trying unseen; a layer that raises an alert starts your response. Alert at once on a refusal that should be impossible, such as a call that skipped the gateway. For ordinary denials, alert on a count over a baseline you measure, not on every one.
- Test each layer with the layers before it switched off. If the service is safe only when the gateway filters its input, the service is not a layer. If staging serves a direct call from a caller without the right role, fix that layer before shipping. Never switch a layer off in production.
- Add a layer that detects or recovers, not only one that prevents: tamper-resistant logs, credential revocation, restore from backup. Decide per layer whether it fails closed (refuses every call) or open (lets every call through) when it breaks. Make an access check fail closed. A flood filter can fail open if the service behind it can carry the unfiltered traffic.

The compact test has two questions for each control. What does it still stop when the one in front of it is bypassed? What does it still stop when a part that both share fails?

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **The order service checks roles against its own policy.** — Your gateway checks login tokens. A new internal report endpoint ships without the gateway rule. The order service checks the caller's role itself, so the call is refused and the refusal raises an alert. That check costs about 2 ms per request and one more place to change when roles change.
- **Each hop on the request path checks something different.** — The network filters traffic, and an identity check confirms who is calling. An access check inside the service decides what that caller can do. Input validation rejects malformed data, and the data store limits what one query returns. No two hops share a credential, library or config source. The access check still trusts the identity check. If the identity check is fooled, the data limit still holds.
- **Every layer is tested with the ones in front switched off.** — You do this in staging, on every release and rule change. You call the service directly, past the gateway, as a caller without the right role. The layer passes only if the call is refused and an alert fires. Without the test, a layer can stop working with no error, and the one in front hides it.

### Bad
<!--meta polarity=bad-->

- **The service's only check is the gateway's token check again.** — It stops a call with no valid token that skips the gateway. But both checks trust one signing key, so a leaked key fools both. A role policy does not help, since the key can sign a token for a role holder. Make the second check look up the token's random session ID in a session store. Take the user and role from the stored record, never from the token.
- **Five layers share one library or credential.** — A flaw in that library, or one stolen credential, can open all five at the same moment. The layer count looks high, but against that fault there is only one layer. Pick each layer so it fails for a different reason than the others.
- **Layers block and send no alert.** — An attacker who is refused with no alert can keep trying until something gets through. Your team can then learn of it only after the breach. At each layer, alert when ordinary denials rise above the usual count. Alert at once on a refusal that should be impossible, such as a call that skipped the gateway.
- **The team trusts the count and stops maintaining each layer.** — With four layers in place, nobody feels that any one is critical. Rules go out of date and patches wait. The combined strength falls below what the count suggests. Give each layer an owner. Repeat the switched-off test on a schedule, because a later change can stop a layer with no error.

## Use cases
<!--meta block=usecases-->

- **A single wrong rule would expose sensitive records.** — One missed gateway rule lets anyone on the network read every order. Add a check inside the service that does not depend on the gateway.
- **Internal endpoints ship often and by many teams.** — Each new endpoint is a chance to forget a front-door rule. An access check in each service that refuses by default catches the endpoint that the gateway rules missed.
- **A credential or signing key could leak.** — One leaked key fools every check that trusts it. Add a layer that looks up the token's random session ID in a session store. Take the user and role from the stored record, never from the token.
- **A query could return far more data than a caller needs.** — Set limits at the data store on what one request returns. If every check in front is fooled, each request still returns no more than the limit. An alert at that layer can flag repeated requests.

## Taken too far
<!--meta block=overreach-->

Layers have a running cost, and past a point each new one costs more than the protection it adds. Every check adds latency, a configuration to keep correct and a place where a legitimate user can be refused. A request that passes four near-identical validations inside one trust boundary pays four times for one assurance. A change of rule must then be made in four places. The cost shows up as slower releases and as incidents that the defenses cause, such as a rule that blocks real traffic.

The worse failure is false confidence. A team that knows three layers exist can stop treating each one as essential. Each is then maintained a little less carefully, and the combined strength is below what the count suggests.

Review the set after each incident. If two layers failed for the same reason, make one of them check something the other does not. Cut a layer only if no call can reach it without passing an identical check first, and the layer has stopped no past attack.

## Sources and cases
<!--meta block=wild-->

- **[Istio strict mutual TLS](https://istio.io/latest/docs/ops/best-practices/security/)** — off by default in 1.32 (2026); a layer behind the gateway that accepts only callers with a mesh certificate. {#wild-istio-peerauthentication}
- **[Correlation of Detection Failures](https://techzoom.net/whitepapers/correlation_of_detection_failures_2013.pdf)** — Stefan Frei, 2013; security products often miss the same exploits, so multiplying failure rates overstates protection. {#wild-correlated-failures}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Multi-Tenancy](../patterns/distributed/routing/multi-tenancy.md) — Tenant isolation is a worked case of layered controls.
- [Make Everything Redundant](./redundancy.md) — Defense in depth needs controls that fail independently, and redundancy needs copies that fail independently.
- [Identity Is the Perimeter](./identity-as-perimeter.md) — An identity check at each service still works when the network layer is bypassed.
- [Single Access Point](../patterns/security/single-access-point.md) — A hardened front door is one layer; depth assumes someone gets past it.
- [Least Privilege](../patterns/security/least-privilege.md) — Least privilege limits what one breached layer yields.
- [Intercepting Validator](../patterns/security/intercepting-validator.md) — Validate again at each trust boundary.
- [Agent Sandboxing](../patterns/security/agent-sandboxing.md) — A sandbox around an AI agent is one layer. It limits what the agent can reach when hostile text misleads it.
- [Authentication Enforcer](../patterns/security/authentication-enforcer.md) — Defense in depth asks for an identity check at every service, not only one at the edge.
- [Authorization Enforcer (RBAC)](../patterns/security/authorization-enforcer.md) — An access check inside each service still refuses a caller without the right role when the gateway is bypassed.
- [Securing Availability](../themes/securing-availability.md) — The theme shows what each security layer costs in availability when that layer fails.
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — The gateway is the outer layer; depth assumes a request gets past it.
- [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) — A broker that validates requests up front is one layer, not the only one.

<!-- relationships:end -->
