---
title: Networking
description: "The private network, its firewalls and load balancers, and the ways in and out"
area: capabilities
owner: Oleksandr Derechei
tags: [routing, load-balancing, boundaries, cloud]
status: stable
aliases: [cloud networking, VPC, VNet, virtual network, security group, NAT gateway, transit gateway, VPC peering, subnets]
solves: [I know the AWS networking service but not what Azure or Google Cloud call it, my machines cannot reach the internet to install packages and I do not know what is missing, two networks are joined to the same hub and traffic between them still will not route, the firewall rules I ported allow the right traffic but something is still being blocked, I cannot tell which of the two load balancers this cloud sells I am supposed to use]
asks: ["How do I plan private address ranges, routes and gateways before placing servers in AWS, Azure or Google Cloud?", "What are the matching names across cloud providers for isolated address spaces, routing hubs and private endpoints?", How do I let my cloud computers talk to each other but keep strangers on the internet out?, We acquired a company whose 10.0.0.0/16 CIDR overlaps ours; how can we connect both cloud environments without renumbering?]
---

# Networking

The software-defined network a cloud hands you: an address space of your own, its subnets and routes, and the firewalls that filter them. Balancers, edges, peerings and circuits carry traffic in and out.

## What the cloud gives you here
<!--meta block=description-->

On every cloud, you set up a private network before you put machines in it. You choose an address range, cut it into subnets, and add routes and firewall rules. Nothing inside answers the internet without a way in: a machine's public address, a [Load Balancer](../patterns/distributed/routing/load-balancer.md) or an [API Gateway](../patterns/distributed/routing/api-gateway.md). Most of the mapping is a change of name. What differs in kind is what a network and a subnet span, and where routes and firewall rules attach.
## Explained
<!--meta block=explain-->

Plan the address ranges before the first subnet exists, and leave room for the company you have not bought yet. Networks with overlapping ranges cannot be peered, and a hub cannot route between them. Address translation or private service links can still join them, at a cost in money and in addresses you can no longer see. Renumbering removes the overlap, but every address in that network changes. Choose a transit hub, one central joining point, once more than three networks must all reach each other. Direct links are not passed along, so without a hub each pair needs its own.

- **Managed boxes are metered** Hubs, address translation, balancers and private endpoints bill hourly and usually by the gigabyte. Keep chatty services in one network.
- **Network scope, subnet scope and firewall layers differ by provider** Port the intent, not the configuration, and test the deny paths before cutover.

**Example.** A company has 5 networks, each linked directly to every other: 5 times 4 divided by 2, or 10 links. An acquisition makes 6 networks, which is 15 links, and at 10 networks it is 45. Joined through a hub, each network has one attachment, so 10 networks need 10. AWS and Google Cloud bill each attachment by the hour, and Azure bills the hub by the hour. All three also bill the traffic. The acquired network also uses the same 10.0.0.0/16 range as yours, so it cannot be peered or hub-routed. It joins through address translation or a private service link, or after one side is renumbered.

## The capabilities
<!--meta block=capabilities-->

- **Software-defined private network** — An address range you pick, isolated from every other tenant, inside which your machines find each other by private address. It is the outermost unit of isolation: resources in different private networks cannot reach each other by private address until you join them.
- **Subnet** — A slice of that address range that machines take their addresses from. Its scope, like the network's, differs between providers. On some providers the subnet also carries the route table and a firewall. On others both belong to the whole network, so a subnet on its own does not keep public machines apart from private ones.
- **Stateful instance firewall** — A rule set that admits traffic to a machine by protocol, port and source. It lets the return traffic back without a second rule. Providers attach it to the network interface, to the subnet or to the whole network.
- **Custom routing** — A table saying where traffic for a destination range goes. The next hop can be the internet, network address translation (NAT), a peering or an appliance you run. The table belongs to a subnet or to the whole network, by provider. One changed entry moves every machine it covers, so you can insert an inspection appliance without touching a workload.
- **Outbound NAT** — A managed service that lets machines with no public address reach the internet. Nothing on the internet can open a connection to them. A private subnet needs it to call a third-party API. It is metered by the hour and by the gigabyte it carries. Check whether it serves one zone or the whole region, because a zonal one fails with its zone.
- **[Layer-4 load balancer](../patterns/distributed/routing/load-balancer.md)** — Forwards connections to a pool of backends on addresses and ports without reading what is inside. It carries any Transmission Control Protocol (TCP) or User Datagram Protocol (UDP) protocol and adds little latency. Its health check takes a failing backend out of the pool. A failing pool that still takes traffic can start a [Cascading Failure](../hazards/cascading-failure.md).
- **[Layer-7 load balancer](../patterns/distributed/routing/reverse-proxy.md)** — Terminates the client's connection, reads the HTTP request, and routes it on host, path or header. That buys per-route backends, Transport Layer Security (TLS) termination and header rewriting. A web application firewall can attach here, which is the [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) pattern bought rather than built.
- **[Global edge and content delivery network (CDN)](../patterns/distributed/routing/cdn.md)** — Points of presence around the world terminate the user's connection nearby, so the handshake is short. The rest of the path runs over the provider's own backbone. On some providers the cache is off until you turn it on.
- **Authoritative DNS** — A managed zone that answers lookups for your domain. Routing policies with health checks can return a different address per region or per client location. On some providers they are a separate service. This failover puts no proxy in the path, but clients keep the old answer for the record's TTL (time to live).
- **Network peering and transit** — A direct private join between two networks, and a hub service for when there are more than a few. Peering is not transitive on any provider, so a full mesh of n networks needs n(n-1)/2 links. The hub replaces them with one attachment for each network, at an hourly charge.
- **Private connectivity to managed services** — A private address in your own network that leads to a managed service, or to another tenant's service. The traffic does not cross the internet. The service's public endpoint can stay open beside it until you close it with a separate setting.
- **Hybrid connectivity** — An encrypted tunnel over the internet, or a dedicated circuit into the provider's edge, joins your own datacentre to the cloud network. The tunnel needs no new line, but it has a bandwidth cap. The circuit needs a physical connection, your own or a partner's, and gives you the bandwidth you order. It is not encrypted by default.

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS | Azure | Google Cloud | Open source |
| --- | --- | --- | --- | --- |
| Software-defined private network | Virtual Private Cloud (VPC), one region | Virtual Network (VNet), one region | VPC, global across regions | OpenStack Neutron |
| Subnet | subnet, one Availability Zone | subnet, spans the region | subnet, spans the region | Neutron subnet |
| Stateful instance-level firewall | security group | network security group, at subnet or interface | Cloud NGFW firewall rules and policies | nftables |
| Stateless subnet firewall | network ACL | no first-party equivalent; security admin rules can deny before a network security group | no first-party equivalent; hierarchical firewall policies can deny before network rules | nftables |
| Custom routing | route tables | user-defined routes | VPC routes, for the whole network | Neutron router extra routes, Linux ip route |
| Managed network firewall | AWS Network Firewall | Azure Firewall | Cloud NGFW Enterprise | OPNsense, Suricata |
| Outbound NAT | NAT gateway | Azure NAT Gateway | Cloud NAT | Linux NAT (nftables) |
| Layer-4 load balancer | Network Load Balancer | Azure Load Balancer | passthrough Network Load Balancer | HAProxy (TCP only), NGINX stream module |
| Layer-7 load balancer | Application Load Balancer | Azure Application Gateway | Application Load Balancer | NGINX, HAProxy |
| Global edge and CDN | Amazon CloudFront | Azure Front Door | Cloud CDN, on a global external Application Load Balancer | Varnish (cache only) |
| Managed API gateway | Amazon API Gateway | Azure API Management | API Gateway, Apigee | Kong Gateway, Envoy |
| Session affinity to one backend | ALB target group stickiness | Application Gateway cookie-based affinity | backend service session affinity | NGINX ip_hash, HAProxy cookie |
| Authoritative DNS | Amazon Route 53 | Azure DNS; Traffic Manager for health checks and routing | Cloud DNS | BIND, PowerDNS |
| Network peering | VPC peering | virtual network peering | VPC Network Peering | Kube-OVN VPC peering, on Kubernetes |
| Transit hub | AWS Transit Gateway | Azure Virtual WAN, Standard type | Network Connectivity Center | OVN Interconnection, between OVN deployments |
| Private connectivity to managed services | AWS PrivateLink | Azure Private Link | Private Service Connect | Archer, built by SAP for OpenStack networks |
| Web application firewall | AWS WAF | Azure Web Application Firewall | Cloud Armor | ModSecurity, Coraza |
| Request rate limiting at the edge | AWS WAF rate-based rules, API Gateway throttling | API Management rate-limit policy, Front Door WAF rate limiting | Cloud Armor rate limiting, Apigee quota policy | NGINX limit_req, Envoy rate limit filter |
| Dedicated private circuit | AWS Direct Connect | Azure ExpressRoute | Cloud Interconnect | no direct open-source equivalent |
| Site-to-site virtual private network (VPN) | AWS Site-to-Site VPN | Azure VPN Gateway | Cloud VPN | WireGuard, strongSwan |
| Service mesh | ECS Service Connect (sidecar proxy), Amazon VPC Lattice (no sidecar); App Mesh retired on 30 September 2026 | Istio-based add-on for Azure Kubernetes Service | Cloud Service Mesh | Istio, Linkerd (stable releases only from vendors) |
| Service discovery | AWS Cloud Map | no general registry; managed Eureka Server for Spring in Azure Container Apps, which also resolves apps by name | Service Directory | CoreDNS; Consul is source-available from version 1.17 |
| Managed WebSocket connections | Amazon API Gateway WebSocket APIs | Azure Web PubSub | no managed connection service; Cloud Run passes WebSockets to your container, API Gateway to your backend (preview) | Centrifugo; Socket.IO, a library with its own protocol |

## Choosing between them
<!--meta block=choosing-->

Decide how traffic gets in, then how it gets out, then which segments can talk to each other. The way in is costly to reverse. It fixes where TLS terminates and where a request filter can attach. It also decides whether a failure of one region, or of the global edge, stops all incoming traffic.

| If you need… | Choose | Because |
| --- | --- | --- |
| HTTP traffic routed on host or path | Layer-7 load balancer | Only a balancer that reads the request can route on a URL. TLS can end here, and a request filter can attach |
| Raw TCP or UDP, or TLS you terminate yourself | Layer-4 load balancer | Reads addresses and ports, not the request, so it carries any TCP or UDP protocol and adds little latency |
| Users spread across continents | Global edge in front of a regional balancer | Terminating near the user shortens the handshake, and the long haul runs on the provider backbone. On Google Cloud one global load balancer does both jobs |
| Machines in a private subnet that must call out | Outbound NAT | Gives egress without giving anything on the internet a way in |
| A managed service reached without a public endpoint | Private connectivity to that service | Keeps the traffic off the internet. Then close the public endpoint, which can stay open by default |
| More than three networks that must all reach each other | Transit hub | Four networks need 6 direct links or 4 hub attachments, and ten need 45 or 10. A hub adds hourly charges |
| Your own datacentre joined for steady bulk traffic | Dedicated private circuit | You get the bandwidth you order, off the internet. A tunnel has a cap and shares the internet path |
| Region-level failover for a public name | Authoritative DNS with health checks | Moves callers with no proxy in the path, but only as fast as cached answers expire |

Put almost every rule in the stateful firewall, which admits return traffic without a second rule. On Azure, attach it to the subnet or to the interface, not to both at once: Microsoft warns that the two rule sets can conflict. Inside one network, every provider lets a rule name a tag, a group or an identity instead of an address range. Rules written that way keep working after the network is renumbered. Keep the coarser layer for the few denials that must hold even when someone edits a workload's rule by mistake. That layer is the stateless subnet firewall on AWS, security admin rules on Azure and hierarchical firewall policies on Google Cloud. Retries, mutual TLS and routing for each call live in a [Service Mesh](../patterns/distributed/routing/service-mesh.md), not in a firewall.

Traffic that never touched the internet is billed too, on top of the hourly charges for NAT, balancers, transit hubs and private endpoints. AWS and Google Cloud charge for traffic between zones, and Azure charges both ends of a network peering. The counter-move is placement: keep services that call each other often in one network. Run a copy of each in every zone you use, and keep each call inside its zone. Put a cache in front of anything read more than once.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Plan every address range before the first subnet exists.** — Cut 10.0.0.0/12 into sixteen /16 ranges, give each network one and record the free ones. The next network joins through one attachment, with no renumbering of a live network.
- **Join more than three networks through a transit hub.** — Ten networks joined directly need 45 links. Through a hub they need 10 attachments.
- **Keep chatty services inside one network, with a copy in each zone.** — A checkout service calls pricing 50 times for each page. Both run in one network and in every zone it uses, so the calls stay inside a zone. One zone can fail, and the other copies still answer.
- **Port the intent of a firewall rule, then test the deny paths.** — An AWS subnet filter blocks port 22 from one range. Azure has no such layer, so write the block as a deny rule in the network security group. Then probe port 22 before cutover.

### Bad
<!--meta polarity=bad-->

- **Link every network directly to every other.** — Ten networks need 45 links. Links from A to B and from B to C do not let A reach C. A design that assumed they do needs a hub.
- **Give every network the same 10.0.0.0/16 range.** — Identical ranges work until two networks must talk: they cannot be peered or hub-routed. You pay for address translation and lose the real addresses, or renumber one side while it serves traffic.
- **Copy firewall configuration line for line to a new provider.** — AWS pairs a stateful interface firewall with a stateless subnet filter. Azure has one stateful rule type, for the subnet or the interface. Google Cloud writes stateful rules for the whole network. A denial that lived in the AWS subnet filter has no line to copy to, so the traffic it blocked can pass after cutover.

## Use cases
<!--meta block=usecases-->

- **You are opening the first network in a new cloud account.** — Choose the address range and subnet split now, while nothing runs in them.
- **You are merging an acquired company into your cloud.** — Check its ranges against yours before planning any link. An overlap blocks peering and hub routing.
- **Your network count is growing past three.** — If they must all reach each other, move to a transit hub before direct links multiply. Budget for its hourly charges.
- **You need a private service to answer the internet.** — A clinic runs its booking site on three machines. A [load balancer](../patterns/distributed/routing/load-balancer.md) keeps it open when one fails. When 40 partner clinics call its API, add an [API gateway](../patterns/distributed/routing/api-gateway.md) for authentication and quotas. A public address reaches one machine, so use it only where an outage of that machine is acceptable.
- **Your bill shows traffic charges between networks.** — Move chatty services into one network and cache the reads that still cross.
- **You are moving a workload to another cloud provider.** — Redesign network scope, subnet scope and firewall layering from intent, and test the deny paths. Admit the provider's health-check probes too.

## What does not port
<!--meta block=portability-->

- **A network is not the same size**: a Google Cloud Virtual Private Cloud (VPC) spans every region. An AWS VPC and an Azure VNet each live in one. A multi-region Google Cloud layout becomes one network per region on the others, joined by peering or a hub. Their ranges must not overlap, so plan the address split before you port anything.
- **A subnet is not the same construct**: on AWS it lives in one Availability Zone, and on Azure and Google Cloud it spans the region. Copying an AWS layout gives the target three subnets where one is enough. Copying the other way puts the whole workload in one zone, until you add a subnet for each zone.
- **Firewall layering has no common shape**: AWS pairs a stateful interface firewall with a stateless subnet filter. Azure has one stateful rule type that attaches to the subnet or the interface, and traffic must pass both if you use both. Google Cloud writes stateful rules for the whole network and aims them with tags or service accounts. Neither has a general stateless layer. Test what is blocked on the target, not only what works.
- **Peering is never transitive**: two networks peered to a shared hub still cannot reach each other, on any of the three. A design that assumes spokes talk through the hub needs a transit service or an appliance in the path.
- **The same control lives at a different scope**: a web application firewall can attach to a regional layer-7 balancer or to a global edge. The two differ in failure domain and in which requests they see. On Google Cloud, a backend security policy checks only the requests that miss the cache, and an edge security policy checks them before the cache. On AWS, the rules for CloudFront live in the us-east-1 region, and the rules for a balancer live in its own region. Match the attachment point, not the product name.
- **An anycast accelerator is not an edge network**: an accelerator moves traffic onto the provider's backbone near the user and does not read HTTP. An edge network ends HTTP near the user, and can cache and rewrite it. On AWS these are Global Accelerator and CloudFront. On Azure they are the global tier of Azure Load Balancer and Front Door. On Google Cloud both are global load balancers: the proxy Network Load Balancer, and the Application Load Balancer with Cloud CDN. Choose by whether you need caching and request inspection.
- **Quotas bind in different places**: a zonal AWS NAT gateway passes 55,000 connections to one destination for each public address. It has up to 2 addresses by default and 8 at most, and a regional one has up to 32 in each zone. Azure passes 50,000 for each address, with up to 16 addresses. Google Cloud gives each machine 64 ports until you raise the setting. A standard virtual private network (VPN) tunnel on AWS stops at 1.25 Gbps. A large one reaches 5 Gbps, for example on Transit Gateway. A tunnel on Google Cloud stops at 250,000 packets per second. On Azure the gateway size sets the limit. When NAT ports run out, the service you call looks down, as in [Connection-Pool Exhaustion](../hazards/connection-pool-exhaustion.md). Size against the target's own limits.
- **Private addresses do not always survive a move**: on AWS a move to another zone changes the address, because a subnet lives in one zone. Google Cloud usually assigns a new one, unless you reserve the old address first. On Azure the portal move only takes a machine that has no zone into one. It creates a new network interface, and the old one remains with its address. To keep that address, free it, then assign it to the new interface as static. If the address changes, anything that holds it instead of a name breaks. Depend on names and service discovery.
- **Health-check traffic comes from somewhere you did not expect**: each provider probes your backends from its own source addresses. Google Cloud uses 35.191.0.0/16 and 130.211.0.0/22 for most balancers, and you must add the rule that admits them. Azure Load Balancer probes from 168.63.129.16, which a default rule admits. On AWS you admit the balancer's security group on the health-check port. Without the rule, a healthy pool reads as dead.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Cascading Failure](../hazards/cascading-failure.md) — A balancer pool that keeps taking traffic while it fails starts a cascade.
- [Connection-Pool Exhaustion](../hazards/connection-pool-exhaustion.md) — NAT port exhaustion reads as an outage of whatever you call, like an exhausted pool.

**Generalizes**

- [Load balancers, proxies & gateways](../comparisons/load-balancers-and-gateways.md) — The edge product decision inside this capability.

**Implements**

- [API Gateway](../patterns/distributed/routing/api-gateway.md) — Managed application programming interface (API) gateways front your services with auth, quotas and routing already built.
- [CDN](../patterns/distributed/routing/cdn.md) — The global edge network is this pattern, usually billed by the gigabyte and by the request.
- [Reverse Proxy](../patterns/distributed/routing/reverse-proxy.md) — The managed layer-7 balancer is a reverse proxy you configure rather than run.
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — Gateway quotas and web application firewall (WAF) rate rules apply this at the edge, before your code runs.
- [Sticky Session](../patterns/distributed/routing/sticky-session.md) — Balancer affinity pins a caller to one backend without your code holding the mapping.
- [Intercepting Validator](../patterns/security/intercepting-validator.md) — A web application firewall is the choke point for request shape, sitting ahead of your code.
- [API Routing](../patterns/distributed/routing/api-routing.md) — A managed gateway matches host and path and forwards to the backing service, as configuration rather than code.
- [Token Bucket](../patterns/distributed/resilience/token-bucket.md) — Amazon API Gateway throttles with a token bucket: a steady refill rate plus a burst capacity.
- [Service Mesh](../patterns/distributed/routing/service-mesh.md) — A managed mesh runs the control plane for you. Most add a sidecar proxy to each workload; Amazon VPC Lattice does not.
- [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) — Mesh outlier detection ejects failing backends without a library in your code.
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Mesh retry policies re-send failed calls from the proxy.
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — Mesh route timeouts cap each call at the proxy.
- [Shadow Traffic](../patterns/distributed/routing/shadow-traffic.md) — Istio and Google's Cloud Service Mesh can mirror live requests to a second version.
- [Service Discovery](../patterns/distributed/routing/service-discovery.md) — A managed registry lets services find each other by name instead of address. On Azure it is only for Spring apps.
- [WebSocket](../patterns/messaging/websocket.md) — On AWS and Azure, a managed service holds the long-lived client connections for you.
- [Single Access Point](../patterns/security/single-access-point.md) — A managed API gateway is the one front door to your services.
- [Leaky Bucket](../patterns/distributed/resilience/leaky-bucket.md) — The NGINX request limit is a leaky bucket: requests drain at a fixed rate.
- [Valet Key](../patterns/distributed/routing/valet-key.md) — Amazon CloudFront and Google's Cloud CDN check signed URLs and cookies at the edge, so cached private content needs no origin call.
- [Canary Release](../patterns/distributed/routing/canary-release.md) — Weighted mesh routes carry a canary slice to the new version.
- [Sidecar](../patterns/distributed/routing/sidecar.md) — Most managed meshes put a proxy sidecar beside each workload; Amazon VPC Lattice does not.
- [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) — Load balancer health checks poll the route each target exposes, and take a failing target out of the pool.
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Mesh connection-pool limits give each upstream its own compartment at the proxy
- [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) — A web application firewall is a managed outer gate: it screens raw traffic, not caller identity or your API's schema.
- [Ambassador](../patterns/distributed/routing/ambassador.md) — A mesh proxy does an ambassador's work: retries, TLS and routing on the client's behalf.
- [Strangler Fig](../patterns/distributed/coordination/strangler-fig.md) — An API gateway is the routing facade that sends each path to the old system or the new one.
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — Layer-4 and layer-7 balancers are the pattern sold as a managed endpoint.
- [Authentication Enforcer](../patterns/security/authentication-enforcer.md) — A managed API gateway can authenticate each request before it reaches your service.
- [Request Coalescing](../patterns/distributed/resilience/request-coalescing.md) — Amazon CloudFront and Google's Cloud CDN collapse simultaneous misses for one cached object into one origin request at each edge location.

<!-- relationships:end -->
