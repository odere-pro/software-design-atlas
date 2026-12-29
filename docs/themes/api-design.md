---
title: API Design
description: "Shaping a boundary that clients you don't control can discover, evolve with, and safely retry"
area: themes-shaping
owner: Oleksandr Derechei
tags: [api-design, boundaries]
status: stable
aliases: [REST API design, web API design, public API design, API best practices]
asks: [How do I plan the endpoints of a service so outside developers can use it for years without breakage?, What is the practice of deciding what a web service promises to the outside developers who build on it?, What should I think about before I let other people's programs talk to mine?, "We are opening our HTTP endpoints to partners; how do versioning, idempotency keys, a gateway and throttling fit together?"]
---

# API Design

An API is a contract with clients you do not own and cannot redeploy. Design a boundary that callers can discover, that is hard to misuse, cheap to evolve and safe under retries. It must also fit each client, from a mobile app to an autonomous agent.

## The question
<!--meta block=description-->

A published API is a contract that callers you have never met build against, so every change risks breaking one of them. Can callers discover it without reading your source? Can it evolve without breaking them? Is a retry after a timeout safe? Does one shape fit a phone, a partner and an agent? The main levers are an API gateway, a backend per client, idempotency keys, rate limits and versioning.

## Explained
<!--meta block=explain-->

Designing an API means shaping a boundary that callers you do not control build against. Every field you publish is a promise you must keep. Put sign-in checks, limits and routing in one [API gateway](../patterns/distributed/routing/api-gateway.md), so each service need not build them. Each service still checks what the caller may read or change. Choose one shared API when your clients want about the same data; it or the gateway can join several calls into one. Choose a backend per client type (a small server for the mobile app, say) when clients need clearly different data. Removing or renaming a field, or changing its type or meaning, breaks callers. Run [versions](../patterns/distributed/routing/api-versioning.md) side by side; an added optional field rarely needs one. A write that times out may have happened. Make the client send a unique key, and have the server return the first result for a repeated key ([idempotency](../patterns/messaging/idempotency.md)). One busy caller can starve the rest, so cap each caller with a [rate limiter](../patterns/distributed/resilience/rate-limiter.md). It is often an allowance that refills at a fixed rate and permits short bursts.

- **Shared shape.** One API fits unlike clients badly and each extra backend means more code, so split only where clients need clearly different data.
- **Version overhead.** Each live version adds a full test run, so run few and set the move-by date from your slowest client's release cycle.
- **Key storage.** The server keeps each key to answer a repeat, so expire keys after your longest real retry, such as a day.
- **Refused callers.** Limits turn bursts into errors, so return a retry-after hint and size bursts to real clients.

**Example.** A bank app screen needs the balance, payments and offers: 3 shared API calls of 100 ms, 300 ms in sequence. The web app needs other data, so a mobile backend joins the 3 calls into one of 120 ms. If the app sends the 3 in parallel, this saves requests, not time. A payment times out at 5 s and the app retries. With no key, the customer can pay twice. With a key, kept 24 h, the repeat gets the first result, or a refusal while the first still runs. A partner may send 100 requests a second, burst 200. A script sending 200 a second uses up the burst in 2 s, then 100 a second pass.

## The trade-space
<!--meta block=tradespace-->

Most API-design decisions balance the same few pairs of goals. **Granularity**: fine-grained endpoints are flexible, but a mobile client pays for every round trip. Coarse-grained ones cut trips but couple callers to a bigger shape. **One interface or many**: a single shared API is simple to run but fits unlike clients badly. A backend per client type fits each but multiplies what you maintain. GraphQL is a third option: one API where each client names the fields it wants in one request. You must then limit the cost of a query, and you lose simple caching by URL. **Stability or change**: you can evolve a contract with versioning and tolerant readers (readers that ignore fields they do not know), not by freezing it.

Two more axes matter. The first is **request/response or streaming**: some answers are a long-lived flow, not one payload. Examples are progress events and a live feed. A flow needs longer timeouts, no response buffering, and often one server that keeps the connection. The second is **who the client is**: a human-driven app, a partner service, and an autonomous agent want different contracts. A partner's developers need a published description, such as an OpenAPI document (a machine-readable list of an HTTP API's calls). An agent needs operations it can list and understand at runtime. A Model Context Protocol (MCP) server lists its tools this way. A mobile app needs only the data its screens show.

None of these has one right answer, so decide for each boundary.

```mermaid caption="One shared API or a backend per client? The shared API drawn here joins no calls, so the phone makes 3 round trips a screen. A backend per client cuts that to 1 and adds a server for each client type."
flowchart LR
    subgraph One["One shared API"]
        M1["Mobile app"] -->|"3 calls, 300 ms in sequence"| A["Shared API, joins no calls"]
        A -->|"3 internal calls"| S1["Services"]
    end
    subgraph Many["Backend per client"]
        M2["Mobile app"] -->|"1 call, 120 ms"| B["Mobile backend"]
        W2["Web app"] -->|"1 call"| WB["Web backend"]
        B -->|"3 internal calls"| S2["Services"]
        WB -->|"its own calls"| S2
    end
```

## Patterns that shape the boundary
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [API Gateway](../patterns/distributed/routing/api-gateway.md) {#tour-api-gateway}

The one entry point for external clients. It checks who the caller is, applies rate limits, routes each request and can join several calls into one. Some gateways also carry streams and expose tools to agents. Each service must still check what the caller may read or change.

**Runs as:** Kong, Amazon API Gateway, AWS API Gateway, Azure API Management, Envoy Gateway.

### [Front Controller](../patterns/enterprise/front-controller.md) {#tour-front-controller}

Inside one application, one handler receives every request, runs the shared steps and calls the right controller. Your web framework may already have one. An API gateway does the same for many services.

**Runs as:** Spring MVC DispatcherServlet, Symfony, Laravel.

### [API Routing](../patterns/distributed/routing/api-routing.md) {#tour-api-routing}

Decide which part of a request picks the service. A path prefix gives callers one address, and teams one shared configuration to change carefully. A hostname gives each team its own name, and callers one more to remember. A header can carry versions, variants and canaries (small trial releases) on top of either, if clients can set it.

**Runs as:** NGINX, Amazon API Gateway, Envoy, Azure API Management, Kubernetes Gateway API.

### [Backend-for-Frontend](../patterns/distributed/routing/bff.md) {#tour-bff}

Each class of client, such as web, mobile, partner or AI agent, gets a backend shaped around the calls and payloads it needs. Each backend is one more service to run, so clients with similar needs should share one. An agent that can use your existing operations needs only tools on the gateway.

**Runs as:** SoundCloud, Netflix edge API, Next.js Route Handlers.

### [DTO](../patterns/enterprise/dto.md) {#tour-dto}

The shape of what goes over the wire. A separate transfer object keeps the API's payload apart from your internal domain models. You can then change a model and keep the contract, as long as you update the mapping between them.

**Runs as:** Protocol Buffers, MapStruct, Mapperly, NestJS.

### [Facade](../patterns/gof/structural/facade.md) {#tour-facade}

Inside one process, a facade is one simple interface that hides many collaborating classes. An API can do the same for your domain. Offer calls named after what the caller wants, such as "refund order", and hide the steps.

**Runs as:** Python requests, AWS SDK for Java S3 Transfer Manager, SLF4J.

### [Service Layer](../patterns/enterprise/service-layer.md) {#tour-service-layer}

The application operations that the API exposes, defined in one place and independent of the transport. The same use cases can then serve REST, a message or a gRPC method.

**Runs as:** Spring Framework, NestJS providers, ABP Framework application services.

### [Intercepting Validator](../patterns/security/intercepting-validator.md) {#tour-intercepting-validator}

Reject malformed or oversized requests before any business logic runs. A request that passes is not proven safe. Still use parameterized queries, and check in the service what the caller may do.

**Runs as:** Pydantic in FastAPI, AWS WAF, Hibernate Validator (Bean Validation), Azure Web Application Firewall, express-validator.

### [Idempotency](../patterns/messaging/idempotency.md) {#tour-idempotency}

This lets a client retry a timed-out write without doing it twice. Some operations are repeatable by nature, such as setting a value. For the others, the client sends the same key with each attempt. The server must claim the key in one atomic step, and the protection ends when the key expires. While the first attempt still runs, refuse the repeat, so the client tries again later with the same key.

**Runs as:** Stripe API, Powertools for AWS Lambda, Kafka idempotent producer.

### [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) {#tour-rate-limiter}

The limit stops one client, whether buggy, abusive or just popular, from starving the others. A token bucket (the refilling allowance above) is a common way to cap the average rate and still permit short bursts. With several server instances, keep the count in a shared store, or each instance grants the full limit.

**Runs as:** NGINX, AWS WAF, Envoy, API Gateway, Stripe API.

### [Pagination](../patterns/distributed/routing/pagination.md) {#tour-pagination}

A collection endpoint with no upper bound gets slower as the table grows. Return a bounded page and a way to ask for the next one. Offset paging still reads the rows it skips, so deep pages cost more. A cursor on an indexed column keeps the last page about as cheap as the first, but callers cannot jump to a page by number.

**Runs as:** Stripe API, GitHub representational state transfer (REST) API, Elasticsearch, Kubernetes API.

### [API Versioning](../patterns/distributed/routing/api-versioning.md) {#tour-api-versioning}

Run the old and new contracts side by side, so callers can move before the date you set. The version can sit in the path, the query, a header or the media type. That place decides how visible it is and how shared caches must be set up.

**Runs as:** Kubernetes API, Stripe API, Azure Resource Manager, GitHub representational state transfer (REST) API.

### [Asynchronous Request-Reply](../patterns/distributed/routing/async-request-reply.md) {#tour-async-request-reply}

Some operations take longer than the timeouts between you and the caller. Accept the request, return the address of a status resource, and do the work elsewhere. Put an idempotency key on the accepting request: if its reply is lost, a retry without a key starts the work twice.

**Runs as:** Google Cloud long-running operations, AWS Step Functions, Azure Resource Manager async operations, Azure Durable Functions, Amazon Textract.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Shape | Reach for |
| --- | --- | --- |
| One entry point that routes, authenticates, and throttles | Front door | [API Gateway](../patterns/distributed/routing/api-gateway.md) |
| To choose whether the path, hostname or header picks the service | Routing key | [API Routing](../patterns/distributed/routing/api-routing.md) |
| The same steps run on every request inside one application | One handler | [Front Controller](../patterns/enterprise/front-controller.md) |
| Each client type to get calls shaped for its screens | Per-client | [Backend-for-Frontend](../patterns/distributed/routing/bff.md) |
| A payload contract you can evolve without leaking internals | Contract | [DTO](../patterns/enterprise/dto.md) over a [Service Layer](../patterns/enterprise/service-layer.md) |
| Writes that survive a timeout-and-retry unharmed | Safe retry | [Idempotency](../patterns/messaging/idempotency.md) |
| To keep one caller from overwhelming the backend | Throttle | [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) |
| A long-lived flow, or existing operations that an agent can discover | Streaming / agent | [API Gateway](../patterns/distributed/routing/api-gateway.md) (the Streaming Gateway and Agent-Facing Gateway variations) |
| A list endpoint that grows without bound | Bounded reads | [Pagination](../patterns/distributed/routing/pagination.md) |
| Work that outlives a connection | Return a status address | [Asynchronous Request-Reply](../patterns/distributed/routing/async-request-reply.md) |
| To remove or rename a field, or change its type or meaning, while live callers depend on it | Versioned contract | [API Versioning](../patterns/distributed/routing/api-versioning.md) |
| To reject malformed input before your handlers run | Edge check | [Intercepting Validator](../patterns/security/intercepting-validator.md) |

## Related areas
<!--meta block=siblings-->

- [Auth & Access](./auth-and-access.md) — Who may call the API and what they're allowed to do at the boundary.
- [Resilience](./resilience.md) — Timeouts, retries, and idempotency that keep the API dependable under failure.
- [Performance](./performance.md) — Caching and load balancing that decide how the boundary scales and how fast it answers.
- [Scalability](./scalability.md) — Growing the capacity behind the API as callers and load multiply.
- [Streaming](./streaming.md) — When the response isn't one payload but an unbounded flow the API must carry.
- [Long-Running Tasks](./long-running-tasks.md) — The queue, worker and redelivery mechanics behind an accepted request; this page covers the status-resource contract the caller sees.
