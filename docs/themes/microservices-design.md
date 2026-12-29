---
title: Microservices Design
description: "Once the boundaries are drawn: how services talk, how clients reach them, and who owns which data"
area: themes-shaping
owner: Oleksandr Derechei
tags: [integration, decoupling]
status: stable
aliases: [microservices, microservice architecture, service-to-service communication, inter-service communication]
asks: ["How do I choose between a direct call, a queued job and a published event when one backend needs another?", "Which guide covers how independently deployed backends should communicate, be reached by clients and keep separate databases?", We cut our big app into many small ones; how should they talk and share information?, "After splitting the monolith, should each team use gRPC, a broker or replicated read models for cross-database joins?"]
---

# Microservices Design

Once the boundaries are drawn, three questions remain: how services communicate, how clients reach them, and how data in private stores stays usable.

## The question
<!--meta block=description-->

Microservices design is how services split apart still work as one system. Every call between services can time out or arrive twice, clients must find services, and a join spans two databases. Three questions carry the theme: how services talk and whether the caller waits, how clients reach them, and how data stays usable. One rule drives the answers: services never share a schema.

## Explained
<!--meta block=explain-->

Once you split a system into services, three problems arrive. Calls are unreliable, clients must find services and prove who the user is, and you cannot join data across databases. The rule behind most answers is that two services never share tables. If they do, a column change can need both teams, and you lose independent releases. For each call ask whether the caller needs the answer. If it needs a current answer, call the other service and wait, with a timeout and a [circuit breaker](../patterns/distributed/resilience/circuit-breaker.md). A breaker stops calls to a service known to be failing. If the work must happen but the caller need not wait, put it on a queue. If others merely observe that something happened, publish an [event](../patterns/ddd/domain-event.md) to a broker, a middleman that holds messages. If a slightly old answer will do, as in many queries that join two services' data, read a local copy fed by the owners' events. If two services call each other constantly, the split is probably wrong, so merge them or move the boundary.

- **Duplicates.** Events can arrive twice, so make consumers safe to repeat.
- **Delay and upkeep.** Queues add delay when they back up, and a broker is one more system to run, so watch queue depth.
- **Lagging copies.** A copy built from events lags the source, so show its age or accept a few seconds of delay.

**Example.** The order service needs payment's answer, so it calls payment with a 2 s timeout and usually waits 100 ms. The warehouse must ship but nobody waits for it, so it gets a queued job. Email and analytics merely observe, so they get an OrderPlaced event. An outbox saves both messages with the order, so a crash after the save loses neither. Calling all three in a chain after payment, at 100, 150 and 200 ms, makes the wait 550 ms. The warehouse can catch up after an hour down if the broker keeps messages that long. It checks the order number, because a job can arrive twice. A sales dashboard reads customer and order data from an event-fed copy.

## The trade-space
<!--meta block=tradespace-->

One service can reach another in two ways. It calls the API and waits for the response, or it sends a message and carries on while another service processes it later. Asynchronous I/O only means the calling thread is not blocked. An asynchronous protocol means the sender never waits for a reply, and a plain HTTP request-response call is synchronous however the client implements it.

What asynchronous messaging buys you:

- **Reduced coupling.** The sender names a channel, not a consumer, so it need not know who reacts or where they run.
- **Multiple subscribers.** On a publish-subscribe channel, several consumers take the same event, and adding the fourth touches nothing that publishes it.
- **Failure isolation.** The sender can still publish while the consumer is down, provided the broker is up and holds the message. The consumer catches up on recovery. A synchronous API fails the whole operation whenever the callee is down, unless the caller has a fallback.
- **Responsiveness.** An upstream service answers without waiting on the services downstream of it.
- **Load levelling.** A queue absorbs the arrival rate, so receivers work at their own pace instead of the sender's.
- **Checkpointed workflows.** Each queued message marks the next step that a multi-step process still has to do.

What it charges:

- **Infrastructure coupling.** The system is built on one broker's semantics, and swapping it later is a migration rather than a configuration change.
- **Latency.** End-to-end time rises when messages wait in a queue, so alert on queue depth.
- **Cost.** At high throughput the messaging tier can be a significant part of the bill.
- **Complexity.** Duplicates have to be handled by deduplication or idempotency, and request-reply needs a second queue plus a way to match each reply to its request.
- **Throughput.** Each message costs an enqueue, a dequeue and usually some locking inside the broker, so the queue itself can become the bottleneck. Batching helps but complicates the code.

A worked mix comes from the Drone Delivery reference application in the Azure Architecture Center. A public representational state transfer (REST) API sits at the ingestion edge, where clients schedule, update or cancel deliveries. Asynchronous messaging runs from ingestion into the scheduler, chosen for load levelling. Internal calls are synchronous where the caller needs each answer and any failure should fail the whole operation. Status updates are asynchronous events that other services merely observe, so adding a subscriber never touches the main workflow path.

There are two kinds of failure, and only a transient one is worth a retry. A transient failure, such as a brief timeout or a refused connection, often resolves itself. Retry it with capped exponential backoff and jitter, at one layer of the call chain only, because retries multiplied across layers amplify an outage. Retry only idempotent calls, which are safe to repeat (see [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md)). A non-transient one fails the business transaction, and can leave it partially complete when earlier steps have committed. That is a coordination problem, not a communication one. [Multi-Step Processes](./multi-step-processes.md) covers sequencing local commits and compensating for whatever already ran, and [Saga](../patterns/distributed/coordination/saga.md) is the pattern underneath it.

Each service owns its database, so you can choose one per service by access pattern. Pick a key-value store for polled state, schema-on-read storage (structure applied when you query) for bulk analysis, a document store for records read by id. The cost of three engines is three things to operate. A service that reads another's data on every request, with no fallback, fails whenever that owner is down. [Event-Carried State Transfer](../patterns/messaging/event-carried-state-transfer.md) puts the fields in the change event instead. Each consumer keeps a local copy, which is behind by the event lag.

```mermaid caption="How should one service reach another? Ask it per call, not per system: the same pair of services will use more than one of these."
flowchart TD
    Q{"Does the caller need the answer to continue?"}
    Q --> |"Yes, and a failure should fail the operation"| S["Synchronous call, with a timeout and a breaker"]
    Q --> |"No, the work must still happen"| M["Queue the message: load levelling, retry on recovery"]
    Q --> |"No, others merely observe"| E["Publish an event: add subscribers without changing the publisher"]
    Q --> |"Yes, but a slightly old answer will do"| C["Read a local copy, fed by the owner's events"]
```

## The patterns that answer the three questions
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [API Gateway](../patterns/distributed/routing/api-gateway.md) {#tour-api-gateway}

Exposing services straight to clients hands every client your topology and repeats your authentication check in every service. A gateway routes each request to the right service and can combine several calls into one response. It also takes over shared work at the edge: transport layer security (TLS) termination, authentication, rate limiting, caching and logging. Calls between services do not cross it, so services must still check who calls them. Keep business rules out of it, or the gateway couples the services that it was meant to decouple. It adds a network hop, and when it is down no client gets through, so run several copies.

**Runs as:** Kong, Amazon API Gateway, AWS API Gateway, Azure API Management, Envoy Gateway.

### [Backend-for-Frontend](../patterns/distributed/routing/bff.md) {#tour-bff}

When a mobile app, a web app and a partner integration need different payloads, one shared gateway compromises on all three. Give each client class a thin backend of its own, owned by that client's team. It calls the downstream services and returns the payload that client needs. You pay one more deployable per client class, and you can change the mobile contract without asking the partner team.

**Runs as:** SoundCloud, Netflix edge API, Next.js Route Handlers.

### [Ambassador](../patterns/distributed/routing/ambassador.md) {#tour-ambassador}

Services that call each other need retries, timeouts, circuit breaking, transport layer security (TLS) and metrics on those calls. In a library, that logic is written once per language and upgraded on each team's schedule. An ambassador is a proxy sharing the service's host and lifecycle. The service dials a local address and the proxy makes the network call, so the policy becomes configuration rather than a dependency in every build. Deployed as a [Sidecar](../patterns/distributed/routing/sidecar.md), it costs one proxy process per service instance and a local hop per call. With one language, a library is simpler.

**Runs as:** Istio, Dapr, Linkerd, Envoy.

### [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) {#tour-health-endpoint}

A call has to reach an instance that is working, so give the platform two cheap routes to poll. Liveness checks only the process, and when it keeps failing the orchestrator restarts the instance. Readiness asks whether the instance can serve requests, and when it keeps failing the load balancer stops routing to it. Check a shared dependency in readiness only if no request works without it, because its outage takes every instance out at once. Never check it in liveness, or the outage restarts them all.

**Runs as:** Kubernetes, Application Insights, Spring Boot Actuator, Application Load Balancer, AWS Elastic Load Balancing.

### [Service Discovery](../patterns/distributed/routing/service-discovery.md) {#tour-service-discovery}

The platform assigns instance addresses and a rolling deploy replaces them, so a configured host and port goes stale. A registry lists the instances it believes are healthy, and a caller asks for a service by name. On Kubernetes, a Service name already does this inside the cluster. The list can lag behind a crash, so each call still needs a timeout.

**Runs as:** Consul, Kubernetes Services and EndpointSlices, Envoy Endpoint Discovery Service, Netflix Eureka, Apache ZooKeeper.

### [Service Mesh](../patterns/distributed/routing/service-mesh.md) {#tour-service-mesh}

Put the traffic between services through proxies, one beside each instance or shared by several, and configure them centrally: that is a mesh. It can balance load on observed latency or outstanding requests, and route on path, host header or application programming interface (API) version. It can add bounded retries for calls that are safe to repeat, timeouts, circuit breaking and mutual transport layer security (TLS). It also reports request volume, latency and error rate. For [tracing](../patterns/distributed/resilience/distributed-tracing.md), each service must still forward the trace headers. The price is added latency, extra processes on the nodes, and a mesh configuration to operate. Load test before adopting.

**Runs as:** Istio, Linkerd, Consul, Cilium.

### [API Versioning](../patterns/distributed/routing/api-versioning.md) {#tour-api-versioning}

Services deploy on their own schedules, so a caller may be running against a contract older than the one you just shipped. Keep each interface change compatible where you can: add only optional fields, never repurpose them, and have consumers ignore what they do not recognise. When a change cannot be made compatible, run both versions side by side and route callers to the one they ask for. Each live version is more code to test, so publish an end date and keep the old one until its callers have moved. Skip this and services must be released together again.

**Runs as:** Kubernetes API, Stripe API, Azure Resource Manager, GitHub representational state transfer (REST) API.

### [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) {#tour-circuit-breaker}

A call can fail because the instance's node failed, its process crashed, or it is overwhelmed. [Retrying](../patterns/distributed/resilience/retry-backoff.md) a transient fault is right. Retrying a dependency that is down makes pending requests pile up, holding memory, threads and connections until your service fails as well. A breaker counts recent failures and, past a threshold, refuses calls at once. After a pause it lets a trial call test for recovery. Give each call a timeout, or a hung call is never counted, and decide what the caller gets while the breaker is open.

**Runs as:** opossum, AWS Step Functions + DynamoDB, Resilience4j, Envoy, Polly.

### [Bulkhead](../patterns/distributed/resilience/bulkhead.md) {#tour-bulkhead}

Give each dependency that can stall its own pool of threads or connections rather than letting every caller draw on one shared pool. A slow dependency then exhausts its own pool, and requests that never touch it keep being served. That fails if the pools share another limit, such as one database. Without separate pools, one slow dependency can become a [cascading failure](../hazards/cascading-failure.md) across services that had nothing to do with it. The price is capacity that sits idle in one pool while another is full.

**Runs as:** Resilience4j, Polly, Envoy, failsafe-go.

### [Correlation Identifier](../patterns/messaging/correlation-identifier.md) {#tour-correlation-identifier}

One user operation spans many services, so the logs of one service show only its own part. Assign an id when the request enters the system, at the gateway or in the first service. Pass it in a header on every call and message, and write it into every log line and span. If every hop copies it, a search for the id finds the whole trail, including a failure and the retry that succeeded after it.

**Runs as:** OpenTelemetry, AWS X-Ray, Jakarta Messaging, Application Insights, RabbitMQ.

### [Idempotency](../patterns/messaging/idempotency.md) {#tour-idempotency}

A retry is safe only when applying the operation twice has the effect of applying it once. POST and PATCH do not promise that, and the original call may have succeeded with the caller never seeing the response. Have the client create a unique key for each operation and send it on every attempt, including the first. The service stores the key, the effect and the result in one local transaction, so a crash cannot leave one without the others. A unique constraint on the key stops two simultaneous attempts from both running. A retry that finds the key gets the stored result back. For a call to another service, pass a key that is the same on each attempt, such as the client's key plus the step's name. Do not use a correlation identifier assigned at the edge: a client's retry gets a new one, and the operation runs twice. A message consumer uses as its key an id that the producer stored with the message. The broker's own id can change when the message is published again. Keep keys longer than any retry can take to arrive.

**Runs as:** Stripe API, Powertools for AWS Lambda, Kafka idempotent producer.

### [Event-Carried State Transfer](../patterns/messaging/event-carried-state-transfer.md) {#tour-event-carried-state-transfer}

Once data ownership is split, consumers still need other services' data. Put every field that consumers need inside the event, not only the changed ones, so each consumer keeps its own copy and reads it locally. Reads then survive the owner's outage. The price is a copy that lags, often by seconds, and an event contract that every consumer depends on. A decision that needs the latest value must still ask the owner.

**Runs as:** Apache Kafka log compaction, Kafka Streams GlobalKTable, Debezium Outbox Event Router.

### [Transactional Outbox](../patterns/distributed/coordination/outbox.md) {#tour-outbox}

A service that changes its own state and announces the change makes two writes that share no transaction. If the row commits and the publish fails, downstream services never learn. If the publish succeeds and the row rolls back, they act on something that did not happen. Write the event into an outbox table inside the same local commit. A relay publishes it afterwards and retries until the broker accepts it. The relay can crash after publishing and before marking the row sent, so it delivers at least once and consumers still need idempotency.

**Runs as:** Debezium, DynamoDB, Spring Modulith, MassTransit, DotNetCore.CAP.

### [Materialized View](../patterns/distributed/coordination/materialized-view.md) {#tour-materialized-view}

Calling another service for its data on every read is chatty and ties your availability to theirs. Subscribe to the owner's events instead and maintain a local table shaped for the query you run. The copy is behind the owner, which remains the source of truth. If each event carries every field you keep, store a version per key and drop any event older than the one applied. A late event then cannot overwrite newer state. To seed or rebuild the view, replay the owner's events or load a snapshot from the owner. Publish a schema for those events and store only the fields your context needs. At high volume the event flow can become the bottleneck, so aggregate or batch. Once the data is in local tables, a database's own materialized views can precompute joins and totals over it. Inside one service, the same read-model split is [CQRS](../patterns/architecture/cqrs.md).

**Runs as:** PostgreSQL, Amazon Redshift, ClickHouse, Azure Synapse, Oracle Database.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

Each row starts from a situation you can recognise in a design review.

| Your situation | Reach for | Because |
| --- | --- | --- |
| The caller needs each answer, and any failure should fail the whole operation | A synchronous call, with a [timeout](../patterns/distributed/resilience/timeout-deadline.md), a [breaker](../patterns/distributed/resilience/circuit-breaker.md) and a [bulkhead](../patterns/distributed/resilience/bulkhead.md) | Waiting is the point, so bound it and isolate each dependency |
| A service hard-codes addresses that go stale after each deploy | [Service Discovery](../patterns/distributed/routing/service-discovery.md), with [Health Endpoint](../patterns/distributed/resilience/health-endpoint.md) monitoring | Callers ask for a name instead of editing a list, and the health check removes failed instances after a short delay |
| Other services merely observe that something happened | A published event | The fourth subscriber is added without touching the publisher |
| The work must happen, but the caller should not wait for it | A queue with [competing consumers](../patterns/messaging/competing-consumers.md) | The queue levels the arrival rate onto workers running at their own pace; a message can arrive twice, so make the consumer [idempotent](../patterns/messaging/idempotency.md) |
| Clients would otherwise learn your topology and repeat your auth check | [API Gateway](../patterns/distributed/routing/api-gateway.md) | One address to publish, one place to enforce policy on client traffic |
| Mobile, web and partners each want a different payload | [Backend-for-Frontend](../patterns/distributed/routing/bff.md) | One shared contract usually fits each of them badly |
| Retries, mutual TLS and tracing are being rewritten once per language | [Ambassador](../patterns/distributed/routing/ambassador.md), then a [Service Mesh](../patterns/distributed/routing/service-mesh.md) | The policy becomes configuration, and a mesh manages it centrally for many services; each service must still forward the trace headers |
| A query or a call needs another service's data and must survive that service's outage, and data a few seconds old will do | [Event-Carried State Transfer](../patterns/messaging/event-carried-state-transfer.md), with the copy kept as a [materialized view](../patterns/distributed/coordination/materialized-view.md) | The events carry the data and the view stores it in the shape the query needs, so the consumer never calls back |
| A state change and its event must not diverge | [Outbox](../patterns/distributed/coordination/outbox.md) | Two writes with no shared transaction is a [dual write](../hazards/dual-write-inconsistency.md), and dual writes drift |
| An interface must change while older callers still use it | [API Versioning](../patterns/distributed/routing/api-versioning.md) | An optional field needs no new version if callers ignore unknown fields; a breaking change runs beside the old contract until its callers move |
| Nobody can trace one user operation across the service logs | [Correlation Identifier](../patterns/messaging/correlation-identifier.md) | Without a shared id, the logs of different services cannot be joined reliably |
| Two services call each other constantly and their APIs are chatty | Merge them, or move the boundary | Chattiness often signals that the split was drawn in the wrong place |

## Related areas
<!--meta block=siblings-->

- [Service Boundaries](./service-boundaries.md) — The half of the job that comes first: deciding where one service ends.
- [Architecture Styles](./architecture-styles.md) — Whether microservices is the right style for this subdomain at all.
- [API Design](./api-design.md) — Shaping and evolving the contracts these services publish to each other.
- [Resilience](./resilience.md) — Go there when the question is what to do once a dependency fails (retry, hedge, fallback, heartbeat); here the question is how services call each other.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Saga](../patterns/distributed/coordination/saga.md) — Compensates a failed step that spans services
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Retries transient faults at one layer of the call chain
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — Bounds every synchronous call between services
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — Workers drain queued work the caller does not wait for

<!-- relationships:end -->
