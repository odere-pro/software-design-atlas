---
title: Metrics & Monitoring
description: "Ingest five million metric points a second, serve dashboards over weeks of history, and fire alerts within a minute"
area: designs-foundational
owner: Oleksandr Derechei
tags: [observability, throughput, latency]
status: stable
aliases: [observability platform, metrics platform]
solves: [half a million machines report stats every few seconds and my ingestion tier falls over under the write flood, my dashboard takes forever to render because every chart rescans weeks of raw data points, one failing cluster tripped a threshold and paged the on-call engineer a hundred times for what was really one incident, every new label my services attach silently multiplies my stored series until storage and memory blow up, a threshold breach is not caught until almost a minute after it happened and I need to know sooner]
asks: ["How do I build a system that collects CPU and request counts from every server, graphs them and pages someone?", Design a service where engineers chart the health of their servers and get paged when a number crosses a limit., How would I build something that watches lots of computers and tells me when one is in trouble?, "How do I design a time-series pipeline with host agents, a replayable log, hourly rollups and cardinality limits?"]
---

# Metrics & Monitoring

A metrics platform collects numbers such as CPU and latency from every server and stores them as time series. The hard parts are write rate, series count and alert speed.

## Understanding the problem
<!--meta block=description-->

You build dashboards and paging for half a million servers.

## Explained
<!--meta block=explain-->

A metrics platform takes points from an agent on every host and appends them to a replayable log. Each point belongs to a series: a metric name plus a set of labels (key-value pairs). Store writers copy the log into a time-series store. Dashboards and alert rules both query it, and an hourly job keeps coarser copies for long ranges.

**Example.** A team adds a `user_id` label to `http_requests_total` for 2 million users, which can make billions of series. Its policy omits the label, so ingestion rejects the points.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A server sends metric points (name, labels, value, timestamp). Every kept point can be queried; a point dropped as late or over its metric's series limit is counted.
2. A user queries a metric with label filters and any time range within retention. The user names an aggregation (sum, avg, min, max, percentile), and gets one series per group at a chosen step.
3. A user saves an alert rule: a query, a threshold and a duration ("p99 latency > 500&nbsp;ms for 5 minutes"). The rule also has the labels to group by, and targets.
4. When a rule's condition has held for its duration, each target gets one notification per group (chat, pager, email). Each gets one more when it clears.

Out of scope: logs, traces and anomaly detection.

### Non-functional
<!--meta requirement=nfr-->

- **Write scale** — 5M points/s on average from 500,000 servers and 50M active series. The rate is 2× that for up to 1 hour after an outage. No metric grows past 1.2× its series limit.
- **Query latency** — a panel of up to 1,000 series returns within 2&nbsp;s p95 for any range in retention. The load is 2,000 engineers on dashboards and 5,000 rules. Retention: full resolution 15 days, 5-minute 90 days, 1-hour 13 months.
- **Alert latency** — 60&nbsp;s p99 from when the emitted data meets a rule's condition for its duration to the channel hand-off.
- **Availability** — rules are evaluated in 99.95% of cycles a month, and queries succeed in 99.9% of minutes. One failed node loses no accepted point and misses no notification; an ingest outage under 1 hour loses no point.
- **Late points** — a point up to 1 hour late counts in queries and rollups. Later points are dropped and counted. A point shows on dashboards within 30&nbsp;s of emission, p99.

## Right-sizing
<!--meta block=sizing-->

- **Writes** — 500,000 servers × 100 series ÷ 10&nbsp;s = **5M points/s** average. Peak **2×, 10M/s**. **Bytes** — 200&nbsp;B a point (assumed) = 1 gigabyte (GB) a second. Batches compress 4× (assumed): **250 megabytes (MB) a second**, 500 at peak.
- **Log** — 500&nbsp;MB/s ÷ 1&nbsp;MB/s a shard (kinesis-shard-write, ceiling) = 500. **600 shards** carry 0.83&nbsp;MB/s each at peak. Ingestion packs points into records, to stay under 1,000 records/s a shard.
- **Ingestion** — 10M points/s ÷ 100,000 a vCPU (assumed) = 100 vCPU: **9 × 16 vCPU**, 3 a zone. Store writers: 10M points/s ÷ 1M a 4-vCPU writer (assumed) = 10: **12**.
- **Store writes** — 5M × 2 replicas = 10M/s, 20M/s at peak. Rollups each hour: 50M series × 13 buckets (12 five-minute, 1 hourly) × 4 values × 2 replicas = 5.2B. Written in 45 minutes: 1.9M/s. Total: 21.9M/s ÷ 1M a node (assumed, 14 vCPU) = 22: **24 nodes**. **Store reads** — dashboards 130M + alerts 100M + rollups 7M (18B in 45 minutes) = 237M values/s. That × 2 replicas ÷ 24 nodes = 20M/s a node: **2 of 16 vCPU** at 10M a vCPU (assumed).
- **Storage** — 2&nbsp;B a stored point (assumed). Raw: 432B points a day × 2&nbsp;B × 15 days = 13 terabytes (TB). At 5 minutes: 50M × 288 × 4 × 2&nbsp;B × 90 days = 10.4&nbsp;TB. At 1 hour: 50M × 24 × 4 × 2&nbsp;B × 400 days = 3.8&nbsp;TB. So 27&nbsp;TB × 2 replicas × 1.25 (spare) = **68&nbsp;TB**: 3&nbsp;TB a node.
- **Store memory** — (50M raw series + 2 resolutions × 200M rollup series) × 2 replicas × 1&nbsp;KB (assumed) = 900&nbsp;GB. That is 38 of a node's 64&nbsp;GB.
- **Cross-zone traffic** — Agents send 250&nbsp;MB/s. Store writes add 11.4M/s (10M raw, 1.4M rollup) × 50&nbsp;B, and reads 474M values/s × 2&nbsp;B: 1,770&nbsp;MB/s. Two thirds cross zones (wire sizes assumed): **3,100&nbsp;TB a month**.
- **Panel reads** — 30 days of 1,000 series are 720,000 values at a 1-hour step, **259M** from raw. A 13-month average reads 9,500 hours × 1,000 series × 2 (sum, count) = 19M, plus 1M raw for the last 3 hours. One query scans at most **25M**: 0.6&nbsp;s on 4 vCPU.
- **Queries** — 2,000 engineers × 20 panels ÷ 30&nbsp;s (assumed) = 1,300 queries/s. Each reads 100,000 values (assumed). That is 130M values/s ÷ 10M a vCPU = 13 vCPU. **5 × 4 vCPU**, 16 if one fails. Alerts: 5,000 rules ÷ 10&nbsp;s × 2 evaluators = 1,000 queries/s. At 100,000 values each: 10 vCPU. **4 × 4 vCPU**, 12 if one fails.
- **Rollups** — 50M × 360 = 18B values an hour ÷ 10M a vCPU = 30 vCPU-minutes: **one 16-vCPU host**.
- **Time budget** — 10&nbsp;s agent batch + 1&nbsp;s ingest and log ack + 4&nbsp;s writer (assumed) = **15&nbsp;s** until a query returns a point. NFR-5 is measured there; an open panel shows the point at its next refresh. Alerts: 20&nbsp;s offset + 10&nbsp;s interval + 5&nbsp;s query timeout = 35&nbsp;s. Then 5&nbsp;s group wait + 5&nbsp;s failover (one lost replica) + 5&nbsp;s send give **50&nbsp;s** for a first alert.

## Core entities
<!--meta block=entities-->

- **Series** — id (a hash of name and labels), name, labels. A point is a series id, timestamp in ms and value.
- **Rollup point** — four series per source series, labelled `agg` = min, max, sum or count. A counter keeps its increase as sum; its name ends in `_total`, `_bucket`, `_sum` or `_count`. A counter without that suffix, or a gauge with it, gets wrong rollups.
- **Alert state** — rule id, group labels, pending or firing, since; each evaluator stores it as a series.
- **Rule** — id (primary key, a hash of the body), expr, for, group_by, notify; relational.
- **Label policy** — metric (primary key), allowed_labels, max_series; relational.

## The interface
<!--meta block=interface-->

Agents send a per-team token and Prometheus remote write, shown as JSON. People use single sign-on.

```http summary="HTTP — the API"
POST /v1/points
{"points":[{"name":"cpu_usage","labels":{"host":"w1","cluster":"shop"},
 "value":0.73,"ts":1737331200000}]}
→ 202 {"accepted":100,"dropped":{"late":0,"label":0}}  # after log ack
→ 429 Retry-After: 5

GET /v1/query?q=avg by (host)(cpu_usage{cluster="shop"})&start=…&end=…&step=60
→ 200 {"step":60,"series":[{"labels":{"host":"w1"},"points":[[ts,v]]}]}
→ 422 if even the coarsest data scans over 25M values  429 after a 10 s wait  504 after 30 s

POST /v1/rules
{"expr":"avg by (cluster)(cpu_usage) > 0.9",
 "for":"5m","group_by":["cluster"],"notify":["pager:ops"]}
→ 201 {"id":"r-81"}, also on a retry  422 unknown notify target
DELETE /v1/rules/r-81 → 204  # to edit, POST the new rule first; the old route stays 15 min to send its clear

PUT /v1/policies/http_requests_total
{"allowed_labels":["region","endpoint"],"max_series":50000}
→ 200
```

## How the system is built
<!--meta block=architecture-->

**Write path.** Host agents [batch](../patterns/concurrency/batching.md) points, push them to ingestion and can buffer an outage (NFR-4). Ingestion rejects unlisted labels, drops late points and appends by series id to the log, a [message queue](../patterns/messaging/message-queue.md) that [levels the load](../patterns/distributed/resilience/load-leveling.md). Store writers cap new series and write two replicas to the time-series store. Rejected: ingestion writing to the store, whose slowdown stalls agents.

**Read path.** The query service serves dashboards, rules and policies, [split](../patterns/architecture/cqrs.md) from the write path. Rejected: direct store reads, with no limits, resolution choice or cache.

**Alert path.** Two evaluators run every rule. Three notifier replicas [group](../patterns/messaging/aggregator.md) alerts by label, drop duplicates and send. Every 30&nbsp;s ingestion and writers reload policies, evaluators rules, and notifiers changed routes. A failed reload keeps the old copy.

```mermaid caption="How points reach panels, and alerts reach people."
flowchart TB
    Agent["Host agent"]
    People["Engineers"]:::ext
    Ingest["Ingestion service"]
    Log[["Points log"]]
    Writers["Store writers"]
    TSDB[("Time-series store")]
    Rollup["Rollup job"]
    Query["Query service"]
    Eval["Alert evaluators"]
    Notify["Notifier"]
    Rules[("Rule store")]
    Channels["Chat, pager, email"]:::ext
    Heartbeat["Heartbeat check"]:::ext

    Agent -->|"batches"| Ingest
    Ingest -->|"append by series id"| Log
    Log -->|"each shard to one writer"| Writers
    Writers -->|"write, 2 replicas"| TSDB
    Writers -.->|"checkpoints"| Rollup
    Rollup -->|"read an hour, write 5m and 1h"| TSDB
    Rollup -.->|"reset cache after a late run"| Query
    People -->|"dashboards, rules, policies"| Query
    Query -->|"dashboard pool"| TSDB
    Eval -->|"alert pool: query"| TSDB
    Eval -->|"alert state, as points"| Writers
    Eval -->|"alerts"| Notify
    Notify -->|"one per group"| Channels
    Notify -->|"watchdog each minute"| Heartbeat
    Heartbeat -.->|"page when silent"| Channels
    Query -->|"save rules, policies"| Rules
    Query -.->|"rules"| Eval
    Query -.->|"routes"| Notify
    Rules -.->|"label policies"| Ingest
    Rules -.->|"label policies"| Writers
    classDef ext stroke-dasharray:4 4;
```

**Where each requirement lands.** A miss is a case where the design fails it.

- **FR-1** — write path (miss: dive 4). **FR-2** — Query service, Rollup job (miss: dive 1). **FR-3** — Query service, Rule store, Alert evaluators. **FR-4** — Notifier (misses: dive 3).
- **NFR-1** — log by series id, writer caps (miss: dive 4). **NFR-2** — Rollup job, resolution choice (misses: dives 1, 2).
- **NFR-3** — interval, offset, alert pool (misses: dives 2 to 4). **NFR-4** — agent buffer, evaluators, notifier, heartbeat check (misses: dives 2 to 5). **NFR-5** — lateness check, rollup wait.

## Deep dives
<!--meta block=deepdives-->

### 1 · Fast panels over 13 months → NFR-2

- **Rollup job.** It reads each hour an hour after its end, once all writers checkpointed past it. A store outage delays it and leaves a chart gap until the late run ends. Its rollups are [materialized views](../patterns/distributed/coordination/materialized-view.md). A run counts as done 3 minutes after its last write, when the points are safe in the store (dive 4). A crash before then repeats it.
- **Resolution choice.** Queries take the coarsest bucket no wider than the step, and raw for the last 3 hours. If retention is too short or the scan passes 25M values, they use the next coarser data and raise the step. This misses the chosen step of FR-2, so the reply names the step used. On rollups, a percentile across series is taken over averages, so it is approximate. The query service rewrites queries for rollups: an average is sum ÷ count, `rate()` is increase ÷ bucket length. A latency p99 sums bucket increases.
- **Cache.** Query nodes [cache](../patterns/caching/cache-aside.md) results for data over 3 hours old. By then its late points and rollups are in. A late rollup run resets it.

Rejected: rollups on the stream, which lose an open hour on a crash.

### 2 · Alerts inside a minute → NFR-3

Evaluate each rule every 10&nbsp;s over data that ends 20&nbsp;s ago. A query up to "now" misses points in transit, so alerts can be false.

The heaviest panels miss the 2&nbsp;s of NFR-2. Usual load takes 13 of the dashboard pool's 20 vCPU. One user's 20 panels at the 25M limit share the other 7, and take 20 × 25M ÷ 70M/s = 7&nbsp;s. Other users' panels are slow too. Each of the 5 query nodes runs at most 4 queries at once for one user, so that user's next dashboard waits.

NFR-3 has a miss too: alerts have their own query nodes, but share the store nodes. At peak with a node lost, writes take 21.9 ÷ 23 × 14 = 13.3 of a node's 16 vCPU. When the dashboard pool uses all its 20 vCPU, reads are 200M for dashboards + 100M alerts + 7M rollups = 307M values/s. From 2 replicas on 23 nodes they take 2.7 vCPU. The node is then full, and alert queries can time out. The design accepts this rare overlap.

Rejected: stream evaluation, a second engine that can contradict panels.

### 3 · Staying up in an incident → NFR-4

- **Evaluators.** Both send each firing alert every cycle, and its clear, to all notifiers, so one can crash. A restart rebuilds "for" timers from the state series.
- **Notifier.** The query service makes a route per rule. An alert with no route waits for a reload. Replicas tell each other what they sent. Number n (from 0) waits n × 5&nbsp;s and sends if no peer has. The pager drops repeats. Chat and email can miss FR-4: a network split sends twice, and a group sends again when alerts join or clear. The next message of a group waits for the default 5-minute `group_interval` or a route reload, so an alert that joins it can miss NFR-3. A rule that returns only the `group_by` labels avoids this, because each group then has one alert.
- **Points.** Agent buffers cover a 59-minute ingestion outage. The log covers a store outage or lost writer; replicas cover a lost node. A replacement node takes the old node's disk, so nothing is copied. If the disk is lost, or a node reboots (dive 4), some points have only one copy until they expire. The flag `skipSlowReplicas` lets vmselect, the store's query process, skip the slowest node, perhaps the one with that copy. Turn it off for dashboards until those points expire. Alerts keep it for speed, so a rule that looks back past the loss can miss points. The rollup job always reads every node.
- **Watchdog.** One rule holds while a canary host's newest point is under 60&nbsp;s old. The notifier sends it each minute to an outside check that pages after 3 silent minutes.

Rejected: one evaluator and a standby, whose gap misses pages.

### 4 · 5M points/s, bounded series → NFR-1

1. Each agent adds its `host` label, so a series has one sender. Ingestion rejects points with any other label outside the policy. FR-1 allows drops only for late points and the series limit. This drop is a miss, as is the drop of points over 1 minute ahead. A metric with no policy takes any label and 10,000 series. A metric that every host sends has 500,000 series: set its policy first. No cap counts metrics, so an id in a metric name escapes every cap. Past 60M active series, on call revokes the token of the team with the most new series. That stops its alerts too.
2. A metric gets one shard per 500 of max_series, at most 600. Its name picks these shards; the series id picks one. That shard's writer keeps each metric's ids for 2 hours. It admits a new id while it has fewer than max_series × 1.2 ÷ the metric's shards. The 1.2 allows for uneven hashing. Others drop as `reason="cap"`. The cap acts after the log. On average a shard carries 0.42&nbsp;MB/s of its 1&nbsp;MB/s. The rest holds 116,000 more series at 50&nbsp;B every 10&nbsp;s. Past that, the log throttles every metric there. A batch gets one answer and spans many shards, so ingestion then refuses batches with healthy metrics too. Taking the label off the policy ends this.
3. vminsert, the store's insert process on each writer, acknowledges a point when it is in memory. It keeps two send buffers for each of the 24 store nodes. By default vminsert uses up to 60% of the host's 8&nbsp;GB, a quarter of it for buffers. One buffer is 8&nbsp;GB × 60% ÷ 4 ÷ 24 ÷ 2 = 25&nbsp;MB. vminsert's code expects at least 300,000&nbsp;B/s. So its time limit is 83&nbsp;s for a send of 25&nbsp;MB, and 83&nbsp;s more for the answer. That is 166&nbsp;s in all, so writers checkpoint a point only after 3 more minutes of acknowledgements. After a crash or shard move, the next writer replays from there. The store, a [log-structured merge tree](../patterns/distributed/coordination/lsm-tree.md), drops the repeats.

A store node with a hung disk still answers the network, so vminsert waits those 3 minutes. So each store host's kernel reboots when a task waits 5&nbsp;s on the disk. The hang shows at a flush, within 5&nbsp;s. The kernel reboots within 7&nbsp;s more. 3&nbsp;s later, vminsert drops the node and writes to the others: **15&nbsp;s**. A busy healthy disk can trip this: load-test the 5&nbsp;s. A reboot loses up to 12&nbsp;s of points from one replica. If the hosts of both replicas reboot at once, the store loses points. The log keeps them for 24 hours, so on call sets the writers' checkpoints back to before the reboot. Rollups already made stay without them. The store reads its disk before it opens its port, so a hung one stays out.

Misses: first, after a writer crash the next writer replays its shards at 2&nbsp;MB/s each. Alerts are then 1 minute late, or over 2 at peak. Second, a hung disk delays points by 15&nbsp;s, to 30&nbsp;s after emission. The 20&nbsp;s offset then misses them, and an alert comes one 10&nbsp;s cycle later, at 60&nbsp;s. A disk that still cannot write after the reboot repeats the delay. If a breach ends during either delay, nobody is paged (NFR-4). Third, a crash, shard move or new limit empties a writer's id set, so 1.2× the limit can enter again.

Rejected: a shared counter, which needs a call for each new series; a store-wide limit, which stops all metrics.

### 5 · Late and out-of-order points → NFR-5

After an outage the agent sends new points at once. Its disk backlog goes beside them, oldest first, within 2× the live rate in all. The host's configuration tool resets that limit as series grow. Ingestion drops a point over 1 hour old or 1 minute ahead. The miss: the backlog drains only at the live rate, and a retry waits up to 1 minute. So an outage over 59 minutes can lose its oldest points. A point later than the alert offset misses evaluation. Rejected: unlimited lateness; rollups never finish.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Agent** — vmagent, `-remoteWrite`: `maxDiskUsagePerURL=500MB`, `inmemoryQueues=1`, `queues=1`, `rateLimit` 2× live bytes/s. Or OpenTelemetry Collector, plus own newest-first, rate-limit code.
- **Ingestion service** — own code, Elastic Container Service (ECS) on 9 c8g.4xlarge, Network Load Balancer; or Kubernetes, HAProxy.
- **Points log** — Kinesis Data Streams, 600 shards, 24h; or Kafka.
- **Store writers** — own code, Kinesis Client Library (DynamoDB leases), vminsert (`-replicationFactor=2`), ECS on 12 c8g.xlarge; or Kafka consumers.
- **Time-series store** — VictoriaMetrics on 24 m8g.4xlarge, 3&nbsp;TB gp3: one cluster and retention per resolution, on every node (caches: `-memory.allowedPercent=20`). Kernel: `hung_task_panic=1`, `hung_task_timeout_secs=5`, `hung_task_check_interval_secs=1`, `panic=-1`. `-dedup.minScrapeInterval=1ms`, vmselect too. Or Mimir, tenant per resolution.
- **Rollup job** — own code on c8g.4xlarge, ECS or Kubernetes.
- **Query service** — API code, Grafana, vmselect (`-search.latencyOffset=15s`, `-search.cacheTimestampOffset=3h`; both pools: `-replicationFactor=2`, `-search.skipSlowReplicas`); 5 m8g.xlarge, ECS.
- **Alert evaluators** — vmalert on 2 c8g.large, 4 m8g.xlarge query nodes; or Mimir ruler. Flags: `-rule` (query service), `-evaluationInterval=10s`, `-datasource.queryTimeout=5s`, `-configCheckInterval=30s`, `-remoteWrite.url` (writers' vminsert), `-remoteRead.url`. `-rule.evalDelay`, vmselect `-search.latencyOffset`: 20s.
- **Notifier** — Alertmanager on 3 c8g.large: PagerDuty, Slack, email. `send_resolved: true`, `group_wait: 5s`, `--cluster.peer-timeout=5s`, `repeat_interval: 30d`, `--data.retention=720h`. A sidecar writes routes, calls `/-/reload`. Watchdog: `group_interval: 1m`, `repeat_interval: 30s`, Healthchecks.io.
- **Rule store** — two-zone RDS PostgreSQL db.m8g.large, or self-run.

### Cost
<!--meta polarity=cost-->

- **$99,000 a month** — AWS prices as of 2026-11, 730 hours. Cross-zone: 3,100&nbsp;TB × $0.02/GB = $62,000.
- **Store, $18,000** — 24 × $0.71808 (ec2-m8g-4xlarge); 72&nbsp;TB × $0.08 (ebs-gp3-gb). **Ingest edge, $8,100** — 9 × $0.63808 (ec2-c8g-4xlarge); 900 units × $0.006 (nlb-lcu). **Points log, $7,000** — 600 × $0.015 (kds-shard-hour); 28B units × $0.014/M (kds-put-unit).
- **Rest, $3,900** — writers $1,400, leases $300, alerting $820, query $650, rollup $470, rules $250.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — four engineers, 14 weeks; two run it.
- **Watch** — writer lag over 30&nbsp;s; `dropped_points_total`; active series over 60M; disk over 80%; 429s; missed cycles.
- **Pages** — Watchdog silent: check evaluators, writers. Store node dead or writer lag over 2 minutes: replace it, keep good disks.

## How it grows
<!--meta block=growth-->

- **Step 1 · One pipeline** — The write path with caps, a raw-only store, query service, rule store, one evaluator and notifier. Meets FR-1 to FR-4: $84,500 a month.
- **Step 2 · Rollups** — Raw ends at 15 days, so a 30-day panel is half empty. Add the rollup job and two coarser stores: $6,800 more.
- **Step 3 · Alert redundancy** — One evaluator crash misses all pages, and dashboards delay alert queries. Add an evaluator, two notifiers, alert pool and watchdog: $7,700 more.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **A rule is a query you can paste into a panel.**

### What it gives up
<!--meta polarity=con-->

- **Alerts take most of a minute. A hung store disk adds 10&nbsp;s, a writer crash 1 to over 2 minutes, an alert that joins a notified group up to 5.**
- **Caps and label policies drop real data; large scans get coarse steps.**

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Allow only listed labels** — The http_requests_total policy omits user_id.
- **Group alerts by cluster** — A rule that fires for 200 hosts of one cluster sends one page.

### Bad
<!--meta polarity=bad-->

- **A request id as a label** — Each makes a series nobody charts.
- **A store sized for average writes** — A backlog never drains.

## Use cases
<!--meta block=usecases-->

- **Your fleet outgrows a hosted per-host bill** — At 500,000 servers this costs $0.20 a server each month. Compare the hosted price.
- **Dashboards flood in an incident** — Alerts have their own query nodes. Only the store is shared.
- **Teams chart a year** — A 13-month panel of 1,000 series reads 20M values, not 3.4 billion raw points.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — draws the path from agent to alert.
- **Senior** — sizes writes, caps series, adds rollups, budgets alert latency.
- **Staff+** — designs alert redundancy, watchdog, lateness window and [backpressure](../patterns/concurrency/backpressure.md).

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Observability](../themes/observability.md) — metrics are one of its three records

**Exposed to**

- [Metastable Failure](../hazards/metastable-failure.md) — a backlog stays without headroom

**Demonstrates**

- [Message Queue](../patterns/messaging/message-queue.md) — the points log buffers a spike
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — the log absorbs 10M points/s after an outage
- [Batching](../patterns/concurrency/batching.md) — host agents batch points for 10 s
- [CQRS](../patterns/architecture/cqrs.md) — queries scale apart from writes
- [LSM Tree](../patterns/distributed/coordination/lsm-tree.md) — the store appends points and merges them later
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — a month's chart reads rollups
- [Cache-Aside](../patterns/caching/cache-aside.md) — query nodes cache results for data over 3 hours old
- [Aggregator](../patterns/messaging/aggregator.md) — the notifier groups alerts into one page
- [Backpressure](../patterns/concurrency/backpressure.md) — a backlog drains within 2× the live rate

<!-- relationships:end -->
