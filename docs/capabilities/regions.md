---
title: Regions & Availability
description: "Regions, zones and fault domains — how far apart to put things to survive each kind of failure"
area: capabilities
owner: Oleksandr Derechei
tags: [resilience, availability, isolation, latency, cloud]
status: stable
aliases: [availability zones, AZ, multi-region, multi-AZ, fault domain, paired region, disaster recovery region]
solves: [we deployed to three availability zones and I still cannot say which outages that survives, our failover plan assumes a paired backup region and the cloud we are moving to has no such thing, two instances died at the same moment and it turned out they shared a rack, the whole service restarted during a planned platform update nobody told us about, I know what my cloud calls this piece of geography but not what the other two call it]
asks: ["How do I decide whether to spread my servers across racks, datacenters or whole geographic areas?", "What are the cloud's levels of physical separation called, from a single host up to a distant location?", How far apart should I keep my copies so one fire or power cut cannot stop everything?, "How much spare capacity do we need per zone, and when does cross-region replication justify its lag and cost?"]
---

# Regions & Availability

Regions, zones and the anti-affinity layer beneath them: how far apart two copies must sit so that one event does not reach both.

## What the cloud gives you here
<!--meta block=description-->

Regions and zones are where you place copies of a system so that one failure reaches only one copy. The ladder runs host, rack, datacenter (a zone), region. Each step past the rack can cost more money, and a second region adds delay too. The top two scopes, [region](../principles/redundancy.md) and zone, carry the same names on every cloud. Below the zone the constructs do not line up, and some clouds have none for a job. The mapping shows these gaps.
## Explained
<!--meta block=explain-->

A region is a named geographic area. A zone inside it is one or more datacenters, designed to have power, cooling and network that no other zone shares. Spreading copies of your system across zones or regions lets one failure hit only one copy. Choose the scope from the failure that your contract requires you to survive, because each wider scope adds cost. Most systems need nothing wider than zones, which are close enough to replicate synchronously. Zones cover the loss of a datacenter if the provider puts them in separate buildings. A second region covers the rare regional outage. It costs a second copy of the data, replication lag and cross-region delay that no engineering removes.

- **Surviving copies need headroom** They must absorb the lost one's load, so size for that or the failure cascades.
- **Asynchronous replication can lose the latest writes** The lag is your recovery point. Write it down as a number and alert on lag against it.
- **A failover path you never run is untested** Exercise it on a schedule.
- **Two writers in two regions need a rule** Give each record one home region, agree a merge rule first, or commit by consensus.

**Example.** You run 3 zones, each able to serve 100 requests a second. Traffic is 240 a second, so each zone carries 80. A zone fails, and the other two must carry 120 each. Both pass 100, queue up and fail, and the outage spreads. At 180 a second, each zone carries 60, and after a failure the other two carry 90 each, which they can serve. The cost is that 300 of capacity serves at most 200 safely. A third of what you pay for sits idle until the day you need it.

## The capabilities
<!--meta block=capabilities-->

- **Region** — A named geographic area with its own datacenters, its own service catalog and its own copy of whatever you put there. It is the choice you make first, because it fixes your latency to users, your legal jurisdiction and which services you can use at all.
- **Availability zone** — One or more datacenters inside a region, designed to have their own power, cooling and network. A round trip between two zones stays in single-digit milliseconds, which is short enough to replicate synchronously. One power or cooling failure should therefore reach one zone. Not every provider promises separate buildings in every region, so check before you count on them.
- **Anti-affinity within a datacenter** — A rule that keeps your instances on separate hardware inside one zone, such as separate racks. It prevents a failure that people take for bad luck: two servers die in the same minute because they shared one piece of hardware. It does not protect you from a power outage in the whole datacenter.
- **Planned-maintenance batching** — A grouping the platform updates one part at a time when it patches the hosts underneath you. Without it, an update that needs a restart can reach several of your instances in the same window.
- **Zonal versus zone-redundant services** — Two deployment options sold under one product name. A zonal deployment lives in one zone and leaves redundancy to you; the platform spreads a zone-redundant one across zones. Check which one you bought before you count it as redundant, because the default is often the one that a zone failure stops.
- **[Cross-region data replication](../patterns/distributed/coordination/replication.md)** — Copies of your data kept in a second region, usually asynchronously. A synchronous write across a continent is too slow for most requests. The replication lag is your recovery point: whatever has not arrived when the first region fails is what you lose.
- **Statically paired regions** — A fixed partner region that the platform assigns to a region. The platform tries to stagger its updates across the pair, and a few services use the partner as their replication target. Only one of the three clouds offers it, so a recovery plan that relies on the pairing has to be rewritten before it moves.
- **Multi-region active-passive** — A second region that holds your data and enough of your stack to take traffic. It serves none of that traffic until you fail over. Its risks are the switch itself and the replication lag.
- **Multi-region active-active** — Two or more regions serving live traffic at once, with each user routed to the nearest. Losing a region still means detecting it and rerouting its users. The harder problem is two places accepting writes for the same data, which you must partition, reconcile or commit by consensus.
- **Global versus regional resources** — Some resources exist once for the whole account and some exist once per region. The split differs between clouds: a virtual network is global on one of the three and regional on the other two. It decides what you configure once and what you must recreate in every region you enter.
- **Metro and carrier edge locations** — Small extensions of a parent region, placed in a metro area or inside a mobile operator's network. They run a subset of services close to the users there. Use them when compute or state must sit near the user. Cached bytes belong on a [content delivery network (CDN)](../patterns/distributed/routing/cdn.md) instead.
- **Data residency and sovereign boundaries** — Limits on where data is stored and processed. They range from an in-country region to a separate cloud partition with its own endpoints. Placing the compute is the easy half. Data leaks through the managed services around it, whose control plane, logs or backups may live somewhere you did not choose.

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS | Azure | Google Cloud | Open source |
| --- | --- | --- | --- | --- |
| Geographic area | Region | region | region | OpenStack region |
| Isolated datacenter group within a region | Availability Zone | availability zone | zone | OpenStack availability zone, a partition the operator defines, not a fault domain by itself |
| Zone-spanning deployment of a managed service | Multi-AZ deployment, as in Amazon RDS | zone-redundant deployment, as in Azure SQL Database | regional instance, as in Cloud SQL | no managed service; Kubernetes topology spread constraints spread your own pods |
| Anti-affinity within one datacenter | spread placement group, at most seven running instances per zone | fault domains, in a Virtual Machine Scale Set or an availability set | spread placement policy, up to eight availability domains | Kubernetes pod anti-affinity, which separates racks only with a rack topology key; OpenStack server group with an anti-affinity policy, which separates hosts, not racks |
| Planned-maintenance batching | no named construct; EC2 event windows set the weekly time for the instances you choose | update domain, in an availability set; each availability zone also acts as one for updates that need a reboot | no named construct; most VM types live-migrate by default instead of restarting | Kubernetes PodDisruptionBudget, which caps replicas down during a node drain |
| Statically paired disaster-recovery region | no equivalent | paired region | no equivalent | no direct open-source equivalent |
| Stable cross-account zone identifier | Availability Zone ID | logical-to-physical zone mapping | no first-party equivalent; zone names are logical abstractions | no direct open-source equivalent |
| Scope of the virtual network | VPC is regional | virtual network is regional | VPC is global, subnets are regional | OpenStack Neutron network, scoped to one region |
| Metro or carrier edge extension of a region | AWS Local Zones; AWS Wavelength inside carrier networks | Azure Extended Zones, on request | no first-party equivalent | StarlingX Distributed Cloud, edge sites that you run yourself |
| Cloud-managed hardware in your own datacenter | AWS Outposts | Azure Local, which replaces Azure Stack HCI, on machines you own | Google Distributed Cloud connected; check in your contract who maintains the hardware | no direct open-source equivalent |
| DNS-based failover between regions | Route 53 health checks and failover routing | Azure Traffic Manager | Cloud DNS failover routing policy with health checks | PowerDNS Lua records with health checks |
| Single global anycast entry point | AWS Global Accelerator | Azure Front Door for HTTP; global Azure Load Balancer for layer 4 | global external Application Load Balancer for HTTP; global external proxy Network Load Balancer for TCP | BIRD with anycast-healthchecker, which announce one address from sites that you run |
| Isolated cloud for US government workloads | AWS GovCloud (US) | Azure Government | Google Distributed Cloud air-gapped, disconnected hardware and software; Data Boundary via Assured Workloads for controls on the public cloud | no direct open-source equivalent |
| Presence in mainland China | AWS China Regions, operated by local partners | Azure China, operated by 21Vianet | no first-party equivalent | no direct open-source equivalent |

## Choosing between them
<!--meta block=choosing-->

Two instances behind a [load balancer](../patterns/distributed/routing/load-balancer.md) in one zone is a real answer when users tolerate a zone outage, which can last hours. A downtime budget near an hour a year already needs more than one zone. All three clouds promise 99.99% for virtual machines, about 53 minutes a year, only when you spread them across zones. Google Cloud also requires its Premium network tier, the default. Three zones in one region is the answer for most systems: they keep a quorum after one loss and need less spare capacity than two.

| If you need… | Choose | Because |
| --- | --- | --- |
| To survive one machine dying | Two or more instances behind a load balancer | Cheapest step up from one: the other instance takes the traffic |
| To survive a rack, a switch or a power feed | Anti-affinity inside the zone | Keeps two instances off the same hardware. On Azure, use a scale set, because an availability set cannot be combined with zones |
| To survive losing a datacenter | Three zones in one region, in separate buildings | Zones in separate buildings are designed to fail independently, and the round trip between them is short enough to replicate synchronously |
| To survive losing a region | A second region, running warm | An outage of the whole first region should not reach it; the price is a second copy of the data and the warm capacity |
| To serve two continents with low latency | Active-active regions, partitioned by user | Each user's writes land near them, instead of every request crossing between continents |
| To keep data inside a legal boundary | An in-boundary region, plus an audit of every dependent service | Compute placement is easy to control; the managed services around it are where residency leaks |
| To reach a metro your nearest region does not cover | A metro edge location tied to that region, on AWS or Azure | Puts compute close to those users without you operating a datacenter there |

Two details decide whether the design you drew is the design you deployed. The first is whether each managed service in it is zonal or zone-redundant. With a zonal database under a three-zone application tier, the loss of one zone can still stop the service. The second is the paired-region construct, which exists on Azure only; [the portability section](#portability) describes it. A recovery plan that relies on the pairing needs a redesign when you move it. If you expect to move, deploy each region as one repeatable unit: a [deployment stamp](../patterns/distributed/routing/deployment-stamp.md) with the region as a parameter. Do not build it by hand in a console.

The cost of spanning zones is not only the extra instances. AWS and Google Cloud meter traffic between zones per gigabyte, and Azure does not. Two services that call each other often make that charge grow when their calls cross zones. Run a copy of both in each zone and keep their calls inside it. Failover also needs spare capacity in the surviving zones, so size for it. Without it, expect a [cascading failure](../hazards/cascading-failure.md): the surviving zones take the extra load, overload and fail too. Automatic failover also needs a signal you trust. Use a [health endpoint](../patterns/distributed/resilience/health-endpoint.md) that checks its dependencies, not one that returns 200 while the database behind it is unreachable.

Active-active raises the cost the other shapes let you defer. Two regions that accept writes for the same record over asynchronous replication are [split-brain](../hazards/split-brain.md) by design. Redundancy does not resolve a conflict that you never decided how to resolve. You have three honest answers. [Shard](../patterns/distributed/routing/sharding.md) the keyspace so that each record has exactly one home region, and the other regions only read it. When a region is lost, its records need a new writer, and that is a failover. Or pick a merge rule the data can tolerate and write it down before the first conflict arrives. Or use a database that commits each write across regions by consensus, and pay cross-region latency on every commit. If you choose none, one of two conflicting writes can be lost without a warning.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Size each zone for a lost neighbour** — You run 3 zones that each serve 100 requests a second, so any two can carry 200. You cap traffic at 180: each zone carries 60, and a zone failure leaves the other two at 90 each. You pay for 300 of capacity to serve at most 200, and that idle third keeps one zone failure from becoming an outage.
- **Stop at zones when the contract names a datacenter** — Your contract requires you to survive losing one datacenter, not a region. First confirm that the provider puts the zones in separate buildings. Then run three zones in one region, because the round trip between zones is short enough to replicate synchronously. You pay for extra instances and any cross-zone transfer. You avoid a second copy of the data in another region and the cross-region delay.
- **Write the recovery point down as a number** — Your second region usually trails the first by 5 seconds. A regional failure loses the writes still in flight, so your plan states a loss of up to 30 seconds. An alert fires when lag passes 20 seconds. You learn about a growing gap before the failure, not after it.
- **Give every record one home region** — You serve users from Frankfurt and Virginia. Partition records by user, so that a Frankfurt user's records accept writes only in Frankfurt. The two regions never write the same record, so you need no merge rule for conflicting copies. If Frankfurt is lost, its records need a failover to a new writer.

### Bad
<!--meta polarity=bad-->

- **Running zones hot with no headroom** — You run 3 zones of 100 requests a second at 240 total, 80 each. One zone fails, and the other two must carry 120 each. Both pass their limit, queue up and fail. The redundancy you paid for turned one zone failure into a full outage.
- **Adding a second region with no failure to justify it** — Your contract names the loss of one datacenter. Three zones in separate buildings cover it. You add a second region because more distance sounds safer. Every month you now pay for a second copy of the data and for warm capacity. You pay it for a rare failure that nobody required you to cover.
- **A failover path that never runs** — You build automatic failover to a second region and do not exercise it for two years. The health endpoint returns 200 while the database behind it is unreachable. In the first real failure, traffic stays on the broken copy. Run the path on a schedule, and make the health check test its dependencies.
- **Two regions writing the same record** — You let both regions accept writes to any record, and each copy trails the other by 2 seconds. One user cancels an order in one region. Within those 2 seconds, another user ships it in the other region. With no home region and no agreed merge rule, one write is lost or the copies disagree.

## Use cases
<!--meta block=usecases-->

- **Your contract names a datacenter failure** — Spread copies across zones in one region, after checking the provider puts those zones in separate buildings. Zones are designed to share no power, cooling or network. One datacenter event should therefore reach one copy, and you avoid the cost and delay of a second region.
- **Your contract names a regional outage** — Add a second region running warm, and accept a nonzero recovery point from replication lag. Write that loss in seconds and alert on lag against it. Deploy each region as one repeatable unit, not hand-built resources.
- **You are sizing a multi-zone service** — Keep total traffic under what the zones left after one failure can carry. With 3 zones of 100 requests a second, that is at most 200. Past that, one zone failure overloads the rest and the outage spreads.
- **Users in several regions write their own data** — Partition records by key and give each a home region. You keep writes local without building a merge rule for conflicting copies.
- **You are reviewing failure modes before launch** — Take host, rack, datacenter and region in turn, and decide for each whether you survive losing it. Each step past the rack can cost more money, and a second region adds delay too. The decision therefore has a price.
- **Your three-zone design leans on managed services** — Check whether each managed service is zonal or zone-redundant, because the same product name often offers both. With a zonal database under a three-zone application tier, one zone failure can still stop the service.

## What does not port
<!--meta block=portability-->

- **Zone names are per-account aliases on some clouds**: on Azure, zone 1 in two subscriptions can be two different physical zones. On AWS, the same holds in nine older Regions for accounts created before November 2025. Do not join two accounts on the zone name when you plan capacity or split costs, because you can compare different buildings. Use the physical zone mapping on Azure and the Availability Zone ID on AWS. Google Cloud gives no such identifier. Do not treat a matching zone name there as proof of the same building.
- **Zonal and zone-redundant hide behind one product name**: only one of the two survives losing a zone without you doing anything. The Cloud SQL command line creates a zonal instance with no failover unless you ask for a regional one. Azure SQL Database also starts with redundancy inside one datacenter. On Amazon RDS, a standby in another zone is an option that you select. Check the setting in the design review, or you will discover it during the outage.
- **Not every region has zones**: some Azure regions, such as Canada East, offer no availability zones. AWS and Google Cloud list at least three per region, but newer AWS accounts can use only two in Northern California. "Deploy across three zones" is therefore not a portable instruction. Make the zone count a parameter of the deployment rather than a constant in the diagram.
- **The paired-region construct exists on Azure only**: many Azure regions get a fixed partner, usually in the same geography, and many newer ones have none. Azure tries to stagger planned updates across the pair. On AWS and Google Cloud, you choose the second region yourself. A disaster-recovery design that relies on the partner or on the staggered updates has to be redesigned to move, not translated.
- **Cross-zone traffic is billed on some clouds and not others**: AWS charges $0.01 per gigabyte in each direction between EC2 instances in two zones. Google Cloud lists $0.01 per gibibyte between virtual machines, and Azure charges nothing. On AWS and Google Cloud, a zone-spanning design therefore adds a transfer bill. Price the busiest path across the boundary before you draw it, because topology costs more to change later.
- **A region that exists is not a region where your service exists**: within one cloud, not every service runs in every region. Check every service in your stack against the target region before you commit to it. Otherwise you discover the gap after the network and identity work is done.
- **A zone is not always a building**: AWS and Azure describe zones as physically separate datacenters. Google Cloud says that its Stockholm, Osaka and Montreal regions house three zones in one or two datacenters. The zone count tells you how many failure domains you get, not how far apart they are. If the distance matters to your regulator, read the provider's own statement, and never infer physical separation from a zone count.
- **Government and China clouds on AWS and Azure are separate clouds, not extra regions**: their endpoints differ from the commercial ones. On AWS, GovCloud (US), the China Regions and the European Sovereign Cloud each have their own credentials, endpoints and resource identifiers. Azure Government also lacks some services and features. For government work, Google Cloud applies controls to its public cloud or offers Google Distributed Cloud air-gapped, which runs disconnected. Code that hard-codes a commercial endpoint or identifier format fails in a separate cloud. Treat each one as a second cloud you are porting to.

## Patterns it implements
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Make Everything Redundant](../principles/redundancy.md) — The failure-scope ladder is what decides how far apart the copies have to be.
- [Analyse Failure Modes](../principles/failure-mode-analysis.md) — Each rung of the ladder — host, rack, datacenter, region — is a failure mode to decide about in advance.
- [Sharding](../patterns/distributed/routing/sharding.md) — Active-active regions give each key one home region
- [Cascading Failure](../hazards/cascading-failure.md) — Zones without headroom fail one after another
- [Split-Brain](../hazards/split-brain.md) — Two regions writing one record without consensus is split-brain by design
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — Instances behind a load balancer survive one machine dying
- [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) — Failover needs a health check that tests dependencies
- [Replication](../patterns/distributed/coordination/replication.md) — Cross-region copies are usually asynchronous; lag sets the recovery point

**Implements**

- [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) — One stamp per region or zone lets you repeat the same deployment in each new place.
- [Failover](../patterns/distributed/coordination/failover.md) — Multi-zone managed services promote a standby in another zone without a person in the loop.
- [Geode](../patterns/distributed/routing/geode.md) — A global anycast entry point sends each request to the nearest healthy region.

<!-- relationships:end -->
