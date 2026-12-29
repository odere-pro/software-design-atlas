---
title: Distributed Tracing
description: "Follow one request across every service it touches, as a single timeline"
area: distributed-resilience
owner: Oleksandr Derechei
tags: [observability, latency]
status: stable
aliases: [tracing, spans, request tracing, trace context, distributed trace, OpenTelemetry, trace id, end-to-end tracing]
solves: [a page is slow and six services each say they were fast, we cannot tell which service the error actually started in, correlating log files by timestamp across services is how every incident begins, nobody knows which services a request really calls because the architecture diagram is out of date, the p99 spiked and we have no example of a request that was slow]
asks: [How do I see where the time goes when a single user click passes through many microservices?, Which technique draws a waterfall chart of all the calls between services made for a single click?, One click goes through many programs; how do I find out which of them is the slow one?, How do I propagate the traceparent header through message queues and thread pools so the parent-child tree does not break?]
---

# Distributed Tracing

Gives one request a single identity that travels with it across every service and queue it touches. Each unit of work is recorded against that identity. The result is a timeline showing where the time went and which hop failed. Logs and metrics alone rarely answer that once a request crosses a process boundary.

## What it is
<!--meta block=description-->

When a request crosses many services and runs slowly, no single log shows which step took the time. Distributed tracing records each unit of work as a span that carries a shared trace id and names its parent. The spans join into one tree showing the path of the request and the cost of each step. Each caller passes the trace id on to the next.

## Explained
<!--meta block=explain-->

Distributed tracing records one request's path through many services, so you can see which step took the time or failed. Each piece of work, such as an incoming request or a query, is saved as a span with a start, a duration and a status. Every span carries the same trace id and names the span that caused it, so the backend can rebuild the tree. Each caller puts the trace id and its own span id into the outgoing request, usually in the traceparent header. The callee continues from them. The first service also sets the sampled flag in traceparent and later services follow it, so the whole trace is kept or dropped together. Choose it over logs when no one can say which service owns a delay, since logs from different machines cannot be lined up reliably. Check two hops. In a message queue the id must travel in the message, and in a thread pool you often pass it by hand.

- **Volume.** Full tracing can write hundreds of gigabytes a day. Store a sample, plus the errors and slow traces a tail-based sampler finds.
- **Silent breaks.** One service that drops the id splits the trace in two, so check every hop.
- **Samples cannot count.** A sample cannot say how many requests were slow, so use metrics and put the trace id on them.

**Example.** A checkout takes 1.2 s. Its trace shows the order service at 1.18 s, inventory at 40 ms and payment at 1.05 s. Inside payment, one bank call takes 1.0 s. The slow hop is visible without reading five log files. Each request makes 20 spans of about 500 bytes, so 10 kilobytes. At 1,000 requests a second that is 10 megabytes a second, about 864 gigabytes a day. Keeping 1% at random brings it to 8.6 gigabytes. A fault that hits 1 request in 1,000 is then kept for only about 1 request in 100,000. To keep every error and slow trace, send all spans to a tail-based sampler.

## How it works
<!--meta block=structure-->

```mermaid caption="How do spans recorded in three separate processes become one timeline? Only because the identity was propagated in the request itself — export is out of band and unordered, so the trace id and the parent link are what rebuild the tree."
flowchart LR
    C["Client"]:::ext
    subgraph Prop["The context travels with the request"]
        G["Gateway"]
        S1["Orders service"]
        S2["Pricing service"]
    end
    Col["Collector"]
    B[("Trace backend")]
    C -->|"1 request, no trace context yet"| G
    G -->|"2 start a trace, send traceparent onward"| S1
    S1 -->|"3 read it, start a child span, pass it on"| S2
    G -.->|"4 export spans out of band"| Col
    S1 -.->|"4 export spans out of band"| Col
    S2 -.->|"4 export spans out of band"| Col
    Col -->|"5 spans reassemble by trace id"| B
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Where does a trace usually break? At the queue. An HTTP call carries context in a header for free; a message carries it only if the producer put it in the envelope and the consumer looked for it."
sequenceDiagram
    participant G as Gateway
    participant O as Orders
    participant P as Pricing
    participant Q as Queue
    participant W as Worker
    G->>O: traceparent trace=a1, parent=01
    O->>P: traceparent trace=a1, parent=02
    P-->>O: 120 ms
    O->>Q: publish, traceparent trace=a1, parent=02 in the envelope
    O-->>G: 140 ms
    Q->>W: consume, context read from the envelope
    Note over W: child of span 02, same trace a1
    Note over Q,W: without the envelope the async work starts a NEW trace
```

## Variations
<!--meta block=variations-->

- **Head-based sampling** — The first service decides whether to keep the trace and propagates that decision so every downstream service agrees. It is stateless, adds no collector state, and bounds spend predictably, so most systems start here. It decides before anything has happened, so a rare slow or failed request is dropped at the same rate as a routine one.
- **Tail-based sampling** — Spans are buffered until the trace completes, then kept or dropped based on what happened. Errors and long durations are kept, and most routine successes are dropped. It keeps the traces you would have chosen with hindsight, which is the whole point of having them. The buffer is a stateful component sized for peak trace throughput. It has to hold every span of a trace in one place, which limits how the collectors are deployed.
- **Forced sampling on interest** — A low baseline head rate, plus rules that keep every trace whose request looks suspicious when it arrives. A debug header from a support tool works at the head, because it is there before the work runs. An error status or a slow response is known only when the work ends, so these rules cannot catch it. To keep every such trace, use tail-based sampling with a head rate of 100%, because spans dropped at the head never reach the tail sampler. A decision to keep propagates, so a service that forces it keeps the trace from that service down. Hops upstream that already decided to drop stay missing, so put the trigger at the entry service.
- **Instrumentation at the [sidecar](../routing/sidecar.md) or [mesh](../routing/service-mesh.md)** — Each service's proxy creates a span for each network hop, with no tracing library in the service. The application must still copy the trace headers from each inbound request to its outbound calls, because the proxy cannot tie them together. One service that skips this breaks every trace through it. The proxy sees only what crosses the network, so the trace shows which call was slow and never which function inside it.
- **Exemplars linking metrics to traces** — A latency metric carries the trace id of one request in each bucket. A dashboard spike is then one click from an example. It requires the metrics pipeline and the tracing pipeline to agree on the identifier, and only helps for the requests that were sampled.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **The slow hop is visible directly**, instead of being inferred by comparing timestamps across log files that do not agree.
- **A failure shows where it started** rather than where it surfaced, which is usually several services apart.
- **The trace tree documents the real call graph**, including the dependency nobody remembered adding.
- **A standard propagation format** means services owned by other teams join the same trace without any agreement beyond the header.
- **Export is out of band**, so a tracing backend that is down costs visibility, not availability. This holds only if the exporter drops spans when its queue fills and does not block.

### Cons
<!--meta polarity=con-->

- **One service that does not propagate the context** breaks every trace that passes through it, and the break is silent.
- **Sampling is required**, so some traces you want to read will not exist.
- **Head-based sampling discards the outliers you most wanted**, because the decision is made before anything interesting happens.
- **Traces are a sample**, so they explain individual requests and cannot answer questions about totals.
- **Span attributes are a data-exfiltration surface** with none of the review a log statement usually gets.
- **A span name built from a request id** creates one operation per request, and the backend's indexes become the bottleneck.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A single user action** crosses more than two processes before an answer comes back.
- **Latency is the complaint** and nobody can say which hop owns it.
- **Services are owned by different teams**, so no one person can hold the whole call path in their head.
- **Failures surface far from where they start**, and incidents begin with a manual search through logs.

### Avoid when
<!--meta polarity=avoid-->

- **The system is one process**, where a profiler answers the same question with more detail and no infrastructure.
- **The question is how many**, how often or how much, which is what metrics are for.
- **Only some services can be instrumented**, because a trace with missing services can look complete, and readers then blame the wrong hop.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Find the slow hop in a slow checkout** — A checkout takes 1.2 s. The trace shows the order service at 1.18 s, inventory at 40 ms and payment at 1.05 s. Inside payment, one bank call takes 1.0 s. You fix the bank call first, without lining up five log files by hand.
- **Keep a small sample plus every error and slow trace** — Take 10 kilobytes a request and 1,000 requests a second. Full tracing then writes about 864 gigabytes a day. Keeping 1% cuts it to 8.6 gigabytes. Send every span to a tail-based sampler, and let it keep every error and slow trace plus 1% of the rest. A 1% head decision drops the failures before anyone knows they failed.
- **Carry the trace id inside each queued message** — The producer writes the trace id and its span id into the message. The consumer continues from them. The work behind the queue then joins the same tree.
- **Put the trace id on the latency metric** — Count slow requests with metrics. Let each latency bucket carry the trace id of one sampled request. A dashboard spike is then one click from a concrete example. Both pipelines must agree on the identifier, and only sampled requests can be linked.

### Bad
<!--meta polarity=bad-->

- **Chase a rare fault with head-based sampling alone** — The first service keeps 1% of traces before anything has happened. A fault that hits 1 request in 1,000 is then kept for only about 1 request in 100,000, the same rate as routine traffic. Most fault traces are dropped. To keep them, send every span to a tail-based sampler that keeps errors and slow traces.
- **Count slow requests from the traces** — A team reads the share of slow requests off the trace store. Traces are a sample, so the figure says nothing reliable about totals. Answer how many, how often and how much with metrics, and keep traces for explaining one request.
- **Name each span after the request id** — A span name built from a request id creates one operation per request. The backend indexes every name, so its indexes become the bottleneck. Name the span after the operation and put the request id in an attribute.
- **Rely on the mesh and skip copying headers** — The mesh proxy creates a span for each network hop. The team assumes tracing is done. The application never copies the trace headers from the inbound request to its outbound calls. The proxy cannot tie them together, so every trace through that service breaks.

## Use cases
<!--meta block=usecases-->

- **Latency with no owner** — Users report a slow action and every team says its service is fast. The trace shows which hop owns the delay, so the right team gets the ticket.
- **No one sees the whole call path** — Different teams own the services one request crosses, so nobody can hold the path in their head. A standard propagation header joins their spans into one trace. No team has to agree to anything beyond passing that header on.
- **Errors far from their cause** — An error surfaces in the front service but starts several services deeper. The trace shows where it started, so an incident does not begin with digging through logs.
- **Mapping the real call graph** — The trace tree shows which services a request actually touches. It exposes the dependency nobody remembered adding before it causes an outage.
- **Before you tune a path across services** — Measure which hop takes the time before rewriting anything. Effort then goes to the measured bottleneck, not the suspected one. Inside one process, use a profiler instead: it gives more detail with no infrastructure.
- **Work behind a queue** — A request hands work to a message queue and a consumer finishes it later. Without the context, the trace ends at the queue. A trace id and span id carried inside each message join the consumer's spans to the same timeline.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — propagate the context, including across the hop that usually loses it"
import { context, propagation, SpanStatusCode, trace } from "@opentelemetry/api";
const tracer = trace.getTracer("orders");

// INBOUND: continue the caller's trace if there is one, start a new one if not.
// Any service that speaks the same header format joins the trace; the header format is the only agreement needed to join.
app.use((req, res, next) => {
  const parent = propagation.extract(context.active(), req.headers);      // reads `traceparent`
  tracer.startActiveSpan(req.method, {}, parent, (span) => {
    // `close` also fires when the client leaves early. `finish` does not, so the span can stay open.
    res.on("close", () => {
      // Routing has run by now, unless the client left first. Name the span after the route TEMPLATE,
      // never the concrete path: `/orders/:id` is one operation, `/orders/8f2c...` is one per request
      // and overloads the backend index.
      span.updateName(`${req.method} ${req.route?.path ?? "unmatched"}`);
      if (res.headersSent) span.setAttribute("http.response.status_code", res.statusCode);
      // A span with no status counts as a success, so mark a 5xx and a response that was cut off.
      if (res.statusCode >= 500 || !res.writableFinished) span.setStatus({ code: SpanStatusCode.ERROR });
      span.end();
    });
    next();
  });
});
// OUTBOUND over HTTP: propagation.inject(context.active(), headers) writes `traceparent`.
// OUTBOUND over a QUEUE: the hop that breaks. No connection carries the context,
// so write it into the ENVELOPE and read it back out, or the asynchronous half
// of the work starts a brand-new, unrelated trace.
async function publishOrderPlaced(event: OrderPlaced) {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  await queue.publish({ body: event, headers: carrier });
}
async function onMessage(msg: Message) {
  // One message: the producer's context is the PARENT, so this work joins the same trace.
  // No headers: the extracted context is empty and a new trace starts. A batch of many
  // messages has no single parent: start a new trace with one `link` per message instead.
  const parent = propagation.extract(context.active(), msg.headers ?? {});
  // Return the promise, so the consumer acknowledges only after the work ends and sees a failure.
  return tracer.startActiveSpan("OrderPlaced process", {}, parent, async (span) => {
    try {
      await handle(msg.body);
    } catch (err) {
      span.recordException(err as Error);
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw err;
    } finally { span.end(); }
  });
}
```

## In the wild
<!--meta block=wild-->

- **OpenTelemetry** — Cloud Native Computing Foundation (CNCF) project; tracing stable since 2021. One API with client libraries, one export protocol, a collector for many backends. {#wild-opentelemetry}
- **W3C Trace Context** — W3C Recommendation since 2020; defines the `traceparent` and `tracestate` headers that services from different vendors read to join one trace. {#wild-w3c-trace-context}
- **Jaeger** — CNCF tracing backend; v2 (2024) is built on the OpenTelemetry Collector, v1 ended in 2025; serves sampling rates to services centrally. {#wild-jaeger}
- **Grafana Tempo** — open source since 2020; stores spans only in object storage such as S3, with no index database to run. {#wild-grafana-tempo}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Sampling rate and strategy** — What fraction of traces is kept and when that is decided. It sets both the storage bill and whether the trace you need during an incident exists at all. Work it out from the budget: stored spans per second = requests per second × spans per trace × rate. Pick the rate that fits storage, with room for the errors and slow traces you keep in full. Keeping those needs a tail-based sampler that receives every span, so set the head rate to 100% and apply the lower rate in that sampler.
- **Span naming** — What a span is called — the route template, never the concrete path. The cost of an id in a name is under Failure modes.
- **Attribute allowlist** — Which request data is attached to spans. Admit only attributes you would put in a log line.
- **Exporter batching and queue size** — How many spans buffer before export and what happens when the buffer fills. Dropping spans is correct; blocking the request path to export telemetry is not.
- **Tail-sampling buffer window** — How long a collector holds the spans of an unfinished trace. If it is shorter than your slowest request, the slow traces are decided before they are complete. Set it above the request timeout plus export delay. The OpenTelemetry Collector's tail-sampling processor waits 30 s by default (`decision_wait`). Buffer memory is about traces per second × window × spans per trace × span size. Every span of a trace must reach the same collector, so route by trace id.

### Signals to watch
<!--meta polarity=signal-->

- **Trace completeness** — The share of traces whose spans span the whole expected path. A drop names the service that stopped propagating context, which nothing else will tell you.
- **Span export drop rate** — Spans discarded because the exporter queue was full. Non-zero means the traces you are reading are missing parts of themselves.
- **Effective sampling rate** — Traces kept against traces started. It drifts from the configured value whenever a forced-sampling rule fires more than expected.
- **Distinct span names** — Operation cardinality in the backend. A sudden climb is almost always an id that leaked into a span name.
- **Backend ingest latency** — How long between a span ending and being queryable. During an incident this is the difference between a useful tool and one you gave up on.

### Failure modes under load
<!--meta polarity=failure-->

- **A trace that stops halfway** — One service does not propagate the context, so everything downstream forms a separate tree. The trace looks complete and simply ends, which reads as if the work finished there.
- **Async work becomes its own trace** — A message is published without the context in its envelope, so the consumer starts a fresh trace. The expensive half of the request becomes invisible to the half you are looking at.
- **The slow request was never sampled** — Head-based sampling discarded it before anything knew it would be slow. The outlier that caused the incident has no trace at all.
- **Cardinality explosion in span names** — Ids in operation names create one distinct operation per request. Backend queries then become too slow to use.
- **Telemetry back-pressures the request path** — An exporter configured to block instead of drop turns a slow tracing backend into slow requests. The tracing tool can then cause an outage.

### Readiness checklist
<!--meta polarity=check-->

- Context propagates on every hop, including queues and thread handoffs
- Span names use route templates, never concrete ids
- Export is asynchronous and drops rather than blocks when the buffer fills
- The sampling strategy keeps errors and slow requests, not only a flat fraction
- Trace ids appear on log lines, so a trace and its logs can be joined
- Span attributes are reviewed for sensitive data like any other log destination
- Trace completeness is monitored, so a service that stops propagating is caught
- Latency metrics carry exemplars, so a spike leads directly to a trace

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Twelve-Factor](../../../themes/twelve-factor.md) — Telemetry emitted, collected elsewhere {#fluency-twelve-factor}
- [Observability](../../../themes/observability.md) — Reassemble one request into a single timeline {#fluency-observability}
- [Health Modeling](../../../themes/health-modeling.md) — Explain a verdict once it turns amber {#fluency-health-modeling}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Service Mesh](../routing/service-mesh.md) — Mesh proxies start a span on every hop, but apps must still forward trace headers for the trace to join
- [Sidecar](../routing/sidecar.md) — A collector beside the application takes over backend settings, batching and retries; the application still creates spans and passes the context on
- [Health Endpoint Monitoring](./health-endpoint.md) — A probe says whether an instance is healthy; a trace says which hop made a request slow
- [Design for Operations](../../../principles/design-for-operations.md) — Traces are what operators read first in an incident
- [Routing Slip](../../messaging/routing-slip.md) — Follows one message hop by hop along its slip

**Enables**

- [Geode](../routing/geode.md) — Asynchronous multi-region request paths cannot be followed without it

**Requires**

- [Correlation Identifier](../../messaging/correlation-identifier.md) — A trace id carried over every hop is a correlation id, so the shared id comes first

**Prevents**

- [Premature Optimization](../../../hazards/premature-optimization.md) — Shows which call actually takes the time, so effort goes to the measured bottleneck
- [Leaky Abstraction](../../../hazards/leaky-abstraction.md) — Reveals the cost an abstraction's interface never mentions
- [Distributed Monolith](../../../hazards/distributed-monolith.md) — Shows long chains of synchronous calls between services, so you find the coupling to cut; tracing removes none itself

**Implemented by**

- [Observability Platform](../../../capabilities/observability-platform.md) — The trace store is available as a managed service. You still instrument your services and usually run the collector.

<!-- relationships:end -->
