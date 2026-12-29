---
title: Geode
description: "Identical worldwide nodes, any of which can serve any request"
area: distributed-scale
owner: Oleksandr Derechei
tags: [replication, availability, latency]
status: stable
aliases: [geodes, geographical node, active-active multi-region, geo-distributed deployment]
solves: [users on the other side of the world wait half a second for every request, a whole region went down and took our service with it, traffic spikes in one region overwhelm the only place that can serve it, we pay full price for a standby region that sits idle doing nothing]
asks: [How do I run my full backend on several continents so each visitor is served by the closest copy?, "Which cloud deployment has no home region, with every location holding all the data and accepting writes?", How can my app be fast for people in every country and stay up if one place goes dark?, We want anycast routing to full replicas with multi-master replication and no failover step; how do we handle write conflicts?]
---

# Geode

Deploys the whole backend as geographically spread nodes, each self-contained with a full replica of the data. Any node can serve any client from any region, so it is active-active by construction rather than by failover.

## What it is
<!--meta block=description-->

A geode is an active-active multi-region deployment. The whole backend runs in many geo-distributed nodes, each a complete replica. A global edge tier steers each request to the nearest healthy node. Any node can answer any request, so there is no home region and no failover step. It fixes slow requests from far away, one region taking all the load, and an outage when one region fails.

## Explained
<!--meta block=explain-->

A geode deploys your whole backend as many identical nodes around the world. Each has a full copy of the data, so any node can answer any request. A global edge tier sends each user to the nearest healthy node, and a replication service keeps the copies in step. Without it, a user far from your one region pays hundreds of milliseconds on every request. A regional spike overwhelms the one place that can serve it, and losing that place is an outage. Choose it over a deployment stamp when every node can hold every record. A stamp owns a slice of users, so a router over stamps that hold tenant data must know where each tenant lives. A geode router needs to know only which nodes are near and healthy.

- **Write conflicts.** Writes in two regions can conflict, so pick a conflict rule first and accept that reading your own write is no longer free.
- **Cross-region paths.** The work a request starts can continue through queues in other regions, so set up distributed tracing before the second node.
- **Equal nodes only.** Data-residency rules or session state pinned to one place break it, so use stamps with routing that knows where data lives.

**Example.** Your one region is in Virginia. A user in Sydney is about 200 ms away, so every request pays 200 ms. With nodes in Sydney, London and Virginia, each user reaches a node about 20 ms away. If Virginia is lost, its users move to London with no failover step, and London needs headroom for them. Two users edit the same record in Sydney and London 100 ms apart, while replication takes 250 ms, so both edits are accepted. A last-write-wins rule keeps one and drops the other. That is the cost of the conflict rule.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a request from anywhere get served from nearby? Every arrow at step 3 stays inside one node, so a node keeps serving when every other node is gone. When a write is confirmed locally, only asynchronous traffic crosses regions: replication, drawn here, and any queued work or push messages."
flowchart LR
    C1["Client, region 1"]:::ext
    C2["Client, region 2"]:::ext
    GLB["Global edge router"]
    subgraph GA["Geode A"]
        AA["API and compute"]
        DA[("Full replica")]
    end
    subgraph GB["Geode B"]
        AB["API and compute"]
        DB[("Full replica")]
    end
    C1 -->|"1 request"| GLB
    C2 -->|"1 request"| GLB
    GLB -->|"2 nearest healthy node"| AA
    GLB -->|"2 nearest healthy node"| AB
    AA -->|"3 read and write locally"| DA
    AB -->|"3 read and write locally"| DB
    DA <-->|"4 replication backplane"| DB
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What does a user see when the node that took their write is lost before it replicates? The local write returns before it has reached the other nodes, so a rerouted user does not see it. A write that A never replicated is lost with A. Bound the replication window, and design the reads that cannot tolerate it."
sequenceDiagram
    autonumber
    participant U as User
    participant E as Edge router
    participant A as Geode A
    participant B as Geode B
    U->>E: write request
    E->>A: route to nearest healthy
    A->>A: write to local replica
    A-->>U: 200, before B has the write
    alt geode A is lost inside the replication window
        U->>E: read own write
        E->>B: reroute, no failover step
        B-->>U: served without the write
    else geode A stays up
        A->>B: replicate asynchronously
    end
```

## Variations
<!--meta block=variations-->

- **Local aggregation versus central aggregation** — Every node computes its own aggregates from its replica, or one node computes them and the result replicates outward. Local is faster and duplicates the work. Central does the work once, but one node's failure then shows in every other node's numbers. You can choose per data set when workers read the store's change feed, which is its stream of writes. A worker holds a lease to process one partition of that feed. With one lease set, used only by one node's workers, that node aggregates for all. With a lease set per node, every node processes the whole feed.
- **Mesh between nodes** — Nodes cooperate over the replication feed plus a real-time push channel. A user connected to one node can then be reached through another. Neither side needs to know where the other user is.
- **Serverless nodes** — Consumption-billed compute makes an idle node cost little, which helps wide deployments. Storage, replication traffic and egress still grow with node count, so serverless cuts only the compute share.
- **Zonal, multi-zone or regional footprint** — Each node can occupy a single availability zone, several zones, or a whole region. A node in one zone is simpler, but losing that zone loses the node. A node spread over several zones survives a zone loss, and costs more to build and run. Location rules come in two kinds. A rule on where nodes sit only limits your choice of sites. A rule that keeps some records out of some nodes breaks the pattern.
- **Per-node [API Gateway](./api-gateway.md)** — An API-management layer in front of each node's compute is optional. It holds per-node rate limiting and authentication once the fleet is too large to manage by hand. Configure it identically on every node, or the nodes stop being equal.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Resilience grows with every node added**. The system survives the loss of several regions at once, provided the remaining nodes have headroom for displaced traffic and replication still converges. Losing a node removes capacity, not the ability to serve.
- **There is no failover to get wrong**. Every node is already live, so a regional outage is a routing decision, not an incident with a runbook. This holds only if the edge's health probes detect the failure.
- **Latency drops for everyone**, not just for users near one region. Requests are served from a node close to them and never cross an ocean to reach state.
- **Regional demand spikes** can spill over to other nodes. This needs an edge that routes on load as well as distance, and spare capacity in the other nodes. Spilled users pay extra distance, so size headroom per node.

### Cons
<!--meta polarity=con-->

- **Multi-region writes** mean every service that writes data must handle conflicts with a resolution policy, and read-your-writes stops being free.
- **A lost node takes its unreplicated writes**. Writes it acknowledged but had not yet replicated are gone, so the replication window bounds the data you can lose.
- **Cost scales with the fleet**. Provisioned compute follows node count and tier. Each write is also paid for on every node, in replication, egress and write capacity. The cheapest configuration depends on the workload, so load test more nodes against bigger nodes.
- **Work continues after the response**, asynchronously and on instances in other regions. One request's path is then hard to follow. Distributed tracing is a prerequisite, not an improvement.
- **Every node is another ingress** point and another set of secrets. Each layer needs locking down so the only way in is the edge tier, and the surface grows linearly with the fleet.
- **A geode needs a cloud-native platform**: one deployment definition, stateless compute and a store that takes writes in several regions. An existing platform without these needs a redesign first.
- **Unequal nodes invalidate the premise** — data-residency rules are the most common cause.
- **Two components stay global**: the edge tier with its health checks, and the replication backplane. A bad routing change or replication setting reaches every node at once. Stage changes to both, and keep a last-known-good config for each.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The user base is global** and latency from a single region is a product problem rather than a metric.
- **The availability target is extreme** enough that surviving the loss of several regions at once is a requirement.
- **Every node can hold every record** — no residency rule, no per-session state, no region that must own a slice of the data.
- **The stack is cloud-native** and can be stamped out from one definition, so thirty nodes cost thirty deployments and not thirty maintenance burdens.

### Avoid when
<!--meta polarity=avoid-->

- **Data residency**, session affinity or a heavy single-region skew makes the nodes unequal. Use a [Deployment Stamp](./deployment-stamp.md) with a routing plane that knows where each user's data lives.
- **No geographic distribution is actually needed** — availability zones and a paired region cost far less. Use them if they meet your uptime target and a failover step is acceptable.
- **The platform is legacy** and would first need stateless compute and multi-region writes.
- **Strong consistency on writes is non-negotiable**. Nodes that accept writes locally cannot give it. A store that confirms each write in another region can, but every write, and every strongly consistent read, then pays that latency.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Three equal nodes for three continents** — Your one region is in Virginia, and a user in Sydney pays about 200 ms on every request. Deploy identical nodes in Sydney, London and Virginia, and let the edge tier send each user to the nearest healthy one. Each user now reaches a node about 20 ms away. If Virginia is lost, its users move to London with no failover step, so size London with headroom for them.
- **A conflict rule chosen before a second region takes writes** — Two users edit the same record in Sydney and London 100 ms apart. Replication takes 250 ms, so both writes are accepted. Pick the rule first, such as last-write-wins, and write it down. Last-write-wins drops one edit without an error, so watch the cross-node conflict rate. Use session consistency for reads that cannot tolerate a stale own write.
- **Tracing in place before the second node ships** — One node answers each request. The work it starts can continue through queues on instances in other regions. Add [distributed tracing](../resilience/distributed-tracing.md) first, so you can follow a slow request through every node it touched.
- **Staged routing changes at the edge tier** — The edge tier and its health checks are global. A bad routing change reaches every node at once. Stage routing changes and keep a last-known-good config. A mistake then costs one stage and a rollback, not a global outage.

### Bad
<!--meta polarity=bad-->

- **Equal nodes under a data-residency rule** — A rule says one group of users must keep their records in one place. A geode copies every record to every node, so the rule makes the nodes unequal and breaks the premise. You end up bolting per-user routing onto a design built not to need it. Use a [deployment stamp](deployment-stamp.md) with routing that knows where each user's data lives.
- **Multi-region writes for records that need strong consistency** — An account balance must never show two different values to two readers. A geode accepts writes in several regions, so two nodes can accept conflicting writes before replication catches up. The conflict rule then drops or merges a write you were not allowed to lose. When strong consistency on writes is non-negotiable, do not use a geode that replicates asynchronously.
- **Nodes sized only for their own users** — Each node runs near full load on its local traffic. When one region is lost, its users spill to the other nodes, which have no spare capacity. The survivors overload, and one regional loss becomes a global slowdown. Size headroom per node for displaced traffic, and watch per-node request share and saturation to see the margin before you need it.
- **A geode where one region and its zones would do** — Your users sit in one geography and you want higher uptime. Availability zones and a paired region can meet that target far more cheaply, with a failover step. A geode adds a full node, replication traffic and ingress surface per location, for latency you did not have.

## Use cases
<!--meta block=usecases-->

- **Users spread across continents** — Your one region is in Virginia and a user in Sydney pays about 200 ms on every request. Each user reaches a nearby node instead, so no request crosses an ocean to reach state.
- **An availability target that must survive several lost regions** — Losing one or more regions at once must not stop service. Every node is already live, so a regional outage becomes a routing decision at the edge, not a failover runbook. The edge's probes must catch the failure, and the surviving nodes need headroom.
- **Regional demand spikes** — Traffic in one region surges while other regions sit quieter. The spike spills over to other nodes, if the edge routes on load and those nodes have spare capacity.
- **Messaging and presence with no home region** — Users connected to different nodes must reach each other. Nodes cooperate over the [replication](../coordination/replication.md) feed plus a real-time push channel, so a message finds its recipient without either side knowing where the other is.
- **A cloud-native stack stamped from one definition** — Your platform already deploys from one definition, so thirty nodes cost thirty deployments, not thirty maintenance burdens.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the routing rule, and the read that cannot tolerate replication lag"
type Geode = { id: string; region: string; healthy: boolean; rttMs: number }

// Every node is equal, so routing needs no knowledge of where the data lives —
// only which node is healthy and near. A stamp router may also have to look up the tenant.
// Load is left out: spilling a regional spike also needs each node's spare capacity.
function routeTo(nodes: Geode[]): Geode | null {
  const healthy = nodes.filter((n) => n.healthy)
  if (healthy.length === 0) return null
  return healthy.reduce((best, n) => (n.rttMs < best.rttMs ? n : best))
}

type Consistency = 'local' | 'session'

// The cost of active-active: a write acknowledged locally has not yet reached
// the other nodes. Reads that must see it carry a token and wait for it.
async function read(
  node: Geode,
  key: string,
  level: Consistency,
  lastWriteToken?: string,
  waitMs = 1000, // example value: set it above your measured replication lag
): Promise<unknown> {
  if (level === 'session' && lastWriteToken) {
    // Block until this replica has caught up past the client's own write,
    // rather than serving a value older than what the client just sent.
    // A write lost with its node never arrives, so the wait has a limit.
    // waitForReplication returns false when waitMs runs out. The caller then reports
    // the write as possibly lost, drops the token and reads at level 'local'.
    const caughtUp = await waitForReplication(node, lastWriteToken, waitMs)
    if (!caughtUp) throw new Error(`${node.id} has not received your last write`)
  }
  return readLocalReplica(node, key)
}

```

## In the wild
<!--meta block=wild-->

- **Azure Cosmos DB multi-region writes** — generally available since 2018; every configured region accepts reads and writes and replicates asynchronously, the replication-backplane role. {#wild-cosmos-multiregion-write}
- **Amazon DynamoDB global tables** — 2017; each region has a writable replica. Last-writer-wins resolves concurrent writes in the default mode; strong consistency came in 2025. {#wild-dynamodb-global-tables}
- **Azure Front Door** — generally available 2019; the global edge tier, routing each request to the lowest-latency origin its health probes mark healthy. {#wild-azure-front-door}
- **Active Directory Domain Services** — Since Windows 2000; a partial variant. Most updates work on any domain controller, but some need one designated role holder. {#wild-active-directory}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Node count and placement** — More nodes buy resilience and proximity, and each one adds compute, storage and replication cost. The cheapest point between more nodes and bigger nodes depends on the workload, so load-test both.
- **Write acknowledgement scope** — This setting trades latency against durability. A write is acknowledged once the local replica has it, or only after other regions confirm it. Local acknowledgement is fast and leaves the unreplicated writes at risk.
- **Read consistency level** — The staleness dial, separate from write acknowledgement. The sketch has two levels: local serves what the replica holds, and session waits, up to a limit, for the client's write token. Use session only for reads that cannot tolerate staleness, since each wait adds latency.
- **Edge routing and health-probe thresholds** — How fast a struggling node is taken out of rotation, and how much flapping you tolerate to get there. Start from measured p99 probe latency and node recovery time. Set failures-to-eject just above normal jitter, and require several clean probes to rejoin, so flapping stays bounded.
- **Conflict resolution policy** — Multi-region write acceptance means concurrent writes to one record need a decided rule rather than a discovered one.

### Signals to watch
<!--meta polarity=signal-->

- **Replication lag between nodes** — The width of the window in which a user moving between nodes can read their own write back stale.
- **Per-node request share and saturation** — Shows whether the edge is actually spreading load or quietly concentrating it on one node.
- **Cross-node conflict rate** — Rising conflicts mean the workload has more shared-record contention than the equal-nodes premise assumed.
- **Per-node cost against per-node traffic** — A node serving little and costing full price is the signal to consolidate the fleet.

### Failure modes under load
<!--meta polarity=failure-->

- **Read-your-writes breaks on reroute** — A user routed to a different node inside the replication window sees their own change missing.
- **A failing node is still in rotation** — A node that answers health probes but serves errors keeps taking traffic. The pattern has no failover step to fall back on. Mitigation: probe a real read and write path and eject on error rate, not liveness alone.
- **One request is untraceable** — Work spread asynchronously across instances in several regions cannot be reconstructed without tracing already in place.
- **Conflicting writes silently resolved** — A last-writer-wins policy discards an update without an error. The loss shows up as a support ticket rather than an alert.

### Readiness checklist
<!--meta polarity=check-->

- No data-residency rule, session affinity or regional skew makes the nodes unequal.
- The replication window is measured, and the reads that cannot tolerate it are identified and routed accordingly.
- Distributed tracing spans nodes before the second node ships.
- A node is defined by one deployment artifact, so adding one is a deployment and not a project.
- Every layer is closed except the edge, and each node has its own scoped secrets.
- Conflict resolution is a written decision, not the store default nobody chose.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Scale Units & Stamps](../../../themes/scale-units-and-stamps.md) — Deploy the whole backend to many regions so any node can answer any request. {#fluency-scale-units-and-stamps}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Load Balancer](./load-balancer.md) — A global edge tier steers each request to the nearest healthy node
- [Autoscaling](./autoscaling.md) — Each node scales out on its own inside the shared backplane's constraints
- [Global Traffic & Ingress](../../../themes/global-traffic-and-ingress.md) — Needs a global router that sends each user to a healthy node.
- [API Gateway](./api-gateway.md) — Optional per-node gateway holds rate limits and authentication
- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — Edge probes a node's health route to eject it

**Requires**

- [Replication](../coordination/replication.md) — Every node holds the whole dataset, so a multi-write replication backplane is the pattern's floor
- [Stateless Service](./stateless-service.md) — Any node must be able to take any request, which rules out state pinned to one of them
- [Distributed Tracing](../resilience/distributed-tracing.md) — The work a request starts runs asynchronously across instances in several regions, so tracing is a prerequisite rather than an improvement

**Often confused with**

- [Deployment Stamp](./deployment-stamp.md) — A stamp can stand alone and owns a slice of users; a geode never stands alone and every node is equal

**Implemented by**

- [Regions & Availability](../../../capabilities/regions.md) — A global anycast entry point steers each request to the nearest healthy deployment.

<!-- relationships:end -->
