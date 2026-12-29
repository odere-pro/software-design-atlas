---
title: Health Modeling
description: Turning a wall of metrics into one answer a router and an operator can act on
area: themes-operating
owner: Oleksandr Derechei
tags: [observability, availability]
status: stable
aliases: [health rollup, service health score, composite health check, health scoring]
asks: ["How do I combine many monitoring signals into a single healthy, degraded or failing status for each user flow?", What is it called when you define what good and bad mean for a system and compute one verdict?, "We have hundreds of graphs, so how do I tell if the whole thing is okay right now?", How do I add hysteresis to a region's status so global failover does not flap on brief error bursts?]
---

# Health Modeling

How raw telemetry becomes one verdict per user flow: healthy, degraded or failing. A router and an operator can act on it without reading a dashboard.

## The question
<!--meta block=description-->

A well-instrumented system emits thousands of numbers and still cannot say whether the product works, for whom, or whether traffic should keep coming here. A health model states what healthy, degraded and failing mean for each user-facing flow and rolls them into one verdict. A router can act on that verdict automatically, and an alert on it should mean that users are affected, not that a metric moved.

## Explained
<!--meta block=explain-->

A health model is a written rule that turns thousands of metrics into one answer per user-facing flow: healthy, degraded or failing. A degraded flow still works but misses its target, so its region keeps its traffic and an alert goes out. The rule then rolls the flows up into one verdict for each region. A router can stop sending traffic to a failing region on its own. The trade that decides the design is fast against stable. A short window and a tight threshold catch a real failure in seconds but also change the verdict on a short burst of errors. A flipping verdict often costs more than a slow one, because traffic bounces between regions. Choose stable when moving traffic is expensive.

- **Slow detection.** A longer window serves errors until enough bad checks confirm, so size it by what a needless move costs.
- **Probe load.** A global router probes from many locations, so compute the verdict on a timer and serve it from memory. Its age delays detection.
- **Lost evidence.** Evidence disappears with disposable machines, so write telemetry somewhere that outlives them.
- **Flapping.** A blip bounces traffic between regions, so add hysteresis: recover only below a lower error rate than the one that turned it failing.

**Example.** Each region checks its checkout flow every 20 s. The flow turns degraded after 3 checks in a row above 1% errors and failing after 3 above 10%. It leaves failing after 3 below 5%. Once the region is drained, synthetic requests supply those readings. At 1,000 requests a second, a 20 s blip with 40% errors changes nothing. A total outage is called after 40 to 60 s, so up to 60,000 requests fail, plus those during the router's drain time. Flipping on the first bad check would save 40,000 of them. But each blip would then move the region's traffic onto its neighbours. Keep the window if needless moves between two outages cost more than 40,000 failed requests.

## The tradespace
<!--meta block=tradespace-->

The first trade is between a verdict that is easy to trust and one that is easy to explain. A model that checks a few dependencies is cheap and fast but can be wrong both ways. It reads healthy while an unprobed feature is broken, and unhealthy when one non-critical check times out. A model that considers every measure tends to be slower and harder to explain. When it turns red, nobody can say why unless the verdict names the input.

The second is between reacting quickly and stably. Longer windows and hysteresis buy stability at the cost of serving errors for the window. Rolling flows up into one verdict is a trade too. Taking the worst flow pages people over a non-critical one; counting only critical flows can hide a failing one. The figure takes the middle way.

The third is what the verdict may depend on. Checking a dependency directly gives a clear answer but makes its slowness yours, so a merely slow store can report you as down. If every region checks the same shared dependency, one failure marks all of them failing, and moving traffic cannot help. So let only what the region owns fail its verdict. Leave errors from a shared dependency out of the error rate, and send an alert for them instead. Let the router fail open (keep sending traffic anyway) when every region reads failing, as Azure Front Door and Amazon Route 53 do. Inferring health from live traffic costs little extra but says little when traffic is low. Add a synthetic check (a scripted request) then.

**A verdict that no router, alert or person acts on is only a dashboard.**

```mermaid caption="How do many signals become one verdict that a router can act on?"
flowchart LR
    B["Breaker states"] -->|"failed dependency the region owns"| F1["Checkout: healthy, degraded or failing"]
    T["Live traffic and synthetic checks"] -->|"errors with no shared cause, 3 windows in a row"| F1
    T -->|"errors with no shared cause, 3 windows in a row"| F2["Search: healthy, degraded or failing"]
    Q["Queue lag and message age"] -->|"consumers fall behind"| F1
    F1 -->|"critical: can fail the region"| R["Region verdict, recomputed on a timer"]
    F2 -->|"non-critical: degrades it at most"| R
    R -->|"served from memory by the health endpoint"| G{"Router: every region failing?"}
    G -->|"No"| D["Drain the failing regions"]
    G -->|"Yes: fail open"| O["Keep sending traffic everywhere"]
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) {#tour-health-endpoint}

The router reads the verdict here. The endpoint reports the rolled-up verdict, not only that the process is alive. A global router can then stop sending traffic to a failing region before anybody acts. Keep it separate from each instance's readiness check, or one failing flow takes every instance out at once. Many routers read only pass or fail, so a degraded region must still answer pass.

**Runs as:** Kubernetes, Application Insights, Spring Boot Actuator, Application Load Balancer, AWS Elastic Load Balancing.

### [In-Process Cache](../patterns/caching/in-process-cache.md) {#tour-in-process-cache}

Each edge location of a global router probes independently. If the endpoint checks its dependencies on each request, a low-traffic service can spend more on probes than on real traffic. Compute the verdict on a timer and serve it from memory. That delays detection and caps the load at one evaluation per tick on each instance. Report failing if the timer stops, or an old healthy answer stays.

**Runs as:** Caffeine, Microsoft HybridCache, Ehcache.

### [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) {#tour-circuit-breaker}

Breaker state is a cheap input because the breaker has already judged. Open means that recent calls to this dependency failed often enough to trip it. The state is usually per instance, and it stays open after the dependency recovers until trial calls succeed. So roll up breakers across instances, and expect the verdict to recover that much later.

**Runs as:** opossum, AWS Step Functions + DynamoDB, Resilience4j, Envoy, Polly.

### [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) {#tour-distributed-tracing}

The model says a flow is degraded; a trace of a slow request says which hop in that flow spent the time. This works only if each service in the flow passes the trace id on and sampling kept a slow request. The verdict is then where diagnosis starts.

**Runs as:** OpenTelemetry, AWS X-Ray, W3C Trace Context, Application Insights, Jaeger.

### [Wire Tap](../patterns/messaging/wire-tap.md) {#tour-wire-tap}

The usual health signals for an asynchronous path are consumer lag and the age of the oldest message. They show a consumer that falls behind. A producer that stops leaves the lag at zero, so watch the arrival rate too. Copying messages to an inspection point shows whether the messages that enter the channel are well formed. It does not show what the receiver did with them.

**Runs as:** Envoy request mirroring, AWS Step Functions, nginx mirror module, Amazon EventBridge, Apache Camel wireTap().

### [Secure Logger](../patterns/security/secure-logger.md) {#tour-secure-logger}

A model can use only what the system is allowed to record. One reason to log little is the fear of putting credentials or personal data in a log store. Redacting at the point of writing lowers that risk, as far as the rules cover the fields. An allowlist is safer than a denylist, because it masks a field that nobody listed.

**Runs as:** AWS CloudTrail, Pino (redact option), Azure activity log, OpenTelemetry Collector redaction processor, Cloud Audit Logs.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If you need… | Move | Reach for |
| --- | --- | --- |
| A verdict something else can route on | Publish it | [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) |
| Health checks not to outweigh real traffic | Compute on a timer | [In-Process Cache](../patterns/caching/in-process-cache.md) |
| The verdict to name which dependency is failing | Reuse breaker state | [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) |
| To find which hop made a flow slow | Follow the request | [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) |
| To see whether queued messages are well formed when lag looks normal | Copy the messages | [Wire Tap](../patterns/messaging/wire-tap.md) |
| To log more with less risk of leaking secrets | Redact on write | [Secure Logger](../patterns/security/secure-logger.md) |

## Related areas
<!--meta block=siblings-->

- [Observability](./observability.md) — Collecting the raw signals. This theme is the layer above: deciding what they mean and reducing them to one answer.
- [Global Traffic & Ingress](./global-traffic-and-ingress.md) — The main consumer of the verdict — a router that acts on it turns a regional failure into a routing event.
- [Continuous Validation](./continuous-validation.md) — Injecting a fault is how you find out whether the model would have noticed.
- [Resilience](./resilience.md) — The mechanisms whose state the model reads. The model should show when they act.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Global Traffic & Ingress](./global-traffic-and-ingress.md) — Supplies the verdict a router acts on, and the rule for failing open when every region reads failing.
- [Continuous Validation](./continuous-validation.md) — Injecting a fault shows whether the model would have noticed.
- [Twelve-Factor](./twelve-factor.md) — The readiness check there judges one instance; this page's verdict judges a region.
- [Design for Self-Healing](../principles/self-healing.md) — The verdict lets a router pull a failing region without an operator.
- [Operating a Live System](./operating-a-live-system.md) — Operating a live system acts on the health signals this page supplies.

<!-- relationships:end -->
