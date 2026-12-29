---
title: Observability Platform
description: "Logs, metrics and traces as managed services, and what drives the bill for them"
area: capabilities
owner: Oleksandr Derechei
tags: [observability, decoupling, cloud]
status: stable
aliases: [monitoring, logging, APM, telemetry, OpenTelemetry, log aggregation, distributed tracing platform, metrics and alerting, observability stack]
solves: [our logging bill is bigger than the compute that produces the logs, we have three consoles and no way to correlate an incident across them, I need to know which customer was affected and the metric cannot tell me, nobody can say how long we keep logs or why that number was chosen, moving clouds means rewriting every dashboard and alert we have]
asks: ["How do I choose between my cloud provider's built-in tools and a hosted vendor for storing logs, metrics and traces?", "What do CloudWatch, Azure Monitor and Google Cloud's operations tools each offer, and how is each one priced?", "What can I rent to see what my app is doing, and why does it cost so much?", High-cardinality labels and debug lines are inflating our ingestion charges; should we sample in the collector or self-host the stores?]
---

# Observability Platform

The managed side of knowing what your system is doing. It takes your logs, metrics and traces, queries them and alerts on them. The bill follows how much telemetry you emit.

## What it is
<!--meta block=description-->

Every cloud sells three stores, plus dashboards and alert rules that read them. A log store searches events, a metric store aggregates numbers over time, and a trace store shows one request's whole path. An agent in your workloads feeds the stores. Most stores bill by volume ingested and kept. Some metric stores bill per combination of label values, so a new label can add cost. The collection layer is the portable part; the stores are what you rent.
## Explained
<!--meta block=explain-->

An observability platform stores three kinds of evidence about your running system. They are logs (searchable events), metrics (numbers over time) and traces (one request's path, made of spans, one per hop). Dashboards and alerts read them. Take the provider's own stack by default. There are two reasons to move off it: the bill and a second cloud. One way out is a store that you run, with its servers, replicas, storage and on-call work counted in the cost. The other is a hosted vendor that runs the stores for you. The bill grows with your traffic and with how much telemetry each request emits. You pay for volume ingested, volume kept and often each query. Some metric stores charge instead for each series. A series is one combination of label values.

- **Log queries and console dashboards do not port** List the queries and panels that you use, and budget time to rebuild each one by hand.
- **One shared retention period must be as long as your strictest rule** You then keep every signal that long, so set retention per signal.
- **Ingested spans are usually already billed** Drop them in your own collector. Sample at request start, or after the trace ends to keep errors.

**Example.** Your service takes 500 requests a second, and a debug line of 1 KB is logged on each. That is 500 KB a second, or 43.2 gigabytes (GB) a day. At an illustrative 0.50 dollars per GB ingested, one forgotten line costs 21.60 dollars a day, about 650 a month, and no user notices. The first fix is to delete the line, or drop debug level in your collector. For request logs you do need, keeping 1 request in 10, decided at its start, cuts the same volume to 2.16 dollars a day. That start decision cannot know which requests will fail. So log every failed request as well, at extra cost.

## The capabilities
<!--meta block=capabilities-->

- **Log aggregation and search** — A store that accepts arbitrary events from every workload and lets you search across all of them at once. Of the three stores, it is the best one for a question you did not anticipate. That makes it the most useful during an incident and the most expensive to keep.
- **Time-series metric store** — Numeric series identified by name and a set of labels, stored as compact numbers so a year of data stays small. This store is cheap to keep and to query over long windows. It holds aggregated numbers, so it cannot tell you which request or customer caused a value. Every label you add to fix that multiplies the number of series you store, and some providers charge for each series.
- **Distributed trace collection** — Spans from each service, joined by a propagated id into one tree per request. Latency is then attributable to a hop rather than to a system. Traces are usually sampled, because the cost grows with every span you keep. The sampling decision is normally made at the start of the request so a trace is whole or absent rather than partial.
- **Alert rules and routing** — A rule evaluated continuously against one of the stores, and the delivery path behind it. That path turns a firing rule into a page, a ticket or a message. Teams often neglect the routing: an alert with no owner and no escalation goes to a channel that nobody reads.
- **Dashboards** — Saved queries arranged for a person to read under pressure. Build them before the incident. During an incident, it is faster to run a query by hand than to build a dashboard for it.
- **Telemetry collection agent** — The process that gathers telemetry from workloads and forwards it to the stores. On the way through, it usually adds batching, retry, redaction and sampling. This layer controls cost. The provider cannot bill you for telemetry that you never send, so drop or aggregate it here.
- **Synthetic checks** — A probe run from outside your system on a schedule, exercising a URL or a whole scripted journey. Its results still arrive when the system has failed so badly that it sends no telemetry. It also covers a path no real user took in the last five minutes.
- **Long-term retention and archive** — A cheaper tier for telemetry you must keep but rarely read. Query there is usually slower or more limited, and often adds a per-scan charge on top of the per-gigabyte-month one. Keeping audit logs in the fast tier, beside the logs you read each day, is a common waste of money.
- **Metrics computed from logs** — A rule that extracts a counter or a distribution out of matching log lines. The rule produces a number you can alert on cheaply, from events you may not keep. Use it when an application that you cannot change writes a value to its log but does not emit it as a metric.
- **Fault injection experiments** — A managed service that slows, fails or kills a dependency on a schedule you set. On some providers an alarm can stop the run; on others you stop it yourself. Run it against a system you have already watched, or you learn nothing from the result.
- **Hosted third-party backend** — One vendor, not your cloud provider, stores the logs, metrics and traces that you send it from any cloud. Choose it when the bill or a second cloud makes you leave the provider's own stack, and your team cannot run the stores itself. The vendor holds your telemetry and sends its own bill.

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS | Azure | Google Cloud | Open source |
| --- | --- | --- | --- | --- |
| Log aggregation and search | Amazon CloudWatch Logs | Azure Monitor Logs (Log Analytics) | Cloud Logging | OpenSearch, Grafana Loki |
| Time-series metric store | CloudWatch metrics; Amazon Managed Service for Prometheus | Azure Monitor Metrics; Azure Monitor managed service for Prometheus | Cloud Monitoring; Google Cloud Managed Service for Prometheus | Prometheus, VictoriaMetrics |
| Distributed trace collection | AWS X-Ray | Application Insights | Cloud Trace | Jaeger, Grafana Tempo |
| Alert rules and routing | CloudWatch alarms, with Amazon SNS for routing | Azure Monitor alerts, with action groups for routing | Cloud Monitoring alerting policies, with notification channels | Prometheus for rules; Alertmanager for routing |
| Dashboards | CloudWatch dashboards; Amazon Managed Grafana | Azure Monitor workbooks and dashboards; Azure Managed Grafana | Cloud Monitoring dashboards | Grafana |
| Telemetry collection agent | CloudWatch agent; AWS Distro for OpenTelemetry | Azure Monitor Agent, for logs and metrics of a machine; Microsoft OpenTelemetry Distro, inside the application (for Java, the older Azure Monitor OpenTelemetry Distro) | Ops Agent, for virtual machines; Google-Built OpenTelemetry Collector | OpenTelemetry Collector, Fluent Bit, Vector |
| Synthetic checks | CloudWatch Synthetics | Application Insights standard availability tests (single request); no managed scheduled check for a scripted journey | Cloud Monitoring uptime checks (single request); synthetic monitors (scripted) | Prometheus Blackbox Exporter (single probes); Grafana k6 (scripted journeys), on a schedule you set up |
| Long-term retention and archive | CloudWatch Logs Intelligent Tiering (off by default); CloudWatch Logs subscription to Amazon S3 through Data Firehose | Azure Monitor Logs long-term retention; export to Storage | Cloud Logging sink to Cloud Storage | Thanos for metrics; Grafana Loki on object storage for logs |
| Metrics computed from logs | CloudWatch metric filters | Azure Monitor Logs summary rules (a log table, not a metric) | Cloud Logging log-based metrics | Grafana Loki recording rules |
| Fault injection experiments | AWS Fault Injection Service | Azure Chaos Studio | Google Cloud Fault Injection Testing (Preview) | Chaos Mesh, LitmusChaos |
| Hosted third-party backend | Datadog, Grafana Cloud | Datadog, Grafana Cloud | Datadog, Grafana Cloud | Grafana with Loki, Prometheus and Tempo, which you run yourself (not hosted) |

## Choosing
<!--meta block=choosing-->

Start with the provider's own stack, and treat it as a default, not as the winner of a comparison. Metrics from the platform's own services arrive with little setup, its identity system controls access, and you run no store. You must still switch on some service logs, and a virtual machine usually needs an agent to send its own logs. Most systems need no other stack. The reason to look further is almost never a missing feature.

Two reasons to leave the provider's observability stack cover most cases. Either **the bill has become the problem**, or **your workloads are not all in one place**. With workloads in two clouds, a single backend beats a console for each provider, because one query can follow a request across the clouds.

For both reasons you can choose between two kinds of backend:

- **A store you run yourself** can cost less. Count its servers, replicas and storage before you compare. Your team must then be on call for it.
- **A hosted vendor**, such as Datadog or Grafana Cloud, runs the stores for you and collects from all three clouds. Choose it when your team cannot take on another on-call rotation. It is not always cheaper. Each vendor has its own billing units, such as hosts, gigabytes and metric series, so estimate the price with your own volumes. Your telemetry also goes to another company, so check where it is stored, and redact it before you send it.

With either kind of backend, telemetry that leaves a cloud over the internet usually adds that cloud's data transfer charge.

Split the decision by store rather than taking a stack whole, because the three have different economics. Metrics are the usual first thing to move: the data is small and the query engine is mature, so a mistake is cheap. Traces come second. Sampling often cuts their volume enough for a small deployment, but you must settle that sampling in your collector first. If you run the stores yourself, logs usually move last, because operating a searchable log store at volume is hard. If that store falls behind, you lose events in the incident for which you need them.

Moving metrics does not lower the log bill. If that bill is your reason to leave, first cut log volume and retention. Then plan the log move.

Whatever you choose, **instrument with OpenTelemetry, the vendor-neutral standard, and collect through an OpenTelemetry Collector you control**. You must run and scale that collector, but a backend change becomes a pipeline edit, not an edit to every service. It also lets you test a migration: run both backends in parallel for a month and cut over when the dashboards agree. Keep the old store readable for older history.

Make two decisions on day one, not when the bill arrives. First, set retention per signal: debug logs for days, request logs for weeks, the handful of metrics behind your service objectives for years. The built-in metric stores set their own limit: 93 days for Azure platform metrics and 15 months for CloudWatch. Cloud Monitoring keeps a metric for 6 weeks or 24 months, depending on its type. To keep metrics longer, export them to a store whose retention you set.

Second, drop telemetry before the backend ingests it. Ingested spans are usually already billed, while spans dropped in your own collector are not.

Head sampling, decided when a request starts, is cheap, but it drops traces before anyone knows which ones fail. To keep error traces, send every span to your collector, with no head sampler before it. Tail-based sampling there keeps the errors and a share of the rest. It holds spans in memory until it decides, so size the collector for it. With more than one collector, route all spans of a trace to the same one.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Sample at the start of each request** — Your service takes 500 requests a second and logs 1 KB on each. That is 43.2 GB a day, or 21.60 dollars at an illustrative 0.50 dollars per GB. Keep 10 percent, decided when each request starts, and it drops to 2.16 dollars a day. The start decision comes before you know a request fails, so also log every failed request. Those extra logs add to the 2.16 dollars.
- **Send every signal through your own collector** — You instrument 30 services with OpenTelemetry. They send logs, metrics and traces through a collector that you run. When you change the backend, you edit one pipeline and no service. Log queries and console dashboards still do not port, so budget time to rebuild them when you move.
- **Set retention per signal** — Keep debug logs for 7 days and request logs for 30. Keep the metrics behind your service objectives for two years, in a store that allows it. A service that writes 100 GB of debug logs a day then stores 700 GB of them, not 73,000 GB.
- **Leave the provider stack one store at a time** — A second cloud goes live in June. In March you move metrics to a store you run, because the data is small and mistakes are cheap. Traces follow in April. Logs move last, in May, because a searchable log store at volume is the hardest of the three to run. Each time, both backends run in parallel until the dashboards agree. To lower the log bill sooner, cut log volume first.

### Bad
<!--meta polarity=bad-->

- **A debug line left on every request** — One forgotten 1 KB line at 500 requests a second ingests 43.2 GB a day. At an illustrative 0.50 dollars per GB, that costs about 650 dollars a month, and no user notices. The bill grows with your traffic and with how much each request logs. Review what each release emits, or the cost grows silently.
- **One retention period for every signal** — An audit rule makes you keep access logs for two years, so you keep everything for two years. A service that writes 100 GB of debug logs a day then stores 73,000 GB of them. You read debug logs for a week at most.
- **Dropping spans after the backend ingests them** — You send 100 million spans a day to the backend. There you discard 90 million to cut the bill. Ingestion is usually billed before the drop, so you still pay for all 100 million. Drop in your own collector instead, and let tail-based sampling there keep the errors.
- **Moving the log store first** — You leave the provider stack and move logs first, 2,000 GB a day. In the first incident the search cluster that you now run falls behind, and the events you need are missing. A searchable log store at volume is the hardest of the three to run. Start with metrics, whose data is small, and learn the new pipeline where a mistake is cheap.

## Use cases
<!--meta block=usecases-->

- **A slow request crosses several services** — Instrument every service, so trace context travels with the request. The platform indexes that context as a [correlation identifier](../patterns/messaging/correlation-identifier.md). Read the trace store to find the hop that takes the time. A managed trace store is the storage and query half of the [distributed tracing](../patterns/distributed/resilience/distributed-tracing.md) pattern, run for you by the provider.
- **Your telemetry bill grows faster than your users** — You usually pay for volume ingested and kept. Find the code paths that emit the most, sample at the start of each request and set retention per signal. Remove metric labels with many values, because each value adds series.
- **Your workloads run in a second cloud** — Instrument with OpenTelemetry and send through your own collector. Run a collector in each cloud, and point both at one backend: a store you run or a hosted vendor. The backend is a destination you configure, not code you rewrite.
- **Logs can carry secrets or personal data** — Put redaction rules in the collection pipeline, so data is masked before it reaches any store. One rule set then masks the telemetry of every service that uses the pipeline.
- **You need uptime checks and alerts** — Start with a synthetic check every five minutes from five locations, and alert when three of them fail. One failed location is often a network fault. Write the health endpoint yourself, and make it return an error when a dependency you cannot work without is down.
- **You run chaos experiments** — Write the alarm before the experiment, because it tells you when to stop the run. AWS Fault Injection Service halts the run when that alarm fires, if you set it. Azure and Google Cloud document only a stop that you start, so name the person who stops the run.

## What does not port
<!--meta block=portability-->

- **The log query languages are unrelated**: each provider's native log query language is its own, and where two accept SQL the table schemas still differ. You rewrite by hand every saved log query, and every alert rule and dashboard panel not written in PromQL, the Prometheus query language. Count them first, because teams usually have more than they expect. Metric panels and rules written in PromQL against a managed Prometheus port largely intact, because all three clouds sell one.
- **Nothing moves with you**: history stays in the store that has it. Run both for a month to check the new backend. For a year-on-year comparison, export the old history or keep the old store readable for a year.
- **The same alert rule can behave differently after a move**: each provider has its own defaults. They cover how long a condition must hold, what missing data does and whether an alert auto-resolves. For example, when data stops, a CloudWatch alarm moves to a state of insufficient data by default. In Cloud Monitoring an open incident stays open, and closes after seven days by default. A ported rule can fire more often or less often than before, and the rule text does not tell you which.
- **Platform metrics are not the same metrics**: each provider emits its own set for its own services, at its own resolution and dimensions. Dashboards built on managed-service metrics cannot be copied, so you rebuild the monitoring of your infrastructure. For example, most default EC2 metrics arrive every five minutes unless you pay for detailed monitoring, while Compute Engine samples CPU use every minute. Only what your own code emits carries over.
- **The unit of billing moves**: ingestion, retention, query scan and alert evaluation are priced differently on each provider. CloudWatch Logs Insights charges for the data that each query scans. Cloud Logging charges when a log is stored and adds nothing for a query. Azure charges for queries on the Basic and Auxiliary log plans, not on the Analytics plan. So a team that searches its logs all day pays more on one cloud than on another. For custom metrics, CloudWatch charges for each series, but by volume for metrics that it receives in the OpenTelemetry protocol. Cloud Monitoring charges mainly for the data or samples ingested. Azure's managed Prometheus charges for samples ingested and for samples that queries process. Re-run the estimate against the target's own price list instead of scaling the current bill.
- **Trace context propagation has to agree end to end**: one service can emit a header format that the next one does not expect. AWS X-Ray has its own header, `X-Amzn-Trace-Id`, while OpenTelemetry uses the W3C `traceparent` header by default. The result is broken traces rather than an error. The symptom is a trace that stops at a boundary, with no alarm. Standardise the propagation format before the migration, not during it.
- **Redaction rules do not follow the data**: the rules that strip credentials and personal data from telemetry live in the agent or the ingestion pipeline. A new pipeline starts with none of them. Port those rules before you send any data. Without them, the new store keeps personal data unmasked, and you may not know until someone finds it in a search. That can be a compliance incident.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Storage](./storage.md) — Long-term retention and archive exports telemetry to object storage
- [Design for Operations](../principles/design-for-operations.md) — Only useful if the system emits what operators need
- [Cloud Native](../themes/cloud-native.md) — Cloud Native platforms make kill and scale decisions that must be logged with their reasons.

**Implements**

- [Distributed Tracing](../patterns/distributed/resilience/distributed-tracing.md) — The provider runs the trace store and shows the timeline of each request. You instrument the services and usually run the collector.
- [Secure Logger](../patterns/security/secure-logger.md) — Redaction rules in the collection pipeline mask secrets and personal data before telemetry reaches any store
- [Fault Injection](../patterns/distributed/resilience/fault-injection.md) — Managed chaos services run the experiment. AWS can halt it when your alarm fires; on Azure and Google Cloud you stop it yourself.
- [Sidecar](../patterns/distributed/routing/sidecar.md) — A collection agent deployed beside each application instance is a log-shipping sidecar. One agent for a whole machine is not.
- [Correlation Identifier](../patterns/messaging/correlation-identifier.md) — Trace context is a correlation identifier that your instrumented services pass on and the platform indexes.
- [Health Endpoint Monitoring](../patterns/distributed/resilience/health-endpoint.md) — Synthetic checks probe the endpoint your service exposes, from outside it.
- [Sliding Window](../patterns/distributed/coordination/sliding-window.md) — In PromQL, the Prometheus query language, rate() over \[5m\] covers the five minutes before each point that it computes.

<!-- relationships:end -->
