---
title: Host Header Rewriting
description: "A proxy replaces the requested host name, so the backend builds links, cookies and redirects for the wrong domain"
area: hazards
owner: Oleksandr Derechei
tags: [routing, error-handling, edge]
status: stable
aliases: [host override, host header override, lost original host, wrong host header, preserve host, proxy_set_header Host, host header mismatch]
solves: [users get logged out at random and the server sees a brand-new session every time, the password reset email links to an internal address nobody should see, sign-in fails because the identity provider says the redirect URI is not registered, the site redirects the browser to the hosting platform default domain, requests are reaching the app directly and skipping the firewall in front of it]
asks: [How do I make my app behind a reverse proxy generate URLs with the public domain instead of its own?, What is the problem called when a load balancer swaps the site's address and the app believes the swapped one?, Why do links on my site point to a strange address after I put another server in front?, "Behind our application gateway, Set-Cookie carries the backend's Domain and OAuth callbacks break; should we trust X-Forwarded-Host?"]
---

# Host Header Rewriting

A reverse proxy forwards a request under the backend's own host name instead of the one the browser asked for. The application then builds absolute links, redirect URLs and cookie domains for a domain the user never visited. Each of those failures looks like a different bug.

## What it is
<!--meta block=description-->

Host header rewriting happens in a reverse proxy, the server in front of your application. The proxy replaces the domain the browser asked for with the backend's own address. The signs look unrelated: users logged out at random, redirects landing on a backend domain, a rejected sign-in callback. Pages still render, and the backend logs no error. The defining trait is that the application builds cookies and links from the request's host, and the proxy has changed that host.

## Explained
<!--meta block=explain-->

A [reverse proxy](../patterns/distributed/routing/reverse-proxy.md) receives browser traffic and forwards it to your application. If it sends the application's own address as the host, the request still arrives. The application then builds cookies, redirects and absolute links from the host it sees, so it issues them for the wrong domain. The browser rejects a cookie whose `Domain` names the backend, so the next request looks anonymous. A redirect that names the backend sends the browser around the proxy. If the backend accepts direct traffic, that skips the proxy's firewall and rate limit; if not, the link fails. Preserve the original host instead, and register your real domain with the platform. Where you cannot preserve it, have the proxy write the host into the X-Forwarded-Host header, overwriting any value the client sent. Then make your framework trust that header only from the proxy.

- **Domain setup.** You add a verification record in DNS and, with end-to-end TLS, a certificate for the public name on the backend.
- **Trusted proxies.** If you forward the host in a header, you maintain the list of proxy addresses your framework trusts.

**Example.** A shop runs at shop.example.com, and the proxy forwards to app-7.hosting.example, the platform's default address. The proxy sends that address as the host. After a password login the framework sets a cookie with `Domain` app-7.hosting.example, taken from the host it sees. The browser rejects that cookie, so every later request looks anonymous. The redirect after login names app-7.hosting.example too. Sign-in through an identity provider also fails, because only https<!-- -->://shop.example.com/callback is registered there. Three symptoms share one setting. The fix is to register shop.example.com with the platform, then switch off the override.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why do three symptoms share one setting? The backend builds the cookie, the redirect and the sign-in callback from the host it sees, and the proxy changed that host."
sequenceDiagram
    participant B as Browser
    participant P as Proxy, host override on
    participant A as Backend app
    participant I as Sign-in provider
    B->>P: POST /login, Host: shop.example.com
    P->>A: POST /login, Host: app-7.hosting.example
    A-->>P: Set-Cookie Domain=app-7.hosting.example, Location: app-7.hosting.example/home
    P-->>B: same headers, unchanged
    Note over B: cookie rejected, wrong domain
    B->>A: follows Location, around the proxy
    B->>I: provider sign-in, with the callback the app built: app-7.hosting.example/callback
    I-->>B: rejected, callback not registered
```

Most often it starts as a shortcut that worked. A managed platform serves many customers and routes each request to the right one by host name. It rejects a request for a custom domain that nobody has registered. Overriding the host with the platform's default address makes the rejection disappear in one setting, and the site comes up. Registering the domain gets skipped, because it looks like extra work for no visible gain.

Some proxies also do it by default. NGINX sends `Host $proxy_host`, the name from `proxy_pass`, unless `proxy_set_header Host $host` applies to the route. A route with any `proxy_set_header` line of its own does not inherit that line, so it must repeat it. The Azure portal fills in the origin's own host name when you add an Azure Front Door origin. A route that someone adds later can then inherit the override without anybody deciding it. Health probes push the same way. A probe has no original host, so you give it the backend's own address. If the request path reads the same setting, real traffic inherits that choice.

A firewall between the proxy and the backend can also push a team to rewrite the host. Some firewalls, such as Azure Firewall Premium, check that the `Host` header resolves to the address the request is sent to. The preserved public name resolves to the proxy, so the check fails. Rewriting the host at the proxy makes the check pass, and the symptoms below return.

## What it costs
<!--meta block=cost-->

Most of these failures are silent where they start. The backend answers without an error and logs nothing unusual, but a value in its answer names the wrong domain. A sign-in provider does show an error, but the error points at the callback address, not at the proxy. So the cost is paid in diagnosis. Vanished sessions, a broken sign-in and a strange URL in an email share one cause that nobody looks at.

Broken cookies cost users their session. A session cookie with an explicit `Domain` naming the backend is never sent back to the real site. The session then resets on every request, or at random where only some routes override the host. Users report being logged out; the server sees a first-time visitor. A cookie with no `Domain` attribute is host-only and survives, but absolute URLs and redirects still break. [Sticky-session](../patterns/distributed/routing/sticky-session.md) affinity breaks only when a layer behind the rewrite issues the affinity cookie for the host it sees, such as a platform's per-instance cookie. A balancer that inserts its own cookie keeps affinity.

The security cost can outlast the bug, because a leaked address stays known. An absolute URL that names the backend shows that address to every reader. If the backend accepts direct traffic, a request to it skips the proxy. If that proxy is also your web application firewall, rate limiter or authentication gate, those controls become optional. In a browser-based sign-in flow the callback address names the backend, so the identity provider rejects the login. If someone registered that backend URL to make an environment work, sign-in completes there and skips the proxy too.

## Getting out
<!--meta block=mitigation-->

Preserve the original host at the [reverse proxy](../patterns/distributed/routing/reverse-proxy.md) or [API gateway](../patterns/distributed/routing/api-gateway.md), and make the backend able to accept it. Register the public domain with the hosting platform so it stops rejecting the request. Verification is normally a text record, so the domain's own DNS keeps resolving to the proxy. Then turn off whatever setting overrides the host or picks it from the backend address. If a firewall behind the proxy checks the host, use split-horizon DNS. The public name then resolves to the proxy from the internet, and to the backend for the firewall.

The application now sees the domain the browser used. Two things remain. A client can send any `Host`, so let the platform, the proxy or the application accept only your own domains. If TLS ends at the proxy, the application still needs the original scheme from `X-Forwarded-Proto`, or its absolute links start with http. The two rules below apply to that header too.

Where you cannot preserve the host, have the proxy forward the original and teach the application to read it. The host travels in `X-Forwarded-Host`, the original scheme in `X-Forwarded-Proto`, and the client address in `X-Forwarded-For`. Most web frameworks can read these headers, usually only after you turn that on. Two rules make it safe. First, the outermost proxy overwrites any `X-Forwarded-Host` and `X-Forwarded-Proto` that the client sent. If the proxy passes on a client's value, the framework accepts it, because it comes from a trusted address. Second, the framework accepts the headers only from your proxy addresses. If it has no such list, block all other traffic to the application. If either rule is missing, a client can choose your domain and scheme, and poison password-reset links and cached pages. Some proxies send the standard `Forwarded` header (Request for Comments 7239) instead, so check that the framework reads the one your proxy sends.

Then close the gaps that either route leaves open. Health probes carry no original host. Where the probe has its own host setting, give it the host that real requests carry. A redirect caused by a wrong host fails a probe that accepts only 200. Where the probe has no such setting, exempt the health path from the check that accepts only your own domains. If you preserve the host, end-to-end TLS needs a certificate for the public domain on the backend too, so automate its renewal. Last, block direct traffic so that the backend accepts requests only from the proxy, which then acts as its [gatekeeper](../patterns/distributed/routing/gatekeeper.md). On a shared edge such as Azure Front Door, other customers use the same addresses, so an address list alone is not enough. On Front Door, also check that the `X-Azure-FDID` header holds your own profile's identifier. The block closes the bypass, also for a sign-in that completes outside the proxy. It does not repair cookies and callbacks: they stay broken until the application sees the public host.

To check the result, log the host that the framework reports for a request through the proxy. It must be the public domain. Then check three outputs. The `Location` header on any redirect is relative or names the public domain. Every `Set-Cookie` has no `Domain` attribute or names the public domain, never the backend host. The sign-in flow's redirect address matches the one registered with the identity provider. Any of the three can look right while the override is still on. A cookie with no `Domain` looks the same either way. NGINX by default rewrites a `Location` that matches its `proxy_pass` address, while links in emails stay wrong. Repeat the check for each new route.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Register the public domain, then pass the host through** — A shop at shop.example.com forwards to app-7.hosting.example. Register shop.example.com with the platform, then switch off the host override on the [reverse proxy](../patterns/distributed/routing/reverse-proxy.md). Confirm that the application now sees shop.example.com, so cookies and the sign-in callback no longer name the backend. The cost: a DNS verification record and, with end-to-end TLS, a certificate for the public name on the backend.
- **Forward the host in a header the framework trusts only from the proxy** — The proxy cannot preserve the host. Have it write the original into X-Forwarded-Host and overwrite any value the client sent. List the proxy addresses your framework trusts, so it uses that header only on requests from the proxy. If either step is missing, a client can spoof the header. The cost: you keep that list current as proxies change.
- **Check the origin host setting on the gateway before go-live** — An [API gateway](../patterns/distributed/routing/api-gateway.md) has its own setting for the host it sends. Read it and confirm that it passes the original host. Then request each route through the gateway. Confirm that the application sees the public domain, and that no Location or cookie Domain names the backend. Repeat for every new route, because a wrong value raises no error.
- **Refuse requests that did not come through the edge** — A rewritten host makes redirects name the backend, which leaks its address. Block direct traffic, so that only the proxy, acting as a [gatekeeper](../patterns/distributed/routing/gatekeeper.md), can reach the backend. On an edge that other customers share, also check the identifier it adds. A leaked address then gives no way around the proxy's firewall and rate limit. Cookies and the sign-in callback stay broken until the application sees the public host.

### Bad
<!--meta polarity=bad-->

- **Rewrite the host to get past the platform domain check** — The platform refuses an unregistered domain. You set the proxy to send the backend address as the host, and the page renders. Cookies whose Domain names the backend then never come back, so every request after sign-in looks anonymous. Redirects name the backend too.
- **Trust X-Forwarded-Host from any address** — You forward the host in X-Forwarded-Host, and the framework accepts that header from every address. Any client that reaches the application can now send its own value. A trusted proxy that passes on a client's header has the same effect. A spoofed value points redirects and absolute links at a domain you do not own. Check what an empty proxy list means, because it can mean that every address is trusted.
- **Rewrite the host in front of a platform that issues its own affinity cookie** — A [load balancer](../patterns/distributed/routing/load-balancer.md) rewrites the host. The platform behind it sets a per-instance affinity cookie for the backend domain. The browser rejects it, so [session affinity](../patterns/distributed/routing/sticky-session.md) stops working. One user's requests then spread across backends that do not hold their session. A balancer that inserts its own affinity cookie answers on the public host and keeps affinity.
- **Debug the three symptoms as three bugs** — Random logouts, redirects to a backend domain and a rejected callback get three tickets and three owners. Each fix patches one symptom, such as a cookie domain hardcoded in code. The shared cause, one proxy setting, stays in place and breaks the next feature that builds a link.

## Use cases
<!--meta block=usecases-->

- **Putting a hosting platform behind your own domain** — The platform refuses a domain that nobody has registered, which tempts you to rewrite the host. Register your real domain with the platform, then switch off the host override, so the application sees the name users type.
- **Users are logged out at random behind a proxy** — Check which host the application sees. If it is the backend's, a cookie set for that domain never returns to the public one, so later requests look anonymous. If it is the public one, look elsewhere, such as at sessions kept in one instance's memory.
- **A sign-in provider rejects its callback** — The provider accepts only the callback URL you registered on the public domain. An application that builds the URL from a rewritten host sends the backend name, so sign-in fails. If someone registered the backend URL to make it work, sign-in skips the proxy wherever the backend accepts direct traffic.
- **Redirects land on a backend domain** — The browser follows the redirect around the proxy. If the backend accepts direct traffic, that skips the proxy's firewall and rate limit. Fix the host the application sees, and refuse direct traffic to the backend.
- **Adding a gateway or load balancer in front of an existing app** — Each new hop can carry its own host setting. Confirm every hop preserves the original host, or cookies, redirects and session affinity can break behind it.
- **Running behind a proxy that cannot preserve the host** — Have the proxy write the original into X-Forwarded-Host. It must overwrite any value a client sent. Configure the framework to trust that header only from known proxy addresses. If either step is missing, a client can spoof the host.

## In production
<!--meta block=wild-->

- **[Azure Architecture Center, Host name preservation](https://learn.microsoft.com/en-us/azure/architecture/best-practices/host-name-preservation)** — 2022; names the host override as the cause of lost cookies, rejected sign-ins and exposed backend URLs {#wild-azure-host-name-preservation-2022}
- **[James Kettle, Practical HTTP Host header attacks](http://www.skeletonscribe.net/2013/05/practical-http-host-header-attacks.html)** — 2013; showed that an app trusting the Host header lets attackers poison password-reset links and caches {#wild-kettle-host-header-attacks-2013}
- **[Request for Comments 7239, Forwarded HTTP Extension](https://datatracker.ietf.org/doc/html/rfc7239)** — 2014; defined a standard header that carries the original host and scheme to the backend {#wild-rfc-7239-2014}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Mitigated by**

- [Reverse Proxy](../patterns/distributed/routing/reverse-proxy.md) — Configure the proxy to pass the incoming host through rather than picking it from the backend address
- [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) — Blocks requests that did not come through the edge, so a leaked backend address gives no way around it

**Threatens**

- [API Gateway](../patterns/distributed/routing/api-gateway.md) — A managed API gateway often overrides the origin host by default; check the setting and set it to preserve
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — Host rewriting at the balancer breaks the cookies and redirects that the backend builds from the host
- [Sticky Session](../patterns/distributed/routing/sticky-session.md) — Affinity breaks when the layer behind the rewrite issues the affinity cookie for the backend's host

<!-- relationships:end -->
