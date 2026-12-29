---
title: Gen AI at Scale
description: "Classic scale-out patterns — batching, sharding, map-reduce, scheduling, fan-out/fan-in — pointed at large models"
area: themes-scale
owner: Oleksandr Derechei
tags: [scalability, batching, throughput]
status: stable
asks: [How do I get more tokens per second out of the GPUs that host our LLM?, "Which techniques let a self-hosted LLM serve many users, spread over several GPUs and embed terabytes of documents?", Our AI model is slow and costly when lots of people use it; what are the ways to handle more?, "When should we use continuous batching, tensor parallelism or an offline batch API for LLM inference and bulk embedding jobs?"]
---

# Gen AI at Scale

Generative-AI systems meet familiar scaling limits at the graphics processing unit (GPU), the context window and the model weights. This theme applies batching, sharding, map-reduce, scheduling, fan-out, fan-in and autoscaling to training, serving and agents.

## The question
<!--meta block=description-->

A generative-AI stack puts ordinary backend load in new places. One request can occupy a GPU yet use little of its throughput, and a large model can outgrow one device. One machine takes too long to embed a multi-terabyte corpus, and one agent turn can fan out into dozens of calls. The levers are old ones: batching, sharding, map-reduce, scheduling, fan-out and autoscaling. What is new is where they apply: the GPU, the context window and the weights.

## Explained
<!--meta block=explain-->

If you host a large model, one rule leads: GPUs are expensive, so you trade some latency for more tokens per second from each. [Batching](../patterns/concurrency/batching.md) groups requests so one pass through the model serves many at once, which raises tokens per second until memory or latency limits it. [Sharding](../patterns/distributed/routing/sharding.md) splits a model too big for one GPU across several. Map-reduce splits a huge dataset into chunks processed in parallel and then merged, which suits a nightly job, not an interactive one. [Scheduling](../patterns/concurrency/scheduling.md) moves work that is not urgent to hours when your GPUs are idle, or to a provider's cheaper batch API. [Fan-out](../patterns/messaging/fan-out.md) sends one agent step to several independent model or tool calls at once. Once the model fits, choose batching first for serving, since it needs no extra machines. Cap the batch size where a larger batch breaks your latency target.

- **Batch wait.** A fixed batch must fill, and the one before it must end; continuous batching admits a request between decoding steps.
- **Shard traffic.** Every pass pays for GPU-to-GPU traffic. Shard when weights do not fit, latency is too high or key-value (KV) cache runs short.
- **Slowest call.** A fan-out waits for its slowest call, so set a per-call deadline and choose at expiry: drop, partial answer or retry.

**Example.** Suppose one decoding step of a model takes 40 ms for a single request and 50 ms for a batch of 16. Alone, a GPU produces 1 token per 40 ms, 25 tokens a second. Batched, it produces 16 tokens per 50 ms, 320 tokens a second, about 13 times more for the same machine. Each user now sees 20 tokens a second instead of 25. With continuous batching, a new request joins after the current step, at most 50 ms, if the batch has a free slot. In a quiet hour the batch is smaller, and so is the gain.

## The tradespace
<!--meta block=tradespace-->

[Batching](../patterns/concurrency/batching.md) is capped by the KV cache, the per-request attention memory, which grows with each request's context length, so long contexts shrink the batch. The plain GPU utilization figure counts time with any kernel running, so it reads near 100% even at batch size 1. Judge headroom by tokens per second as the batch grows, or by free KV-cache memory. The [ChatGPT](../designs/chatgpt.md) case study walks through token streaming and GPU scheduling. When the model is rented, [Harness Engineering](./harness-engineering.md) covers the part you own.

[Sharding](../patterns/distributed/routing/sharding.md) a model across GPUs breaks the single-device memory ceiling. Unlike a database shard, every request crosses every slice, so each forward pass pays for the communication between them. Splitting the work can still shorten a pass, until that communication outweighs the gain. [Map-reduce](../patterns/distributed/coordination/mapreduce.md) finishes a corpus that would take one machine too long, at the cost of high latency, because it runs as a batch job. [Scheduling](../patterns/concurrency/scheduling.md) moves non-urgent inference to hours when your own GPUs are idle, or to a provider's asynchronous batch API at a lower price. The result comes later. [Fan-out](../patterns/messaging/fan-out.md)/[fan-in](../patterns/messaging/fan-in.md) runs model calls in parallel when none needs another's output. Every branch spends its own tokens (best-of-n generates about n times the output), and parallel calls can hit provider rate limits. [Autoscaling](../patterns/distributed/routing/autoscaling.md) stops you paying for an idle peak-sized fleet, if you can hand the GPUs back. A new replica must load its weights before it serves, so scale-up lags. Keep headroom or warm replicas, or accept spike latency to save idle spend.

```mermaid caption="Which lever acts where in an online request and an offline job, and what does it cost?"
flowchart LR
    subgraph Online["Online request"]
        A["Agent turn"] -->|"fan-out: n independent calls, each spends tokens"| B["Continuous batcher"]
        B -->|"one pass for the batch; capped by KV cache"| G["Replica: weights on one GPU, or sharded with traffic every pass"]
        G -->|"fan-in: waits for the slowest call"| A
        AS["Autoscaler"] -->|"adds replicas; weight load lags"| G
    end
    subgraph Offline["Offline job"]
        S["Scheduler"] -->|"idle hours or batch API; hours of delay"| M["Map-reduce over the corpus"]
        M -->|"chunks in parallel; high latency"| O["Embeddings and training data"]
    end
```

## Patterns that scale Gen AI
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Batching](../patterns/concurrency/batching.md) {#tour-batching}

Batch size sets inference throughput, until memory or latency limits bite. A batch shares the fixed cost of one forward pass across all its requests. Continuous batching, as in the vLLM inference server, swaps requests in and out at every decoding step, so none waits for the slowest to finish. A larger batch helps only when requests queue while the GPU has room.

**Runs as:** Java Database Connectivity (JDBC) addBatch/executeBatch, AWS Glue, Apache Kafka producer, Azure Data Factory, Nagle's algorithm in Transmission Control Protocol (TCP).

### [Sharding](../patterns/distributed/routing/sharding.md) {#tour-sharding}

When a model's weights (plus gradients and optimizer state, when training) outgrow a single graphics processing unit (GPU), they are partitioned across many. PyTorch's Fully Sharded Data Parallel (FSDP) does this in training. Every training step or request crosses every slice, so the GPUs need a fast interconnect. The data side shards too: an embedding index too big for one node is split across nodes and answered by a fan-out query. When serving, each GPU holds a part of the model and the replica cannot answer without it, so plan restart and failover per group.

**Runs as:** Vitess, Spanner, MongoDB, Citus, Elasticsearch.

### [MapReduce](../patterns/distributed/coordination/mapreduce.md) {#tour-mapreduce}

Map a function over independent chunks in parallel, then reduce the pieces into one result. Embedding a corpus needs only the map. Removing duplicates from training data needs the reduce too, and so does summarizing a document longer than the context window. If a user waits for that summary, run it as parallel model calls (fan-out, then fan-in), not as a batch job. Each chunk is read alone, so a link between two chunks can be lost.

**Runs as:** Google Cloud Dataflow, Amazon EMR, Apache Hadoop MapReduce, Azure Databricks, Apache Spark.

### [Scheduling](../patterns/concurrency/scheduling.md) {#tour-scheduling}

Not every generation needs to happen now. Run bulk evaluations, re-indexing and offline inference when your own GPUs are idle, or send model calls to a provider's batch application programming interface (API). OpenAI's Batch API and Anthropic's Message Batches API charge half price and allow up to 24 hours. Requests not finished by then expire, so resend them. Retry an online call after a growing delay only if the fault can pass, such as an overloaded server. For a long agent workflow, a durable engine such as Temporal keeps progress across restarts.

**Runs as:** cron & Kubernetes CronJob, Amazon EventBridge, Quartz Scheduler, SQS, Temporal.

### [Fan-Out](../patterns/messaging/fan-out.md) {#tour-fan-out}

Send an agent's calls to tools, sub-agents or model samples at once when none needs another's output. The turn then waits for the slowest call, not for the sum. Inside one process, concurrent calls are enough. A message broker fits when sub-agents run as separate services: it delivers the task to each, and their replies go to the fan-in step.

**Runs as:** Amazon SNS → SQS fanout, Azure Service Bus topics, RabbitMQ fanout exchange, Pub/Sub, NATS.

### [Fan-In](../patterns/messaging/fan-in.md) {#tour-fan-in}

The outputs of those parallel calls meet at one point, which waits for all of them or for enough of them. It then merges tool results, takes a majority vote or picks the best of n answers. One lost call can block it forever, so give each call a deadline.

**Runs as:** Go channels, JavaScript Promise.all, Fluent Bit, Azure Durable Functions, LangGraph.

### [Autoscaling](../patterns/distributed/routing/autoscaling.md) {#tour-autoscaling}

Resize the serving fleet with load instead of paying all year for an occasional peak. Scale on queue depth for throughput and cost, or on batch size when the latency target is tight. Keep some headroom, because a new replica must load its weights first; a sudden burst can still outrun it.

**Runs as:** Amazon EC2 Auto Scaling, Kubernetes Horizontal Pod Autoscaler, Virtual Machine Scale Sets, Kubernetes Event-driven Autoscaling (KEDA), Karpenter.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you're hitting… | Lean | Reach for |
| --- | --- | --- |
| Requests queue while a larger batch still raises tokens per second | Group requests | [Batching](../patterns/concurrency/batching.md) |
| A model or index that won't fit on one device, or a model short of KV cache or too slow for one request alone | Partition across devices | [Sharding](../patterns/distributed/routing/sharding.md) |
| A corpus that one machine would process too slowly, in independent chunks | Map, then reduce if the pieces must merge | [MapReduce](../patterns/distributed/coordination/mapreduce.md) |
| Bulk or non-urgent work, or a long workflow that must survive restarts | Defer and orchestrate | [Scheduling](../patterns/concurrency/scheduling.md) |
| One agent turn needing many independent calls, or a waiting user's input longer than the context window | Split, run in parallel, gather | [Fan-Out](../patterns/messaging/fan-out.md) + [Fan-In](../patterns/messaging/fan-in.md) |
| Serving load that swings with demand on costly accelerators | Resize with demand | [Autoscaling](../patterns/distributed/routing/autoscaling.md) |

## Related areas
<!--meta block=siblings-->

- [Scalability](./scalability.md) — The same scale-out patterns, pointed here at GPUs and context windows.
- [Performance](./performance.md) — How to make each request cheaper or faster, with caching, precomputation and pooling.
- [Streaming](./streaming.md) — Unbounded event streams and consumers that fall behind. It does not cover sending a chat answer token by token.
- [Handling Spikes](./spike-handling.md) — Autoscaling is one of its three answers and it lags, so a burst of inference traffic also needs a queue or load shedding.
- [Scaling Writes](./scaling-writes.md) — The same batching and sharding, aimed at a database's write path.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Handling Spikes](./spike-handling.md) — Autoscaling lags while weights load; a burst needs a queue or shedding
- [Harness Engineering](./harness-engineering.md) — When the model is rented, you own what surrounds it

<!-- relationships:end -->
