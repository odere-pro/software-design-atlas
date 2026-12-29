---
title: Observability
description: Knowing what a running system is actually doing
area: themes-operating
owner: Oleksandr Derechei
tags: [observability, maintainability]
status: stable
aliases: [o11y, telemetry, distributed tracing, logging and metrics, three pillars of observability]
asks: [How do I instrument my services so I can answer questions about production that nobody thought of in advance?, "What is the practice of recording logs, metrics and traces together so engineers can explain unexpected behavior in production?", How can I see what is going on inside my app while people are using it?, "How do I link histogram exemplars, structured logs and sampled traces while keeping label cardinality and retention costs under control?"]
---

# Observability

A distributed system can fail in ways no single developer can reproduce on a laptop. Observability means you can infer a system's internal state from what it emits: logs, metrics and traces. Whoever is on call can then find the cause instead of guessing.

## The question
<!--meta block=description-->

Observability starts from one problem. Something is slow or failing for some users, and you do not know which service or code path is to blame. In a system of dozens of services you cannot attach a debugger, because the request has already crossed process and network boundaries. You can only answer what happened afterwards if you recorded it beforehand: structured logs, metrics and traces that link to each other.

## Explained
<!--meta block=explain-->

Observability means recording what a running system does, in a form you can query afterwards, so you can answer questions nobody planned for. You rely on three records. Logs are detailed event lines. Metrics are cheap counts and timings with no view of one request. [Traces](../patterns/distributed/resilience/distributed-tracing.md) follow one request through every service. The trace id on every log line, a shared [correlation id](../patterns/messaging/correlation-identifier.md), joins logs to traces. An exemplar, one trace id kept beside a histogram bucket, links a metric to a trace. Monitoring watches for failures you predicted, and observability also covers the ones you did not. Recording is never free, so at high volume you sample traces. Deciding up front to keep a small fixed share (head-based sampling) is cheap, but the request that failed at 3am is probably not kept. Deciding after a wait, and keeping slow or failed traces (tail-based sampling), finds it. Its spans, the timed steps of a trace, must arrive before the wait ends.

- **Storage and money.** Sample traces, and cap labels: a metric's series count can reach the product of its labels' value counts.
- **Tail-based sampling holds memory.** Set the sampler's wait above request timeout plus export delay. Size the buffer as request rate times wait, plus spike headroom.
- **Secrets leak into logs and traces.** Redact both, with a [secure logger](../patterns/security/secure-logger.md) for logs. Allow only named fields: a banned-fields list misses new secrets.
- **Retention differs by record.** Set each type's retention by how long after an incident you still investigate. Audit logs often follow a compliance rule.

**Example.** A service takes 500 requests a second and each trace is 5 kilobytes (KB). Keeping all traces writes 2.5 megabytes (MB) a second, about 216 gigabytes (GB) a day. Keeping 1 in 100 up front writes about 2.2 GB a day, but a failing request has a 99% chance of being missing. Assume 2% of requests are slow or failed. Keeping only those writes about 4.3 GB a day and keeps the bad ones, if every span of a trace reaches one collector in time. The cost is memory. If the collector waits 30 s before it decides, about 15,000 traces, 75 MB, sit in its buffer.

## The trade-space
<!--meta block=tradespace-->

Instrumentation costs whether or not you ever need it: CPU to collect, network to ship and storage to retain. A metric also costs money for every unique combination of its label values, its cardinality. So keep unbounded values such as user id or URL in logs and traces, with secrets redacted, not in metric labels.

**Head-based sampling** at a low rate is cheap but drops most failed requests. **Tail-based sampling** can keep them. It pays in shipping every span, in buffer memory and in routing a trace's spans to one sampler. Count requests and errors before sampling, so dashboards stay true while traces are thinned. The [Metrics & Monitoring](../designs/metrics-monitoring.md) case study works through the metrics side.

The levers cost too. A liveness check that calls a shared dependency fails on every instance when that dependency breaks, so the platform restarts the whole fleet. Let liveness test only the process itself. A wire tap adds channel load and copies payloads that need redaction.

```mermaid caption="Which traces do you keep?"
flowchart TB
    P{"Can you afford to store every trace?"}
    P -->|"yes"| C["Keep all: complete, highest storage and ingest cost"]
    P -->|"no"| Q{"Can you ship every span to one sampler per trace, and pay for its buffer?"}
    Q -->|"yes"| T["Tail-based: wait, then keep errors and slow traces"]
    Q -->|"no"| H["Head-based: cheap, but may drop the one request that broke"]
```

## Patterns that implement the choice
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) {#tour-health-endpoint}

An endpoint made for machines gives load balancers, orchestrators and on-call engineers a cheap signal to poll before users report errors. Answer two questions separately: liveness, should this copy be restarted, and readiness, should it get traffic now. A pass covers only what the check tests, so keep watching user-facing errors.

**Runs as:** Kubernetes, Application Insights, Spring Boot Actuator, Application Load Balancer, AWS Elastic Load Balancing.

### [Correlation Identifier](../patterns/messaging/correlation-identifier.md) {#tour-correlation-identifier}

A single id is created at the first service and copied through every downstream call. With the id on each log line, one search finds a request's lines in all services. One hop that drops the id breaks the chain. Distributed tracing builds on the same idea.

**Runs as:** OpenTelemetry, AWS X-Ray, Jakarta Messaging, Application Insights, RabbitMQ.

### [Wire Tap](../patterns/messaging/wire-tap.md) {#tour-wire-tap}

Copying messages off a channel to an inspection point shows what is flowing between services without a change to the producer or consumer. A failed tap looks like quiet traffic, so alert on its lag and on missing copies.

**Runs as:** Envoy request mirroring, AWS Step Functions, nginx mirror module, Amazon EventBridge, Apache Camel wireTap().

### [Secure Logger](../patterns/security/secure-logger.md) {#tour-secure-logger}

Detailed logs can leak credentials, tokens or personally identifiable information (PII). A secure logger, in the application or in the log pipeline, masks sensitive fields before they are stored. An allowlist masks every field that it does not name; a denylist misses a new one. A cloud provider's audit trail adds the record of who changed what in the cloud account.

**Runs as:** AWS CloudTrail, Pino (redact option), Azure activity log, OpenTelemetry Collector redaction processor, Cloud Audit Logs.

### [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) {#tour-circuit-breaker}

A circuit breaker already counts the failed calls to one dependency, so its state is a useful signal once you export it as a metric. An open breaker says that this caller's recent calls failed or were too slow. It does not say why: the cause can be the dependency, the network or the caller's own timeout.

**Runs as:** opossum, AWS Step Functions + DynamoDB, Resilience4j, Envoy, Polly.

### [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) {#tour-distributed-tracing}

This step answers "which of these six services was slow". Each instrumented unit of work becomes a span. It carries a shared trace id and a link to the span that caused it, so the backend can rebuild the request's path. Metrics say how many requests were slow; a trace shows where one of them spent its time. An exemplar on the metric leads to that trace, if sampling kept it.

**Runs as:** OpenTelemetry, AWS X-Ray, W3C Trace Context, Application Insights, Jaeger.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Signal | Reach for |
| --- | --- | --- |
| A cheap way to know whether to restart an instance, or to stop sending it traffic | Liveness / readiness | [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) |
| To find one request's log lines in every service it touches | Traceability | [Correlation Identifier](../patterns/messaging/correlation-identifier.md) |
| Visibility into message traffic without touching producer or consumer | Passive inspection | [Wire Tap](../patterns/messaging/wire-tap.md) |
| Detailed logs with secrets masked | Safe logging | [Secure Logger](../patterns/security/secure-logger.md) |
| A signal that calls to one dependency are failing | Failure signal | [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) |
| To see which hop made one request slow | Latency attribution | [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) |

## Related areas
<!--meta block=siblings-->

- [Resilience](./resilience.md) — Retries, timeouts and circuit breakers, which act on a failure; this page covers how to see that they acted.
- [Performance](./performance.md) — How to make a slow path faster, once the latency histograms and traces from this page show which path it is.
- [Streaming](./streaming.md) — How a pipeline handles overload and crashes; to watch the [message flow](./message-flow.md) between services, use the tracing and wire tap here.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Metrics & Monitoring](../designs/metrics-monitoring.md) — Metrics are the cheap, pre-aggregated record; the case study works through ingesting and alerting on them.
- [Twelve-Factor](./twelve-factor.md) — Disposable processes must emit streams for others to collect.
- [Design for Operations](../principles/design-for-operations.md) — Observability is how operators see a running system: the telemetry that tells them whether it is healthy and what changed.

<!-- relationships:end -->
