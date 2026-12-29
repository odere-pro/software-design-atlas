---
title: Identity Is the Perimeter
description: A verified identity grants access; where the packet came from does not
area: principles-systems
owner: Oleksandr Derechei
tags: [security, authentication, access-control, boundaries]
status: stable
aliases: [zero trust, workload identity, trusted network, identity-based access]
solves: [someone got onto the internal network and could reach everything from there, our services trust each other because they sit on the same network, the same password is in twelve config files and we cannot rotate it, we disabled the account but they were still logged in an hour later, an internal tool skipped the front door and talked straight to the database]
asks: [How do I make each backend check who is calling instead of trusting anything inside the VPN?, What is the security idea that being inside the company firewall should give you no rights at all?, Why is it not safe to trust a computer just because it is in our office?, Should we replace IP allowlists between microservices with mTLS and short-lived certificates issued to each workload?]
---

# Identity Is the Perimeter

Grant access on the strength of a verified identity and the claims attached to it, checked wherever the work is actually done. A network position does not prove who is asking, so “inside the firewall” is not a permission. Services need identities of their own for the same reason that people do.

## What it says
<!--meta block=description-->

Decide what a request may do from the identity behind it, not from where it arrived. This is the core of zero trust, introduced by John Kindervag at Forrester in 2010. The National Institute of Standards and Technology (NIST) defined it in publication 800-207 (2020). A source address is weak evidence when laptops, contractors and a compromised host all send from inside. Network controls narrow reach but grant no permission. A service that calls a service is a caller too.

## Explained
<!--meta block=explain-->

Identity as perimeter means every service authenticates the caller and checks its claims where the work is done. Claims are signed facts about the caller, such as its name and roles. Service-to-service calls count too. Give each workload its own short-lived credential from an authority that both ends trust (the issuer). Do not paste a shared secret into each config file. A shared secret names no caller, and rotating it means updating everything that holds it. Choose this over a trusted-network model whenever more than one kind of thing can send from inside.

- **Each issuer is a single point of failure.** Without the login issuer, logins stop. Without the certificate issuer, workloads get no new certificates.
- **Short credentials expire fast but load the issuer.** Renew halfway through the lifetime. Holders then keep working through an outage shorter than the remaining half.
- **Permissions pile up.** Removing one is work that is easy to put off, so give each grant an expiry date.

**Example.** A billing service obeys any call from the office network. A contractor's laptop on that network calls its refund endpoint and is obeyed, because the network was the check. The team moves to workload identity. A service mesh issues and renews a 1-hour certificate for each service. The refund endpoint accepts only the orders service, named in a policy. A copied certificate and private key work only as that one caller. They work for at most 1 hour, unless the attacker also controls the workload. The cost is a new dependency: the certificate issuer. Renewing at minute 30 with retries survives an outage shorter than 30 minutes. A longer one can stop calls, so the team alerts on failed renewals.

## Why it helps
<!--meta block=rationale-->

The benefit appears after an attacker is inside. Where permission comes from network position, one compromised host has permission on every service that it can reach. A phished laptop or an unpatched internal service is then enough. Where each service checks a verified identity, the same attacker has only the permissions of the credentials on that host.

It also makes access something you can reason about after the fact. When each service logs the identity and claims of its callers, you can answer who called, with which rights and when. A firewall log of source addresses shows where a packet came from, not who sent it. With only that log, it is hard to say what an intruder did.

## Applying it
<!--meta block=applying-->

Make identity the thing every decision reads:

- Check a person’s login once, somewhere you control, and pass the result on as a signed claim. Each service still verifies that claim, and the identity of the service that sends the request. An [Authentication Enforcer](../patterns/security/authentication-enforcer.md) keeps credential checking in one reviewed place, because one handler that forgets the check leaves a hole.
- Decide authorisation where the work happens. An [Authorization Enforcer](../patterns/security/authorization-enforcer.md) inside the service also checks callers that never crossed the front door. Examples are a batch job, an admin tool or another team’s process.
- Give every workload an identity of its own, issued rather than configured. A service proves who it is with a short-lived credential from an authority that both ends trust. The credential is bound to that workload and renewed automatically. Avoid a static secret, because copies can stay in repository history or an image layer. If an outside API accepts nothing else, keep the secret in a secret store and rotate it.
- Let the platform issue and renew per-workload credentials, so no team has to build it. A [Service Mesh](../patterns/distributed/routing/service-mesh.md) can issue a certificate to each workload and renew it. Turn on strict mutual TLS, so that both ends must present one: Istio accepts plaintext until you do. Then add a policy that names the services that can call this one. Without such a policy, Istio allows every call.
- Trust one issuer for human identity, and hold the session carefully. [Federated Identity](../patterns/distributed/coordination/federated-identity.md) gives you a single place to disable an account, which stops new logins. Sessions that are already open can continue, so end those too. A [Secure Session Manager](../patterns/security/secure-session-manager.md) can cancel a session on demand.
- Scope every credential to the smallest thing it can do and the shortest time it can live. [Least Privilege](../patterns/security/least-privilege.md) limits what a stolen token can do. For data, a [Valet Key](../patterns/distributed/routing/valet-key.md) gives access to one object for a short time, but anyone who holds it can use it.
- Do not write the identity system. Credential storage, sessions, multi-factor login, federation and revocation are separate specialist problems. A small mistake in one can cause a breach.

Once every service checks identity, the network is a way to limit damage. It is no longer the only thing between an attacker and your data.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Name the one caller a sensitive endpoint accepts.** — Give each service its own certificate that lasts 1 hour, renewed by a service mesh. Let the refund endpoint accept only the orders service, named in a policy. A copied certificate and private key then work only as that one named caller. They work for at most 1 hour, unless the attacker also controls the workload.
- **Renew at half life and retry.** — With a 1-hour credential, renew at minute 30 and retry on failure. Services that already hold a credential then keep calling each other through an outage of the certificate issuer shorter than 30 minutes. A workload that starts during the outage gets no certificate. Alert on failed renewals, because a longer outage can stop calls.
- **Check the claims where the work is done.** — Inside the service that does the work, authenticate the caller and check its claims. Keep the network controls too. They no longer grant permission, but they limit what an attacker reaches after a foothold.
- **Expire access and buy the identity system.** — Give each grant a lifetime, so a permission nobody renews disappears on its own. Use a managed identity system rather than writing one. Credential storage, sessions, federation and revocation are separate specialist problems, and a small mistake in one can cause a breach.

### Bad
<!--meta polarity=bad-->

- **Trust any call from the office network.** — A billing service obeys every call that arrives from the office network. A contractor laptop on that network calls the refund endpoint and is obeyed, because the network was the only check. A source address names a place, not a caller.
- **Paste a shared secret into each service config.** — Every service holds the same static secret to call the others. The secret names no caller, so a receiving service cannot tell who is asking, and an audit log cannot say which service used it. Rotating it means updating everything that holds it.
- **Leave the issuer outage undecided.** — Every login now depends on one identity provider. When it goes down, nobody logs in, and the team decides during the incident whether live sessions keep working. Decide that before the outage forces the choice.
- **Re-authenticate so often that people stop reading.** — A prompt every few minutes can train people to approve without reading. A team that finds the control awkward shares one account to avoid it. That account does not show which person called, so the control has made access harder to trace.

## Use cases
<!--meta block=usecases-->

- **Laptops and contractors share the internal network.** — When people and services send from the same trusted side, a source address proves nothing. Decide each request from the identity behind it instead.
- **Services call services across a fleet.** — Give each workload its own short-lived credential from an authority both ends trust. A receiving service then knows which caller is asking and can refuse every other one.
- **An endpoint moves money or changes records.** — Name in a policy the few callers that may use it. A stolen credential then works only if it belongs to one of them, and only until it expires. Add an explicit revocation check here, because this operation cannot wait out that lifetime.
- **An outside integration calls your APIs.** — Authenticate the integration as a caller like any other and check its claims in the service. Its traffic then carries no extra trust from the network it arrives on.
- **One internal host may already be compromised.** — Check identity at every service. An attacker on that host then has only the permissions of the credentials stored there. Network controls still narrow what that host reaches.

## Taken too far
<!--meta block=overreach-->

A checkpoint at the edge is not a check at the point of use. A [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) that validates every request before it reaches the protected service reduces exposure. It gives a false sense of safety once something can reach that service another way. Examples are a batch job, an internal admin tool, a debugging port or a second entrance added a year later. Test it: send a request straight to the service, with no credential or with one that the policy does not allow. If the service obeys, your perimeter is still the network. During a migration, log the requests that pass on network position alone. Start to refuse them when the count has stayed at zero for longer than the interval of your rarest job. Whoever holds a bearer token can use it, so limit each token to one audience. For a certificate, keep the private key inside the workload.

One issuer for everything is also one failure for everything: in an outage, nobody logs in. Decide before an outage whether live sessions and already-issued credentials keep working. If services check only the signature and expiry, a credential stays valid until it expires, even after you disable the account. Set the lifetime from how fast you must be able to remove somebody’s access. Then add an explicit revocation check on the few operations that cannot wait that long.

Permissions pile up, because removing one can break something and brings no reward. In time, an identity can do far more than its job requires. Give access an end date, and review it regularly with removal as the default. Use access logs to find permissions that nobody uses.

Too many checks also do harm. A re-authentication prompt every few minutes can train people to approve without reading. If a control is so awkward that a team shares one account to avoid it, you no longer know who called.

## Sources and cases
<!--meta block=wild-->

- **[Istio AuthorizationPolicy](https://istio.io/latest/docs/reference/config/security/authorization-policy/)** — Istio 1.4, 2019; can limit callers to named workload identities, read from the certificate that the caller presents. {#wild-istio-authorization-policy}
- **[Zero Trust Does Not Imply Zero Perimeter](https://www.isaca.org/resources/news-and-trends/isaca-now-blog/2022/zero-trust-does-not-imply-zero-perimeter)** — Bhanu Jagasia, 2022; argues that zero trust does not mean removing the network perimeter. {#wild-zero-perimeter}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Federated Identity](../patterns/distributed/coordination/federated-identity.md) — One authority issues the identity that every service agrees to trust
- [Authentication Enforcer](../patterns/security/authentication-enforcer.md) — One reviewed component checks credentials, so a handler that forgets the check leaves no hole
- [Authorization Enforcer (RBAC)](../patterns/security/authorization-enforcer.md) — Identity says who is calling; each service must still check what that caller can do
- [Secure Session Manager](../patterns/security/secure-session-manager.md) — A session works like a credential: protect its token, and end it when you disable the account
- [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) — Screen at the entrance, but never only at the entrance
- [Least Privilege](../patterns/security/least-privilege.md) — A verified identity should still carry the smallest claim set that works
- [Service Mesh](../patterns/distributed/routing/service-mesh.md) — Services prove who they are to each other, not only to users
- [Prefer Managed Services](./managed-services.md) — Identity is the system least worth building yourself
- [Fallacies of Distributed Computing](./fallacies-of-distributed-computing.md) — Identity checks replace the secure-network assumption.
- [Defense in Depth](./defense-in-depth.md) — Identity at every service is the layer behind the network edge.
- [Valet Key](../patterns/distributed/routing/valet-key.md) — A narrow, expiring credential for one object limits what a stolen one can do, but it does not show who uses it
- [Make Everything Redundant](./redundancy.md) — The issuer is a single point of failure; run it redundantly and decide what survives its outage
- [Identity & Access](../capabilities/identity.md) — Cloud identity services check the caller's identity on most API calls

<!-- relationships:end -->
