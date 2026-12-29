---
title: Scalability
description: Growing capacity with load without rewriting the system
area: themes-scale
owner: Oleksandr Derechei
tags: [scalability, load-balancing, throughput]
status: stable
aliases: [horizontal scaling, scale-out, scale out, scale horizontally, scaling out vs scaling up, handle more traffic]
asks: ["How do I choose between adding read replicas, sharding and more app servers as my traffic grows?", What is the general property of a system that serves more users simply by being given more machines?, "My site is getting popular, so what should I do to make sure it can keep up?", "Our primary is saturated by writes and replicas did not help, so which growth axis should we tackle next?"]
---

# Scalability

Growing capacity with load without rewriting the system — by cloning what can be cloned and partitioning what cannot be.

## The question
<!--meta block=description-->

A system that succeeds often meets a load it was not built for. A bigger machine (scale-up) works until you reach the biggest one you can buy, or its cost per unit of capacity climbs. Alone, it is also a single point of failure. Scale-out adds machines instead. A load balancer spreads requests over cloned compute, replication copies the data, and sharding splits it.

## Explained
<!--meta block=explain-->

Scalability means that more resources let the system carry more load. You can buy a bigger machine or, as here, add machines so that each one adds capacity. Ask first what you are scaling, compute or data, and which load dominates: request volume, dataset size, or reads against writes. Compute is the easy half once your service keeps no user state in memory (a [stateless service](../patterns/distributed/routing/stateless-service.md)). Put a [load balancer](../patterns/distributed/routing/load-balancer.md) in front and let [autoscaling](../patterns/distributed/routing/autoscaling.md) add or remove copies. For data, first check whether unrelated business areas compete in one store, and give each its own. If reads dominate, [replication](../patterns/distributed/coordination/replication.md) multiplies read capacity. If writes or dataset size dominate, [sharding](../patterns/distributed/routing/sharding.md) splits the data across machines. The wrong choice adds little: each copy of a write-heavy store must still apply every write.

- **Lagging copies.** Replicas trail the primary. Decide how stale a read can be, measure lag in seconds, and route sensitive reads to the primary.
- **Rebalancing.** Adding a shard moves data. Place keys with consistent hashing so adding the Nth node moves only about 1/N of the keys.
- **Cross-shard queries.** A query without the shard key must ask every shard. Choose a key that keeps your most frequent queries on one shard.
- **Hot shards.** One busy key or range overloads one machine. Pick a key that spreads writes evenly; split or copy hot keys.

**Example.** The largest database machine on offer handles 3,000 reads or writes a second. Traffic is 9,000 reads and 300 writes a second. A primary and three replicas give about 10,800 reads of capacity, because each applies the 300 writes. Later, writes reach 4,000 a second. No copy can apply all 4,000, so replicas do not help. With an even key, two shards take 2,000 writes and 4,500 reads each. Each copy keeps 1,000 operations for reads, so each shard needs a primary and 4 replicas: 10 machines. Five shards take 800 writes and 1,800 reads each, which one machine carries, so 5 machines do the same work. Neither count has a spare for a failure.

## The trade-space
<!--meta block=tradespace-->

Horizontal scale is not free: it trades a single, simple system for a fleet with coordination problems. A bigger machine is simpler until the load nears the largest one you can buy, or its cost per unit of capacity climbs. It still needs a standby if you cannot accept an outage when it fails. Past that size, choose the method by the kind of load.

For data, read volume calls for replication, which adds copies. Write volume or dataset size calls for sharding, which must decide where each key lives. Consistent hashing is one answer. Another is to move ranges of keys between shards, as MongoDB does. With ranges, avoid a key that only grows, such as a date: every new row goes to the last shard.

A separate move, command query responsibility segregation (CQRS), splits the read model from the write model. With a store for each, both scale to their own load. The price is a read model that lags the writes, and two models to keep in step. Functional partitioning splits the store by business area instead; the price is that a join or transaction across areas now spans two stores.

The scale cube of Abbott and Fisher (The Art of Scalability, 2009) has three of these moves as axes. They are clone (X), split by function (Y) and split by key (Z).

Work that can wait goes on a queue, and more consumers drain it faster. A sharded system needs a rebalancing strategy, and a replicated one needs a limit on how stale a read can be. A queue-based one needs handlers that are safe to run twice, because a queue can deliver a message again. Without these, the added machines bring wrong results or a new bottleneck.

```mermaid caption="Once one machine is not enough, which lever fits the load?"
flowchart TB
    L{"What is under load"}
    L -->|"Compute, request volume"| S["Stateless replicas behind a load balancer, autoscaled with demand"]
    L -->|"Compute, backlog of work items"| Q["Competing consumers on a queue"]
    L -->|"Data"| A{"Do unrelated business areas compete in one store?"}
    A -->|"Yes"| F["Functional partitioning, a store for each area"]
    A -->|"No"| D{"What is growing"}
    D -->|"Reads, dataset fits one machine"| R["Replicate, fan out reads across copies"]
    D -->|"Writes or dataset size"| P["Partition, shard data across nodes"]
    P -->|"place keys by hash"| H["Consistent hashing moves few keys on resize"]
```

## Patterns that grow capacity
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Load Balancer](../patterns/distributed/routing/load-balancer.md) {#tour-load-balancer}

Spreads incoming requests across the healthy instances in the fleet, so the capacity autoscaling adds actually gets used. Health checks pull dead instances out of rotation after a few failed probes, which bounds the lost requests but does not remove them.

**Runs as:** HAProxy, Application Load Balancer, NGINX, Azure Application Gateway, AWS Elastic Load Balancing.

### [Stateless Service](../patterns/distributed/routing/stateless-service.md) {#tour-stateless-service}

If no instance holds session state the others lack, any instance can answer any request. You can then add instances freely, and remove one once it finishes its requests in progress. Autoscaling depends on that. Push the state to a shared store, which is now data you must scale. Pinning users to instances at the load balancer also works, but a dead instance takes its sessions with it.

**Runs as:** Spring Session, AWS Lambda, Kubernetes.

### [Autoscaling](../patterns/distributed/routing/autoscaling.md) {#tour-autoscaling}

Watches a signal, such as central processing unit (CPU) use, queue depth or request latency, and resizes the fleet to match it. You stop paying all year for a peak that comes twice a year. New instances take time to start, so keep some spare capacity for that gap.

**Runs as:** Amazon EC2 Auto Scaling, Kubernetes Horizontal Pod Autoscaler, Virtual Machine Scale Sets, Kubernetes Event-driven Autoscaling (KEDA), Karpenter.

### [Sharding](../patterns/distributed/routing/sharding.md) {#tour-sharding}

Splits a dataset across many nodes by key. Write throughput then grows with the node count, when the key spreads writes evenly and each write stays on one shard. The cost is that queries spanning shards get harder, and a skewed key overloads one node, which then limits the write throughput.

**Runs as:** Vitess, Spanner, MongoDB, Citus, Elasticsearch.

### [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) {#tour-consistent-hashing}

Decides which node holds each key, so that a sharded store or cache can grow. Adding or removing a node remaps only about one node's share of the keys, where a plain hash modulo the node count remaps almost all. It does not help with one very busy key, which still sits on one node.

**Runs as:** Apache Cassandra, Akamai, Ketama, Envoy.

### [Replication](../patterns/distributed/coordination/replication.md) {#tour-replication}

Multiplies read capacity by serving from copies instead of a single primary. It scales reads, not writes, because each copy must apply every write. Decide for each kind of read how stale a copy can be before it matters.

**Runs as:** PostgreSQL streaming replication, S3, MongoDB replica sets, Ceph, Apache Kafka.

### [Competing Consumers](../patterns/messaging/competing-consumers.md) {#tour-competing-consumers}

Turns a queue of work into parallel throughput: add consumer instances and the backlog drains faster. A shared database, or the partition count of a partitioned queue, sets the limit. Delivery can repeat, so make handlers safe to repeat. Parallel consumers give up order unless related messages share a partition key.

**Runs as:** Kafka, Amazon SQS, RabbitMQ, Azure Service Bus, Celery.

### [CQRS](../patterns/architecture/cqrs.md) {#tour-cqrs}

Separates the write model from the read model, so each can be indexed for its own load. Give each its own store and they also scale apart: expensive read joins stop competing with writes for one database. The read side then lags the writes.

**Runs as:** Axon Framework, Marten, KurrentDB, eShopOnContainers.

### [Functional Partitioning](../patterns/distributed/routing/functional-partitioning.md) {#tour-functional-partitioning}

Before splitting one dataset by key, check whether it is really several datasets sharing a server. Give each business area its own store on its own hardware, and you can size and tune each for its access pattern. A report in one area then stops consuming the capacity another one needs.

**Runs as:** eBay, Amazon API mandate, GitLab.com.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Lean | Reach for |
| --- | --- | --- |
| Rising request volume on stateless work | Scale horizontally | [Load Balancer](../patterns/distributed/routing/load-balancer.md) + [Autoscaling](../patterns/distributed/routing/autoscaling.md) |
| Dataset or write throughput of one business area outgrowing one primary | Partition data | [Sharding](../patterns/distributed/routing/sharding.md) + [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) |
| Read traffic outgrowing one machine, while the writes and the data still fit | Multiply copies | [Replication](../patterns/distributed/coordination/replication.md) |
| A backlog of independent work items | Parallelize consumers | [Competing Consumers](../patterns/messaging/competing-consumers.md) |
| Reads that need a different data shape from writes, and can lag them | Split the models | [CQRS](../patterns/architecture/cqrs.md) |
| Instances that hold user sessions in memory, so you cannot add or remove them freely | Make instances interchangeable | [Stateless Service](../patterns/distributed/routing/stateless-service.md) |
| Relief for one store where unrelated business areas compete for capacity | Split by business area | [Functional Partitioning](../patterns/distributed/routing/functional-partitioning.md) |

## Related areas
<!--meta block=siblings-->

- [CAP Theorem](./cap-theorem.md) — What replicated data must give up when the network between its copies fails.
- [Consistency & Replication](./consistency-and-replication.md) — How a write reaches the copies you add here, and what a reader is then guaranteed.
- [Handling Spikes](./spike-handling.md) — Load that jumps before autoscaling can start new machines.
- [Scaling Reads](./scaling-reads.md) — The full order for reads: indexes, replicas, shards, then caches.
- [Scaling Writes](./scaling-writes.md) — What to try on one server before you shard, and when to queue or batch.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Partition Around Limits](../principles/partition-around-limits.md) — Split before the ceiling you hit first

<!-- relationships:end -->
