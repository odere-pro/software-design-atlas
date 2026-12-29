---
title: "Load balancers, proxies & gateways"
description: "What sits in front of your services — the cloud's own balancer, NGINX, HAProxy, Traefik, Envoy or an API gateway"
area: comparisons
owner: Oleksandr Derechei
tags: [routing, load-balancing, cloud, edge]
status: stable
aliases: [nginx, haproxy, envoy, traefik, kong, alb, reverse proxy, api gateway, load balancer, ingress controller, application load balancer]
solves: [I cannot tell whether our own proxy or the cloud's balancer should sit in front of services, every service reinvents auth and rate limiting at its front door, we need TLS termination and routing on Kubernetes, one server is overloaded and I do not know whether to buy a cloud balancer or run a proxy, our proxy config is a file we edit and reload every time a service moves]
asks: ["How do I choose between NGINX, HAProxy, Traefik, Envoy, Kong and AWS ALB for incoming web traffic?", "Which product should terminate HTTPS and spread requests over my servers: a managed cloud one or one I run myself?", What should I put in front of my web servers to share out the visitors between them?, Is Envoy with dynamic xDS configuration worth operating over HAProxy or a managed ALB when backends change constantly on Kubernetes?]
---

# Load balancers, proxies & gateways

Six ways to answer on port 443, and when the cloud's own balancer ends the argument.

## What this compares
<!--meta block=description-->

Six ways to answer on port 443: a cloud balancer, NGINX, HAProxy, Traefik, Envoy or Kong. Load balancer, reverse proxy and API gateway name jobs the products share. Choose on who runs it, how it learns routes, and what policy it enforces at the edge.
## Explained
<!--meta block=explain-->

Whatever answers on port 443 does some mix of three jobs. It spreads requests over instances. It terminates Transport Layer Security (TLS) and routes by host and path. It enforces policy: who can call, and how often. A cloud balancer covers the first two with nothing for you to run, and part of the third. A self-run proxy or gateway gives you more policy, and costs a process to operate.

- **A self-run proxy or balancer is one more hop that can fail.** Run at least two copies.
- **A proxy adds one more place that holds configuration.** Keep the config in version control and review it.
- **A self-run proxy is a process you size, watch and upgrade.** Pick the managed balancer unless that work buys you a feature.

**Example.** Three instances sit behind a balancer taking 300 requests a second. One crashes. The balancer checks health every 5 seconds and marks an instance down after 2 failed checks, so it keeps sending traffic for about 10 seconds. A third of requests, 100 a second, hit the dead instance: 1,000 failed requests. At the 30-second default of AWS's Application Load Balancer, about 6,000 fail. A retry on a different instance saves most requests that are safe to repeat. The 2 survivors now take 150 a second each, so keep headroom.

## The contenders
<!--meta block=contenders-->

- **Cloud-native load balancer** — The provider's own, proprietary and metered. For HTTP (L7) and lower-level traffic (L4), AWS has Application Load Balancer (ALB) and Network Load Balancer. Azure has Application Gateway and Azure Load Balancer, with Front Door at the global edge. Google Cloud Load Balancing covers both. The provider scales and patches them, so you never see a process.
- **NGINX** — BSD-2-Clause, stewarded by F5. Web server, reverse proxy and HTTP balancer in one, driven by a config file. The open-source edition marks a server down only when real requests fail. Active health checks, token checks and an API that changes servers live need the paid NGINX Plus, which F5 renamed NGINX Enterprise in December 2026. You run it, or rent a managed NGINX from F5 on AWS, Azure or Google Cloud.
- **HAProxy** — GPLv2 core; HAProxy Technologies sells HAProxy Enterprise. It balances Transmission Control Protocol (TCP) and HTTP. Active and passive health checks, agent checks and slow-start are in the free edition. It does not serve static files.
- **Traefik** — `MIT` license, from Traefik Labs. It discovers routes from Kubernetes resources and Docker labels, so a deploy publishes its own route. It also renews `Let's Encrypt` certificates, but on one copy only. With more copies, let cert-manager issue them on Kubernetes, or terminate TLS in front of Traefik. Token checks and OpenID Connect need the paid Traefik Hub.
- **Envoy** — Apache-2.0, a CNCF (Cloud Native Computing Foundation) project. A control plane pushes its routes at runtime over the `xDS` APIs, and every request is counted and traceable. Each release gets fixes for about 12 months. It often reaches you inside Istio, or through a Gateway API controller such as Envoy Gateway. AWS rents it as Elastic Load Balancing (ELB) for Envoy, new in November 2026 and not in every Region. AWS scales and patches the proxies, and you bring the configuration.
- **Kong Gateway** — An API gateway rather than a balancer, from Kong Inc., built on NGINX and OpenResty. Authentication and rate limiting are plugins you enable per route. The Apache-2.0 edition stays on the 3.9 line, last patched in November 2026. From 3.10 it is Enterprise only. Without a license, traffic still flows but the configuration is read-only, and with no database a restarted node fails. Kong also runs it for you, in Konnect.

## How they compare
<!--meta block=matrix-->

| Criterion | Cloud balancer | NGINX | HAProxy | Traefik | Envoy | Kong |
| --- | --- | --- | --- | --- | --- | --- |
| Layer | L4 and L7, separate products | L7, plus TCP/UDP stream | L4 (TCP) and L7; UDP in Enterprise | L7, plus TCP/UDP routers | L4 and L7 filter chains | L7 first, plus TCP/TLS/UDP stream |
| Who scales and patches it | The provider | You, or F5 for its managed service | You | You | You; AWS for ELB for Envoy | You, or Kong in Konnect |
| License | Proprietary, metered | BSD-2-Clause, paid edition | GPLv2 core, paid edition | MIT, paid Traefik Hub | Apache-2.0 | Apache-2.0 up to 3.9, then paid |
| Gateway policy out of the box | Part: ALB signs users in and checks JSON Web Tokens (JWT); rate limits need the web firewall, API keys the managed gateway | Basic auth, a call to your auth service, rate limits; JWT checks are paid | Rate limits, basic auth and JWT checks; a call to your auth service needs a Lua script or an agent over its Stream Processing Offload Engine (SPOE) | Basic auth, a call to your auth service, rate limits; JWT needs Hub | JWT, external auth, rate limits | Its whole purpose: free plugins for keys, JWT and quotas; OpenID Connect is paid |
| How routes change | An API call or infrastructure code | Edit the file, reload | Edit the file, reload; servers, and backends from 3.4, can also change live through its Runtime API | Discovered from labels and Kubernetes objects | Pushed by a control plane over xDS, or read from files | Admin API with a database, or one declarative file without |
| Kubernetes fit | Provisioned by the cloud's own controller | F5's Ingress Controller or NGINX Gateway Fabric; the community ingress-nginx retired in March 2026 | Own Ingress controller; HAProxy Unified Gateway for Gateway API | Reads Ingress and Gateway API, and many ingress-nginx annotations | Istio sidecars and waypoints; Envoy Gateway for Gateway API | Kong Ingress Controller, for Ingress and Gateway API; from Kong 3.10, restarts fail without a license |
| Observability | Provider metrics, no agent; request logs are opt-in | Access logs and basic counters; OpenTelemetry traces through a module; detailed metrics are paid | Stats page, Prometheus endpoint; OpenTelemetry traces through an add-on | Dashboard, Prometheus metrics, tracing | Per-request stats and tracing | Metrics and tracing plugins |
| Extension model | Rules on ALB; Google's application balancers also run your WebAssembly plugins | C modules, njs, Lua via OpenResty | Lua, and agents over SPOE | Middleware chain plus plugins | Lua and WebAssembly filters | Lua plugins, SDKs for other runtimes |
| What you actually pay | Per hour plus traffic | Instances, plus config expertise | Instances, plus config expertise | Instances, plus a review of who can publish a route | Instances, plus a control plane; ELB for Envoy bills per hour plus use | Instances, plus a database or config pipeline; a license for new versions |

## Choosing between them
<!--meta block=choosing-->

In a public cloud, front your services with the native balancer first. It scales with traffic and fails over across zones. A sudden spike can outrun it: a new Azure Application Gateway instance can take three to five minutes. Add a proxy only for a feature the balancer lacks, such as routing by a hash of the URL on ALB. Put it behind the balancer. On AWS, when that feature is an Envoy filter, try ELB for Envoy first.

Run NGINX or HAProxy when you own the edge. Take NGINX when the same process must serve files. Take HAProxy when you need active health checks or token checks without a paid edition.

Choose Traefik when containers on plain Docker hosts must publish their own routes from labels. It reads the Docker socket, so restrict that access. On Kubernetes every contender's controller reads Ingress or Gateway API objects, so discovery alone does not pick Traefik there. Leaving ingress-nginx can: Traefik reads many of its annotations. NGINX renews certificates too, through a module, and HAProxy's client for that is still experimental. Caddy, Apache-2.0, renews them by default. The matrix leaves it out because NGINX does the same job.

Choose Envoy when you need config pushed at runtime and per-request telemetry. Take it through a mesh or a gateway built on it.

Choose Kong when the job is the front door of an API product: keys, a quota per consumer, and requests reshaped for outside clients. Its default rate limit counts on each copy, so set the Redis policy for one shared count. Decide first if you can stay on 3.9. Its patches in 2026 fixed published vulnerabilities, but Kong lists the free edition as unsupported, so do not count on the next fix. If you cannot stay, Apache `APISIX`, an Apache-2.0 gateway from the Apache Software Foundation, still ships new versions. Of the managed equivalents, Amazon API Gateway bills per request, Apigee adds environment hours, and most Azure API Management tiers bill per unit.

Do less first. DNS round-robin over two instances, or two copies of one reverse proxy, can be enough for a small service. Plain DNS keeps sending callers to a dead instance, so move to a health-aware balancer when that hurts. Move to a gateway when the third service copies the same auth and throttling code.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Cloud balancer at the edge, one proxy behind it** — AWS's ALB is the [load balancer](../patterns/distributed/routing/load-balancer.md) in front of your services. A map service runs eight copies, each keeping drawn tiles in memory. ALB cannot route by a hash of the URL, so every copy draws the same tiles. ELB for Envoy is not in your Region. For that service only, you put two copies of NGINX, a [reverse proxy](../patterns/distributed/routing/reverse-proxy.md), behind ALB. Its consistent hash sends each URL to one copy.
- **A gateway as the front door for outside callers** — Your public API needs keys, per-caller quotas and request reshaping. You put an [API gateway](../patterns/distributed/routing/api-gateway.md) in front and let it check the key and enforce the quota, counted in one shared store. The services behind it delete their own [rate limiter](../patterns/distributed/resilience/rate-limiter.md) and key check.
- **Health checks plus a retry, with headroom** — Two failed checks 5 seconds apart leave a crashed instance in use for about 10 seconds. A retry on a different instance covers requests that are safe to repeat. Size the survivors for the extra load.

### Bad
<!--meta polarity=bad-->

- **One proxy copy in the request path** — You add a single self-run proxy in front of every service. When it stops, they all stop answering. Run at least two copies behind the cloud balancer.
- **A self-run edge that buys nothing** — In a public cloud you run your own proxy fleet on port 443. The cloud balancer already covers every feature you use. You patch a process that the cloud can run for you.
- **A plain balancer in front of a public API** — You expose an API to outside callers through a balancer that only spreads load. Each service ships its own key check and quota logic, and the copies drift: one throttles a caller another lets through. Put the policy in a gateway.
- **Envoy routes written by hand on the box** — You run Envoy and edit its route configuration by hand on each host. The edge holds configuration outside version control and review. Take Envoy through a [service mesh](../patterns/distributed/routing/service-mesh.md) or a gateway controller such as Envoy Gateway, whose control plane writes it for you.

## Use cases
<!--meta block=usecases-->

- **Several instances of one service** — A [load balancer](../patterns/distributed/routing/load-balancer.md) with health checks spreads the requests. It drops a crashed copy once its checks fail.
- **Many services behind one address** — Several services answer on port 443 under different hosts and paths. One proxy terminates TLS and routes by host and path, so no service handles its own certificates.
- **An API sold to outside callers** — Outside callers need keys, per-caller quotas and reshaped requests. A gateway enforces them at the edge.
- **Services hosted in a public cloud** — You want no edge process to patch. The cloud's own balancer scales and fails over without you.
- **Service-to-service traffic through Envoy** — Internal services call each other through Envoy. A [service mesh](../patterns/distributed/routing/service-mesh.md) supplies the control plane.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Service Mesh](../patterns/distributed/routing/service-mesh.md) — Envoy often reaches you through a mesh, which supplies its control plane.
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Retrying on another instance covers the seconds before health checks mark a dead one down, if a repeat is safe
- [Service Discovery](../patterns/distributed/routing/service-discovery.md) — Traefik, Envoy and the Kubernetes controllers learn routes from discovery instead of a file
- [API Routing](../patterns/distributed/routing/api-routing.md) — Routing on host and path is the proxy job this page compares
- [Prefer Managed Services](../principles/managed-services.md) — Pick the cloud balancer unless running a proxy buys a feature it lacks

**Specializes**

- [Networking](../capabilities/networking.md) — Zooms in on the edge of the networking capability: which balancer or proxy answers on port 443.

**Implements**

- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — Every product here can balance load; the comparison is who runs it and at which layer.
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — Kong and the managed application programming interface (API) gateways are this pattern sold as a product; a plain proxy is not.
- [Reverse Proxy](../patterns/distributed/routing/reverse-proxy.md) — NGINX, HAProxy, Traefik and Envoy are the reverse proxies you would actually deploy.
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — Gateways enforce quotas at the edge, so the services behind stop shipping their own limiter.
- [Hedged Request](../patterns/distributed/resilience/hedged-request.md) — Envoy ships hedged requests through a route hedge_policy (hedge_on_per_try_timeout)
- [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) — Envoy's ring-hash and Maglev policies and NGINX's consistent hash pin a key to one backend

<!-- relationships:end -->
