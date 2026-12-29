---
title: Distributed Rate Limiter
description: "Enforce per-client request quotas across a fleet of gateways from shared token-bucket state, in under 10 ms"
area: designs-foundational
owner: Oleksandr Derechei
tags: [resilience, availability, latency, throughput]
status: stable
aliases: [throttling, API throttle]
solves: [one abusive client keeps hammering my API and the backend falls over for everyone else, "I cap each user at 100 requests a minute, but my gateways each count separately so the limit leaks", two requests from one user race on the same counter and both pass when one slot was left, a viral post throws thousands of requests a second at one key and that one shard tips over, I need to reject excess traffic in under 10 ms without a database round trip on every request]
asks: [How do I enforce one API allowance per customer when many gateway servers handle the traffic?, How would you design a service that counts each caller's API calls across many servers and refuses the extra ones?, How do I stop one person from using my site too much when it runs on many machines?, How do we run an atomic refill-and-decrement script on sharded in-memory storage so every gateway returns 429 consistently?]
---

# Distributed Rate Limiter

A rate limiter counts each client's requests and answers the excess with HTTP 429. This case study builds one for a gateway fleet at a million requests a second.

## Understanding the problem
<!--meta block=description-->

You build the rate limiter for a social platform's public API. Each client gets a quota, for example 100 requests a minute, and the excess gets HTTP 429. Enforcement is server-side, because a client cannot throttle itself. Many gateways serve the traffic, so the count lives in shared state.

## Explained
<!--meta block=explain-->

A distributed rate limiter keeps each client's allowance in shared state, so the cap holds at every gateway. Each rule gives a client a [token bucket](../patterns/distributed/resilience/token-bucket.md). The bucket refills at a steady rate, each request spends a token, and an empty bucket gets HTTP 429. The gateway sends the check to the one node that owns the client ([sharding](../patterns/distributed/routing/sharding.md)). The node runs it as one script that nothing can interrupt. Otherwise two gateways can both spend the same last token.

- **A call per request.** A slow call or a new connection can eat the 10 ms budget, so pool connections and sit near the gateways.
- **A lost node.** Its clients go unchecked until the gateways reach its promoted replica.

**Example.** Alice's bucket holds 1 token, and two gateways check her at the same moment. The node runs the two scripts in turn. The first spends the token; the second finds the bucket empty and its gateway answers 429.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Identify the subject of each request. It is the API key if present, else the user in the token, else the client IP address.
2. Allow or deny each request against configurable rules. A rule has a subject kind, an optional endpoint, a rate (at most 1,000 requests/s) and a burst size. Up to 3 rules apply to a request. It passes only if every rule passes, and a denied request uses up nothing.
3. On a deny, answer HTTP 429 with the limit, the remaining count and the time the bucket is full again. Also give the whole seconds until one request is admitted.

Out of scope: analytics, stored history, one cap across regions, and an address cap on authenticated users. Floods above 10k requests/s from one client are out of scope too (an edge layer drops them).

### Non-functional
<!--meta requirement=nfr-->

- **Scale** — 1M requests/s at peak, from 100M daily active clients.
- **Latency** — the check adds under 10&nbsp;ms at the 99th percentile, measured at the gateway.
- **Accuracy** — two concurrent requests from one client never both take the last token. After the node holding a client's count fails over, the client may get back at most one burst of spent allowance.
- **Availability** — 99.99% of checks a month get a real verdict; a check that cannot get one lets the request through.
- **Rule change** — a changed rule applies on every gateway within 60&nbsp;s, without a redeploy.
- **Flood** — while one client sends up to 10k requests/s, other clients' check p99 stays under 10&nbsp;ms and their verdicts do not change.

## Right-sizing
<!--meta block=sizing-->

- **Peak** — 1M requests/s is the stated peak; the average is 1M ÷ 2.5 = 400k/s, a one-region daily cycle (conv-peak-daily).
- **Calls** — all rules of a request's one subject run in one script: **1M calls/s** at peak.
- **Node capacity** — A node's comfort line, the load it must stay under, is 72k simple requests/s (cache-node-ops). With 2 rules a request on average (assumed), a script runs 7 commands on one thread: `TIME`, then 3 per rule. The cost unit is one simple request: half network, half command (assumed; load test). A command in a script skips the network: assume 0.2, under a lone command's 0.5. A call costs 0.5 + 7 × 0.2 ≈ 2, so the line is 72k ÷ 2 = **36k calls/s**. With 3 rules on every request it is 72k ÷ 2.5 = 28.8k, and a flood needs more nodes.
- **Nodes** — 1M ÷ 36k = 27.8, so 28 with no headroom. Choose **40**: 25k calls/s each, 69% of the comfort line.
- **Memory** — 100M clients × 2 rules (assumed) = 200M buckets. At 150&nbsp;B each (assumed), that is at most 30 gigabytes (GB), because idle buckets expire. A node of about 6&nbsp;GiB holds 30 ÷ 40 × 1.25 headroom = **0.94&nbsp;GB**.
- **Connections** — 200 gateways (assumed) × 4 pooled = 800 a node. A round trip in one region takes about 0.5&nbsp;ms (assumed).
- **Failover** — promotion takes 30&nbsp;s, and a gateway's next table refresh finds the promoted replica up to 20&nbsp;s later (dive 2). Rebuilding a lost node takes 15&nbsp;min (all assumed; measure them).
- **Availability budget** — 43,200 min × 0.01% = 4.3 min a month. Losing one of 3 zones takes 14 of 40 nodes, 35% of checks. Without replicas: 35% × 15 = **5.3 min**, over budget. With replicas: 35% × 50&nbsp;s = **0.29 min**. The other 4.0 min covers timeouts, so over 99.99% of calls must finish within 5&nbsp;ms (load test).
- **Flood** — one client at 10k requests/s adds 10k calls/s to its node: 25k + 10k = **35k**, under 36k. A flooder with 3 rules fits too, because a denied call runs only 4 commands.

## Core entities
<!--meta block=entities-->

- **Rule** — `id`, `subject_kind` (key, user or ip), `endpoint` (optional), `capacity` (burst), `rate_per_s`. Held in the rule store as one JSON object, `{"rules": [...]}`. Ids are unique and `endpoint` is an exact route name, with no patterns.
- **Subject** — kind plus id: `k:<key>`, `u:<user>` or `i:<ip>`. It owns one bucket per rule.
- **Bucket** — key `{subject}:rule_id`, fields `tokens` and `ts` (node clock, seconds). It expires after `capacity ÷ rate` seconds, when it would be full anyway. Only the script writes it.

## The interface
<!--meta block=interface-->

The gateway calls the store client in-process; HTTP is shown for clarity. A rule applies when its subject kind is the request's kind and its endpoint is empty or equals the route name. On a deny, `rule` is the rule with the longest wait. On an allow, it is the rule with the fewest tokens left. `remaining` is that rule's count.

```http summary="The check call and the 429 it produces"
check(subject, rules[])        # subject "u:alice"; rules[] = [{ id, capacity, rate_per_s }]
→ { allowed: boolean, rule: id, remaining: number, retry_ms: number }

# on a deny:
HTTP/1.1 429 Too Many Requests
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 0
X-RateLimit-Reset: 1640995260
Retry-After: 1
Content-Type: application/json

{ "error": "rate_limit_exceeded", "rule": "user-global", "retry_after_ms": 360 }

# a call that fails or times out (dive 3): forward without headers, count a fail-open
```

`X-RateLimit-Reset` is when the bucket of `rule` is full again. The gateway computes it as now + (capacity − remaining) ÷ rate. `Retry-After` is `retry_ms` rounded up to whole seconds.

## How the system is built
<!--meta block=architecture-->

- **Gateway limiter** — runs inside each [API gateway](../patterns/distributed/routing/api-gateway.md), which already terminates every request, so it adds no hop (NFR-2). Without it nothing counts or answers 429. The gateway first verifies the key or token (given) and rejects a false one. The limiter then reads the subject, picks the rules, makes one call and sets the headers. It admits the request when the call fails (dive 4). An anonymous client's address is the one the edge layer adds, never one the client sends.
- **Bucket node** — one of 40, each owning a share of the buckets and running the check script (dive 1). Throughput forces 40 (NFR-1).
- **Replica** — one per node, in another zone. Not for the counts: without it a zone loss leaves checks unanswered until a rebuild, which breaks NFR-4.
- **Rule store** — one object holding all rules. Gateways poll it (dive 5). Without it a rule change needs a redeploy (NFR-5).
- **Backend** — the API behind the gateways (given). Without it there is nothing to protect.

```mermaid caption="Where does a request go? One call to the node that owns the subject; rules come from a polled store."
flowchart TB
    Client["Client"]:::ext -->|"request + credentials"| GW["Gateway limiter"]
    GW -->|"one call: check(subject, rules)"| Node[("Bucket node · 1 of 40")]
    Node -.->|"async replication"| Rep[("Replica")]
    GW -->|"poll every 30 s"| Rules[("Rule store")]
    GW -->|"allow, or the call failed"| Backend["Backend"]:::ext
    GW -->|"deny"| Reject["429 + headers"]
    classDef ext stroke-dasharray:4 4;
```

**Where each requirement lands.**

- **FR-1** — Gateway limiter.
- **FR-2** — Rule store, Gateway limiter, check script (dives 1, 5).
- **FR-3** — the script returns the wait; the Gateway limiter writes the headers.
- **NFR-1** — 40 Bucket nodes (dive 2).
- **NFR-2** — one call, pooled connections, a timeout (dive 3).
- **NFR-3** — check script on one node (dive 1); Replica (dive 4).
- **NFR-4** — Replica, fail-open and table refresh (dives 2, 4).
- **NFR-5** — Rule store polled by every gateway (dive 5).
- **NFR-6** — headroom on every node (dive 6).

## Deep dives
<!--meta block=deepdives-->

### 1 · One count that two gateways cannot both spend → NFR-3

Keep a token bucket per rule, and change it in one script on the node that owns it.

- **Fixed-window counter.** Rejected: 100 requests at the end of one minute and 100 at the start of the next pass in seconds.
- **Sliding-window log.** Rejected: it stores every request time, so memory grows with the limit.
- **Sliding-window counter.** Rejected: it assumes even traffic and gives no exact wait for `Retry-After`.
- **Token bucket.** Chosen: it stores two numbers, `tokens` and `ts`, and refills lazily from elapsed time. The wait is (cost − tokens) ÷ rate, and the gateway always passes cost 1.

If a gateway reads the bucket and writes it back, two requests can read the same token and both write: a [race condition](../hazards/race-condition.md). The store's queued transaction (`MULTI/EXEC`) does not help, because the read happens before it. A Lua script runs on one node with nothing in between, so read, refill and write are one step. It takes all the subject's rules and spends only when every rule has a token.

```lua summary="The check: every rule of one subject, one script"
-- KEYS = one bucket per rule, tagged {subject}; ARGV = cost, then capacity and rate per rule
local t = redis.call('TIME')
local now = t[1] + t[2] / 1e6   -- the node's clock
local cost = tonumber(ARGV[1])
local tk, ok, wait, bind, left = {}, true, 0, 1, math.huge
for i = 1, #KEYS do
  local cap, rate = tonumber(ARGV[2 * i]), tonumber(ARGV[2 * i + 1])
  local s = redis.call('HMGET', KEYS[i], 'tokens', 'ts')
  local gone = math.max(0, now - (tonumber(s[2]) or now))   -- never negative after a failover
  tk[i] = math.min(cap, (tonumber(s[1]) or cap) + gone * rate)   -- a new bucket is full
  local w = (cost - tk[i]) / rate
  if w > wait then ok, wait, bind, left = false, w, i, 0 -- longest wait
  elseif ok and tk[i] - cost < left then bind, left = i, tk[i] - cost end
end
if ok then
  for i = 1, #KEYS do
    redis.call('HSET', KEYS[i], 'tokens', tk[i] - cost, 'ts', now)
    redis.call('EXPIRE', KEYS[i], math.ceil(tonumber(ARGV[2 * i]) / tonumber(ARGV[2 * i + 1])))
  end
end
return {ok and 1 or 0, bind, math.floor(left), math.ceil(wait * 1000)}
```

### 2 · Sharding the buckets → NFR-1

Split the buckets over 40 nodes by hash slot, and key every bucket by its subject.

- **Mechanism.** The store's cluster mode divides 16,384 hash slots among the nodes. The slot comes from the text inside `{}` in the key. All rules of one subject share a slot, so one call can use them. The client holds the slot table. It refreshes the table when a node says a slot has moved, and every 10&nbsp;s, because a dead node says nothing.
- **Rejected: `hash % N`.** Going from 40 to 41 nodes moves nearly every bucket and gives every client a full new bucket.
- **Rejected: a ring in the client.** A [consistent-hashing](../patterns/distributed/routing/consistent-hashing.md) ring makes the client track which node owns what. The cluster already does.
- **Rejected: one large node.** One failure takes every client.

### 3 · Staying inside 10 ms → NFR-2

Make one call per request, on a warm connection, and time it out at 5 ms.

- **Pooled connections.** A new connection costs a round trip. An [object pool](../patterns/gof/extra/object-pool.md) of 4 connections per node avoids it.
- **Timeout 5 ms.** A slower call counts as failed (dive 4), so no request waits more than half the budget. A load test must show that under 0.01% of calls are this slow (Right-sizing).
- **Rejected: pipelining and batching.** They delay a verdict to save calls.

### 4 · Losing a node → NFR-4, NFR-3

Admit the request when its call fails, and give every node a replica in another zone.

- **Replica.** Replication is asynchronous and promotion is automatic. The replica may miss the last few writes, so a client may get back tokens it spent. A bucket never holds more than its capacity, so the gain is at most one burst per rule.
- **Fail open.** Until a gateway reaches the promoted replica, it admits all the node's clients. The backend carries all legitimate peak traffic, so only abusive clients gain.
- **Rejected: fail closed.** It rejects every legitimate request of that node's clients to stop a few abusers.
- **Rejected: synchronous replication.** It adds the replica's latency to the 10 ms budget.

### 5 · Changing rules without a redeploy → NFR-5

Poll one rule object every 30 s. Each gateway keeps the last good copy. A new gateway takes no traffic until it has one, so a bad file blocks new gateways, not running ones. Rule values travel with every call, so a change needs no migration. Gateways can disagree for 30 s. A file is bad if it fails to parse, repeats an id, lets 4 rules match one request or breaks a bound. A rate is above 0 and at most 1,000; a capacity is at least 1. A bad file raises an alarm.

- **Rejected: a push channel.** No requirement asks for a change faster than 60 s.
- **Rejected: rules in the nodes.** Every check would read them.

### 6 · One client flooding → NFR-6

Size every node for the flood. A [hot key](../hazards/hot-key.md) lands on one node, and Right-sizing shows that a flood of 10k calls/s fits.

- **Deferred: gateway memory of denied clients.** A gateway would remember "denied until" for `retry_ms` and answer 429 itself. Add it when floods pass 10k requests/s.
- **Rejected: a blocklist.** The bucket already denies a client over its limit.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Gateway limiter** — a Spring Cloud Gateway filter (Java, about 200 hosts, assumed) with the Lettuce cluster client; or an Envoy filter. Turn on Lettuce's periodic (10&nbsp;s) and adaptive refresh.
- **Bucket node** — ElastiCache for Valkey, cluster mode on, 40 shards of cache.m7g.large; or open-source Valkey or Redis Cluster.
- **Replica** — one cache.m7g.large per shard in another zone, automatic failover on; or a Cluster replica.
- **Rule store** — one JSON object in S3; or a file over HTTP.
- **Backend** — given.

### Cost
<!--meta polarity=cost-->

- **About $10,900 a month** — at 1M requests/s peak; AWS list prices as of 2026-11.
- **Nodes, $7,400** — 80 × $0.1264 × 730&nbsp;h (ec-m7g-large) = $7,382, half replicas.
- **Cross-zone transfer, $3,500** — 400k calls/s × 2.63M s × 500&nbsp;B (assumed) × 2/3 = 350,000&nbsp;GB × $0.01.
- **Rule polling, $7** — 200 gateways × 87,600 polls = 17.5M GETs × $0.0004 per 1,000 (s3-get).
- **Alarms, $0.50** — 5 × $0.10 (cw-alarm).

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — two engineers, four weeks to step 1, one more week for each later step.
- **Run** — one engineer; on-call shared by six.
- **Watch** — a fail-open share above 0.01% of checks, a node above 30k calls/s, and check p99.99 above 5&nbsp;ms. Also watch replica lag and a bad rule file.
- **Pages someone** — fail-open share high: check nodes. A node above 36k calls/s: find the flooding client. Bad rule file: fix it.

## How it grows
<!--meta block=growth-->

- **Step 1 · Buckets on 40 nodes** — gateways read rules from their config, make one call per request and admit on a failed call. Meets FR-1 to FR-3 at 1M requests/s: about $7,200 a month, with transfer.
- **Step 2 · Replicas** — without them, a zone loss breaks the availability budget (Right-sizing). Add one replica per node: about $3,700 more.
- **Step 3 · Polled rule store** — a rule in gateway config changes only on a redeploy, which is slower than the 60 s limit (assumed). Add the object and polling: about $7.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

The biggest flaw: a failing-over node's clients have no limit.

### What it buys
<!--meta polarity=pro-->

- **One call per request.** Every rule of a client is checked in one round trip.
- **An exact count on one node.** Concurrent requests cannot both take the last token.
- **A denied request spends no tokens.** The call still loads its node.

### What it gives up
<!--meta polarity=con-->

- **No limit during a failover.** It lasts up to 50&nbsp;s (Right-sizing).
- **One region only.** A second region counts separately, so a client of both gets twice its cap.
- **Clients behind one address share a bucket.** An address rule must exceed one user's limit.
- **A standing bill.** The 40 primaries average about 10k calls/s, 28% of their comfort line, and the 40 replicas carry no checks.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Two rules, one call** — the search bucket is empty. The call denies the request and spends nothing from the user-wide bucket.
- **Pass through while a node fails over** — a node dies at a traffic peak. Its clients are admitted unchecked until the gateways reach the promoted replica.

### Bad
<!--meta polarity=bad-->

- **A count in each gateway's memory** — a client capped at 100 requests a minute can send up to 100 to every gateway.
- **One call per rule** — the user rule passes and spends a token, then the search rule denies. A client stuck on search keeps draining its user-wide quota.
- **Fail closed on every timeout** — a slow node makes the gateway reject its clients: the limiter causes the outage.

## Use cases
<!--meta block=usecases-->

- **A public API behind many gateways** — any gateway can get a request, so the count lives in one place.
- **Several quotas per client** — a user has an overall limit and a tighter one on search.
- **A backend that must be protected** — one client's retry loop gets 429s, and the others still get answers.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — explains the token bucket, places the limiter at the gateway, and shares the count.
- **Senior** — shows why the update is one atomic step, sizes nodes from the call rate, and chooses fail open or closed with a reason.
- **Staff+** — prices the availability budget against a zone loss, load-tests the script cost, and says what a second region changes.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Race Condition](../hazards/race-condition.md) — The HMGET-then-HSET gap over-admits; one Lua script folds the check and the write into one atomic step.
- [Hot Key](../hazards/hot-key.md) — One client at 10k requests/s lands on a single shard; every node keeps headroom for it, and a blocklist is rejected.

**Demonstrates**

- [Token Bucket](../patterns/distributed/resilience/token-bucket.md) — the chosen counting algorithm — a per-client bucket that refills at a steady rate and admits a burst up to its depth
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — the design is a distributed instantiation of the rate-limiter pattern — quota, token bucket, 429, fail-open
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — the limiter is enforced at the gateway that already terminates every request, adding no extra hop
- [Distributed Cache](../patterns/caching/distributed-cache.md) — Valkey holds the shared bucket state, so every gateway in the region sees one count
- [Sharding](../patterns/distributed/routing/sharding.md) — splits 1M calls/s across 40 nodes by hash slot to clear the single-node ceiling
- [Replication](../patterns/distributed/coordination/replication.md) — each shard runs a master with one asynchronous replica in another zone that auto-promotes on failure instead of a rebuild
- [Object Pool](../patterns/gof/extra/object-pool.md) — connection pooling keeps 4 warm connections per node so no check pays the round trip of a new connection

<!-- relationships:end -->
