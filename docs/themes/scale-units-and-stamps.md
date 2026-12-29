---
title: Scale Units & Stamps
description: "Choosing the unit you deploy, size, isolate and throw away as one thing"
area: themes-operating
owner: Oleksandr Derechei
tags: [scalability, isolation, availability]
status: stable
aliases: [stamp, scale unit, deployment stamp, cell-based architecture, cells]
asks: [How do I work out how many identical copies of my whole environment I need for peak demand?, "What is the approach of growing by adding complete copies of the web tier, database and queue together?", Each time I make one part of my system bigger another part gets full; what should I grow instead?, "How do we limit blast radius by assigning tenants to independent full-stack replicas, each load tested to a known ceiling?"]
---

# Scale Units & Stamps

How to bundle infrastructure into a unit whose capacity you can measure and whose failure you can contain. Growth is then arithmetic until something the units share saturates, and recovery becomes replacement if the unit holds no data you must keep.

## The question
<!--meta block=description-->

Scaling one resource at a time eventually stops working. Add front ends and the database saturates; add database capacity and the connection pool runs out; each fix moves the bottleneck. Group the components that grow together into one unit and test it as a whole. A failure in a unit's own resources stays inside it if the other units can carry any load that moves to them. Call it a scale unit for capacity, a stamp for provisioning.

## Explained
<!--meta block=explain-->

A scale unit is a bundle of everything that must grow together, deployed, tested and thrown away as one thing. Ramp load until the bundle breaches its service-level objective or saturates a dependency. Its limit is the highest rate before that. Demand divided by that number gives the unit count only if every shared part can carry the whole demand. One unit's test cannot show a shared store's limit, so test it at the whole fleet's demand. A corrupted cluster hurts only that unit's users if the other units can carry any load that moves to them. Choose units over single-resource scaling when you need defensible capacity numbers and contained failures. The cost depends on where durable data lives. A shared replicated tier lets any unit serve any user and keeps units disposable, but its failure reaches them all. One failure can remove all the units in a zone, so keep spare capacity for that many. Data partitioned per unit keeps its failure inside, but that unit's users wait for recovery, and the data must move out before deletion.

**Example.** A load test shows one stamp serves 2,000 requests a second, and any stamp can serve any user. Peak demand is 9,000, and a test shows the shared store can carry it. So 5 stamps each run at 1,800, 90% of the limit. If one fails, the other 4 carry 2,250 each, over the limit, so the outage spreads. Run 6 instead: each carries 1,500 at peak, and losing one leaves 5 at 1,800, within the limit. The cost is one spare stamp: 20% more than the 5 you need. This covers the loss of one stamp. If a zone can fail, 5 must remain: over three zones that takes 8 stamps, placed 3, 3 and 2.

## The tradespace
<!--meta block=tradespace-->

First decide how large a scale unit (a stamp) is; large and small units each have a cost. A large unit is usually cheaper per request, wastes less on fixed overhead and gives you fewer things to operate. It also puts more users behind a single failure. A small unit contains failure tightly and multiplies everything you have to deploy, observe and pay for. When the servers inside small units sit mostly idle, [Compute Resource Consolidation](../patterns/distributed/routing/compute-resource-consolidation.md) packs several tasks onto one server. Cost falls, and the tasks lose their isolation from each other.

Then decide how many units you keep spare. When any unit can serve any user, spares are idle capacity you buy for a loss that may not happen this year. If peak needs N units, one spare adds 1/N to the cost, so a fleet of a few large units pays a larger share. With no spare, a unit lost at peak overloads the others, and the failure spreads. Units that hold their own users' data contain a failure without a spare. Two more choices set what a unit holds and where it runs. [Multi-Tenancy](../patterns/distributed/routing/multi-tenancy.md) decides whether customers share a unit or get their own, with big tenants on dedicated units and small ones packed together. A [Geode](../patterns/distributed/routing/geode.md) places a full-replica unit in each region, so any node answers any request. A lost region then needs no failover step if the edge detects the loss and the survivors have spare capacity. Writes it had not yet copied to other regions can be lost.

Replacing a unit is cheap only while it holds nothing you must keep. State builds up in a local cache that someone came to depend on, a file on instance disk or a queue with long retention. Then you must repair the unit or move that state out first. Write logs somewhere that outlives the unit.

```mermaid caption="Which failures does the boundary contain when stamps share a store? A failure of one stamp's compute, ingress or queue stays in that stamp if the others can carry any load that moves to them. The edge and the store sit outside, so their failures reach every stamp."
flowchart TB
  Edge["Global edge: routes each request to a healthy stamp. An edge failure reaches every stamp"]
  subgraph S1["Stamp 1"]
    C1["Compute, ingress, queue"]
  end
  subgraph S2["Stamp 2"]
    C2["Compute, ingress, queue"]
  end
  subgraph S3["Stamp N+1, the spare"]
    C3["Compute, ingress, queue"]
  end
  Store[("Shared replicated store: its failure reaches every stamp")]
  Edge -->|"1 route request"| C1
  Edge -->|"1 route request"| C2
  Edge -->|"1 route request"| C3
  C1 -->|"2 read and write"| Store
  C2 -->|"2 read and write"| Store
  C3 -->|"2 read and write"| Store
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Stateless Service](../patterns/distributed/routing/stateless-service.md) {#tour-stateless-service}

A unit is disposable only if it holds no data that you must keep. Keep state in a store that outlives the unit. Let the unit finish its requests in progress and empty its queues. Deleting it then loses no data.

**Runs as:** Spring Session, AWS Lambda, Kubernetes.

### [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) {#tour-deployment-stamp}

This is the unit itself, also called a cell. It holds compute, ingress, buffering and sometimes its own data, provisioned from one template. Growth is another stamp. Recovery is deleting a bad one, once any data it holds has moved out.

**Runs as:** Azure Storage, Roblox cellular infrastructure, Slack cellular architecture, Azure Front Door.

### [Multi-Tenancy](../patterns/distributed/routing/multi-tenancy.md) {#tour-multi-tenancy}

Tenants can share tables, share a database, get their own database, or each get a whole stamp. In shared tables, put a tenant key on every row and let a database policy filter by it. PostgreSQL skips the policy for superusers, for roles with the BYPASSRLS attribute and, by default, for the table's owner. So connect the application as a role that is none of these. A catalog records where each tenant lives, so you can move a tenant to a more isolated model later. Copy its data, pause or replay the writes made during the copy, then update its entry. In a shared model, one tenant's load can slow the others; isolated models cost more to operate.

**Runs as:** PostgreSQL row-level security, Citus, Salesforce, Azure SQL Database elastic pools.

### [Bulkhead](../patterns/distributed/resilience/bulkhead.md) {#tour-bulkhead}

Libraries and proxies cap the calls to each dependency, which contains a slow one. Partitioning by unit contains a bad cluster if the other units can carry any load that moves to them. It contains a used-up quota only if units do not share it. Give each unit its own account, or its own region where the quota is regional. It contains a degraded region only if units sit in different regions. A release sent to every unit at once crosses every boundary, so update one unit first.

**Runs as:** Resilience4j, Polly, Envoy, failsafe-go.

### [Autoscaling](../patterns/distributed/routing/autoscaling.md) {#tour-autoscaling}

Units that serve different regions peak at different hours, so let each one add and remove its own servers as its demand changes. Otherwise every unit holds peak capacity all night, and the bill grows with unit count. Scale-in must stop at the floor that failover needs, or an outage lasts as long as scale-out takes.

**Runs as:** Amazon EC2 Auto Scaling, Kubernetes Horizontal Pod Autoscaler, Virtual Machine Scale Sets, Kubernetes Event-driven Autoscaling (KEDA), Karpenter.

### [Compute Resource Consolidation](../patterns/distributed/routing/compute-resource-consolidation.md) {#tour-compute-resource-consolidation}

This step works on the servers inside a scale unit. A server at eight percent utilisation costs the same as one at eighty. Put several tasks on one server. Group tasks that scale alike and do not need the same resource at the same hour. When you pack the tasks yourself, they lose isolation: tasks on one server can fail together. By default, AWS Lambda packs functions onto shared hosts for you and keeps each one isolated.

**Runs as:** Kubernetes, Amazon EKS, Azure App Service plans, Karpenter, AWS Lambda.

### [Sharding](../patterns/distributed/routing/sharding.md) {#tour-sharding}

Adding units adds compute, but the shared store keeps limits of its own: a partition size limit, a per-key throughput limit. Splitting by key raises the total that the shared store can serve as the fleet grows. One hot key keeps its limit, and a badly chosen key concentrates traffic on one partition.

**Runs as:** Vitess, Spanner, MongoDB, Citus, Elasticsearch.

### [Replication](../patterns/distributed/coordination/replication.md) {#tour-replication}

When units share one store, every unit reads and writes the same durable state, so no unit boundary contains that store's failure. Copies across regions let the store survive the loss of one region. With asynchronous copies, the newest writes can be lost with it. A bad write still reaches every copy.

**Runs as:** PostgreSQL streaming replication, S3, MongoDB replica sets, Ceph, Apache Kafka.

### [Geode](../patterns/distributed/routing/geode.md) {#tour-geode}

Each geode holds a complete replica, and a global edge tier, such as Azure Front Door, steers every request to the nearest healthy node. The pattern needs stateless nodes and a store that accepts writes in every region. Two regions can then change the same record at once, so choose a rule that settles the conflict. A stamp can run alone; a geode is always one of several that hold the same data.

**Runs as:** Azure Cosmos DB multi-region writes, Azure Front Door, Amazon DynamoDB global tables, Active Directory Domain Services.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Move | Reach for |
| --- | --- | --- |
| A unit count you can calculate from a load test | Size one bundle and any shared store | [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) |
| To destroy and rebuild an environment without losing data | State lives outside | [Stateless Service](../patterns/distributed/routing/stateless-service.md) |
| To pay less for thirty mostly idle services that each reserve servers | Pack tasks onto fewer servers | [Compute Resource Consolidation](../patterns/distributed/routing/compute-resource-consolidation.md) |
| Customers to share a deployment without seeing each other's data | Filter shared rows by tenant key with a database policy, or give each tenant its own database | [Multi-Tenancy](../patterns/distributed/routing/multi-tenancy.md) |
| Users far from the one home region, or a region loss that takes the service down | A full unit per region, if data can lag between regions | [Geode](../patterns/distributed/routing/geode.md) |
| A failure to stop at a boundary instead of reaching everyone | Compartmentalise | [Bulkhead](../patterns/distributed/resilience/bulkhead.md) |
| Each unit to cost less outside its peak hours | Scale in when idle | [Autoscaling](../patterns/distributed/routing/autoscaling.md) |
| Data throughput to grow with the fleet | Partition by key | [Sharding](../patterns/distributed/routing/sharding.md) |
| The shared store to survive the loss of a region | Copies across regions | [Replication](../patterns/distributed/coordination/replication.md) |

## Related areas
<!--meta block=siblings-->

- [Workload Composition](./workload-composition.md) — What goes inside a unit, and why the pieces scale on different signals once they are separated.
- [Global Traffic & Ingress](./global-traffic-and-ingress.md) — How the router in front of the units finds the healthy regions; this theme sizes and isolates what sits behind it.
- [Scalability](./scalability.md) — The general case: how to grow capacity with load. A scale unit is one way to do it.
- [Resilience](./resilience.md) — Protection for a single call or pool, where this theme isolates a whole environment.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Data Platform](./data-platform.md) — The stores that hold the state a unit pushes out, and how they survive a region loss.

<!-- relationships:end -->
